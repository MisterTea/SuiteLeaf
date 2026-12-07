import { expect, test } from "@playwright/test";
import { createFile, serializeFile, serializeFileBytes, type SlideFile } from "../../packages/core/src";

interface PickerWindow extends Window {
  picker: {
    select?: (result: { uri: string; writable: boolean }) => void;
    reads: {
      requestId: string;
      resolve: (file: { uri: string; name: string; base64: string }) => void;
      reject: (error: Error) => void;
    }[];
    cancellations: string[];
  };
}

test("Android shows and cancels file-open progress before entering the editor", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.addInitScript(() => {
    const state: PickerWindow["picker"] = { reads: [], cancellations: [] };
    Object.assign(window, {
      picker: state,
      androidBridge: {},
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        Plugins: {
          SuiteLeafAndroid: {
            addListener: async () => ({ remove: async () => {} }),
            openDocument: () => new Promise((resolve) => { state.select = resolve; }),
            readDocumentUri: ({ requestId }: { requestId: string }) =>
              new Promise((resolve, reject) => state.reads.push({ requestId, resolve, reject })),
            cancelDocumentRead: async ({ requestId }: { requestId: string }) => {
              state.cancellations.push(requestId);
            },
          },
        },
      },
    });
  });
  const uri = "content://drive.test/documents/trip";
  const file = {
    uri,
    name: "trip.sldoc",
    base64: Buffer.from(serializeFile(createFile("doc", "Trip Plan"))).toString("base64"),
  };
  await page.goto("/#/");
  const open = page.getByRole("button", { name: /^Open a file/ });
  const dialog = page.getByRole("dialog", { name: "Opening file" });
  const select = () => page.evaluate((uri) => {
    (window as PickerWindow).picker.select!({ uri, writable: true });
  }, uri);
  const finish = (index: number) => page.evaluate(({ index, file }) => {
    (window as PickerWindow).picker.reads[index].resolve(file);
  }, { index, file });

  await open.click();
  await expect(dialog).toHaveCount(0);
  await select();
  await expect(dialog.getByRole("progressbar")).toBeVisible();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => {
    const { reads, cancellations } = (window as PickerWindow).picker;
    return !!reads[0].requestId && cancellations[0] === reads[0].requestId;
  })).toBe(true);
  await finish(0);
  await expect(page).toHaveURL(/#\/?$/);

  await open.click();
  await select();
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    (window as PickerWindow).picker.reads[1].reject(new Error("Could not read file: provider offline"));
  });
  await expect(page.getByRole("alert")).toHaveText("Could not read file: provider offline");
  await expect(dialog).toHaveCount(0);

  await open.click();
  await select();
  await expect(dialog).toBeVisible();
  await finish(2);
  await expect(page.getByRole("textbox", { name: "Document content" })).toBeVisible();
  expect(await page.evaluate(() => (window as PickerWindow).picker.reads.length)).toBe(3);
});

test("Android opens a packed presentation with lazy images and closes it without writing", async ({ page }) => {
  const deck = createFile("slide", "Android deck") as SlideFile;
  deck.content.slides[deck.content.slideOrder[0]].elements.push({
    id: "photo", type: "image", x: 130, y: 100, width: 200, height: 150, alt: "Packed asset",
    src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkyoAAAAASUVORK5CYII=",
  });
  const archive = Buffer.from(await serializeFileBytes(deck)).toString("base64");
  await page.addInitScript((archive) => {
    const bytes = atob(archive);
    const calls = { opens: 0, reads: 0, eager: 0, saves: 0, closes: 0 };
    Object.assign(window, {
      slideCalls: calls,
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        Plugins: {
          SuiteLeafAndroid: {
            addListener: async () => ({ remove: async () => {} }),
            openDocument: async () => ({ uri: "content://provider/android-deck", writable: true }),
            openSlideRead: async () => {
              calls.opens++;
              return { source: "deck", size: bytes.length };
            },
            readSlideRange: async ({ offset, length }: { offset: number; length: number }) => {
              calls.reads++;
              return { base64: btoa(bytes.slice(offset, offset + length)) };
            },
            readDocumentUri: async () => { calls.eager++; throw new Error("Unexpected full read"); },
            writeDocumentUri: async () => { calls.saves++; return { ok: true }; },
            closeSlideRead: async () => { calls.closes++; },
          },
        },
      },
    });
  }, archive);
  const calls = () => page.evaluate(() => (window as unknown as { slideCalls: Record<string, number> }).slideCalls);
  await page.goto("/#/");
  await page.getByRole("button", { name: /^Open a file/ }).click();
  await expect(page.getByLabel("File title")).toHaveValue("Android deck");
  await expect(page.getByAltText("Packed asset").last()).toHaveAttribute("src", /^blob:/);
  expect(await calls()).toMatchObject({ opens: 1, eager: 0, saves: 0 });
  await page.getByRole("button", { name: "Back to files" }).click();
  await expect(page.getByRole("button", { name: /^Open a file/ })).toBeVisible();
  await expect.poll(calls).toMatchObject({ closes: 1, saves: 0 });
});
