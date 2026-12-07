import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createFile,
  collectSlmediaHashes,
  isSlidePackageBytes,
  isSuitePackageBytes,
  serializeFile,
  serializeFileBytes,
  type DocFile,
  type SheetFile,
  type SlideFile,
} from "@suiteleaf/core";
import { FileStore } from "../apps/desktop/src/store";
import { DesktopSlidePackageReader } from "../apps/desktop/src/slide-package-reader";

describe("desktop FileStore v2 slslides auto-upgrade & random-access reader", () => {
  it("keeps packed images available to lazy editors and recoverable after an external replacement", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sl-packed-desktop-"));
    const store = new FileStore(join(dir, "library"));
    try {
      await store.init();
      const deck = createFile("slide", "Packed") as SlideFile;
      const src = "data:image/png;base64,AQID";
      deck.content.slides[deck.content.slideOrder[0]].elements.push({
        id: "image", type: "image", x: 0, y: 0, width: 10, height: 10, src,
      });
      const path = join(dir, "Packed.slslides");
      await writeFile(path, await serializeFileBytes(deck));
      await store.openPath(path);
      const record = await store.openSlidePackage(deck.id);
      expect(record).toBeDefined();
      const [hash] = collectSlmediaHashes(record!.file);
      expect(Array.from((await store.readSlideMedia(deck.id, hash))!.bytes)).toEqual([1, 2, 3]);
      const first = await store.save({ ...record!, file: { ...record!.file, title: "Edited" } });
      expect((await store.get(deck.id))?.file.title).toBe("Edited");
      const outside = join(dir, "outside");
      await writeFile(outside, await serializeFileBytes({ ...deck, title: "Outside" }));
      await rename(outside, path);
      await expect(store.save({ ...first, file: { ...first.file, title: "Recovered" } })).rejects.toThrow("changed outside");
      const recovered = await store.get(deck.id);
      expect(recovered?.file.title).toBe("Recovered");
      expect(JSON.stringify(recovered?.file.content)).toContain(src);
      await store.closeSlidePackage(deck.id);
    } finally {
      store.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("opens legacy v1 .slslides, upgrades to v2 ZIP on save, and reads single slides in O(1)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sl-v2-desktop-"));
    try {
      const store = new FileStore(join(dir, "lib"));
      await store.init();

      const deck = createFile("slide", "Quarterly") as SlideFile;
      const s1 = deck.content.slideOrder[0];
      deck.content.slides[s1].title = "Opening";
      deck.content.slideOrder.push("s2");
      deck.content.slides["s2"] = {
        id: "s2",
        title: "Deep Dive",
        elements: [
          {
            id: "t2",
            type: "text",
            x: 50,
            y: 50,
            width: 300,
            height: 60,
            content: "Hello v2",
          },
        ],
      };

      // Write legacy v1 JSON .slslides to disk
      const diskPath = join(dir, "Quarterly.slslides");
      await writeFile(diskPath, serializeFile(deck), "utf8");
      expect(isSlidePackageBytes(await readFile(diskPath))).toBe(false);

      // Open via FileStore -> succeeds seamlessly
      const opened = await store.openPath(diskPath);
      expect(opened.file.kind).toBe("slide");
      expect((opened.file as SlideFile).content.slideOrder).toEqual([s1, "s2"]);

      // Save edit -> automatically upgrades file on disk to v2 ZIP!
      const edited = structuredClone(opened.file) as SlideFile;
      edited.content.slides["s2"].elements[0].content = "Updated on desktop";
      await store.save({ ...opened, file: edited });

      const savedBytes = await readFile(diskPath);
      expect(isSlidePackageBytes(savedBytes)).toBe(true);

      // Reopen via FileStore -> reads v2 ZIP cleanly
      const reloaded = await store.reload(edited.id);
      expect(
        (reloaded?.file as SlideFile).content.slides["s2"].elements[0].content,
      ).toBe("Updated on desktop");

      // Random-access reader loads manifest + global.json (with merged slides) without reading media blobs
      const reader = new DesktopSlidePackageReader(diskPath);
      const boot = await reader.bootstrap(s1);
      expect(boot.manifest.version).toBe(2);
      expect(Object.keys(boot.slides)).toEqual([s1, "s2"]);
      expect(boot.manifest.slides["s2"].thumbSvg).toContain("<svg");

      const s2 = await reader.readSlide("s2");
      expect(s2?.elements[0].content).toBe("Updated on desktop");

      // Also verify legacy v1 .sldoc and .slsheet auto-upgrade to v2 ZIP on save
      const doc = createFile("doc", "Notes") as DocFile;
      const docPath = join(dir, "Notes.sldoc");
      await writeFile(docPath, serializeFile(doc), "utf8");
      const openedDoc = await store.openPath(docPath);
      await store.save(openedDoc);
      expect(isSuitePackageBytes(await readFile(docPath))).toBe(true);
      expect((await store.reload(doc.id))?.file.kind).toBe("doc");

      const sheet = createFile("sheet", "Metrics") as SheetFile;
      const sheetPath = join(dir, "Metrics.slsheet");
      await writeFile(sheetPath, serializeFile(sheet), "utf8");
      const openedSheet = await store.openPath(sheetPath);
      await store.save(openedSheet);
      expect(isSuitePackageBytes(await readFile(sheetPath))).toBe(true);
      expect((await store.reload(sheet.id))?.file.kind).toBe("sheet");

      store.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
