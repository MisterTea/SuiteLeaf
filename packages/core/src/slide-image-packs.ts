import JSZip from "jszip";
import { blake3Hex } from "./slide-package-schema";

/** Maximum stored ZIP size, including both headers, directory and end record. */
export const SLIDE_IMAGE_PACK_LIMIT = 4 * 1024 * 1024;
const ZIP_END_SIZE = 22;
const ZIP_MEMBER_HEADERS = 30 + 46;
const ZIP_IMAGE_OVERHEAD = ZIP_MEMBER_HEADERS + 2 * 64;
const ZIP_DATE = new Date("1980-01-01T00:00:00Z");
const PACK_MANIFEST_NAME = "manifest.json";

export async function buildSlideImagePacks(documentId: string, images: ReadonlyMap<string, Uint8Array>) {
  if (!images.size) return [];
  const manifestBytes = new TextEncoder().encode(JSON.stringify({
    format: "suiteleaf-image-pack",
    version: 1,
    documentId,
  }));
  const baseSize = ZIP_END_SIZE + ZIP_MEMBER_HEADERS + 2 * PACK_MANIFEST_NAME.length + manifestBytes.byteLength;
  const groups: [string, Uint8Array][][] = [];
  let group: [string, Uint8Array][] = [];
  let size = baseSize;
  for (const [hash, bytes] of [...images].sort(([a], [b]) => a.localeCompare(b))) {
    const entrySize = ZIP_IMAGE_OVERHEAD + bytes.byteLength;
    if (group.length && size + entrySize > SLIDE_IMAGE_PACK_LIMIT) {
      groups.push(group);
      group = [];
      size = baseSize;
    }
    group.push([hash, bytes]);
    size += entrySize;
  }
  if (group.length) groups.push(group);

  return Promise.all(groups.map(async (entries) => {
    const zip = new JSZip();
    zip.file(PACK_MANIFEST_NAME, manifestBytes, { date: ZIP_DATE, compression: "STORE" });
    for (const [hash, bytes] of entries)
      zip.file(hash, bytes, { date: ZIP_DATE, compression: "STORE" });
    const bytes = await zip.generateAsync({ type: "uint8array", platform: "DOS" });
    if (entries.length > 1 && bytes.byteLength > SLIDE_IMAGE_PACK_LIMIT)
      throw new Error("Image pack exceeds the 4 MiB size limit.");
    return { hash: blake3Hex(bytes), bytes, images: entries.map(([hash]) => hash) };
  }));
}

export async function readSlideImagePack(bytes: Uint8Array, hashes: readonly string[]) {
  const zip = await JSZip.loadAsync(bytes);
  const images = new Map<string, Uint8Array>();
  await Promise.all(hashes.map(async (hash) => {
    const entry = zip.file(hash);
    if (!entry) throw new Error("An image pack is missing a referenced image.");
    const image = await entry.async("uint8array");
    if (blake3Hex(image) !== hash) throw new Error("Image pack entry hash mismatch.");
    images.set(hash, image);
  }));
  return images;
}
