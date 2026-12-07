import {
  collectSlmediaHashes,
  blake3Hex,
  hydrateMediaRefs,
  readZipCentralDirectory,
  readZipEntry,
  slmediaHashFromUri,
  type ExternalMediaBlob,
  type ExternalMediaBlobs,
  type SlideFile,
  type SlidePackageManifest,
  type ZipCentralEntry,
} from "@suiteleaf/core";
import { library } from "./storage";
import { api } from "./node-client";
import { slideBlobRangeReader } from "./slide-blob-source";

export type MediaApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

export interface RemoteBlobSource {
  itemId: string;
  apiFetch?: MediaApiFetch;
  signal?: AbortSignal;
}

export interface PrefetchResult {
  total: number;
  cached: number;
  downloaded: number;
  failed: number;
}

function toHash(uriOrHash: string): string | null {
  return slmediaHashFromUri(uriOrHash) ?? (/^[a-f0-9]{64}$/.test(uriOrHash) ? uriOrHash : null);
}

/**
 * Client-side binary media store for `slmedia://<blake3>` assets.
 * Keeps large videos/audio out of JS base64 strings by storing raw `Uint8Array`
 * blobs in memory and IndexedDB (`library.mediaBlobs`), and resolving them to
 * browser `blob:` Object URLs for playback.
 */
export class MediaBlobStore {
  private memory = new Map<string, ExternalMediaBlob>();
  private urls = new Map<string, string>();
  private inflight = new Map<string, Promise<ExternalMediaBlob | null>>();
  private remoteDecks = new Map<string, { manifest: SlidePackageManifest; versionId?: string }>();
  private packEntries = new Map<string, Map<string, ZipCentralEntry>>();
  private localDecks = new Map<string, (hash: string) => Promise<ExternalMediaBlob | null>>();

  registerRemoteDeck(itemId: string, manifest: SlidePackageManifest, versionId?: string) {
    this.remoteDecks.set(itemId, { manifest, versionId });
  }

  hasRemoteDeck(itemId: string, versionId: string | undefined) {
    const deck = this.remoteDecks.get(itemId);
    return !!deck && deck.versionId === versionId;
  }

  registerLocalDeck(fileId: string, read: (hash: string) => Promise<ExternalMediaBlob | null>) {
    this.localDecks.set(fileId, read);
    return () => {
      if (this.localDecks.get(fileId) === read) this.localDecks.delete(fileId);
    };
  }

  /** Synchronously store a blob in memory and asynchronously persist it to IndexedDB. */
  put(hash: string, mime: string, bytes: Uint8Array): Promise<void> {
    this.memory.set(hash, { mime, bytes });
    return library.putMediaBlob(hash, mime, bytes).catch(() => {});
  }

  /** Synchronously store a batch of blobs in memory and persist them to IndexedDB. */
  async putMany(blobs: ReadonlyMap<string, ExternalMediaBlob>): Promise<void> {
    const writes: Promise<void>[] = [];
    for (const [hash, blob] of blobs) {
      this.memory.set(hash, blob);
      writes.push(library.putMediaBlob(hash, blob.mime, blob.bytes).catch(() => {}));
    }
    await Promise.all(writes);
  }

  /** Synchronously read a blob from memory if present. */
  getMemory(uriOrHash: string): ExternalMediaBlob | undefined {
    const hash = toHash(uriOrHash);
    return hash ? this.memory.get(hash) : undefined;
  }

  /** Return a snapshot of all currently in-memory blobs for `splitPresentation`. */
  snapshotMemory(): ExternalMediaBlobs {
    return new Map(this.memory);
  }

  /**
   * Look up a blob in memory, then IndexedDB, and finally SuiteDrive if `remote` is given.
   * Any blob fetched from SuiteDrive is persisted to IndexedDB for offline playback.
   */
  async get(
    uriOrHash: string,
    remote?: RemoteBlobSource,
    fallbackMime = "application/octet-stream",
  ): Promise<ExternalMediaBlob | null> {
    const hash = toHash(uriOrHash);
    if (!hash) return null;

    const mem = this.memory.get(hash);
    if (mem) return mem;

    const pending = this.inflight.get(hash);
    if (pending) return pending;

    const work = (async (): Promise<ExternalMediaBlob | null> => {
      try {
        const stored = await library.getMediaBlobRecord(hash).catch(() => null);
        if (stored) {
          const entry: ExternalMediaBlob = { mime: stored.mime, bytes: stored.data };
          this.memory.set(hash, entry);
          return entry;
        }
        if (!remote?.itemId) return null;
        const local = this.localDecks.get(remote.itemId);
        if (local) {
          const entry = await local(hash);
          if (entry) this.memory.set(hash, entry);
          return entry;
        }
        const fetcher = remote.apiFetch ?? api;
        const deck = this.remoteDecks.get(remote.itemId);
        const media = deck?.manifest.media[hash];
        if (deck && media?.pack) {
          const size = deck.manifest.imagePacks?.[media.pack];
          if (!size) return null;
          const readRange = slideBlobRangeReader(fetcher, remote.itemId, deck.versionId, media.pack, size, remote.signal);
          let entries = this.packEntries.get(media.pack);
          if (!entries) {
            entries = await readZipCentralDirectory(size, readRange);
            this.packEntries.set(media.pack, entries);
          }
          const member = entries.get(hash);
          if (!member || member.compressionMethod !== 0 || member.uncompressedSize !== media.size) return null;
          const bytes = await readZipEntry(member, readRange);
          if (blake3Hex(bytes) !== hash) return null;
          const entry = { mime: media.mime, bytes };
          await this.put(hash, entry.mime, entry.bytes);
          return entry;
        }
        const version = deck?.versionId;
        const res = await fetcher(
          `/api/drive/items/${encodeURIComponent(remote.itemId)}/blobs/${encodeURIComponent(hash)}${version ? `?version=${encodeURIComponent(version)}` : ""}`,
          remote.signal ? { signal: remote.signal } : undefined,
        );
        if (!res.ok) return null;
        const bytes = new Uint8Array(await res.arrayBuffer());
        const headerMime = res.headers.get("content-type")?.split(";")[0]?.trim();
        const mime =
          headerMime && headerMime !== "application/octet-stream" ? headerMime : media?.mime ?? fallbackMime;
        const entry: ExternalMediaBlob = { mime, bytes };
        this.memory.set(hash, entry);
        await library.putMediaBlob(hash, mime, bytes).catch(() => {});
        return entry;
      } catch {
        return null;
      } finally {
        this.inflight.delete(hash);
      }
    })();

    this.inflight.set(hash, work);
    return work;
  }

  /** Load all referenced `slmedia://` blobs into a Map (memory + IndexedDB + optional remote). */
  async collectFor(
    value: unknown,
    remote?: RemoteBlobSource,
  ): Promise<ExternalMediaBlobs> {
    const hashes = collectSlmediaHashes(value);
    const out: ExternalMediaBlobs = new Map();
    if (!hashes.length) return out;
    await Promise.all(
      hashes.map(async (hash) => {
        const blob = await this.get(hash, remote);
        if (blob) out.set(hash, blob);
      }),
    );
    return out;
  }

  async materialize<T>(value: T, itemId?: string): Promise<T> {
    const hashes = collectSlmediaHashes(value);
    if (!hashes.length) return value;
    const media = await this.collectFor(value, itemId ? { itemId } : undefined);
    if (media.size !== hashes.length) throw new Error("Some presentation media could not be loaded.");
    const manifest = Object.fromEntries([...media].map(([hash, entry]) => [
      hash, { mime: entry.mime, size: entry.bytes.byteLength },
    ]));
    const blobs = new Map([...media].map(([hash, entry]) => [hash, entry.bytes]));
    return hydrateMediaRefs(value, manifest, blobs);
  }

  /** Synchronously return a cached `blob:` Object URL if already created. */
  peekObjectUrl(uriOrHash: string): string | null {
    const hash = toHash(uriOrHash);
    if (!hash) return null;
    const existing = this.urls.get(hash);
    if (existing) return existing;
    const mem = this.memory.get(hash);
    if (!mem || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return null;
    }
    const copy = new Uint8Array(mem.bytes.byteLength);
    copy.set(mem.bytes);
    const url = URL.createObjectURL(new Blob([copy], { type: mem.mime }));
    this.urls.set(hash, url);
    return url;
  }

  /** Resolve a `slmedia://<hash>` URI to a playable `blob:` Object URL. */
  async resolveObjectUrl(
    uriOrHash: string,
    options?: { mime?: string; remote?: RemoteBlobSource },
  ): Promise<string | null> {
    const cached = this.peekObjectUrl(uriOrHash);
    if (cached) return cached;
    const hash = toHash(uriOrHash);
    if (!hash) return null;
    const blob = await this.get(hash, options?.remote, options?.mime);
    if (!blob || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return null;
    }
    const existing = this.urls.get(hash);
    if (existing) return existing;
    const copy = new Uint8Array(blob.bytes.byteLength);
    copy.set(blob.bytes);
    const url = URL.createObjectURL(
      new Blob([copy], { type: options?.mime ?? blob.mime }),
    );
    this.urls.set(hash, url);
    return url;
  }

  /**
   * Queue every `slmedia://` asset across all slides in `file` to download to local
   * IndexedDB storage and pre-warm Object URLs (e.g. when entering presentation mode)
   * so slides and videos play reliably even if Wi-Fi drops mid-talk.
   */
  async prefetchDeck(
    file: Pick<SlideFile, "content">,
    options: {
      itemId?: string;
      apiFetch?: MediaApiFetch;
      signal?: AbortSignal;
      concurrency?: number;
      onProgress?: (completed: number, total: number) => void;
      hashes?: readonly string[];
      decodeImages?: boolean;
    } = {},
  ): Promise<PrefetchResult> {
    const hashes = options.hashes ?? collectSlmediaHashes(file.content);
    const total = hashes.length;
    if (total === 0) {
      options.onProgress?.(0, 0);
      return { total: 0, cached: 0, downloaded: 0, failed: 0 };
    }
    options.onProgress?.(0, total);
    let cached = 0;
    let downloaded = 0;
    let failed = 0;
    let completed = 0;
    const concurrency = Math.max(1, options.concurrency ?? 3);
    const remote: RemoteBlobSource | undefined = options.itemId
      ? { itemId: options.itemId, apiFetch: options.apiFetch, signal: options.signal }
      : undefined;

    let cursor = 0;
    const worker = async () => {
      while (cursor < hashes.length) {
        if (options.signal?.aborted) return;
        const hash = hashes[cursor++];
        const hadLocal =
          this.memory.has(hash) ||
          (await library.getMediaBlobRecord(hash).catch(() => null)) !== null;
        const blob = await this.get(hash, remote);
        if (blob) {
          const url = this.peekObjectUrl(hash);
          try {
            if (options.decodeImages && url && blob.mime.startsWith("image/")) {
              const image = new Image();
              image.src = url;
              await image.decode();
            }
            if (hadLocal) cached++;
            else downloaded++;
          } catch {
            failed++;
          }
        } else {
          failed++;
        }
        completed++;
        options.onProgress?.(completed, total);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, hashes.length) }, () => worker()),
    );
    return { total, cached, downloaded, failed };
  }

  /** True when the blob is already in memory or IndexedDB. */
  async hasLocal(uriOrHash: string): Promise<boolean> {
    const hash = toHash(uriOrHash);
    if (!hash) return false;
    if (this.memory.has(hash)) return true;
    const stored = await library.getMediaBlobRecord(hash).catch(() => null);
    if (!stored) return false;
    this.memory.set(hash, { mime: stored.mime, bytes: stored.data });
    return true;
  }

  /**
   * Download blobs that are not already stored locally and keep each one in
   * IndexedDB. Used when the user starts a slideshow, not when a file opens.
   */
  async downloadMissing(
    hashes: string[],
    options: {
      itemId?: string;
      apiFetch?: MediaApiFetch;
      signal?: AbortSignal;
      concurrency?: number;
      onProgress?: (completed: number, total: number, loadedBytes: number) => void;
    } = {},
  ): Promise<{ total: number; downloaded: number; failed: string[] }> {
    const missing: string[] = [];
    for (const hash of [...new Set(hashes)]) {
      if (!(await this.hasLocal(hash))) missing.push(hash);
    }
    const total = missing.length;
    options.onProgress?.(0, total, 0);
    if (total === 0) return { total: 0, downloaded: 0, failed: [] };
    const remote: RemoteBlobSource | undefined = options.itemId
      ? { itemId: options.itemId, apiFetch: options.apiFetch, signal: options.signal }
      : undefined;
    let cursor = 0;
    let completed = 0;
    let loadedBytes = 0;
    const failed: string[] = [];
    const concurrency = Math.max(1, options.concurrency ?? 2);
    const worker = async () => {
      while (cursor < missing.length) {
        if (options.signal?.aborted) return;
        const hash = missing[cursor++];
        const blob = await this.get(hash, remote, "video/mp4");
        if (options.signal?.aborted) return;
        if (blob) loadedBytes += blob.bytes.byteLength;
        else failed.push(hash);
        completed++;
        options.onProgress?.(completed, total, loadedBytes);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()),
    );
    return { total, downloaded: total - failed.length, failed };
  }

  /** Clear in-memory caches and revoke Object URLs (mainly for tests). */
  clear() {
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      for (const url of this.urls.values()) URL.revokeObjectURL(url);
    }
    this.urls.clear();
    this.memory.clear();
    this.inflight.clear();
    this.remoteDecks.clear();
    this.packEntries.clear();
    this.localDecks.clear();
  }
}

export const mediaBlobStore = new MediaBlobStore();
