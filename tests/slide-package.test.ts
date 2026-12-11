import { describe, expect, it } from "vitest";
import {
  assemblePresentation,
  blake3Hex,
  createFile,
  diffSlidePackage,
  isSlidePackageBytes,
  isSlmediaUri,
  packSlidePackageZip,
  parseFile,
  parseFileBytes,
  prepareSlidePackage,
  readZipCentralDirectory,
  readZipEntry,
  serializeFile,
  serializeFileBytes,
  splitPresentation,
  SLIDE_IMAGE_PACK_LIMIT,
  unpackSlidePackageZip,
  type SlideFile,
} from "@suiteleaf/core";

function makeDeckWithMedia(): SlideFile {
  const deck = createFile("slide", "Architecture Deck") as SlideFile;
  // ~6 KB deterministic PNG-like base64 payload (above 4096 threshold)
  const rawBytes = new Uint8Array(4800);
  for (let i = 0; i < rawBytes.length; i++) rawBytes[i] = (i * 31) & 0xff;
  const imgDataUri = `data:image/png;base64,${Buffer.from(rawBytes).toString("base64")}`;

  const s1Id = deck.content.slideOrder[0];
  deck.content.slides[s1Id].title = "Intro";
  deck.content.slides[s1Id].elements.push({
    id: "img-1",
    type: "image",
    x: 40,
    y: 40,
    width: 300,
    height: 200,
    src: imgDataUri,
  });

  const s2Id = "slide-2";
  deck.content.slideOrder.push(s2Id);
  deck.content.slides[s2Id] = {
    id: s2Id,
    title: "Details",
    layout: "title-body",
    elements: [
      {
        id: "txt-2",
        type: "text",
        x: 60,
        y: 60,
        width: 500,
        height: 80,
        content: "Sectioned slide content",
        fontSize: 28,
        bold: true,
      },
      {
        id: "img-2-dup",
        type: "image",
        x: 60,
        y: 160,
        width: 300,
        height: 200,
        // Identical image on slide 2 should deduplicate to the same BLAKE3 hash
        src: imgDataUri,
      },
    ],
    notes: "Speaker notes for slide 2",
  };

  deck.edits = [
    {
      id: "e1",
      at: deck.updatedAt,
      by: { id: "u1", name: "Alice" },
      op: { kind: "test" },
    },
  ];
  return deck;
}

describe("slslides v2 sectioned package", () => {
  it("splits a presentation into global, per-slide, deduplicated media, thumbnails, and history", () => {
    const deck = makeDeckWithMedia();
    const parts = splitPresentation(deck, { mediaThresholdBytes: 4096 });

    expect(parts.manifest.version).toBe(2);
    expect(parts.manifest.kind).toBe("slide");
    expect(parts.manifest.slideOrder).toEqual(deck.content.slideOrder);
    expect(parts.manifest.global.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(parts.manifest.history?.hash).toMatch(/^[a-f0-9]{64}$/);

    // Both slides reference the exact same externalized slmedia:// URI
    const [s1Id, s2Id] = deck.content.slideOrder;
    const s1Img = parts.slides[s1Id].elements.find((e) => e.id === "img-1")?.src;
    const s2Img = parts.slides[s2Id].elements.find((e) => e.id === "img-2-dup")?.src;
    expect(s1Img).toBeDefined();
    expect(isSlmediaUri(s1Img!)).toBe(true);
    expect(s1Img).toBe(s2Img);

    // Thumbnails are inlined directly in manifest.slides[id].thumbSvg (no separate thumbnail blobs)
    const s1Summary = parts.manifest.slides[s1Id];
    const s2Summary = parts.manifest.slides[s2Id];
    expect(s1Summary.thumbSvg).toContain("<svg");
    expect(s2Summary.thumbSvg).toContain("<svg");

    // Only 1 PNG entry in media (deduplicated across 2 slides)
    const pngEntries = Object.values(parts.manifest.media).filter(
      (m) => m.mime === "image/png",
    );
    expect(pngEntries).toHaveLength(1);
    expect(pngEntries[0].size).toBe(4800);
  });

  it("round-trips through ZIP pack/unpack and parseFileBytes/serializeFileBytes", async () => {
    const deck = makeDeckWithMedia();
    const zipBytes = await serializeFileBytes(deck);
    expect(isSlidePackageBytes(zipBytes)).toBe(true);

    const parsed = (await parseFileBytes(zipBytes, "slide")) as SlideFile;
    expect(parsed.kind).toBe("slide");
    expect(parsed.title).toBe(deck.title);
    expect(parsed.content.slideOrder).toEqual(deck.content.slideOrder);
    expect(parsed.content.slides["slide-2"].notes).toBe("Speaker notes for slide 2");
    expect(parsed.edits).toHaveLength(1);

    // Media is transparently rehydrated back to exact data: URI
    const origSrc = deck.content.slides["slide-2"].elements[1].src;
    const roundTrippedSrc = parsed.content.slides["slide-2"].elements[1].src;
    expect(roundTrippedSrc).toBe(origSrc);

    // Legacy v1 JSON bytes also still parse cleanly via parseFileBytes
    const v1Bytes = new TextEncoder().encode(serializeFile(deck));
    expect(isSlidePackageBytes(v1Bytes)).toBe(false);
    const parsedV1 = (await parseFileBytes(v1Bytes, "slide")) as SlideFile;
    expect(parsedV1.content.slideOrder).toEqual(deck.content.slideOrder);
  });

  it("supports O(1) random-access ZIP reading of manifest and global (with merged slides) without reading media blobs", async () => {
    const deck = makeDeckWithMedia();
    const zipBytes = await packSlidePackageZip(deck);

    let totalBytesRead = 0;
    const readRange = async (offset: number, length: number) => {
      totalBytesRead += length;
      return zipBytes.subarray(offset, offset + length);
    };

    const dir = await readZipCentralDirectory(zipBytes.byteLength, readRange);
    expect(dir.has("manifest.json")).toBe(true);
    expect(dir.has("global.json")).toBe(true);
    expect(dir.has("slides/slide-2.json")).toBe(false);

    const manifestRaw = await readZipEntry(dir.get("manifest.json")!, readRange);
    const manifest = JSON.parse(new TextDecoder().decode(manifestRaw));
    expect(manifest.version).toBe(3);
    expect(Object.keys(manifest.imagePacks)).toHaveLength(1);

    const globalRaw = await readZipEntry(dir.get("global.json")!, readRange);
    const global = JSON.parse(new TextDecoder().decode(globalRaw));
    expect(global.slides["slide-2"].id).toBe("slide-2");
    expect(global.slides["slide-2"].notes).toBe("Speaker notes for slide 2");
    expect(totalBytesRead).toBeGreaterThan(0);
  });

  it("computes minimal deltas when only one slide is edited (re-uploads global.json only, never media)", () => {
    const deck = makeDeckWithMedia();
    const v1Parts = splitPresentation(deck, { mediaThresholdBytes: 4096 });

    // Edit only slide-2's text; externalized media and history are untouched
    const edited = structuredClone(deck);
    edited.content.slides["slide-2"].elements[0].content = "Updated headline";
    const v2Parts = splitPresentation(edited, { mediaThresholdBytes: 4096 });

    const delta = diffSlidePackage(v1Parts.manifest, v2Parts);
    expect(delta.globalChanged).toBe(true);
    expect(delta.historyChanged).toBe(false);
    expect(delta.removedSlideIds).toEqual([]);

    // Only global.json should be in changedBlobs (slides merged into global.json, thumbnail in manifest.json)!
    expect(delta.changedBlobs.size).toBe(1);
    expect(delta.changedBlobs.has(v2Parts.manifest.global.hash)).toBe(true);
    expect(v2Parts.manifest.slides["slide-2"].thumbSvg).toContain("Updated headline");
    // The 4800-byte PNG is NOT re-uploaded
    const pngHash = Object.entries(v1Parts.manifest.media).find(
      ([, m]) => m.mime === "image/png",
    )![0];
    expect(delta.changedBlobs.has(pngHash)).toBe(false);
  });

  it("records the originating document in every pack and reuses packs after an edit and reopen", async () => {
    const deck = makeDeckWithMedia();
    const large = Buffer.alloc(SLIDE_IMAGE_PACK_LIMIT + 1, 73);
    deck.content.slides[deck.content.slideOrder[0]].elements.push({
      id: "large-picture", type: "image", x: 5, y: 5, width: 10, height: 10,
      src: `data:image/png;base64,${large.toString("base64")}`,
    });
    const parts = await prepareSlidePackage(deck);
    expect(parts.manifest.version).toBe(3);
    const sizes = Object.values(parts.manifest.imagePacks ?? {});
    expect(sizes).toHaveLength(2);
    expect(sizes.filter((bytes) => bytes > SLIDE_IMAGE_PACK_LIMIT)).toHaveLength(1);
    const oversized = Object.values(parts.manifest.media).find((entry) => entry.size === large.length)!;
    expect(Object.values(parts.manifest.media).filter((entry) => entry.pack === oversized.pack)).toEqual([oversized]);

    const bytes = await packSlidePackageZip(parts);
    const opened = await unpackSlidePackageZip(bytes);
    for (const [hash, size] of Object.entries(opened.manifest.imagePacks ?? {})) {
      const pack = opened.blobs.get(hash)!;
      expect(pack.byteLength).toBe(size);
      const readRange = async (offset: number, length: number) => pack.subarray(offset, offset + length);
      const dir = await readZipCentralDirectory(pack.byteLength, readRange);
      const provenance = await readZipEntry(dir.get("manifest.json")!, readRange);
      expect(JSON.parse(new TextDecoder().decode(provenance))).toEqual({
        format: "suiteleaf-image-pack",
        version: 1,
        documentId: deck.id,
      });
    }
    expect(assemblePresentation(opened).content).toEqual(deck.content);
    const lazy = assemblePresentation(opened, { hydrateMedia: false });
    const edit = await prepareSlidePackage({ ...lazy, title: "Edited" }, { previousManifest: opened.manifest });
    expect(edit.manifest.imagePacks).toEqual(opened.manifest.imagePacks);
    const changes = diffSlidePackage(opened.manifest, edit).changedBlobs;
    expect(Object.keys(opened.manifest.imagePacks ?? {}).some((hash) => changes.has(hash))).toBe(false);
  });

  it("counts the pack manifest toward the image pack size limit", async () => {
    const deck = makeDeckWithMedia();
    // With two 64-byte hash filenames and a 22-byte end record, these images
    // would exactly fill a pack without manifest.json.
    const secondImage = Buffer.alloc(SLIDE_IMAGE_PACK_LIMIT - 22 - 2 * (30 + 46 + 2 * 64) - 4800, 73);
    deck.content.slides[deck.content.slideOrder[0]].elements.push({
      id: "second-picture", type: "image", x: 5, y: 5, width: 10, height: 10,
      src: `data:image/png;base64,${secondImage.toString("base64")}`,
    });
    const parts = await prepareSlidePackage(deck);
    const sizes = Object.values(parts.manifest.imagePacks ?? {});
    expect(sizes).toHaveLength(2);
    expect(sizes.every((size) => size <= SLIDE_IMAGE_PACK_LIMIT)).toBe(true);
  });

  it("validates slmedia:// URIs in parseFile", async () => {
    const deck = makeDeckWithMedia();
    const parts = splitPresentation(deck, { mediaThresholdBytes: 4096 });
    const unhydrated = assemblePresentation(parts, { hydrateMedia: false });
    const parsed = parseFile(JSON.stringify(unhydrated), "slide") as SlideFile;
    expect(isSlmediaUri(parsed.content.slides["slide-2"].elements[1].src!)).toBe(true);

    // Unpack round-trip preserves hashes
    const zipBytes = await packSlidePackageZip(parts);
    const unpacked = await unpackSlidePackageZip(zipBytes);
    expect(unpacked.manifestHash).toBe(blake3Hex(unpacked.manifestBytes));
    expect(unpacked.manifest.global.hash).toBe(parts.manifest.global.hash);
  });

  it("keeps an unloaded video in the manifest when its bytes are not on this device", () => {
    const deck = createFile("slide", "Talk") as SlideFile;
    const hash = "ab".repeat(32);
    const id = deck.content.slideOrder[0];
    deck.content.slides[id].elements.push({
      id: "vid",
      type: "video",
      x: 0,
      y: 0,
      width: 320,
      height: 180,
      src: `slmedia://${hash}`,
    });
    const parts = splitPresentation(deck, {
      retainedMedia: {
        [hash]: { mime: "video/mp4", size: 50_000_000, ext: "mp4" },
      },
    });
    expect(parts.manifest.media[hash]).toMatchObject({
      mime: "video/mp4",
      size: 50_000_000,
    });
    expect(parts.blobs.has(hash)).toBe(false);
    const again = splitPresentation(deck);
    expect(again.manifest.media[hash]).toBeUndefined();
  });

  it("externalizes small videos into packs and deduplicates videos in history without inlining", async () => {
    const deck = createFile("slide", "Video Talk") as SlideFile;
    const slideId = deck.content.slideOrder[0];
    const smallVideoBytes = Buffer.alloc(64 * 1024, 0x2a);
    const largeVideoBytes = Buffer.alloc(SLIDE_IMAGE_PACK_LIMIT + 1024, 0x4b);
    const smallVideoUri = `data:video/mp4;base64,${smallVideoBytes.toString("base64")}`;
    const largeVideoUri = `data:video/mp4;base64,${largeVideoBytes.toString("base64")}`;

    deck.content.slides[slideId].elements.push(
      {
        id: "vid-small",
        type: "video",
        x: 0,
        y: 0,
        width: 320,
        height: 180,
        src: smallVideoUri,
      },
      {
        id: "vid-large",
        type: "video",
        x: 340,
        y: 0,
        width: 320,
        height: 180,
        src: largeVideoUri,
      },
    );
    deck.versions = [
      {
        id: "v1",
        timestamp: deck.updatedAt,
        summary: "Edited a slide",
        content: structuredClone(deck.content),
      },
    ];

    const parts = await prepareSlidePackage(deck);
    const globalText = new TextDecoder().decode(parts.globalBytes);
    const historyText = new TextDecoder().decode(parts.historyBytes!);

    // Neither global.json nor history.json should contain inline base64 videos
    expect(globalText).not.toContain("data:video/");
    expect(historyText).not.toContain("data:video/");

    const smallHash = blake3Hex(smallVideoBytes);
    const largeHash = blake3Hex(largeVideoBytes);
    // Small video is packed in imagePacks; large video stays a standalone media/ blob
    expect(parts.manifest.media[smallHash]?.pack).toBeTruthy();
    expect(parts.manifest.imagePacks?.[parts.manifest.media[smallHash].pack!]).toBeGreaterThan(0);
    expect(parts.manifest.media[largeHash]?.pack).toBeUndefined();

    // Round-trip through .slslides ZIP restores both videos and history identically
    const zipBytes = await packSlidePackageZip(parts);
    const unpacked = await unpackSlidePackageZip(zipBytes);
    const assembled = assemblePresentation(unpacked);
    const byId = (els: SlideFile["content"]["slides"][string]["elements"], id: string) =>
      els.find((el) => el.id === id)?.src;
    expect(byId(assembled.content.slides[slideId].elements, "vid-small")).toBe(smallVideoUri);
    expect(byId(assembled.content.slides[slideId].elements, "vid-large")).toBe(largeVideoUri);
    const historySlide = (assembled.versions?.[0] as { content: SlideFile["content"] }).content.slides[slideId];
    expect(byId(historySlide.elements, "vid-small")).toBe(smallVideoUri);
    expect(byId(historySlide.elements, "vid-large")).toBe(largeVideoUri);
  });

  it("externalizes and deduplicates nativeDrawing OLE payloads into packs and rehydrates raw base64", async () => {
    const deck = createFile("slide", "OLE Talk") as SlideFile;
    const slideId = deck.content.slideOrder[0];
    const oleBytes = Buffer.alloc(32 * 1024, 0x5c);
    const oleB64 = oleBytes.toString("base64");
    const oleHash = blake3Hex(oleBytes);

    for (const id of ["ole-1", "ole-2", "ole-3"]) {
      deck.content.slides[slideId].elements.push({
        id,
        type: "image",
        x: 10,
        y: 10,
        width: 100,
        height: 100,
        src: `data:image/png;base64,${Buffer.from([1, 2, 3, 4]).toString("base64")}`,
        nativeDrawing: {
          xml: "<p:graphicFrame/>",
          relationships: [
            {
              id: "rId1",
              type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject",
              target: "ppt/embeddings/oleObject1.bin",
            },
          ],
          parts: [
            {
              path: "ppt/embeddings/oleObject1.bin",
              base64: oleB64,
              contentType: "application/vnd.openxmlformats-officedocument.oleObject",
            },
          ],
        },
      });
    }

    const parts = await prepareSlidePackage(deck);
    const globalText = new TextDecoder().decode(parts.globalBytes);
    expect(globalText).not.toContain(oleB64);
    expect(parts.manifest.media[oleHash]).toMatchObject({
      mime: "application/vnd.openxmlformats-officedocument.oleobject",
      size: oleBytes.byteLength,
    });
    expect(parts.manifest.media[oleHash]?.pack).toBeUndefined();

    const zipBytes = await packSlidePackageZip(parts);
    const unpacked = await unpackSlidePackageZip(zipBytes);
    const assembled = assemblePresentation(unpacked);
    for (const id of ["ole-1", "ole-2", "ole-3"]) {
      const el = assembled.content.slides[slideId].elements.find((e) => e.id === id);
      expect(el?.nativeDrawing?.parts[0]?.base64).toBe(oleB64);
    }
  });
});
