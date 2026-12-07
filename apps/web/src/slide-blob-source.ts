import type { ZipRangeReader } from "@suiteleaf/core";
import type { MediaApiFetch } from "./media-blob-store";

const MAX_RANGE_BYTES = 4_000_000;

export function slideBlobRangeReader(
  fetcher: MediaApiFetch,
  itemId: string,
  versionId: string | undefined,
  hash: string,
  size: number,
  signal?: AbortSignal,
): ZipRangeReader {
  const base = `/api/drive/items/${encodeURIComponent(itemId)}/blobs/${encodeURIComponent(hash)}`;
  const path = versionId ? `${base}?version=${encodeURIComponent(versionId)}` : base;
  return async (start, length) => {
    if (start < 0 || length < 0 || start + length > size) throw new Error("Invalid presentation byte range.");
    const output = new Uint8Array(length);
    for (let offset = 0; offset < length; offset += MAX_RANGE_BYTES) {
      const first = start + offset;
      const last = Math.min(start + length, first + MAX_RANGE_BYTES) - 1;
      const response = await fetcher(path, {
        headers: { range: `bytes=${first}-${last}` },
        signal,
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (response.status !== 206 || bytes.length !== last - first + 1 ||
          response.headers.get("content-range") !== `bytes ${first}-${last}/${size}`) {
        throw new Error("SuiteDrive returned an invalid presentation byte range.");
      }
      output.set(bytes, offset);
    }
    return output;
  };
}
