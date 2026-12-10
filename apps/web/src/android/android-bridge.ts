import {
  isNativeName,
  isSlidePackageBytes,
  kindFromName,
  mimeFor,
  nativeFilename,
  parseFileBytes,
  serializeFileBytes,
  type AppMode,
  type DesktopBridge,
  type DocumentScanProgress,
  type FileRecord,
  type SuiteFile,
} from "@suiteleaf/core";
import { importFile } from "../imports";
import { mediaBlobStore } from "../media-blob-store";
import { openNotices } from "../same-file";
import { createAndroidAiBridge } from "./android-ai-bridge";
import { AndroidFileStore } from "./android-store";
import { readAndroidSlidePackage, type AndroidSlidePackage } from "./android-slide-package";
import { createAndroidUpdaterBridge } from "./android-updater";
import { GoogleDriveApiClient } from "./gdrive-api";
import { GoogleDriveFsAdapter } from "./gdrive-fs-adapter";
import {
  getAndroidNativePlugin,
  getAndroidUpdaterNativePlugin,
  type AndroidUpdaterNativePlugin,
  type SuiteLeafAndroidNativePlugin,
} from "./native-plugin";

const MODE_KEY = "suiteleaf:android:mode";
const RANGE_CHUNK_BYTES = 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function createAndroidBridge(
  plugin: SuiteLeafAndroidNativePlugin,
  options?: {
    dbName?: string;
    fetchImpl?: typeof fetch;
    isOnline?: () => boolean;
    updaterPlugin?: AndroidUpdaterNativePlugin | null;
  },
): DesktopBridge {
  const filesChangedListeners = new Set<() => void>();
  const scanListeners = new Set<(progress: DocumentScanProgress) => void>();
  const slideSources = new Map<string, { id: string; pkg: AndroidSlidePackage; close?: () => Promise<void> }>();

  // Local IndexedDB store for recent files and offline drafts; external files
  // are read and written directly via Android SAF content:// URIs.
  const api = new GoogleDriveApiClient({
    fetchImpl: options?.fetchImpl,
    getAccessToken: async () => {
      throw new Error("Google Drive sync is handled through the Android file picker.");
    },
  });
  const fs = new GoogleDriveFsAdapter(api);
  const store = new AndroidFileStore({
    fs,
    dbName: options?.dbName,
    isOnline: () => false,
    onFilesChanged: () => filesChangedListeners.forEach((cb) => cb()),
    onScanProgress: (progress) => scanListeners.forEach((cb) => cb(progress)),
  });

  const updaterNative = options?.updaterPlugin ?? getAndroidUpdaterNativePlugin();
  const updater = updaterNative ? createAndroidUpdaterBridge(updaterNative) : undefined;

  if (typeof window !== "undefined") {
    void plugin.addListener("appResumed", () => {
      void updater?.checkAutomatically();
    });
    void store.init();
  }

  const ai = createAndroidAiBridge(plugin);

  async function readDocument(
    uri: string,
    signal?: AbortSignal,
  ): Promise<{ uri: string; name?: string; mimeType?: string; bytes: Uint8Array }> {
    const { openDocumentRead, readSlideRange, closeSlideRead } = plugin;
    if (openDocumentRead && readSlideRange && closeSlideRead) {
      signal?.throwIfAborted();
      const requestId = signal ? crypto.randomUUID() : undefined;
      let cancel: (() => void) | undefined;
      const opened = await new Promise<Awaited<ReturnType<typeof openDocumentRead>>>((resolve, reject) => {
        if (signal && requestId) {
          cancel = () => {
            void plugin.cancelDocumentRead({ requestId }).catch(() => {});
            reject(signal.reason);
          };
          signal.addEventListener("abort", cancel, { once: true });
        }
        openDocumentRead({ uri, requestId }).then((res) => {
          if (signal?.aborted) {
            void closeSlideRead({ source: res.source }).catch(() => {});
            return;
          }
          resolve(res);
        }, reject);
      }).finally(() => {
        if (signal && cancel) signal.removeEventListener("abort", cancel);
      });
      try {
        const bytes = new Uint8Array(opened.size);
        for (let pos = 0; pos < opened.size; pos += RANGE_CHUNK_BYTES) {
          signal?.throwIfAborted();
          const count = Math.min(RANGE_CHUNK_BYTES, opened.size - pos);
          const chunk = base64ToBytes((await readSlideRange({ source: opened.source, offset: pos, length: count })).base64);
          if (chunk.length !== count) throw new Error("The file is truncated.");
          bytes.set(chunk, pos);
        }
        signal?.throwIfAborted();
        return { uri: opened.uri, name: opened.name, mimeType: opened.mimeType, bytes };
      } finally {
        await closeSlideRead({ source: opened.source }).catch(() => {});
      }
    }
    if (!signal) {
      const res = await plugin.readDocumentUri({ uri });
      return { uri: res.uri, name: res.name, mimeType: res.mimeType, bytes: base64ToBytes(res.base64) };
    }
    signal.throwIfAborted();
    const requestId = crypto.randomUUID();
    let cancel!: () => void;
    try {
      const res = await new Promise<Awaited<ReturnType<typeof plugin.readDocumentUri>>>((resolve, reject) => {
        cancel = () => {
          void plugin.cancelDocumentRead({ requestId }).catch(() => {});
          reject(signal.reason);
        };
        signal.addEventListener("abort", cancel, { once: true });
        plugin.readDocumentUri({ uri, requestId }).then(resolve, reject);
      });
      return { uri: res.uri, name: res.name, mimeType: res.mimeType, bytes: base64ToBytes(res.base64) };
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  async function stageChunkedWrite(bytes: Uint8Array): Promise<string> {
    const { handle } = await plugin.beginDocumentWrite!();
    try {
      for (let pos = 0; pos < bytes.length; pos += RANGE_CHUNK_BYTES) {
        const count = Math.min(RANGE_CHUNK_BYTES, bytes.length - pos);
        await plugin.writeDocumentChunk!({ handle, base64: bytesToBase64(bytes.subarray(pos, pos + count)) });
      }
      return handle;
    } catch (error) {
      void plugin.abortDocumentWrite?.({ handle }).catch(() => {});
      throw error;
    }
  }

  const canChunkWrite = Boolean(plugin.beginDocumentWrite && plugin.writeDocumentChunk && plugin.finishDocumentWrite);

  async function writeLinkedBytes(uri: string, bytes: Uint8Array): Promise<void> {
    if (canChunkWrite) {
      const handle = await stageChunkedWrite(bytes);
      await plugin.finishDocumentWrite!({ handle, uri });
      return;
    }
    await plugin.writeDocumentUri!({ uri, base64: bytesToBase64(bytes) });
  }

  async function exportDocumentBytes(name: string, mimeType: string, bytes: Uint8Array) {
    if (plugin.beginDocumentWrite && plugin.writeDocumentChunk) {
      const handle = await stageChunkedWrite(bytes);
      return plugin.exportDocument({ name, mimeType, writeHandle: handle });
    }
    return plugin.exportDocument({ name, mimeType, base64: bytesToBase64(bytes) });
  }

  const packageFromBytes = (bytes: Uint8Array) => isSlidePackageBytes(bytes)
    ? readAndroidSlidePackage(bytes.length, async (offset, length) => bytes.subarray(offset, offset + length))
    : Promise.resolve(undefined);

  const retainSlide = (record: FileRecord, pkg: AndroidSlidePackage, close?: () => Promise<void>) => {
    const slideSource = crypto.randomUUID();
    slideSources.set(slideSource, { id: record.file.id, pkg, close });
    return { ...record, slideSource };
  };

  const readLinkedSlide = async (path: string, prior: FileRecord | undefined, signal?: AbortSignal) => {
    const { openSlideRead, readSlideRange, closeSlideRead } = plugin;
    if (!openSlideRead || !readSlideRange || !closeSlideRead) return;
    signal?.throwIfAborted();
    const requestId = signal ? crypto.randomUUID() : undefined;
    const cancel = () => {
      if (requestId) void plugin.cancelDocumentRead({ requestId }).catch(() => {});
    };
    signal?.addEventListener("abort", cancel, { once: true });
    const handle = await openSlideRead({ uri: path, requestId }).catch(() => undefined)
      .finally(() => signal?.removeEventListener("abort", cancel));
    if (!handle?.source || handle.size === undefined) {
      signal?.throwIfAborted();
      return;
    }
    const { source, size } = handle;
    const close = () => closeSlideRead({ source }).catch(() => {});
    let retained = false;
    try {
      const pkg = await readAndroidSlidePackage(size, async (offset, length) => {
        if (offset < 0 || length < 0 || offset + length > size) throw new Error("Invalid presentation byte range.");
        const result = new Uint8Array(length);
        for (let pos = 0; pos < length; pos += RANGE_CHUNK_BYTES) {
          if (!retained) signal?.throwIfAborted();
          const count = Math.min(RANGE_CHUNK_BYTES, length - pos);
          const chunk = base64ToBytes((await readSlideRange({ source, offset: offset + pos, length: count })).base64);
          if (chunk.length !== count) throw new Error("The presentation is truncated.");
          result.set(chunk, pos);
        }
        return result;
      });
      signal?.throwIfAborted();
      if (!pkg) return;
      const parsed = await pkg.readFile();
      const file = prior ? { ...parsed, id: prior.file.id } : parsed;
      const record = await store.rememberLinked({ ...prior, file }, path, undefined, signal);
      retained = true;
      return retainSlide(record, pkg, close);
    } catch {
      signal?.throwIfAborted();
    } finally {
      if (!retained) await close();
    }
  };

  const loadCachedRecord = async (record: FileRecord, lazySlides: boolean, signal?: AbortSignal) => {
    const id = record.file.id;
    if (lazySlides && record.file.kind === "slide") {
      const bytes = await store.getCachedBytes(id);
      const pkg = bytes && await packageFromBytes(bytes);
      signal?.throwIfAborted();
      if (pkg) {
        const file = await pkg.readFile();
        signal?.throwIfAborted();
        return retainSlide({ ...record, file: { ...file, id } }, pkg);
      }
    }
    return store.get(id);
  };

  const openRecentRecord = async (id: string, signal?: AbortSignal, lazySlides = true, reload = false): Promise<FileRecord | undefined> => {
    signal?.throwIfAborted();
    const entry = await store.getCatalog(id);
    if (!entry) return;
    const { record, linkedWritePending } = entry;
    const path = record.path;
    if (path?.startsWith("content://") && (!linkedWritePending || reload)) {
      try {
        if (lazySlides && record.file.kind === "slide") {
          const ranged = await readLinkedSlide(path, record, signal);
          if (ranged) return ranged;
        }
        const fresh = await readDocument(path, signal);
        signal?.throwIfAborted();
        const { bytes } = fresh;
        const pkg = lazySlides && record.file.kind === "slide" ? await packageFromBytes(bytes) : undefined;
        const parsed = pkg ? await pkg.readFile() : await parseFileBytes(bytes, kindFromName(fresh.name ?? nativeFilename(record.file)));
        const loaded = await store.rememberLinked({ ...record, file: { ...parsed, id } }, path, bytes, signal);
        return pkg ? retainSlide(loaded, pkg) : loaded;
      } catch {
        signal?.throwIfAborted();
        if (signal) openNotices.set(id, "Could not refresh the linked file. Opened the saved copy.");
      }
    }
    return loadCachedRecord(record, lazySlides, signal);
  };

  const encodeRecord = (file: SuiteFile, source?: string) => {
    const opened = source && slideSources.get(source);
    return file.kind === "slide" && opened && opened.id === file.id
      ? opened.pkg.encode(file, mediaBlobStore.snapshotMemory())
      : serializeFileBytes(file);
  };

  return {
    platform: "android",
    ai,
    updater,
    getDocumentsDirectory: async () => "Files on device & Google Drive",
    rescanDocumentsDirectory: async () => {},
    onDocumentScan(callback) {
      scanListeners.add(callback);
      return () => void scanListeners.delete(callback);
    },
    onFilesChanged(callback) {
      filesChangedListeners.add(callback);
      return () => void filesChangedListeners.delete(callback);
    },
    list: () => store.list(),
    get: (id) => openRecentRecord(id, undefined, false),
    getLockMetadata: async (id) => {
      const record = (await store.getCatalog(id))?.record;
      return record && { kind: record.file.kind, driveLinked: !!record.drive };
    },
    openSlidePackage: (id) => openRecentRecord(id),
    openRecent: openRecentRecord,
    readSlideMedia: async (id, hash, source) => {
      const opened = slideSources.get(source);
      return opened?.id === id ? opened.pkg.readMedia(hash) : null;
    },
    closeSlidePackage: async (id, source) => {
      const opened = slideSources.get(source);
      if (opened?.id !== id) return;
      slideSources.delete(source);
      await opened.close?.();
    },
    save: async (record) => {
      const source = record.slideSource;
      const opened = source ? slideSources.get(source) : undefined;
      const canWrite = canChunkWrite || Boolean(plugin.writeDocumentUri);
      const saved = await store.save(record, undefined, {
        encode: async (file) => {
          const bytes = await encodeRecord(file, source);
          if (opened?.id === file.id) {
            const pkg = await packageFromBytes(bytes);
            if (!pkg) throw new Error("Could not reopen the saved presentation.");
            opened.pkg = pkg;
            await opened.close?.();
            opened.close = undefined;
          }
          return bytes;
        },
        writeLinked: canWrite ? writeLinkedBytes : undefined,
      });
      return { ...saved, slideSource: source };
    },
    remove: (id) => store.remove(id),
    reload: async (id) => {
      const record = (await store.getCatalog(id))?.record;
      return record?.path?.startsWith("content://") ? openRecentRecord(id, undefined, false, true) : store.reload(id);
    },
    setTrashed: (ids, trashed) => store.setTrashed(ids, trashed),
    listFolders: () => store.listFolders(),
    createFolder: (parent, name) => store.createFolder(parent, name),
    renameFolder: (folder, name) => store.renameFolder(folder, name),
    moveFolder: (folder, parent) => store.moveFolder(folder, parent),
    trashFolder: (folder) => store.trashFolder(folder),
    moveFile: (id, folder) => store.moveFile(id, folder),
    async open({ signal, onSelected } = {}): Promise<FileRecord | null> {
      signal?.throwIfAborted();
      const picked = await plugin.openDocument();
      signal?.throwIfAborted();
      if (picked.canceled) return null;
      if (!picked.uri) throw new Error("The file picker did not return a file.");
      onSelected?.();
      const linkedEntry = picked.uri.startsWith("content://") && picked.writable !== false
        ? await store.getLinkedCatalog(picked.uri) : undefined;
      if (linkedEntry?.linkedWritePending) return await loadCachedRecord(linkedEntry.record, true, signal) ?? null;
      if (picked.writable !== false) {
        const ranged = await readLinkedSlide(picked.uri, linkedEntry?.record, signal);
        if (ranged) return ranged;
      }
      const { bytes, mimeType, name = "document.sldoc" } = await readDocument(picked.uri, signal);
      signal?.throwIfAborted();
      const canWriteBack = picked.uri.startsWith("content://") && picked.writable !== false && isNativeName(name);
      const pkg = canWriteBack && kindFromName(name) === "slide" ? await packageFromBytes(bytes) : undefined;
      const imported = pkg ? await pkg.readFile() : await importFile(
        new File([bytes.buffer as ArrayBuffer], name, { type: mimeType || "application/octet-stream" }),
        undefined, undefined, { shouldStop: () => signal?.aborted === true },
      );
      if (!imported) return null;
      // Reuse existing recent entry if the user reopened the same SAF URI.
      const existing = canWriteBack ? linkedEntry?.record : undefined;
      const file = existing ? { ...imported, id: existing.file.id } : imported;
      if (!canWriteBack) return store.save({ file }, signal);
      const linked = await store.rememberLinked({ ...existing, file }, picked.uri, bytes, signal);
      return pkg ? retainSlide(linked, pkg) : linked;
    },
    async saveAs(record: FileRecord): Promise<FileRecord | null> {
      const bytes = await encodeRecord(record.file, record.slideSource);
      const res = await exportDocumentBytes(nativeFilename(record.file), mimeFor(record.file.kind), bytes);
      if (res.canceled) return null;
      if (res.uri?.startsWith("content://")) {
        return store.rememberLinked(record, res.uri, bytes);
      }
      return store.saveAsCopy(record);
    },
    async exportFile(name: string, content: string | Uint8Array): Promise<string | null> {
      const bytes =
        typeof content === "string" ? new TextEncoder().encode(content) : content;
      const res = await exportDocumentBytes(name, "application/octet-stream", bytes);
      return res.canceled ? null : (res.path ?? name);
    },
    async print(title?: string): Promise<void> {
      await plugin.printDocument({ title });
    },
    onMenu: () => () => {},
    setDirty: () => {},
    async getMode(): Promise<AppMode> {
      try {
        const raw = localStorage.getItem(MODE_KEY);
        if (raw) return JSON.parse(raw) as AppMode;
      } catch {
        // Fallback to single-node mode.
      }
      return { kind: "single" };
    },
    async setMode(mode: AppMode): Promise<void> {
      if (mode.kind === "single") localStorage.removeItem(MODE_KEY);
      else localStorage.setItem(MODE_KEY, JSON.stringify(mode));
      location.reload();
    },
  };
}

/** Attach `window.suiteleaf` when running inside the Capacitor Android app. */
export function initAndroidBridge(): boolean {
  if (typeof window === "undefined" || window.suiteleaf) return false;
  const plugin = getAndroidNativePlugin();
  if (!plugin) return false;
  window.suiteleaf = createAndroidBridge(plugin);
  return true;
}
