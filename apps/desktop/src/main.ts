import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  protocol,
  shell,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";
import {
  join,
  resolve,
  extname,
  isAbsolute,
  sep,
  basename,
  dirname,
  relative,
} from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { registerFolderSelection } from "./folder-selection";
import { convertOffice } from "./office-converter";
import { consumeFailedStart, restartWhileDirty, startReleasePoll } from "./updates";
import { initDesktopAutoUpdater, getDesktopAutoUpdater } from "./auto-updater";
import { closeSupermailHost, initSupermailHost } from "./supermail-host";
import { setupAppIcon } from "./app-icon";
import { authWindow } from "./auth-window";

async function ringDeviceId(userData: string): Promise<string | undefined> {
  const path = join(userData, "update-ring-id");
  try {
    const existing = (await readFile(path, "utf8")).trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(existing)) {
      return existing;
    }
  } catch {
    // A missing file gets a new id below.
  }
  try {
    const id = randomUUID();
    await writeFile(path, id, "utf8");
    return id;
  } catch {
    return undefined;
  }
}
import { PPTX_INPUT_LIMIT } from "@suiteleaf/core/office";
import { isPowerPointExtension } from "@suiteleaf/core/open-office";
import { runImportCommand } from "./import-cli";
import {
  cliUsage,
  ConvertStopped,
  runConvertCommand,
  slidePngFolder,
  writeSlidePictures,
} from "./convert-cli";
import {
  openPdfExportWindow,
  openPngExportWindow,
  renderPresentationPngs,
} from "./pdf-export-host";
import { registerAppProtocol } from "./app-protocol";
import {
  applyLibraryMarks,
  extensionFor,
  filename,
  kindFromName,
  nativeFilename,
  parseFile,
  readLibraryMarks,
  NATIVE_EXTENSIONS,
  appModeSchema,
  type AppMode,
  type FileRecord,
} from "@suiteleaf/core";
import { FileStore, atomicWrite, driveLink } from "./store";
import { localDataDirectory, migrateLocalData } from "./local-data";
import { DocumentsDirectory } from "./documents-directory";
import { DocumentScan } from "./document-scan";
import { registerSlidePackageIpc } from "./slide-package-ipc";
import {
  buildMarpFile,
  dataUriFor,
  marpAssetPaths,
} from "../../web/src/editors/slide-marp-import";
import {
  DRAWING_IMPORT_EXTENSIONS,
  importDrawing,
} from "../../web/src/editors/drawing-format";
import { registerIssueReporter } from "./issue-reporter";
import { attachWindowTabs, type WindowTabs } from "./window-tabs";
app.name = "SuiteLeaf";

// Test runs need their own Electron profile and single-instance lock as well as registry.
if (process.env.SUITELEAF_TEST_DATA) {
  mkdirSync(process.env.SUITELEAF_TEST_DATA, { recursive: true });
  app.setPath("userData", process.env.SUITELEAF_TEST_DATA);
}
protocol.registerSchemesAsPrivileged([
  {
    scheme: "suiteleaf",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);
let window: BrowserWindow | null = null,
  windowTabs: WindowTabs | null = null,
  store: FileStore,
  mode: AppMode = { kind: "single" },
  dirty = false,
  startupReady = false;
function pageContents(): WebContents[] {
  if (windowTabs) return windowTabs.pages();
  return window?.webContents && !window.webContents.isDestroyed() ? [window.webContents] : [];
}
function activePage(): WebContents | undefined {
  const contents = windowTabs?.activeContents() ?? window?.webContents;
  return contents && !contents.isDestroyed() ? contents : undefined;
}
function isPage(contents: WebContents | null | undefined): boolean {
  if (!contents) return false;
  return windowTabs ? windowTabs.isPage(contents) : contents === window?.webContents;
}
function broadcast(channel: string, ...args: unknown[]) {
  for (const contents of pageContents()) contents.send(channel, ...args);
}
const localDirectory = process.env.SUITELEAF_TEST_DATA ?? localDataDirectory();
const settingsPath = () =>
  process.env.SUITELEAF_SETTINGS ?? join(localDirectory, "settings.json");
let documentsDirectory: string;
let documentsWatcher: DocumentsDirectory;
const documentScan = new DocumentScan((status) => {
  broadcast("documents:scan-status", status);
  if (status?.progress) broadcast("documents:scan", status.progress);
});
let settingsTail: Promise<unknown> = Promise.resolve();
function changeSettings<T>(change: () => Promise<T>) {
  const next = settingsTail.then(change, change);
  settingsTail = next;
  return next;
}
async function readSettings(): Promise<{
  mode?: unknown;
  documentsDirectory?: unknown;
}> {
  try {
    return JSON.parse(await readFile(settingsPath(), "utf8"));
  } catch {
    return {};
  }
}
async function setMode(next: AppMode) {
  const requested = appModeSchema.parse(next);
  await atomicWrite(
    settingsPath(),
    JSON.stringify({ ...(await readSettings()), mode: requested }),
  );
  mode = requested;
  documentScan.reset();
  if (mode.kind === "single") {
    await store.setDocumentDirectory(documentsDirectory);
    await documentsWatcher.set(documentsDirectory);
  } else {
    documentsWatcher.close();
  }
  buildMenu();
  if (windowTabs) windowTabs.reloadAll();
  else window?.webContents.reload();
}
function authorize(event: IpcMainInvokeEvent) {
  if (!isPage(event.sender) || event.senderFrame !== event.sender.mainFrame)
    throw new Error("Unauthorized request.");
}
function register(channel: string, handler: (...args: any[]) => unknown) {
  ipcMain.handle(channel, (event, ...args) => {
    authorize(event);
    return handler(...args);
  });
}
const checked = (r: FileRecord): FileRecord =>
  applyLibraryMarks(
    {
      file: parseFile(JSON.stringify(r.file)),
      drive: driveLink(r.drive),
      fingerprint:
        typeof r.fingerprint === "string" &&
        /^[a-f0-9]{64}$/.test(r.fingerprint)
          ? r.fingerprint
          : undefined,
    },
    readLibraryMarks(r),
  );
async function openFile() {
  const result = await dialog.showOpenDialog(window!, {
    filters: [
      {
        name: "SuiteLeaf and Office files",
        extensions: [
          ...NATIVE_EXTENSIONS,
          "md",
          "markdown",
          ...DRAWING_IMPORT_EXTENSIONS,
          "docx",
          "docm",
          "dotx",
          "dotm",
          "doc",
          "dot",
          "xlsx",
          "xlsm",
          "xlsb",
          "xltx",
          "xls",
          "pptx",
          "ppt",
          "ppsx",
          "pptm",
          "potx",
          "ppsm",
          "odt",
          "ott",
          "fodt",
          "ods",
          "fods",
          "odp",
          "fodp",
          "rtf",
        ],
      },
    ],
    properties: ["openFile"],
  });
  if (result.canceled) return null;
  const path = resolve(result.filePaths[0]);
  const ext = extname(path).toLowerCase();
  if (ext === ".md" || ext === ".markdown") {
    const text = await readFile(path, "utf8");
    const folder = dirname(path);
    const root = resolve(folder);
    const assets: Record<string, string> = {};
    for (const relative of marpAssetPaths(text)) {
      const abs = resolve(folder, relative);
      if (abs !== root && !abs.startsWith(root + sep)) continue;
      try {
        assets[relative] = dataUriFor(relative, await readFile(abs));
      } catch {
        // A missing picture stays as a path so the rest of the deck still opens.
      }
    }
    const title = basename(path, ext).slice(0, 200) || "Imported file";
    return store.save({ file: buildMarpFile(title, text, assets) });
  }
  if (DRAWING_IMPORT_EXTENSIONS.includes(ext.slice(1))) {
    if ((await stat(path)).size > 50 * 1024 * 1024)
      throw new Error("Choose a file smaller than 50 MB.");
    return store.save({
      file: importDrawing(basename(path), await readFile(path, "utf8"))!,
    });
  }
  const officeExtensions = new Set([
    ".docx",
    ".docm",
    ".dotx",
    ".dotm",
    ".doc",
    ".dot",
    ".xlsx",
    ".xlsm",
    ".xlsb",
    ".xltx",
    ".xls",
    ".pptx",
    ".ppt",
    ".ppsx",
    ".pptm",
    ".potx",
    ".ppsm",
    ".odt",
    ".ott",
    ".fodt",
    ".ods",
    ".fods",
    ".odp",
    ".fodp",
    ".rtf",
  ]);
  if (!officeExtensions.has(ext)) return store.openPath(path, true);
  const bytes = await readFile(path);
  const limit = isPowerPointExtension(ext.slice(1))
    ? PPTX_INPUT_LIMIT
    : 120 * 1024 * 1024;
  if (bytes.length > limit)
    throw new Error(
      `Office imports are limited to ${Math.round(limit / (1024 * 1024))} MB.`,
    );
  const file = await convertOffice(bytes, ext.slice(1), basename(path));
  return store.save({ file });
}
function send(action: string) {
  activePage()?.send("menu", action);
}
/** Application icon for windows and dock. */
let appIcon: Electron.NativeImage | undefined;
/** Automated tests keep the app off screen so it does not take focus. */
const hideWindows = process.env.SUITELEAF_HIDE_WINDOWS === "1";
function createWindow() {
  const preload = join(import.meta.dirname, "../preload/index.cjs");
  window = new BrowserWindow({
    width: 1400,
    height: 920,
    minWidth: 800,
    minHeight: 600,
    title: "SuiteLeaf",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#18191c" : "#f8f9fa",
    icon: appIcon,
    show: false,
    skipTaskbar: hideWindows,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  const allowPagePermission = (
    contents: Electron.WebContents | null,
    permission: string,
  ) =>
    isPage(contents) &&
    (permission === "clipboard-read" ||
      permission === "clipboard-sanitized-write" ||
      // The toolbar button and slideshow call the Fullscreen API. Denying it
      // makes requestFullscreen() fail on every desktop page, including tabs.
      permission === "fullscreen") &&
    (contents?.getURL().startsWith("suiteleaf://app/") ||
      (!!process.env.ELECTRON_RENDERER_URL &&
        contents?.getURL().startsWith(process.env.ELECTRON_RENDERER_URL)));
  window.webContents.session.setPermissionRequestHandler(
    (contents, permission, callback) =>
      callback(!!allowPagePermission(contents, permission)),
  );
  window.webContents.session.setPermissionCheckHandler(
    (contents, permission) => !!allowPagePermission(contents, permission),
  );
  // The Vite dev page starts with an inline React preamble. The packaged page does not.
  const devOrigin = process.env.ELECTRON_RENDERER_URL
    ? new URL(process.env.ELECTRON_RENDERER_URL).origin
    : null;
  if (devOrigin && window.webContents.session.webRequest.onBeforeSendHeaders) {
    window.webContents.session.webRequest.onBeforeSendHeaders((details, callback) => {
      const headers = { ...details.requestHeaders };
      const originKey = Object.keys(headers).find((k) => k.toLowerCase() === "origin");
      if (originKey && headers[originKey] === devOrigin && !details.url.startsWith(devOrigin)) {
        headers[originKey] = "suiteleaf://app";
      }
      callback({ requestHeaders: headers });
    });
  }
  const scriptSrc = process.env.ELECTRON_RENDERER_URL
    ? "script-src 'self' 'unsafe-eval' 'unsafe-inline'"
    : "script-src 'self' 'unsafe-eval'";
  window.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders: Record<string, string[]> = { ...details.responseHeaders };
    if (devOrigin) {
      const acaoKey = Object.keys(responseHeaders).find(
        (k) => k.toLowerCase() === "access-control-allow-origin",
      );
      if (acaoKey && responseHeaders[acaoKey]?.includes("suiteleaf://app")) {
        responseHeaders[acaoKey] = [devOrigin];
      }
    }
    responseHeaders["Content-Security-Policy"] = [
      `default-src 'self'; ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ${mode.kind === "cluster" ? new URL(mode.serverUrl).origin : ""} https: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
    ];
    callback({ responseHeaders });
  });
  window.once("ready-to-show", () => {
    if (!hideWindows) return window?.show();
    // Rendered and scriptable, but invisible, click-through, and unfocused.
    window?.setOpacity(0);
    window?.setIgnoreMouseEvents(true);
    window?.showInactive();
  });
  windowTabs = attachWindowTabs(window, preload, (value) => {
    dirty = value;
  });
  let closeChosen = false;
  const chooseClose = () =>
    (closeChosen ||=
      dialog.showMessageBoxSync(window!, {
        type: "warning",
        buttons: ["Keep editing", "Close"],
        defaultId: 0,
        cancelId: 0,
        message: "Changes are still being saved.",
        detail:
          "Keep this window open until the save completes. Closing now may lose the latest edits.",
      }) === 1);
  window.on("close", (event) => {
    windowTabs?.beginWindowClose();
    const restart = restartWhileDirty(dirty);
    if (restart.action === "wait") {
      windowTabs?.cancelWindowClose();
      event.preventDefault();
      dialog.showMessageBoxSync(window!, {
        type: "warning",
        buttons: ["Keep editing"],
        message: restart.reason,
      });
      return;
    }
    if (dirty && !chooseClose()) {
      windowTabs?.cancelWindowClose();
      event.preventDefault();
    }
  });
  // The page's beforeunload guard would otherwise cancel a close the user already chose.
  window.webContents.on("will-prevent-unload", (event) => {
    if (chooseClose()) event.preventDefault();
  });
  window.on("closed", () => {
    window = null;
    windowTabs = null;
  });
  if (process.env.ELECTRON_RENDERER_URL)
    void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void window.loadURL("suiteleaf://app/index.html");
  buildMenu();
}
function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "SuiteLeaf",
        submenu: [
          { role: "about" },
          {
            label: "Check for Updates…",
            click: () =>
              void initDesktopAutoUpdater({ getWindow: () => window }).checkForUpdates(true),
          },
          ...(mode.kind === "single"
            ? [{ label: "Settings…", click: () => send("settings") }]
            : []),
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "File",
        submenu: [
          {
            label: "New document",
            accelerator: "CmdOrCtrl+N",
            click: () => send("new-doc"),
          },
          {
            label: "New spreadsheet",
            accelerator: "CmdOrCtrl+Shift+N",
            click: () => send("new-sheet"),
          },
          {
            label: "New presentation",
            accelerator: "CmdOrCtrl+Alt+N",
            click: () => send("new-slide"),
          },
          {
            label: "New MARP presentation",
            click: () => send("new-marp"),
          },
          {
            label: "New drawing",
            submenu: [
              { label: "SVG", click: () => send("new-drawing-svg") },
              { label: "Mermaid", click: () => send("new-drawing-mermaid") },
              { label: "Graphviz", click: () => send("new-drawing-graphviz") },
            ],
          },
          {
            label: "Open…",
            accelerator: "CmdOrCtrl+O",
            click: () => send("open"),
          },
          {
            label: "Close Tab",
            accelerator: "CmdOrCtrl+W",
            click: () => windowTabs?.closeActive(),
          },
          { type: "separator" },
          { label: "Save", click: () => send("save") },
          { label: "Save As…", click: () => send("save-as") },
          {
            label: "Print…",
            accelerator: "CmdOrCtrl+P",
            click: () => send("print"),
          },
        ],
      },
      {
        label: "Server",
        submenu:
          mode.kind === "single"
            ? [
                {
                  label: "Connect to a SuiteLeaf server…",
                  click: () => send("connect-server"),
                },
              ]
            : [
                {
                  label: `Connected to ${new URL(mode.serverUrl).host}`,
                  enabled: false,
                },
                {
                  label: "Disconnect and work on this computer",
                  // The app removes cached SuiteDrive files before switching.
                  click: () => send("disconnect"),
                },
              ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          {
            role: "pasteAndMatchStyle",
            label: "Paste as Plain Text",
            accelerator: "CommandOrControl+Shift+V",
          },
          { role: "selectAll" },
        ],
      },
      {
        label: "View",
        submenu: [
          {
            label: "Reload",
            accelerator: "CmdOrCtrl+R",
            click: () => activePage()?.reload(),
          },
          {
            label: "Toggle Developer Tools",
            accelerator: process.platform === "darwin" ? "Alt+Cmd+I" : "Ctrl+Shift+I",
            click: () => activePage()?.toggleDevTools(),
          },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { role: "togglefullscreen" },
        ],
      },
    ]),
  );
}
// Linux without a root-owned chrome-sandbox needs --no-sandbox; Chromium reads it anywhere on the line.
const rawArgs = process.argv.slice(1);
const scriptIndex = rawArgs.findIndex(
  (arg) => /\b(index|main)\.[cm]?js$/.test(arg) || arg.endsWith(".js"),
);
const commandArgs = (scriptIndex >= 0 ? rawArgs.slice(scriptIndex + 1) : (app.isPackaged ? rawArgs : rawArgs.slice(1)))
  .filter((arg) => arg !== "--no-sandbox");
const command = commandArgs[0];
if (
  command === "import" ||
  command === "convert" ||
  command === "--help" ||
  command === "-h"
) {
  // Run independently of an open GUI. Import's directory watcher indexes its
  // output; convert never writes the document library or SuiteDrive.
  void (async () => {
    const log = (message: string) => console.log(message);
    const error = (message: string) => console.error(message);
    if (command === "--help" || command === "-h") {
      log(cliUsage);
      app.exit(0);
      return;
    }
    if (command === "convert") {
      const stopped = (cause: unknown): never => {
        throw new ConvertStopped(
          cause instanceof Error ? cause.message : String(cause),
        );
      };
      const code = await runConvertCommand(commandArgs.slice(1), {
        convertOffice,
        openRenderer: async () => {
          try {
            return await openPdfExportWindow();
          } catch (cause) {
            return stopped(cause);
          }
        },
        openPngRenderer: async () => {
          try {
            return await openPngExportWindow();
          } catch (cause) {
            return stopped(cause);
          }
        },
        log,
        error,
      });
      app.exit(code);
      return;
    }
    if (!process.env.SUITELEAF_TEST_DATA)
      await migrateLocalData(app.getPath("userData"), localDirectory);
    const configured = (await readSettings()).documentsDirectory;
    const defaultDirectory =
      typeof configured === "string" && configured
        ? resolve(configured)
        : join(
            process.env.SUITELEAF_TEST_DATA ?? app.getPath("documents"),
            "SuiteLeaf",
          );
    const code = await runImportCommand(commandArgs.slice(1), {
      defaultDirectory,
      convertOffice,
      log,
      error,
    });
    app.exit(code);
  })().catch((error) => {
    console.error(error);
    app.exit(2);
  });
} else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    window?.show();
    window?.focus();
  });
  void app.whenReady().then(async () => {
    let managedText: string | null = null;
    try {
      managedText = await readFile(join(app.getPath("userData"), "update-policy.json"), "utf8");
    } catch {
      managedText = null;
    }
    const failedPath = join(app.getPath("userData"), "failed-start.json");
    const rollbackPath = join(app.getPath("userData"), "rollback-plan.json");
    try {
      let failedText: string | null = null;
      try {
        failedText = await readFile(failedPath, "utf8");
      } catch {
        failedText = null;
      }
      await consumeFailedStart({
        text: failedText,
        writePlan: (version) =>
          writeFile(rollbackPath, JSON.stringify({ version }), "utf8"),
        removeRecord: () => unlink(failedPath),
      });
    } catch {
      // A plan that cannot be stored stays for the next launch. Nothing is replaced.
    }
    let rollbackText: string | null = null;
    try {
      rollbackText = await readFile(rollbackPath, "utf8");
    } catch {
      rollbackText = null;
    }
    startReleasePoll({
      currentVersion: app.getVersion(),
      currentSchema: 5,
      currentRuntime: process.versions.node,
      currentPlatform: process.platform,
      currentOsVersion: process.getSystemVersion(),
      env: process.env,
      installerDirectory: join(app.getPath("userData"), "updates"),
      managedText,
      rollbackText,
      deviceId: await ringDeviceId(app.getPath("userData")),
    });
    const updater = initDesktopAutoUpdater({
      getWindow: () => window,
      onStatus: (status) => broadcast("updater:status", status),
    });
    if (updater.canCheckForUpdates()) {
      void updater.checkForUpdates(false);
    }
    appIcon = setupAppIcon();
    if (hideWindows) app.dock?.hide();
    if (!process.env.SUITELEAF_TEST_DATA)
      await migrateLocalData(app.getPath("userData"), localDirectory);
    store = new FileStore(localDirectory);
    await store.init();
    await initSupermailHost();
    const saved = appModeSchema.safeParse((await readSettings()).mode);
    if (saved.success) mode = saved.data;
    const configured = (await readSettings()).documentsDirectory;
    documentsDirectory =
      typeof configured === "string" && configured
        ? resolve(configured)
        : join(
            process.env.SUITELEAF_TEST_DATA ?? app.getPath("documents"),
            "SuiteLeaf",
          );
    documentsWatcher = new DocumentsDirectory(store, () => broadcast("files:changed"));
    app.on("will-quit", () => {
      documentsWatcher.close();
      store.close();
      closeSupermailHost();
    });
    registerAppProtocol();
    register("documents:get", () => documentsDirectory);
    register("documents:scan-status", () =>
      documentScan.status ?? { directory: documentsDirectory, progress: null },
    );
    register("documents:choose", async () => {
      if (mode.kind !== "single")
        throw new Error("Document folders are available in single-user mode.");
      const result = await dialog.showOpenDialog(window!, {
        title: "Document directory",
        defaultPath: documentsDirectory,
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || !result.filePaths[0]) return null;
      const next = resolve(result.filePaths[0]);
      return changeSettings(async () => {
        if (mode.kind !== "single")
          throw new Error("Document folders are available in single-user mode.");
        if (next === documentsDirectory) return next;
        const settings = await readSettings();
        await atomicWrite(
          settingsPath(),
          JSON.stringify({ ...settings, documentsDirectory: next }),
        );
        documentScan.reset();
        documentsWatcher.close();
        try {
          await store.setDocumentDirectory(next);
        } catch (error) {
          await atomicWrite(settingsPath(), JSON.stringify(settings));
          void documentsWatcher.set(documentsDirectory).catch(() => {});
          throw error;
        }
        documentsDirectory = next;
        broadcast("files:changed");
        void documentScan.start(next, (report) => documentsWatcher.set(next, report))
          .catch(() => { /* The scan status reports failures to Settings. */ });
        return next;
      });
    });
    register("documents:rescan", async () => {
      await settingsTail.catch(() => {});
      if (mode.kind !== "single")
        throw new Error("Document folders are available in single-user mode.");
      await documentScan.start(documentsDirectory, (report) =>
        documentsWatcher.set(documentsDirectory, report, { rebuild: true }),
      );
    });
    /** A "/"-separated folder path from the app, resolved inside the documents folder. */
    const documentsFolder = (folder: unknown) => {
      if (mode.kind !== "single")
        throw new Error("Folders are available in single-user mode.");
      if (typeof folder !== "string") throw new Error("Invalid folder.");
      const parts = folder.split("/").filter(Boolean);
      if (
        parts.some(
          (part) =>
            part === "." ||
            part === ".." ||
            part.startsWith(".") ||
            part.includes("\\"),
        )
      )
        throw new Error("Invalid folder.");
      return join(documentsDirectory, ...parts);
    };
    const folderName = (name: unknown) => {
      const trimmed = typeof name === "string" ? name.trim() : "";
      if (
        !trimmed ||
        trimmed === "." ||
        trimmed === ".." ||
        trimmed.length > 120
      )
        throw new Error("Choose a folder name.");
      if (trimmed.startsWith("."))
        throw new Error("Folder names cannot start with a dot.");
      if (/[/\\:\0]/.test(trimmed))
        throw new Error("Folder names cannot contain / \\ or :.");
      return trimmed;
    };
    const relativeFolder = (path: string) =>
      relative(documentsDirectory, path).split(sep).join("/");
    register("folders:list", () =>
      mode.kind === "single" ? store.folderPaths(documentsDirectory) : [],
    );
    registerFolderSelection(register, store, documentsFolder, () => window!, () => broadcast("files:changed"));
    register("folders:create", async (parent, name) => {
      const created = relativeFolder(
        await store.createFolder(documentsFolder(parent), folderName(name)),
      );
      broadcast("files:changed");
      return created;
    });
    register("folders:rename", async (folder, name) => {
      const path = documentsFolder(folder);
      if (path === documentsDirectory)
        throw new Error("Choose a folder to rename.");
      const renamed = relativeFolder(
        await store.moveFolder(path, dirname(path), folderName(name)),
      );
      broadcast("files:changed");
      return renamed;
    });
    register("folders:move", async (folder, parent) => {
      const path = documentsFolder(folder);
      if (path === documentsDirectory)
        throw new Error("Choose a folder to move.");
      const moved = relativeFolder(
        await store.moveFolder(path, documentsFolder(parent)),
      );
      broadcast("files:changed");
      return moved;
    });
    register("files:move", async (id, folder) => {
      if (typeof id !== "string") throw new Error("Invalid file ID.");
      const moved = await store.moveFile(id, documentsFolder(folder));
      broadcast("files:changed");
      return moved;
    });
    register("files:list", () => store.list());
    register("files:reveal", async (id) => {
      if (typeof id !== "string") throw new Error("Invalid file ID.");
      const path = store.savedPath(id);
      if (!path || !isAbsolute(path) || !(await stat(path).catch(() => null))?.isFile())
        throw new Error("The saved file is missing or inaccessible.");
      shell.showItemInFolder(path);
    });
    register("files:set-trashed", async (ids, trashed) => {
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || typeof trashed !== "boolean")
        throw new Error("Invalid Trash request.");
      const updated = await store.setTrashed(ids, trashed);
      broadcast("files:changed");
      return updated;
    });
    register("files:lock-metadata", (id) => {
      if (typeof id !== "string") throw new Error("Invalid file ID.");
      return store.getLockMetadata(id);
    });
    register("files:get", (id) => {
      if (typeof id !== "string") throw new Error("Invalid file ID.");
      return store.get(id);
    });
    registerSlidePackageIpc(store, authorize);
    register("files:save", async (r) => {
      const saved = await store.save(checked(r));
      broadcast("files:changed");
      return saved;
    });
    register("files:remove", async (id) => {
      if (typeof id !== "string") throw new Error("Invalid file ID.");
      const removed = await store.remove(id);
      broadcast("files:changed");
      return removed;
    });
    register("files:open", openFile);
    register("files:save-as", async (input: FileRecord) => {
      const r = checked(input);
      const ext = extensionFor(r.file.kind);
      const result = await dialog.showSaveDialog(window!, {
        defaultPath:
          mode.kind === "single"
            ? join(documentsDirectory, nativeFilename(r.file))
            : nativeFilename(r.file),
        filters: [{ name: "SuiteLeaf file", extensions: [ext] }],
      });
      if (result.canceled || !result.filePath) return null;
      const typed = kindFromName(result.filePath);
      const path =
        typed === r.file.kind || typed === null
          ? result.filePath
          : `${result.filePath}.${ext}`;
      const saved = await store.saveAs(r, path);
      broadcast("files:changed");
      return saved;
    });
    register("files:export", async (name, text) => {
      if (
        typeof name !== "string" ||
        (typeof text !== "string" && !(text instanceof Uint8Array)) ||
        text.length > 210 * 1024 * 1024
      )
        throw new Error("Invalid export.");
      const result = await dialog.showSaveDialog(window!, {
        defaultPath: filename(
          name.replace(/\.[^.]+$/, ""),
          extname(name).slice(1) || "txt",
        ),
      });
      if (result.canceled || !result.filePath) return null;
      await atomicWrite(result.filePath, text);
      return result.filePath;
    });
    register("slides:export-png", async (json: unknown) => {
      if (typeof json !== "string" || json.length > 512 * 1024 * 1024)
        throw new Error("Invalid presentation.");
      const file = parseFile(json);
      if (file.kind !== "slide")
        throw new Error("Only a presentation can be exported as PNG.");
      const chosen = await dialog.showSaveDialog(window!, {
        title: "Export slides as PNG",
        defaultPath: filename(file.title || "Slides", "png"),
        buttonLabel: "Export",
        filters: [{ name: "PNG folder", extensions: ["png"] }],
      });
      if (chosen.canceled || !chosen.filePath) return null;
      const folder = slidePngFolder(chosen.filePath);
      let names: string[] = [];
      try {
        names = await readdir(folder);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      const pictures = names.filter((name) => /^Slide\d+\.png$/i.test(name));
      if (pictures.length) {
        const replace = dialog.showMessageBoxSync(window!, {
          type: "warning",
          buttons: ["Replace", "Cancel"],
          defaultId: 1,
          cancelId: 1,
          message: "This folder already has slide pictures.",
          detail: `Replacing removes the Slide pictures in ${basename(folder)}.`,
        });
        if (replace !== 0) return null;
        await Promise.all(pictures.map((name) => unlink(join(folder, name))));
      }
      await mkdir(folder, { recursive: true });
      const slides = await renderPresentationPngs(file);
      await writeSlidePictures(folder, slides);
      return folder;
    });
    register("print", async (title?: string) => {
      if (title !== undefined && typeof title !== "string")
        throw new Error("Invalid print title.");
      const savePDF = async () => {
        const result = await dialog.showSaveDialog(window!, {
          title: "Save as PDF",
          defaultPath: filename(title || "Document", "pdf"),
          filters: [{ name: "PDF document", extensions: ["pdf"] }],
        });
        if (result.canceled || !result.filePath) return;
        const page = activePage();
        if (!page) return;
        const bytes = await page.printToPDF({
          printBackground: true,
          pageSize: "Letter",
          preferCSSPageSize: true,
        });
        const path =
          extname(result.filePath).toLowerCase() === ".pdf"
            ? result.filePath
            : `${result.filePath}.pdf`;
        await atomicWrite(path, bytes);
      };
      const page = activePage();
      if (!page) return;
      if (!(await page.getPrintersAsync()).length) {
        await savePDF();
        return;
      }
      const failure = await new Promise<string | null>((resolve) =>
        page.print(
          { printBackground: true },
          (success, reason) =>
            resolve(success || reason === "cancelled" ? null : reason),
        ),
      );
      if (failure) {
        if (/no printers/i.test(failure)) await savePDF();
        else throw new Error(failure);
      }
    });
    register("files:reload", (id) => store.reload(id));
    register("mode:get", () => mode);
    register("mode:set", (next) => changeSettings(() => setMode(next)));
    register("auth:window", (url) => {
      if (typeof url !== "string") throw new Error("Invalid sign-in address.");
      return authWindow(url, { parent: window ?? undefined, icon: appIcon });
    });
    register("updater:status", () =>
      (getDesktopAutoUpdater() ?? initDesktopAutoUpdater({ getWindow: () => window })).getStatus(),
    );
    register("updater:check", () =>
      (getDesktopAutoUpdater() ?? initDesktopAutoUpdater({ getWindow: () => window })).checkForUpdatesFromRenderer(),
    );
    register("updater:install", () => {
      (getDesktopAutoUpdater() ?? initDesktopAutoUpdater({ getWindow: () => window })).installUpdate();
    });
    registerIssueReporter(register, () => window, () => activePage());
    startupReady = true;
    createWindow();
    if (mode.kind === "single") {
      void store.setDocumentDirectory(documentsDirectory)
        .then(() => documentsWatcher.set(documentsDirectory)).catch(() => {
        /* Settings can choose another folder if this one is unavailable. */
      });
    }
  });
  app.on("activate", () => {
    if (startupReady && !window) createWindow();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
