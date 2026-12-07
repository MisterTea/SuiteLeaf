// Run with: node --import tsx scripts/slide-image-pack-benchmark.mts [deck-path]
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  assemblePresentation,
  diffSlidePackage,
  packSlidePackageZip,
  parseFileBytes,
  prepareSlidePackage,
  splitPresentation,
} from "../packages/core/src/index";
import { DesktopSlidePackageReader } from "../apps/desktop/src/slide-package-reader";

const fixture = process.argv[2] ?? new URL("../tests/fixtures/lec-03-informed-search.slslides", import.meta.url);
const input = await readFile(fixture);
const hash = createHash("sha256").update(input).digest("hex");
const file = await parseFileBytes(input, "slide");
assert(file.kind === "slide");
const temp = await mkdtemp(join(tmpdir(), "suiteleaf-slide-packs-"));
const path = join(temp, "packed.slslides");

async function timing(measure: () => Promise<unknown>) {
  await measure();
  const elapsed: number[] = [];
  for (let run = 0; run < 5; run++) {
    const start = performance.now();
    await measure();
    elapsed.push(performance.now() - start);
  }
  return Math.round(elapsed.sort((a, b) => a - b)[2] * 10) / 10;
}

try {
  const parts = await prepareSlidePackage(file);
  const packed = await packSlidePackageZip(parts);
  const roundTrip = await parseFileBytes(packed, "slide");
  assert.deepEqual(roundTrip.content, file.content);
  assert.deepEqual(roundTrip.versions, file.versions);
  await writeFile(path, packed);

  const edited = structuredClone(assemblePresentation(parts, { hydrateMedia: false }));
  const text = Object.values(edited.content.slides).flatMap((slide) => slide.elements)
    .find((element) => element.type === "text" && element.content);
  if (text) text.content += " (benchmark edit)";
  else edited.content.slides[edited.content.slideOrder[0]].notes = "Benchmark edit";
  const preparedEdit = await prepareSlidePackage(edited, { previousManifest: parts.manifest });
  const delta = diffSlidePackage(parts.manifest, preparedEdit);
  const packSizes = Object.values(parts.manifest.imagePacks ?? {});
  const initial = diffSlidePackage(null, parts);
  const firstImage = Object.keys(parts.manifest.media)[0];
  assert(firstImage);

  console.log(JSON.stringify({
    fixtureSha256: hash,
    slides: file.content.slideOrder.length,
    images: Object.keys(parts.manifest.media).length,
    packSizes,
    inputBytes: input.byteLength,
    packedBytes: packed.byteLength,
    medianMilliseconds: {
      eagerOpen: await timing(() => parseFileBytes(input, "slide")),
      packedOpenAndFirstImage: await timing(async () => {
        const reader = new DesktopSlidePackageReader(path);
        const sections = await reader.bootstrap();
        const history = await reader.readHistory();
        assemblePresentation({ ...sections, ...(history ? { history } : {}) }, { hydrateMedia: false });
        assert(await reader.readMedia(firstImage));
      }),
      legacyPackage: await timing(() => packSlidePackageZip(splitPresentation(file))),
      packedPackage: await timing(() => packSlidePackageZip(file)),
      repeatPackedSave: await timing(async () => {
        const save = await prepareSlidePackage(edited, { previousManifest: parts.manifest });
        await packSlidePackageZip(save, { readPack: async (hash) => parts.blobs.get(hash) });
      }),
    },
    suiteDriveUploadPlan: {
      initialObjects: initial.changedBlobs.size,
      initialBytes: initial.manifestBytes.length + [...initial.changedBlobs.values()].reduce((n, blob) => n + blob.length, 0),
      textEditObjects: delta.changedBlobs.size,
      textEditBytes: delta.manifestBytes.length + [...delta.changedBlobs.values()].reduce((n, blob) => n + blob.length, 0),
      textEditImagePacks: [...delta.changedBlobs.keys()].filter((hash) => preparedEdit.manifest.imagePacks?.[hash]).length,
    },
  }, null, 2));
} finally {
  await rm(temp, { recursive: true, force: true });
}
