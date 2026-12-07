import {
  assemblePresentation,
  slideGlobalSchema,
  slideHistorySchema,
  slidePackageManifestSchema,
  type Slide,
  type SlideFile,
  type SlidePackageManifest,
} from "@suiteleaf/core";
import { slideBlobRangeReader } from "../slide-blob-source";

export type ApiFetch = (path: string, init?: RequestInit) => Promise<Response>;

export interface OpenedSectionedSlide {
  file: SlideFile;
  manifest: SlidePackageManifest;
  versionId?: string;
}
type SlideBootstrap = { manifest: SlidePackageManifest; versionId?: string; global?: unknown };

const OLD_PER_SLIDE =
  "This presentation still uses the removed per-slide format. Re-save it as one global.json deck before opening it here.";

/** Read the deck's manifest, or return null for a file outside sectioned storage. */
export async function readSlideBootstrap(
  itemId: string,
  apiFetch: ApiFetch,
  signal?: AbortSignal,
  versionId?: string,
): Promise<SlideBootstrap | null> {
  let boot: {
    sectioned?: boolean;
    versionId?: string | null;
    manifest?: unknown;
    global?: unknown;
  };
  try {
    const res = await apiFetch(
      `/api/drive/items/${encodeURIComponent(itemId)}/sections/bootstrap?manifestOnly=true${versionId ? `&version=${encodeURIComponent(versionId)}` : ""}`,
      signal ? { signal } : {},
    );
    boot = (await res.json()) as typeof boot;
  } catch (err) {
    if (signal?.aborted) throw err;
    const status =
      err && typeof err === "object" && "status" in err && typeof err.status === "number"
        ? err.status
        : undefined;
    if (status === 404 || status === 405) return null;
    throw err;
  }
  if (!boot?.sectioned || !boot.manifest) return null;
  return { manifest: slidePackageManifestSchema.parse(boot.manifest), versionId: boot.versionId ?? undefined, global: boot.global };
}

/** Open the deck sections without reading image pack data. */
export async function openSectionedSlideFile(
  itemId: string,
  apiFetch: ApiFetch,
  signal?: AbortSignal,
): Promise<OpenedSectionedSlide | null> {
  const boot = await readSlideBootstrap(itemId, apiFetch, signal);
  if (!boot) return null;
  const { manifest, versionId: version } = boot;
  const readSection = async (ref: { hash: string; size: number }) => {
    const read = slideBlobRangeReader(apiFetch, itemId, version, ref.hash, ref.size, signal);
    return JSON.parse(new TextDecoder().decode(await read(0, ref.size)));
  };
  const fonts = new Map<string, Uint8Array>();
  const readFonts = !boot.global && Promise.all(Object.entries(manifest.fonts ?? {}).map(async ([hash, font]) => {
    const read = slideBlobRangeReader(apiFetch, itemId, version, hash, font.size, signal);
    fonts.set(hash, await read(0, font.size));
  }));
  const [globalJson, historyJson] = await Promise.all([
    boot.global ?? readSection(manifest.global),
    manifest.history && !boot.global ? readSection(manifest.history) : undefined,
    readFonts,
  ]);
  const global = slideGlobalSchema.parse(globalJson);
  const history = historyJson === undefined ? undefined : slideHistorySchema.parse(historyJson);
  const slides: Record<string, Slide> = {};
  if (global.slides) {
    for (const [id, slide] of Object.entries(global.slides)) {
      slides[id] = slide;
    }
  }
  const missing = manifest.slideOrder.filter((id) => !slides[id]);
  if (missing.length > 0) throw new Error(OLD_PER_SLIDE);

  const file = assemblePresentation(
    { manifest, global, slides, history, blobs: fonts },
    { hydrateMedia: false },
  );
  return {
    file,
    manifest,
    versionId: boot.versionId ?? undefined,
  };
}
