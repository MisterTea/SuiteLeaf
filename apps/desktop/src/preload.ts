import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge, DesktopTabState, DesktopUpdateStatus, DocumentScanProgress, DocumentScanStatus } from "@suiteleaf/core";

function scanProgress(value: unknown): DocumentScanProgress | undefined {
  if (!value || typeof value !== "object") return;
  const { files, folders, total } = value as DocumentScanProgress;
  if (!Number.isFinite(files) || !Number.isFinite(folders)) return;
  if (total != null && !Number.isFinite(total)) return;
  return total == null ? { files, folders } : { files, folders, total };
}

const bridge: DesktopBridge = {
  fileReveal: {
    label:
      process.platform === "darwin"
        ? "Reveal in Finder"
        : process.platform === "win32"
          ? "Reveal in Explorer"
          : "Reveal in Folder",
    reveal: (id) => ipcRenderer.invoke("files:reveal", id),
  },
  getDocumentsDirectory: () => ipcRenderer.invoke("documents:get"),
  chooseDocumentsDirectory: () => ipcRenderer.invoke("documents:choose"),
  rescanDocumentsDirectory: () => ipcRenderer.invoke("documents:rescan"),
  onDocumentScan: (callback) => {
    const listener = (_event: unknown, progress: unknown) => {
      const parsed = scanProgress(progress);
      if (parsed) callback(parsed);
    };
    ipcRenderer.on("documents:scan", listener);
    return () => ipcRenderer.removeListener("documents:scan", listener);
  },
  getDocumentScanStatus: () => ipcRenderer.invoke("documents:scan-status"),
  onDocumentScanStatus: (callback) => {
    const listener = (_event: unknown, value: unknown) => {
      if (value === null) return callback(null);
      if (!value || typeof value !== "object") return;
      const { directory, progress, error } = value as DocumentScanStatus;
      if (typeof directory !== "string" || (error !== undefined && typeof error !== "string")) return;
      const parsed = progress === null ? null : scanProgress(progress);
      if (parsed !== undefined) callback({ directory, progress: parsed, error });
    };
    ipcRenderer.on("documents:scan-status", listener);
    return () => ipcRenderer.removeListener("documents:scan-status", listener);
  },
  onFilesChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("files:changed", listener);
    return () => ipcRenderer.removeListener("files:changed", listener);
  },
  reload: (id) => ipcRenderer.invoke("files:reload", id),
  trashFolder: (folder) => ipcRenderer.invoke("folders:trash", folder),
  exportFolderSelection: (folders, ids) => ipcRenderer.invoke("folders:export-selection", folders, ids),
  listFolders: () => ipcRenderer.invoke("folders:list"),
  createFolder: (parent, name) =>
    ipcRenderer.invoke("folders:create", parent, name),
  renameFolder: (folder, name) =>
    ipcRenderer.invoke("folders:rename", folder, name),
  moveFolder: (folder, parent) =>
    ipcRenderer.invoke("folders:move", folder, parent),
  moveFile: (id, folder) => ipcRenderer.invoke("files:move", id, folder),
  list: () => ipcRenderer.invoke("files:list"),
  setTrashed: (ids, trashed) => ipcRenderer.invoke("files:set-trashed", ids, trashed),
  get: (id) => ipcRenderer.invoke("files:get", id),
  getLockMetadata: (id) => ipcRenderer.invoke("files:lock-metadata", id),
  openSlidePackage: (id) => ipcRenderer.invoke("slides:open-package", id),
  readSlideMedia: (id, hash, source) => ipcRenderer.invoke("slides:read-media", id, hash, source),
  closeSlidePackage: (id, source) => ipcRenderer.invoke("slides:close-package", id, source),
  save: (r) => ipcRenderer.invoke("files:save", r),
  remove: (id) => ipcRenderer.invoke("files:remove", id),
  open: () => ipcRenderer.invoke("files:open"),
  saveAs: (r) => ipcRenderer.invoke("files:save-as", r),
  exportFile: (name, text) => ipcRenderer.invoke("files:export", name, text),
  exportSlidesPng: (json) => ipcRenderer.invoke("slides:export-png", json),
  print: (title) => ipcRenderer.invoke("print", title),
  setDirty: (dirty) => ipcRenderer.send("dirty", dirty),
  getMode: () => ipcRenderer.invoke("mode:get"),
  setMode: (mode) => ipcRenderer.invoke("mode:set", mode),
  authWindow: (url) => ipcRenderer.invoke("auth:window", url),
  captureScreenshot: () => ipcRenderer.invoke("screenshot:capture"),
  tabs: {
    open: (path, title) => ipcRenderer.invoke("tabs:open", path, title),
    showFiles: () => ipcRenderer.invoke("tabs:show-files"),
    list: () => ipcRenderer.invoke("tabs:list"),
    activate: (id) => ipcRenderer.invoke("tabs:activate", id),
    close: (id) => ipcRenderer.invoke("tabs:close", id),
    onChange: (callback) => {
      const listener = (_event: unknown, tabs: unknown) => {
        if (!Array.isArray(tabs)) return;
        const parsed: DesktopTabState[] = [];
        for (const tab of tabs) {
          if (!tab || typeof tab !== "object") return;
          const { id, title, active, closable } = tab as DesktopTabState;
          if (
            typeof id !== "string" ||
            typeof title !== "string" ||
            typeof active !== "boolean" ||
            typeof closable !== "boolean"
          )
            return;
          if (id.length > 80 || title.length > 200) return;
          parsed.push({ id, title, active, closable });
        }
        callback(parsed);
      };
      ipcRenderer.on("tabs:changed", listener);
      return () => ipcRenderer.removeListener("tabs:changed", listener);
    },
  },
  onMenu: (callback) => {
    const listener = (_event: unknown, action: string) => callback(action);
    ipcRenderer.on("menu", listener);
    return () => ipcRenderer.removeListener("menu", listener);
  },
  desktopUpdater: {
    status: () => ipcRenderer.invoke("updater:status"),
    check: () => ipcRenderer.invoke("updater:check"),
    install: () => ipcRenderer.invoke("updater:install"),
    onStatus: (callback) => {
      const listener = (_event: unknown, status: DesktopUpdateStatus) => {
        if (!status || typeof status !== "object") return;
        callback(status);
      };
      ipcRenderer.on("updater:status", listener);
      return () => ipcRenderer.removeListener("updater:status", listener);
    },
  },
};
contextBridge.exposeInMainWorld("suiteleaf", bridge);
let pdfFile: ((json: string) => void) | undefined;
let pngFile: ((json: string) => void) | undefined;
let pngNext: (() => void) | undefined;
let pdfAnnounced = false;
ipcRenderer.on("pdf:file", (_event, json: unknown) => {
  if (typeof json === "string") pdfFile?.(json);
});
ipcRenderer.on("png:file", (_event, json: unknown) => {
  if (typeof json === "string") pngFile?.(json);
});
ipcRenderer.on("png:next", () => pngNext?.());
contextBridge.exposeInMainWorld("suiteleafPdf", {
  listen(callback: (json: string) => void) {
    pdfFile = callback;
    if (!pdfAnnounced) {
      pdfAnnounced = true;
      ipcRenderer.send("pdf:listening");
    }
  },
  listenPng(callback: (json: string) => void) {
    pngFile = callback;
  },
  onPngNext(callback: () => void) {
    pngNext = callback;
  },
  ready() {
    ipcRenderer.send("pdf:ready");
  },
  fail(message: string) {
    ipcRenderer.send("pdf:fail", String(message).slice(0, 500));
  },
  pngFail(message: string) {
    ipcRenderer.send("png:fail", String(message).slice(0, 500));
  },
  slide(bounds: unknown) {
    ipcRenderer.send("png:slide", bounds);
  },
});

contextBridge.exposeInMainWorld("supermail", {
  isElectron: true,
  db: {
    select: (query: string, params: unknown[] = []) =>
      ipcRenderer.invoke("supermail:db:select", query, params),
    execute: (query: string, params: unknown[] = []) =>
      ipcRenderer.invoke("supermail:db:execute", query, params),
  },
  openUrl: (url: string) => ipcRenderer.invoke("supermail:openUrl", url),
  fs: {
    mkdir: (path: string) => ipcRenderer.invoke("supermail:fs:mkdir", path),
    writeFile: (path: string, data: Uint8Array | string) =>
      ipcRenderer.invoke("supermail:fs:writeFile", path, data),
    writeTextFile: (path: string, text: string) =>
      ipcRenderer.invoke("supermail:fs:writeTextFile", path, text),
    readFile: (path: string) => ipcRenderer.invoke("supermail:fs:readFile", path),
    readTextFile: (path: string) => ipcRenderer.invoke("supermail:fs:readTextFile", path),
    remove: (path: string) => ipcRenderer.invoke("supermail:fs:remove", path),
    exists: (path: string) => ipcRenderer.invoke("supermail:fs:exists", path),
  },
  dialog: {
    save: (options?: unknown) => ipcRenderer.invoke("supermail:dialog:save", options),
    open: (options?: unknown) => ipcRenderer.invoke("supermail:dialog:open", options),
  },
  invoke: (cmd: string, args: Record<string, unknown> = {}) =>
    ipcRenderer.invoke("supermail:invoke", cmd, args),
  window: {
    minimize: () => ipcRenderer.invoke("supermail:window:minimize"),
    toggleMaximize: () => ipcRenderer.invoke("supermail:window:toggleMaximize"),
    close: () => ipcRenderer.invoke("supermail:window:close"),
    openThreadWindow: (threadId: string, accountId: string) =>
      ipcRenderer.invoke("supermail:window:openThread", threadId, accountId),
  },
  on: (channel: string, callback: (...args: unknown[]) => void) => {
    const subscription = (_event: unknown, ...args: unknown[]) => callback(...args);
    ipcRenderer.on(channel, subscription);
    return () => ipcRenderer.removeListener(channel, subscription);
  },
});
