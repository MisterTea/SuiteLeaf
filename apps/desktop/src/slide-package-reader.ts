import { open, type FileHandle } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import {
  blake3Hex,
  readZipCentralDirectory,
  readZipEntry,
  slideGlobalSchema,
  slideHistorySchema,
  slidePackageManifestSchema,
  zipEntryRangeReader,
  type Slide,
  type SlideGlobal,
  type SlidePackageManifest,
  type ZipCentralEntry,
} from "@suiteleaf/core";

const decoder = new TextDecoder();

/**
 * Random-access reader for on-disk v2 `.slslides` ZIP files using Node's
 * `FileHandle.read()`. Reads only the ZIP Central Directory once, then
 * extracts `manifest.json`, `global.json`, individual slides, and media
 * blobs on demand without reading the entire presentation into memory.
 */
export class DesktopSlidePackageReader {
  readonly source = randomUUID();
  private entries: Map<string, ZipCentralEntry> | null = null;
  private manifestCache: SlidePackageManifest | null = null;
  private globalSlidesCache: Record<string, Slide> | null = null;
  private packDirectories = new Map<string, Map<string, ZipCentralEntry>>();
  private pinned?: FileHandle;

  constructor(private filePath: string) {}

  async pin() {
    this.pinned ??= await open(this.filePath, "r");
  }

  async close() {
    const handle = this.pinned;
    this.pinned = undefined;
    await handle?.close();
  }

  async fingerprint() {
    if (!this.pinned) throw new Error("The presentation is no longer open.");
    const hash = createHash("sha256");
    for await (const bytes of this.pinned.createReadStream({ start: 0, autoClose: false }))
      hash.update(bytes);
    return hash.digest("hex");
  }

  private async withRange<T>(
    work: (
      fileSize: number,
      readRange: (offset: number, length: number) => Promise<Uint8Array>,
    ) => Promise<T>,
  ): Promise<T> {
    const pinned = this.pinned;
    const handle = pinned ?? await open(this.filePath, "r");
    try {
      const info = await handle.stat();
      const readRange = async (offset: number, length: number) => {
        if (offset < 0 || length < 0 || offset + length > info.size)
          throw new Error("Invalid slide package byte range.");
        const buf = Buffer.allocUnsafe(length);
        let read = 0;
        while (read < length) {
          const { bytesRead } = await handle.read(buf, read, length - read, offset + read);
          if (!bytesRead) throw new Error("Slide package is truncated.");
          read += bytesRead;
        }
        return buf;
      };
      return await work(info.size, readRange);
    } finally {
      if (!pinned) await handle.close();
    }
  }

  get manifest() {
    return this.manifestCache;
  }

  async readManifest() {
    if (this.manifestCache) return this.manifestCache;
    const bytes = await this.readMember("manifest.json");
    if (!bytes) throw new Error("Slide package is missing manifest.json.");
    this.manifestCache = slidePackageManifestSchema.parse(JSON.parse(decoder.decode(bytes)));
    return this.manifestCache;
  }

  async readHistory() {
    const bytes = await this.readMember("history.json");
    return bytes && slideHistorySchema.parse(JSON.parse(decoder.decode(bytes)));
  }

  readPack(hash: string) {
    return this.readMember(`packs/${hash}.zip`);
  }

  async readFonts() {
    const result = new Map<string, Uint8Array>();
    await Promise.all(Object.keys(this.manifestCache?.fonts ?? {}).map(async (hash) => {
      const entry = [...(this.entries?.keys() ?? [])].find((name) =>
        name === `fonts/${hash}` || name.startsWith(`fonts/${hash}.`));
      const bytes = entry && await this.readMember(entry);
      if (!bytes || blake3Hex(bytes) !== hash) throw new Error("Presentation font is missing or damaged.");
      result.set(hash, bytes);
    }));
    return result;
  }

  private async readMember(name: string) {
    return this.withRange(async (size, readRange) => {
      this.entries ??= await readZipCentralDirectory(size, readRange);
      const entry = this.entries.get(name);
      return entry && readZipEntry(entry, readRange);
    });
  }

  /** Bootstrap: reads manifest.json + global.json + active slide in O(1) I/O. */
  async bootstrap(_activeSlideId?: string): Promise<{
    manifest: SlidePackageManifest;
    global: SlideGlobal;
    slides: Record<string, Slide>;
  }> {
    return this.withRange(async (size, readRange) => {
      if (!this.entries) {
        this.entries = await readZipCentralDirectory(size, readRange);
      }
      const manifestEntry = this.entries.get("manifest.json");
      const globalEntry = this.entries.get("global.json");
      if (!manifestEntry || !globalEntry) {
        throw new Error("Slide package is missing manifest.json or global.json.");
      }
      const [manifestBytes, globalBytes] = await Promise.all([
        readZipEntry(manifestEntry, readRange),
        readZipEntry(globalEntry, readRange),
      ]);
      const manifest = slidePackageManifestSchema.parse(
        JSON.parse(decoder.decode(manifestBytes)),
      );
      const global = slideGlobalSchema.parse(
        JSON.parse(decoder.decode(globalBytes)),
      );
      this.manifestCache = manifest;
      this.globalSlidesCache = global.slides ?? null;

      const slides: Record<string, Slide> = {};
      for (const id of manifest.slideOrder) {
        const slide = global.slides?.[id];
        if (slide) slides[id] = slide;
      }
      return { manifest, global, slides };
    });
  }

  /** Extract a single slide JSON on demand. */
  async readSlide(slideId: string): Promise<Slide | null> {
    if (this.globalSlidesCache?.[slideId]) {
      return this.globalSlidesCache[slideId];
    }
    return this.withRange(async (size, readRange) => {
      if (!this.entries) {
        this.entries = await readZipCentralDirectory(size, readRange);
      }
      const globalEntry = this.entries.get("global.json");
      if (!globalEntry) return null;
      const globalBytes = await readZipEntry(globalEntry, readRange);
      const global = slideGlobalSchema.parse(
        JSON.parse(decoder.decode(globalBytes)),
      );
      this.globalSlidesCache = global.slides ?? null;
      return global.slides?.[slideId] ?? null;
    });
  }

  /** Extract a single binary media or thumbnail blob by BLAKE3 hash. */
  async readMedia(hash: string): Promise<Uint8Array | null> {
    return this.withRange(async (size, readRange) => {
      if (!this.entries) {
        this.entries = await readZipCentralDirectory(size, readRange);
      }
      const media = this.manifestCache?.media[hash];
      if (media?.pack) {
        const pack = this.entries.get(`packs/${media.pack}.zip`);
        if (!pack || pack.compressionMethod !== 0) throw new Error("Invalid image pack.");
        const range = await zipEntryRangeReader(pack, readRange);
        let directory = this.packDirectories.get(media.pack);
        if (!directory) {
          directory = await readZipCentralDirectory(pack.uncompressedSize, range);
          this.packDirectories.set(media.pack, directory);
        }
        const image = directory.get(hash);
        if (!image || image.compressionMethod !== 0 || image.uncompressedSize !== media.size)
          throw new Error("Invalid image pack entry.");
        const bytes = await readZipEntry(image, range);
        if (blake3Hex(bytes) !== hash) throw new Error("Image pack entry hash mismatch.");
        return bytes;
      }
      const ext = media?.ext;
      const entry =
        (ext ? this.entries.get(`media/${hash}.${ext}`) : undefined) ??
        this.entries.get(`media/${hash}`) ??
        [...this.entries.values()].find((e) =>
          e.name.startsWith(`media/${hash}.`),
        );
      if (!entry) return null;
      return readZipEntry(entry, readRange);
    });
  }
}
