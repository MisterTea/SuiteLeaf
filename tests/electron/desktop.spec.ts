import { test, expect, _electron as electron } from "@playwright/test";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { readNativeFile } from "../read-native-file";
import { createFile, parseFileBytes, serializeFile, serializeFileBytes } from "../../packages/core/src";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

test("opens a packed presentation with lazy image URLs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "suiteleaf-electron-packed-slides-"));
  const docs = join(dir, "SuiteLeaf");
  const deck = createFile("slide", "Packed presentation");
  if (deck.kind !== "slide") throw new Error("Expected a slide deck.");
  deck.content.slides[deck.content.slideOrder[0]].elements.push({
    id: "packed-image", type: "image", x: 40, y: 40, width: 100, height: 100,
    alt: "Packed asset",
    src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkyoAAAAASUVORK5CYII=",
  });
  await mkdir(docs);
  await writeFile(join(docs, "packed.slslides"), await serializeFileBytes(deck));
  const app = await electron.launch({
    executablePath: process.env.SUITELEAF_PACKAGED_EXECUTABLE,
    args: process.env.SUITELEAF_PACKAGED_EXECUTABLE
      ? []
      : [resolve("apps/desktop/out/main/index.js")],
    env: { ...process.env, SUITELEAF_TEST_DATA: dir },
  });
  try {
    const page = await app.firstWindow();
    const entry = page.getByRole("link", { name: "Packed presentation" });
    const openingEditor = app.waitForEvent("window");
    await entry.click();
    const editor = await openingEditor;
    await expect(editor.getByAltText("Packed asset").last()).toHaveAttribute("src", /^blob:/);
    await editor.getByRole("button", { name: "Back to files" }).click();
    await expect(page.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
    await expect(entry).toBeVisible();
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("leaves an unchanged native document without rewriting it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "suiteleaf-electron-unchanged-"));
  const docs = join(dir, "SuiteLeaf");
  const path = join(docs, "notes.sldoc");
  const original = serializeFile(createFile("doc", "Unchanged notes"));
  await mkdir(docs);
  await writeFile(path, original);
  const app = await electron.launch({
    executablePath: process.env.SUITELEAF_PACKAGED_EXECUTABLE,
    args: process.env.SUITELEAF_PACKAGED_EXECUTABLE
      ? []
      : [resolve("apps/desktop/out/main/index.js")],
    env: { ...process.env, SUITELEAF_TEST_DATA: dir },
  });
  try {
    const page = await app.firstWindow();
    const notes = page.getByRole("link", { name: "Unchanged notes" });
    const openingEditor = app.waitForEvent("window");
    await notes.click();
    const editor = await openingEditor;
    await expect(editor.getByRole("textbox", { name: "Document content" })).toBeVisible();
    await editor.getByRole("button", { name: "Back to files" }).click();
    const filesTab = page.getByRole("tab", { name: "Files" });
    await expect(filesTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Unchanged notes" })).toHaveCount(0);
    expect(await readFile(path, "utf8")).toBe(original);

    const reopeningEditor = app.waitForEvent("window");
    await notes.click();
    const reopened = await reopeningEditor;
    await expect(reopened.getByRole("tab", { name: "Unchanged notes" }))
      .toHaveAttribute("aria-selected", "true");
    await reopened.getByRole("textbox", { name: "Document content" }).fill("Keep this edit");
    await reopened.getByRole("button", { name: "Back to files" }).click();
    await expect(filesTab).toHaveAttribute("aria-selected", "true");
    expect(JSON.stringify((await readNativeFile(path)).content)).toContain("Keep this edit");
  } finally {
    await app.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.destroy();
    }).catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("switches document directories and finishes scanning after Back", async () => {
  const dir = await mkdtemp(join(tmpdir(), "suiteleaf-electron-switch-folder-"));
  const library = join(dir, "library");
  const previous = join(library, "SuiteLeaf");
  const next = join(dir, "New library");
  await mkdir(previous, { recursive: true });
  await mkdir(next);
  await writeFile(join(previous, "old.sldoc"), serializeFile(createFile("doc", "Old folder document")));
  await writeFile(join(next, "new.sldoc"), serializeFile(createFile("doc", "New folder document")));
  const app = await electron.launch({
    executablePath: process.env.SUITELEAF_PACKAGED_EXECUTABLE,
    args: process.env.SUITELEAF_PACKAGED_EXECUTABLE
      ? []
      : [resolve("apps/desktop/out/main/index.js")],
    env: { ...process.env, SUITELEAF_TEST_DATA: library },
  });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole("link", { name: "Old folder document" })).toBeVisible();
    await app.evaluate(({ dialog, ipcMain }, directory) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
      const modules = process.getBuiltinModule("node:module") as typeof import("node:module");
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const readdir = fs.readdir;
      let resume!: () => void;
      const paused = new Promise<void>((resolve) => { resume = resolve; });
      const intercepted = async (path: string, ...args: unknown[]) => {
        if (path === directory) await paused;
        return Reflect.apply(readdir, fs, [path, ...args]);
      };
      fs.readdir = intercepted as typeof readdir;
      modules.syncBuiltinESMExports();
      ipcMain.once("test:resume-documents-scan", () => {
        fs.readdir = readdir;
        modules.syncBuiltinESMExports();
        resume();
      });
    }, next);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Choose folder…" }).click();
    await expect(page.getByText(next, { exact: true })).toBeVisible();
    await expect(page.getByRole("progressbar")).toBeVisible();
    await page.getByRole("button", { name: "Back to files" }).click();
    await expect(page.getByRole("button", { name: "New", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Old folder document" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "New folder document" })).toHaveCount(0);
    await app.evaluate(({ ipcMain }) => { ipcMain.emit("test:resume-documents-scan"); });
    await expect(page.getByRole("link", { name: "New folder document" })).toBeVisible();
    expect(await readNativeFile(join(previous, "old.sldoc"))).toMatchObject({ title: "Old folder document" });
  } finally {
    await app.evaluate(({ BrowserWindow, ipcMain }) => {
      ipcMain.emit("test:resume-documents-scan");
      for (const window of BrowserWindow.getAllWindows()) window.destroy();
    }).catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("native Save As → autosave → external conflict → recovery → reopening", async () => {
  const dir = await mkdtemp(join(tmpdir(), "suiteleaf-electron-"));
  const path = join(dir, "notes.suiteleaf");
  let app = await electron.launch({
    executablePath: process.env.SUITELEAF_PACKAGED_EXECUTABLE,
    args: process.env.SUITELEAF_PACKAGED_EXECUTABLE
      ? []
      : [resolve("apps/desktop/out/main/index.js")],
    env: { ...process.env, SUITELEAF_TEST_DATA: join(dir, "library") },
  });
  try {
    await app.evaluate(({ dialog }) => {
      (dialog as any).showSaveDialog = async () => ({
        canceled: false,
        filePath: process.env.SUITELEAF_TEST_DATA!.replace(
          /library$/,
          "notes.suiteleaf",
        ),
      });
    });
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("button", { name: "New document" }).click();
    await page
      .getByRole("textbox", { name: "Document content" })
      .fill("Desktop draft");
    await page.getByRole("button", { name: "Save As", exact: true }).click();
    await expect(page.locator(".save-status")).toContainText("Saved to file");
    const first = (await parseFileBytes(await readFile(path))) as {
      content: { content: { content: { text: string }[] }[] };
    };
    expect(first.content.content[0].content[0].text).toBe("Desktop draft");
    await page
      .getByRole("textbox", { name: "Document content" })
      .fill("Autosaved edit");
    await expect(page.locator(".save-status")).toContainText("Saved to file");
    const second = (await parseFileBytes(await readFile(path))) as {
      content: { content: { content: { text: string }[] }[] };
    };
    expect(second.content.content[0].content[0].text).toBe("Autosaved edit");
    const external = await parseFileBytes(await readFile(path));
    external.title = "Outside change";
    await writeFile(path, await serializeFileBytes(external));
    await page
      .getByRole("textbox", { name: "Document content" })
      .fill("Recovery edit");
    await expect(page.getByRole("alert")).toContainText("outside");
    expect((await parseFileBytes(await readFile(path))).title).toBe(
      "Outside change",
    );
    expect(errors).toEqual([]);
    await app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) w.destroy();
    });
    await app.close();
    app = await electron.launch({
      executablePath: process.env.SUITELEAF_PACKAGED_EXECUTABLE,
      args: process.env.SUITELEAF_PACKAGED_EXECUTABLE
        ? []
        : [resolve("apps/desktop/out/main/index.js")],
      env: { ...process.env, SUITELEAF_TEST_DATA: join(dir, "library") },
    });
    const reopened = await app.firstWindow();
    const draft = reopened.getByRole("link", { name: "Untitled document", exact: true });
    await expect(draft).toHaveAccessibleDescription(/Recovery draft available/);
    const openingEditor = app.waitForEvent("window");
    await draft.click();
    const editor = await openingEditor;
    await expect(
      editor.getByRole("textbox", { name: "Document content" }),
    ).toContainText("Recovery edit");
    await expect(editor.locator(".save-status")).toContainText("Recovered draft");
    const security = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(),
    );
    expect(security?.nodeIntegration).toBe(false);
    expect(security?.contextIsolation).toBe(true);
    expect(security?.sandbox).toBe(true);
  } finally {
    await app
      .evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows()) w.destroy();
      })
      .catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("choosing Close in the unsaved prompt closes the window while saves keep failing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "suiteleaf-electron-close-"));
  const app = await electron.launch({
    executablePath: process.env.SUITELEAF_PACKAGED_EXECUTABLE,
    args: process.env.SUITELEAF_PACKAGED_EXECUTABLE
      ? []
      : [resolve("apps/desktop/out/main/index.js")],
    env: { ...process.env, SUITELEAF_TEST_DATA: join(dir, "library") },
  });
  try {
    const page = await app.firstWindow();
    // A listener stops Playwright from answering the page's beforeunload dialog itself.
    page.on("dialog", () => {});
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("button", { name: "New document" }).click();
    await page.evaluate(async () => {
      const bridge = (window as unknown as { suiteleaf: { setDirty(d: boolean): void; list(): Promise<unknown> } }).suiteleaf;
      bridge.setDirty(true);
      addEventListener("beforeunload", (event) => event.preventDefault());
      await bridge.list();
    });
    // Off macOS, closing the last window quits the app, so the prompts are counted from its output.
    let output = "";
    app.process().stdout?.on("data", (chunk) => (output += String(chunk)));
    const closed = page.waitForEvent("close");
    await app.evaluate(({ dialog, BrowserWindow }) => {
      (dialog as any).showMessageBoxSync = () => {
        console.log("suiteleaf-test: close prompt");
        return 1;
      };
      BrowserWindow.getAllWindows()[0].close();
    });
    await closed;
    await expect.poll(() => output.split("suiteleaf-test: close prompt").length - 1).toBe(1);
  } finally {
    await app
      .evaluate(({ BrowserWindow }) => {
        for (const w of BrowserWindow.getAllWindows()) w.destroy();
      })
      .catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("folders on the home screen are the documents folder's folders, both ways", async () => {
  const dir = await mkdtemp(join(tmpdir(), "suiteleaf-electron-folders-"));
  const docs = join(dir, "library", "SuiteLeaf");
  await mkdir(join(docs, "Garden"), { recursive: true });
  await writeFile(join(docs, "Plan.sldoc"), serializeFile({ ...createFile("doc"), title: "Plan" }));
  const there = (path: string) => stat(path).then(() => true, () => false);
  const app = await electron.launch({
    executablePath: process.env.SUITELEAF_PACKAGED_EXECUTABLE,
    args: process.env.SUITELEAF_PACKAGED_EXECUTABLE ? [] : [resolve("apps/desktop/out/main/index.js")],
    env: { ...process.env, SUITELEAF_TEST_DATA: join(dir, "library") },
  });
  try {
    const page = await app.firstWindow();
    const folderRow = (name: string) => page.locator(".folder-row").filter({ hasText: name });
    const fileLink = (name: string) => page.locator(".file-row:not(.folder-row) a").filter({ hasText: name });
    await expect(folderRow("Garden")).toBeVisible();
    await expect(fileLink("Plan")).toBeVisible();

    await page.getByRole("button", { name: "New folder" }).click();
    await page.getByRole("dialog", { name: "New folder" }).getByRole("textbox").fill("Recipes");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(folderRow("Recipes")).toBeVisible();
    expect(await there(join(docs, "Recipes"))).toBe(true);

    await page.getByRole("button", { name: "Move Plan to a folder" }).click();
    const move = page.getByRole("dialog", { name: "Move" });
    const garden = move.getByRole("button", { name: "Garden" });
    const recipes = move.getByRole("button", { name: "Recipes" });
    await page.emulateMedia({ colorScheme: "light" });
    await expect(garden).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(garden).toHaveCSS("background-color", "rgb(31, 33, 37)");
    await expect(garden).toHaveCSS("color", "rgb(232, 234, 237)");
    await garden.hover();
    await expect(garden).toHaveCSS("background-color", "rgb(45, 49, 55)");
    await garden.click();
    await recipes.hover();
    await expect(garden).toHaveAttribute("aria-pressed", "true");
    await expect(garden).toHaveCSS("background-color", "rgb(0, 74, 119)");
    await expect(garden).toHaveCSS("color", "rgb(194, 231, 255)");
    await move.getByRole("button", { name: "Move here" }).click();
    await expect(fileLink("Plan")).toHaveCount(0);
    expect(await there(join(docs, "Garden", "Plan.sldoc"))).toBe(true);
    expect(await there(join(docs, "Plan.sldoc"))).toBe(false);

    await folderRow("Garden").locator(".folder-open").click();
    await expect(page.getByRole("navigation", { name: "Folder path" })).toContainText("Garden");
    await expect(fileLink("Plan")).toBeVisible();
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("button", { name: /New document/ }).click();
    await expect(page.locator(".slides-editor, .doc-editor, [aria-label='Document content']").first()).toBeVisible();
    await expect.poll(async () => (await readdir(join(docs, "Garden"))).sort()).toEqual([
      "Plan.sldoc",
      "Untitled document.sldoc",
    ]);
    await page.getByRole("button", { name: "Back to files" }).click();

    await mkdir(join(docs, "Garden", "Seeds"));
    await writeFile(join(docs, "Garden", "Seeds", "List.slsheet"), serializeFile({ ...createFile("sheet"), title: "Seed list" }));
    await expect(folderRow("Seeds")).toBeVisible({ timeout: 20_000 });
    await folderRow("Seeds").locator(".folder-open").click();
    await expect(fileLink("Seed list")).toBeVisible();

    await rename(join(docs, "Garden"), join(docs, "Yard"));
    await expect(page.getByRole("navigation", { name: "Folder path" })).toHaveText("All files", { timeout: 20_000 });
    await expect(folderRow("Yard")).toBeVisible();
    await expect(folderRow("Garden")).toHaveCount(0);
    await folderRow("Yard").locator(".folder-open").click();
    await expect(fileLink("Plan")).toBeVisible();

    const top = page.getByRole("navigation", { name: "Folder path" }).getByRole("button", { name: "All files" });
    await page.locator(".file-row").filter({ hasText: "Plan" }).dragTo(top);
    await expect.poll(() => there(join(docs, "Plan.sldoc"))).toBe(true);
    expect(await there(join(docs, "Yard", "Plan.sldoc"))).toBe(false);
    await expect(fileLink("Plan")).toHaveCount(0);
  } finally {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {});
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
