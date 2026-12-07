import "fake-indexeddb/auto";
import { expect, it, vi } from "vitest";
import { blake3Hex, createFile, packSlidePackageZip, parseFileBytes, type SlideFile } from "@suiteleaf/core";
import { createAndroidBridge } from "../apps/web/src/android/android-bridge";
import type { SuiteLeafAndroidNativePlugin } from "../apps/web/src/android/native-plugin";

it("opens a linked presentation by range, saves its image pack once, and keeps a failed save as a draft", async () => {
  const file = createFile("slide", "Field notes") as SlideFile;
  const image = Buffer.alloc(512 * 1024, 91);
  const imageHash = blake3Hex(image);
  const slide = file.content.slides[file.content.slideOrder[0]];
  slide.elements.push({ id: "image", type: "image", x: 0, y: 0, width: 200, height: 100,
    src: `data:image/png;base64,${image.toString("base64")}` });
  const archive = await packSlidePackageZip(file);
  const uri = "content://provider/field-notes";
  const openSlideRead = vi.fn(async () => ({ source: "original", size: archive.length }));
  const readSlideRange = vi.fn(async ({ offset, length }: { offset: number; length: number }) => ({
    base64: Buffer.from(archive.subarray(offset, offset + length)).toString("base64"),
  }));
  const closeSlideRead = vi.fn(async () => {});
  const readDocumentUri = vi.fn(async () => { throw new Error("Provider offline"); });
  const writeDocumentUri = vi.fn(async (_request: { uri: string; base64: string }) => ({ ok: true }));
  const plugin = {
    openDocument: vi.fn(async () => ({ uri, writable: true })),
    openSlideRead, readSlideRange, closeSlideRead, readDocumentUri, writeDocumentUri,
  } as unknown as SuiteLeafAndroidNativePlugin;
  const bridge = createAndroidBridge(plugin, { dbName: `android-pack-${crypto.randomUUID()}` });

  const opened = (await bridge.open())!;
  const openedFile = opened.file as SlideFile;
  expect(openedFile.content.slides[slide.id].elements.at(-1)?.src).toBe(`slmedia://${imageHash}`);
  expect(readDocumentUri).not.toHaveBeenCalled();
  expect(readSlideRange.mock.calls.reduce((total, [range]) => total + range.length, 0)).toBeLessThan(archive.length / 4);

  const media = await bridge.readSlideMedia!(file.id, imageHash, opened.slideSource!);
  expect(media && blake3Hex(media.bytes)).toBe(imageHash);
  expect(readSlideRange.mock.calls.every(([range]) => range.length <= 1024 * 1024)).toBe(true);

  const edited = { ...opened, file: { ...openedFile, title: "Edited notes" } };
  const saved = await bridge.save(edited);
  expect(saved.recovery).toBe(false);
  expect(writeDocumentUri).toHaveBeenCalledTimes(1);
  const [write] = writeDocumentUri.mock.calls[0];
  expect(write.uri).toBe(uri);
  const savedFile = await parseFileBytes(Buffer.from(write.base64, "base64"), "slide");
  expect(savedFile).toMatchObject({ title: "Edited notes", content: file.content });
  expect(closeSlideRead).toHaveBeenCalledExactlyOnceWith({ source: "original" });
  const savedMedia = await bridge.readSlideMedia!(file.id, imageHash, saved.slideSource!);
  expect(savedMedia && blake3Hex(savedMedia.bytes)).toBe(imageHash);

  writeDocumentUri.mockRejectedValueOnce(new Error("Provider offline"));
  await expect(bridge.save({ ...saved, file: { ...saved.file, title: "Draft notes" } })).rejects.toThrow("Provider offline");
  await bridge.closeSlidePackage!(file.id, saved.slideSource!);
  const draft = (await bridge.openRecent!(file.id))!;
  expect(draft.file.title).toBe("Draft notes");
  expect(draft.recovery).toBe(true);
  expect(openSlideRead).toHaveBeenCalledTimes(1);
  expect(readDocumentUri).not.toHaveBeenCalled();
  await bridge.closeSlidePackage!(file.id, draft.slideSource!);
});
