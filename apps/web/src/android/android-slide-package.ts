import {
  assemblePresentation,
  blake3Hex,
  collectSlmediaHashes,
  packSlidePackageZip,
  readZipCentralDirectory,
  readZipEntry,
  slideGlobalSchema,
  slideHistorySchema,
  slidePackageManifestSchema,
  slideSchema,
  zipEntryRangeReader,
  type ExternalMediaBlob,
  type Slide,
  type SlideFile,
  type ZipCentralEntry,
  type ZipRangeReader,
} from "@suiteleaf/core";

const decoder = new TextDecoder();

export async function readAndroidSlidePackage(size: number, read: ZipRangeReader) {
  const entries = await readZipCentralDirectory(size, read);
  const member = async (name: string) => {
    const entry = entries.get(name);
    return entry && readZipEntry(entry, read);
  };
  const manifestBytes = await member("manifest.json");
  if (!manifestBytes) return;
  const header = JSON.parse(decoder.decode(manifestBytes));
  if (header.kind !== "slide" || (header.version !== 2 && header.version !== 3)) return;
  const manifest = slidePackageManifestSchema.parse(header);
  const assetEntry = (prefix: string) => [...entries.keys()].find((entry) => entry === prefix || entry.startsWith(`${prefix}.`));
  const packs = new Map<string, Promise<{ directory: Map<string, ZipCentralEntry>; range: ZipRangeReader }>>();
  const readMedia = async (hash: string): Promise<ExternalMediaBlob | null> => {
    const asset = manifest.media[hash];
    if (!asset) return null;
    let bytes: Uint8Array | undefined;
    if (asset.pack) {
      const packHash = asset.pack;
      let indexed = packs.get(packHash);
      if (!indexed) {
        const entry = entries.get(`packs/${packHash}.zip`);
        if (!entry || entry.compressionMethod !== 0) throw new Error("Invalid image pack.");
        indexed = zipEntryRangeReader(entry, read).then(async (range) => ({
          directory: await readZipCentralDirectory(entry.uncompressedSize, range), range,
        }));
        packs.set(packHash, indexed);
        void indexed.catch(() => packs.delete(packHash));
      }
      const { directory, range } = await indexed;
      const image = directory.get(hash);
      if (image) bytes = await readZipEntry(image, range);
    } else {
      const name = assetEntry(`media/${hash}`);
      if (name) bytes = await member(name);
    }
    if (!bytes || bytes.length !== asset.size || blake3Hex(bytes) !== hash) {
      throw new Error("Presentation media is missing or damaged.");
    }
    return { mime: asset.mime, bytes };
  };
  return {
    async readFile() {
      const [globalBytes, historyBytes] = await Promise.all([member("global.json"), member("history.json")]);
      if (!globalBytes) throw new Error("Presentation package is missing global.json.");
      const global = slideGlobalSchema.parse(JSON.parse(decoder.decode(globalBytes)));
      const history = historyBytes && slideHistorySchema.parse(JSON.parse(decoder.decode(historyBytes)));
      const slides: Record<string, Slide> = {};
      for (const id of manifest.slideOrder) {
        if (global.slides?.[id]) continue;
        const bytes = await member(`slides/${id}.json`);
        if (bytes) slides[id] = slideSchema.parse(JSON.parse(decoder.decode(bytes)));
      }
      const fonts = new Map<string, Uint8Array>();
      for (const hash of Object.keys(manifest.fonts ?? {})) {
        const name = assetEntry(`fonts/${hash}`);
        const bytes = name && await member(name);
        if (!bytes || blake3Hex(bytes) !== hash) throw new Error("Presentation font is missing or damaged.");
        fonts.set(hash, bytes);
      }
      return assemblePresentation({ manifest, global, slides, history, blobs: fonts }, { hydrateMedia: false });
    },
    readMedia,
    async encode(next: SlideFile, externalBlobs: Map<string, ExternalMediaBlob>) {
      for (const hash of collectSlmediaHashes(next)) {
        if (manifest.media[hash]?.pack || externalBlobs.has(hash)) continue;
        const asset = await readMedia(hash);
        if (asset) externalBlobs.set(hash, asset);
      }
      return packSlidePackageZip(next, {
        previousManifest: manifest,
        externalBlobs,
        readPack: (hash) => member(`packs/${hash}.zip`),
      });
    },
  };
}

export type AndroidSlidePackage = NonNullable<Awaited<ReturnType<typeof readAndroidSlidePackage>>>;
