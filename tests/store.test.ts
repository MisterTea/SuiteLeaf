import JSZip from "jszip";
import { folderSelectionArchive } from "../apps/desktop/src/folder-selection";
import { it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, readFile, readdir, rename, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStore, atomicWrite } from "../apps/desktop/src/store";
import { createFile, parseFileBytes, serializeFile } from "../packages/core/src";
let dir: string, store: FileStore;
const stores: FileStore[] = [];
function trackedStore(path: string) {
  const instance = new FileStore(path);
  stores.push(instance);
  return instance;
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "suiteleaf-"));
  store = trackedStore(join(dir, "data"));
  await store.init();
});
afterEach(async () => {
  for (const instance of stores.splice(0)) instance.close();
  await rm(dir, { recursive: true, force: true });
});
it("keeps an on-disk document body out of the catalog", async () => {
  const file = createFile("doc", "Catalog");
  const path = join(dir, "catalog.sldoc");
  await store.saveAs({ file }, path);
  const listed = (await store.list()).find((record) => record.file.id === file.id);
  expect(listed?.file.title).toBe("Catalog");
  expect(listed?.file.content).toBeUndefined();
  expect((await store.get(file.id))?.file.content).toEqual(file.content);
  const draft = createFile("doc", "Draft");
  await store.save({ file: draft });
  expect(
    (await store.list()).find((record) => record.file.id === draft.id)?.file.content,
  ).toBeUndefined();
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  expect(
    (await reopened.list()).find((record) => record.file.id === file.id)?.file.content,
  ).toBeUndefined();
  expect((await reopened.get(file.id))?.file.content).toEqual(file.content);
  expect((await parseFileBytes(await readFile(path))).content).toEqual(file.content);
});
it("trashes and restores a batch using only the catalog", async () => {
  const saved = createFile("doc", "Saved");
  const draft = createFile("doc", "Draft");
  const path = join(dir, "saved.sldoc");
  await store.saveAs({ file: saved, starred: true }, path);
  await store.save({ file: draft });
  // Leave the catalog entry in place while making its document inaccessible.
  const movedPath = join(dir, "unavailable.sldoc");
  await rename(path, movedPath);

  const ids = [saved.id, draft.id];
  expect(await store.setTrashed([...ids, saved.id, "missing"], true)).toEqual(ids);
  expect(await store.setTrashed(ids, true)).toEqual([]);
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  const trashed = await reopened.list();
  expect(trashed.map((record) => Boolean(record.trashedAt))).toEqual([true, true]);
  expect(trashed.find((record) => record.file.id === saved.id)?.starred).toBe(true);
  expect(await reopened.setTrashed(ids, false)).toEqual(ids);
  expect((await reopened.list()).every((record) => !record.trashedAt)).toBe(true);
  expect(await parseFileBytes(await readFile(movedPath))).toEqual(saved);
});

it("autosaves regular files and reopens from a new store", async () => {
  const f = createFile("doc");
  const path = join(dir, "document.suiteleaf");
  let r = await store.saveAs({ file: f }, path);
  r.file.title = "Edited";
  r = await store.save(r);
  expect((await parseFileBytes(await readFile(path))).title).toBe("Edited");
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  expect((await reopened.get(f.id))?.file.title).toBe("Edited");
  expect(r.recovery).toBe(false);
});
it("remembers which local edits were uploaded to SuiteDrive", async () => {
  const file = createFile("doc");
  const drive = {
    nodeUrl: "http://127.0.0.1:8787",
    itemId: "item",
    versionId: "v1",
    syncedAt: file.updatedAt,
    name: "Untitled document.sldoc",
  };
  await store.save({ file, drive });
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  expect((await reopened.get(file.id))?.drive).toEqual(drive);
});
it.each(["doc", "sheet", "slide"] as const)("preserves external changes and retains the conflicting %s edit as a recovery draft", async (kind) => {
  const f = createFile(kind),
    path = join(dir, "document.suiteleaf");
  const r = await store.saveAs({ file: f }, path);
  const external = { ...f, title: "External edit" };
  await writeFile(path, serializeFile(external));
  r.file.title = "My edit";
  await expect(store.save(r)).rejects.toThrow("outside");
  expect(JSON.parse(await readFile(path, "utf8")).title).toBe("External edit");
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  expect((await reopened.get(f.id))?.file.title).toBe("My edit");
  expect((await reopened.get(f.id))?.recovery).toBe(true);
  expect((await reopened.reload(f.id))?.file.title).toBe("External edit");
});
it.each(["doc", "sheet", "slide"] as const)("serializes concurrent saves and recovers an untitled %s draft", async (kind) => {
  const f = createFile(kind);
  await Promise.all(
    ["One", "Two", "Three"].map((title) =>
      store.save({ file: { ...f, title } }),
    ),
  );
  expect((await store.get(f.id))?.file.title).toBe("Three");
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  expect((await reopened.get(f.id))?.recovery).toBe(true);
  expect((await reopened.get(f.id))?.file.title).toBe("Three");
  expect((await reopened.get(f.id))?.file.content).toEqual(f.content);
});
it("ignores renderer-provided file paths and never deletes original files", async () => {
  const path = join(dir, "original.suiteleaf"),
    f = createFile("doc");
  await writeFile(path, serializeFile(f));
  await store.save({ file: { ...f, title: "Attempt" }, path });
  expect(JSON.parse(await readFile(path, "utf8")).title).toBe(f.title);
  await store.saveAs({ file: f }, path);
  await store.remove(f.id);
  expect(await readFile(path, "utf8")).toBeTruthy();
});

it("lists records and opens paths through openPath", async () => {
  const f = createFile("sheet", "Open Path Sheet");
  const filePath = join(dir, "opened.suiteleaf");
  await writeFile(filePath, serializeFile(f));

  const rec = await store.openPath(filePath);
  expect(rec.file.title).toBe("Open Path Sheet");
  expect(rec.path).toBe(filePath);
  expect(rec.recovery).toBe(false);

  // Re-opening with existing non-recovery record
  const rec2 = await store.openPath(filePath);
  expect(rec2.file.id).toBe(f.id);

  const list = await store.list();
  expect(list.some((r) => r.file.id === f.id)).toBe(true);
});

it("opening a file never replaces a different version already in the library", async () => {
  const f = createFile("doc", "Trip list");
  const path = join(dir, "Trip list.sldoc");
  await store.saveAs({ file: f }, path);
  await store.remove(f.id);
  await store.save({ file: { ...f, title: "Trip list, edited" } });

  const opened = await store.openPath(path);
  expect(opened.file.title).toBe("Trip list");
  expect((await store.get(f.id))?.file.title).toBe("Trip list, edited");
  expect((await store.get(f.id))?.path).toBeUndefined();

  await store.save({ file: f });
  expect((await store.openPath(path)).path).toBe(path);
  expect((await store.get(f.id))?.path).toBe(path);
});

it("throws when a saved file on disk is deleted or inaccessible", async () => {
  const f = createFile("doc", "Missing Disk File");
  const filePath = join(dir, "missing.suiteleaf");
  const r = await store.saveAs({ file: f }, filePath);

  await rm(filePath);
  r.file.title = "Updated Missing";
  await expect(store.save(r)).rejects.toThrow(
    "The saved file is missing or inaccessible",
  );
});

it("keeps a star and Trash across a restart and never deletes the file on disk", async () => {
  const f = createFile("doc", "Birthdays");
  const path = join(dir, "birthdays.suiteleaf");
  const saved = await store.saveAs({ file: f }, path);
  const disk = await readFile(path, "utf8");
  const trashedAt = "2026-03-01T12:00:00.000Z";
  await store.save({ ...saved, starred: true, trashedAt });
  expect(await readFile(path, "utf8")).toBe(disk);
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  const again = (await reopened.get(f.id))!;
  expect(again.starred).toBe(true);
  expect(again.trashedAt).toBe(trashedAt);
  expect(serializeFile(again.file)).toBe(serializeFile(saved.file));
  await reopened.remove(f.id);
  expect(await readFile(path, "utf8")).toBe(disk);
});

it("imports SuiteLeaf files from a documents folder into the library", async () => {
  const docs = join(dir, "Suiteleaf");
  await mkdir(join(docs, "nested"), { recursive: true });
  const notes = createFile("doc", "Notes");
  const budget = createFile("sheet", "Budget");
  const deck = createFile("slide", "Deck");
  const buried = createFile("doc", "Buried");
  await writeFile(join(docs, "notes.sldoc"), serializeFile(notes));
  await writeFile(join(docs, "budget.slsheet"), serializeFile(budget));
  await writeFile(join(docs, "deck.suiteleaf"), serializeFile(deck));
  await writeFile(join(docs, "notes.txt"), "not a suiteleaf file");
  await writeFile(join(docs, "broken.sldoc"), "{");
  await writeFile(join(docs, "nested", "buried.sldoc"), serializeFile(buried));

  await store.importFolder(docs);
  expect((await store.list()).map((r) => r.file.title).sort()).toEqual([
    "Budget",
    "Deck",
    "Notes",
  ]);
  await store.importFolder(docs);
  expect(await store.list()).toHaveLength(3);

  const notesRecord = (await store.get(notes.id))!;
  await store.save({ ...notesRecord, trashedAt: "2026-03-01T12:00:00.000Z" });
  await store.importFolder(docs);
  expect((await store.get(notes.id))?.trashedAt).toBe(
    "2026-03-01T12:00:00.000Z",
  );

  await store.remove(budget.id);
  await store.importFolder(docs);
  expect(await store.get(budget.id)).toBeUndefined();

  await writeFile(
    join(docs, "budget.slsheet"),
    serializeFile({ ...budget, title: "Budget revised" }),
  );
  await store.importFolder(docs);
  expect((await store.get(budget.id))?.file.title).toBe("Budget revised");
});

it("creates a documents folder that does not exist yet", async () => {
  const docs = join(dir, "Documents", "Suiteleaf");
  await store.importFolder(docs);
  expect(await readdir(docs)).toEqual([]);
});

it("writes PDF-style binary bytes without text encoding corruption", async () => {
  const path = join(dir, "document.pdf");
  const bytes = Uint8Array.from([
    37, 80, 68, 70, 45, 49, 46, 55, 10, 0, 255, 128,
  ]);
  await atomicWrite(path, bytes);
  expect(await readFile(path)).toEqual(Buffer.from(bytes));
});

it("reconciles nested documents, edits, renames and deletions while retaining library marks", async () => {
  const docs = join(dir, "docs"),
    nested = join(docs, "nested");
  await mkdir(nested, { recursive: true });
  const file = createFile("doc", "Cloud document");
  const path = join(nested, "cloud.sldoc");
  await writeFile(path, serializeFile(file));
  expect(await store.syncFolder(docs)).toBe(true);
  const record = (await store.get(file.id))!;
  await store.save({ ...record, starred: true });
  file.title = "Changed in cloud";
  await writeFile(path, serializeFile(file));
  await store.syncFolder(docs);
  expect((await store.list())[0]).toMatchObject({
    starred: true,
    file: { title: "Changed in cloud" },
  });
  const renamed = join(docs, "renamed.sldoc");
  await (await import("node:fs/promises")).rename(path, renamed);
  await store.syncFolder(docs);
  expect((await store.list())[0]).toMatchObject({
    path: renamed,
    starred: true,
  });
  expect(await store.syncFolder(docs)).toBe(false);
  await rm(renamed);
  await store.syncFolder(docs);
  expect(await store.list()).toEqual([]);
});

it("preserves recovery drafts and rejects stale editor saves after a directory refresh", async () => {
  const docs = join(dir, "docs");
  await mkdir(docs);
  const file = createFile("doc", "Original");
  const path = join(docs, "file.sldoc");
  const editor = await store.saveAs({ file }, path);
  file.title = "Cloud edit";
  await writeFile(path, serializeFile(file));
  await store.syncFolder(docs);
  editor.file.title = "Unsaved local edit";
  await expect(store.save(editor)).rejects.toThrow("changed outside");
  const outside = await readFile(path, "utf8");
  expect(outside).toContain("Cloud edit");
  expect(outside).not.toContain("Unsaved local edit");
  expect((await store.list())[0]).toMatchObject({
    recovery: true,
    file: { title: "Unsaved local edit" },
  });
  await rm(path);
  await store.syncFolder(docs);
  expect((await store.list())[0]).toMatchObject({
    recovery: true,
    file: { title: "Unsaved local edit" },
  });
});

it("switches the indexed directory without moving files and skips partial cloud downloads", async () => {
  const first = join(dir, "first"),
    second = join(dir, "second");
  await mkdir(first);
  await mkdir(second);
  const a = createFile("doc", "First"),
    b = createFile("sheet", "Second");
  const path = join(first, "first.sldoc");
  await writeFile(path, serializeFile(a));
  await writeFile(join(second, "second.slsheet"), serializeFile(b));
  await store.syncFolder(first);
  await writeFile(path, "partial download");
  await store.syncFolder(first);
  expect((await store.list())[0].file.id).toBe(a.id);
  await store.syncFolder(second, first);
  expect((await store.list()).map((r) => r.file.id)).toEqual([b.id]);
  expect(await readFile(path, "utf8")).toBe("partial download");
});

it("clears the saved-file index before rescanning a new directory and keeps recovery drafts", async () => {
  const first = join(dir, "first");
  const second = join(dir, "second");
  await mkdir(join(first, "nested"), { recursive: true });
  await mkdir(second);
  const old = createFile("doc", "Old folder");
  const dismissed = createFile("doc", "Dismissed");
  const next = createFile("doc", "New folder");
  const draft = createFile("doc", "Recovery draft");
  const oldPath = join(first, "old.sldoc");
  await store.setDocumentDirectory(first);
  await store.saveAs({ file: old, starred: true }, oldPath);
  await store.saveAs({ file: dismissed }, join(first, "dismissed.sldoc"));
  await store.remove(dismissed.id);
  await store.saveAs({ file: next }, join(second, "next.sldoc"));
  await store.save({ file: draft });
  await store.syncFolder(first);
  expect(store.folderPaths(first)).toEqual(["nested"]);

  await store.setDocumentDirectory(second);
  expect(store.folderPaths(first)).toEqual([]);
  expect((await store.list()).map((record) => record.file.id)).toEqual([draft.id]);
  expect(await parseFileBytes(await readFile(oldPath))).toEqual(old);

  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  expect((await reopened.get(draft.id))?.file).toEqual(draft);
  expect((await reopened.list()).map((record) => record.file.id)).toEqual([draft.id]);
  await reopened.syncFolder(second);
  expect((await reopened.get(next.id))?.file).toEqual(next);

  await reopened.setDocumentDirectory(first);
  await reopened.syncFolder(first);
  expect((await reopened.get(old.id))?.starred).toBeUndefined();
  expect((await reopened.get(dismissed.id))?.file).toEqual(dismissed);
});

it("keeps dismissed directory files hidden until their contents change, including after restart", async () => {
  const docs = join(dir, "docs");
  await mkdir(docs);
  const file = createFile("doc", "Dismissed");
  const path = join(docs, "dismissed.sldoc");
  await writeFile(path, serializeFile(file));
  await store.syncFolder(docs);
  await store.remove(file.id);
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  await reopened.syncFolder(docs);
  expect(await reopened.list()).toEqual([]);
  file.title = "New cloud version";
  await writeFile(path, serializeFile(file));
  await reopened.syncFolder(docs);
  expect((await reopened.list())[0].file.title).toBe("New cloud version");
});
it("drops stale scanned entries when starting with a different document directory", async () => {
  const local = join(dir, "local", "CS343");
  const cloud = join(dir, "cloud");
  await mkdir(local, { recursive: true });
  await mkdir(cloud);
  const slides = createFile("slide", "Lecture");
  const slidesPath = join(local, "lecture.slslides");
  const slideBytes = serializeFile(slides);
  await writeFile(slidesPath, slideBytes);
  await store.syncFolder(join(dir, "local"));
  const external = createFile("doc", "Opened separately");
  await store.saveAs({ file: external }, join(dir, "external.sldoc"));
  const draft = createFile("doc", "Draft");
  await store.save({ file: draft });
  const current = createFile("doc", "Current");
  await writeFile(join(cloud, "current.sldoc"), serializeFile(current));

  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  await reopened.syncFolder(cloud);
  expect((await reopened.list()).map(({ file }) => file.id).sort()).toEqual(
    [external.id, draft.id, current.id].sort(),
  );
  expect(await readFile(slidesPath, "utf8")).toBe(slideBytes);
});

it("keeps the documents folder's folders, and sees one made or removed outside SuiteLeaf", async () => {
  const docs = join(dir, "SuiteLeaf");
  await mkdir(join(docs, "Garden", "Seeds"), { recursive: true });
  await mkdir(join(docs, ".hidden"), { recursive: true });
  await store.syncFolder(docs);
  expect(store.folderPaths(docs)).toEqual(["Garden", "Garden/Seeds"]);
  expect(await store.syncFolder(docs)).toBe(false);
  await mkdir(join(docs, "Recipes"));
  expect(await store.syncFolder(docs)).toBe(true);
  expect(store.folderPaths(docs)).toEqual(["Garden", "Garden/Seeds", "Recipes"]);
  await rm(join(docs, "Garden", "Seeds"), { recursive: true });
  expect(await store.syncFolder(docs)).toBe(true);
  expect(store.folderPaths(docs)).toEqual(["Garden", "Recipes"]);
});
it("moves a file into a folder on disk, and writes a file that was not on disk yet", async () => {
  const docs = join(dir, "SuiteLeaf");
  await mkdir(join(docs, "Garden"), { recursive: true });
  const saved = { ...createFile("doc"), title: "Plan" };
  await store.saveAs({ file: saved }, join(docs, "Plan.sldoc"));
  await writeFile(join(docs, "Garden", "Plan.sldoc"), "taken");
  await store.syncFolder(docs);

  const moved = await store.moveFile(saved.id, join(docs, "Garden"));
  expect(moved.path).toBe(join(docs, "Garden", "Plan (2).sldoc"));
  expect((await parseFileBytes(await readFile(moved.path!))).id).toBe(saved.id);
  expect(await readdir(docs)).toEqual(["Garden"]);
  expect(await store.syncFolder(docs)).toBe(false);
  moved.file.title = "Plan, edited";
  await store.save(moved);
  expect((await parseFileBytes(await readFile(moved.path!))).title).toBe("Plan, edited");

  const draft = { ...createFile("sheet"), title: "Seed list" };
  await store.save({ file: draft });
  const written = await store.moveFile(draft.id, join(docs, "Garden"));
  expect(written.path).toBe(join(docs, "Garden", "Seed list.slsheet"));
  expect(written.recovery).toBe(false);
  expect((await parseFileBytes(await readFile(written.path!))).title).toBe("Seed list");
  await expect(store.moveFile(draft.id, join(docs, "Nowhere"))).rejects.toThrow("no longer there");
});
it("moves and renames a folder on disk with the library's files inside it", async () => {
  const docs = join(dir, "SuiteLeaf");
  await mkdir(join(docs, "Garden", "Seeds"), { recursive: true });
  await mkdir(join(docs, "Archive"), { recursive: true });
  const seeds = createFile("doc");
  await store.saveAs({ file: seeds }, join(docs, "Garden", "Seeds", "Seeds.sldoc"));
  await store.syncFolder(docs);

  await store.moveFolder(join(docs, "Garden"), join(docs, "Archive"));
  const inside = join(docs, "Archive", "Garden", "Seeds", "Seeds.sldoc");
  expect((await store.get(seeds.id))?.path).toBe(inside);
  expect(store.folderPaths(docs)).toEqual(["Archive", "Archive/Garden", "Archive/Garden/Seeds"]);
  expect(await store.syncFolder(docs)).toBe(false);

  await store.moveFolder(join(docs, "Archive", "Garden"), join(docs, "Archive"), "Yard");
  expect((await store.get(seeds.id))?.path).toBe(join(docs, "Archive", "Yard", "Seeds", "Seeds.sldoc"));
  await expect(
    store.moveFolder(join(docs, "Archive"), join(docs, "Archive", "Yard")),
  ).rejects.toThrow("inside itself");
  await store.createFolder(docs, "Yard");
  await expect(store.moveFolder(join(docs, "Archive", "Yard"), docs)).rejects.toThrow("already something");
  await expect(store.createFolder(docs, "Yard")).rejects.toThrow("already something");
  expect(store.folderPaths(docs)).toContain("Yard");
});
it("rebuilds from readable files and clears old entries from the library", async () => {
  const current = join(dir, "current");
  const other = join(dir, "other");
  await mkdir(current);
  await mkdir(other);
  const kept = createFile("doc", "Kept");
  const stale = createFile("doc", "Stale");
  const hidden = createFile("doc", "Hidden");
  const draft = createFile("doc", "Draft");
  const unreadable = createFile("slide", "Unreadable");
  const unreadablePath = join(current, "unreadable.slslides");
  await writeFile(join(current, "kept.sldoc"), serializeFile(kept));
  await writeFile(join(current, "hidden.sldoc"), serializeFile(hidden));
  await writeFile(unreadablePath, serializeFile(unreadable));
  await store.saveAs({ file: stale }, join(other, "stale.sldoc"));
  await store.syncFolder(current);
  await store.remove(hidden.id);
  await store.save({ file: draft });
  kept.title = "Kept, rewritten";
  await writeFile(join(current, "kept.sldoc"), serializeFile(kept));
  await writeFile(unreadablePath, "partial download");
  expect((await store.list()).map((record) => record.file.id)).toEqual(
    expect.arrayContaining([stale.id, unreadable.id]),
  );
  expect(
    await store.syncFolder(current, undefined, undefined, { rebuild: true }),
  ).toBe(true);
  const listed = await store.list();
  expect(listed.map((record) => record.file.id).sort()).toEqual([draft.id, kept.id].sort());
  expect(listed.find((record) => record.file.id === kept.id)?.file.title).toBe(
    "Kept, rewritten",
  );
  expect(listed.find((record) => record.file.id === draft.id)?.recovery).toBe(true);
  expect(await readFile(unreadablePath, "utf8")).toBe("partial download");
  expect(await readFile(join(other, "stale.sldoc"))).not.toHaveLength(0);
  await writeFile(unreadablePath, serializeFile(unreadable));
  await store.syncFolder(current);
  expect((await store.list()).map((record) => record.file.id)).toContain(unreadable.id);
  expect(store.folderPaths(current)).toEqual([]);
});
it("reports listing progress, then read progress, while scanning a folder", async () => {
  const docs = join(dir, "docs");
  const nested = join(docs, "nested");
  await mkdir(join(nested, ".hidden"), { recursive: true });
  await writeFile(join(docs, "a.sldoc"), serializeFile(createFile("doc", "A")));
  await writeFile(join(nested, "b.sldoc"), serializeFile(createFile("doc", "B")));
  await writeFile(join(docs, "notes.txt"), "skip");
  await writeFile(join(nested, ".hidden", "c.sldoc"), serializeFile(createFile("doc", "C")));
  const progress: { files: number; folders: number; total?: number }[] = [];
  expect(
    await store.syncFolder(docs, undefined, (update) => progress.push({ ...update })),
  ).toBe(true);
  expect(progress[0]).toEqual({ files: 0, folders: 0 });
  expect(progress.some((update) => update.total == null && update.files === 2)).toBe(true);
  expect(progress.some((update) => update.total === 2 && update.files === 0)).toBe(true);
  expect(progress.at(-1)).toEqual({ files: 2, folders: 2, total: 2 });
  expect(await store.syncFolder(docs)).toBe(false);
});
it("follows a folder renamed outside SuiteLeaf", async () => {
  const docs = join(dir, "SuiteLeaf");
  await mkdir(join(docs, "Garden"), { recursive: true });
  const plan = createFile("doc");
  await store.saveAs({ file: plan }, join(docs, "Garden", "Plan.sldoc"));
  await store.syncFolder(docs);
  await rename(join(docs, "Garden"), join(docs, "Yard"));
  expect(await store.syncFolder(docs)).toBe(true);
  expect((await store.get(plan.id))?.path).toBe(join(docs, "Yard", "Plan.sldoc"));
  expect(store.folderPaths(docs)).toEqual(["Yard"]);
});


it("archives complete folder trees and trashes folder records without affecting siblings", async () => {
  const folder = await store.createFolder(dir, "Lessons");
  await store.createFolder(folder, "Empty");
  const pptx = new Uint8Array([0, 1, 255, 4]);
  await writeFile(join(folder, "Original.pptx"), pptx);
  const file = createFile("doc", "Notes");
  await store.saveAs({ file }, join(folder, "Notes.sldoc"));
  const sibling = createFile("doc", "Sibling");
  await store.saveAs({ file: sibling }, join(dir, "Sibling.sldoc"));

  const zip = await JSZip.loadAsync(await folderSelectionArchive(store, [folder], [sibling.id]));
  expect(zip.files["Lessons/Empty/"].dir).toBe(true);
  expect(await zip.file("Lessons/Original.pptx")!.async("uint8array")).toEqual(pptx);
  expect(
    await parseFileBytes(await zip.file("Lessons/Notes.sldoc")!.async("uint8array")),
  ).toEqual(file);
  expect(zip.file("Sibling.sldoc")).toBeTruthy();

  const trash = join(dir, "system-trash");
  await store.trashFolder(folder, async (path) => { await rename(path, trash); });
  expect((await store.list()).map((record) => record.file.id)).toEqual([sibling.id]);
  expect(store.folderPaths(dir)).not.toContain("Lessons");
  expect(await readFile(join(trash, "Original.pptx"))).toEqual(Buffer.from(pptx));
  const reopened = trackedStore(join(dir, "data"));
  await reopened.init();
  expect((await reopened.list()).map((record) => record.file.id)).toEqual([sibling.id]);
});

it("keeps the catalog intact when the system cannot trash a folder", async () => {
  const folder = await store.createFolder(dir, "Locked");
  const file = createFile("doc", "Kept");
  await store.saveAs({ file }, join(folder, "Kept.sldoc"));
  await expect(store.trashFolder(folder, async () => { throw new Error("Permission denied"); })).rejects.toThrow("Permission denied");
  expect((await store.list())[0].file.id).toBe(file.id);
  expect(store.folderPaths(dir)).toContain("Locked");
});
