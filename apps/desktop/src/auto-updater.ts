import {
  app,
  autoUpdater as nativeAutoUpdater,
  dialog,
  shell,
  type BrowserWindow,
  type MessageBoxOptions,
} from "electron";
import { autoUpdater, type AppUpdater, type ProgressInfo, type UpdateInfo } from "electron-updater";
import type { DesktopUpdateStatus } from "@suiteleaf/core";

export interface AutoUpdaterOptions {
  updater?: AppUpdater;
  nativeUpdater?: Pick<typeof nativeAutoUpdater, "on">;
  appInstance?: typeof app;
  dialogInstance?: typeof dialog;
  owner?: string;
  repo?: string;
  checkIntervalMs?: number;
  isPackaged?: boolean;
  getWindow?: () => BrowserWindow | null | undefined;
  onStatus?: (status: DesktopUpdateStatus) => void;
}

const DEFAULT_OWNER = "MisterTea";
const DEFAULT_REPO = "SuiteLeaf";
const DEFAULT_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours

export class DesktopAutoUpdater {
  private updater?: AppUpdater;
  private nativeUpdater?: AutoUpdaterOptions["nativeUpdater"];
  private pendingMacUpdate?: UpdateInfo;
  private appInstance: typeof app;
  private dialogInstance: typeof dialog;
  private owner: string;
  private repo: string;
  private isPackaged: boolean;
  private getWindow?: () => BrowserWindow | null | undefined;
  private onStatusCallback?: (status: DesktopUpdateStatus) => void;
  private manualCheck = false;
  private intervalTimer?: ReturnType<typeof setInterval>;
  private status: DesktopUpdateStatus;

  constructor(options: AutoUpdaterOptions = {}) {
    this.appInstance = options.appInstance ?? app;
    this.dialogInstance = options.dialogInstance ?? dialog;
    this.owner = options.owner ?? process.env.SUITELEAF_GITHUB_OWNER ?? DEFAULT_OWNER;
    this.repo = options.repo ?? process.env.SUITELEAF_GITHUB_REPO ?? DEFAULT_REPO;
    // The branded development binary reports isPackaged when it launches source code.
    this.isPackaged = options.isPackaged ?? (this.appInstance?.isPackaged === true && !process.defaultApp);
    this.nativeUpdater =
      options.nativeUpdater ??
      (process.platform === "darwin" && this.isPackaged && !options.updater
        ? nativeAutoUpdater
        : undefined);
    this.getWindow = options.getWindow;
    this.onStatusCallback = options.onStatus;
    this.status = {
      state: "idle",
      currentVersion: this.appInstance?.getVersion?.() ?? "0.1.0",
    };

    if (options.updater) {
      this.updater = options.updater;
    } else {
      try {
        this.updater = autoUpdater;
      } catch {
        // Updater may not be available in non-standard runtimes or unit test environments
      }
    }

    if (this.updater) {
      this.configure();
      this.registerEvents();
    }

    if (options.checkIntervalMs !== 0 && this.canCheckForUpdates()) {
      const interval = options.checkIntervalMs ?? DEFAULT_INTERVAL_MS;
      this.intervalTimer = setInterval(() => {
        void this.checkForUpdates(false);
      }, interval);
    }
  }

  private setStatus(next: Partial<DesktopUpdateStatus>): DesktopUpdateStatus {
    this.status = {
      ...this.status,
      ...next,
      currentVersion: this.appInstance?.getVersion?.() ?? this.status.currentVersion,
    };
    this.onStatusCallback?.(this.status);
    return this.status;
  }

  public getStatus(): DesktopUpdateStatus {
    return this.status;
  }

  public canCheckForUpdates(): boolean {
    return this.isPackaged || !!process.env.SUITELEAF_UPDATE_DEV;
  }

  private updateAvailableMessage(version: string): string {
    const message = `Version ${version} is available.`;
    return this.isPackaged ? `${message} Downloading…` : message;
  }

  private configure(): void {
    if (!this.updater) return;
    try {
      // A development check can read the release feed without a packaged download cache.
      this.updater.forceDevUpdateConfig = !this.isPackaged && this.canCheckForUpdates();
      this.updater.autoDownload = this.isPackaged;
      this.updater.autoInstallOnAppQuit = this.isPackaged;
      this.updater.setFeedURL({
        provider: "github",
        owner: this.owner,
        repo: this.repo,
      });
    } catch {
      // Configuration failure in test environment
    }
  }

  private registerEvents(): void {
    if (!this.updater) return;
    this.updater.on("checking-for-update", () => {
      this.setStatus({ state: "checking", message: "Checking GitHub Releases…" });
    });

    this.updater.on("update-available", (info: UpdateInfo) => {
      this.setStatus({
        state: "available",
        availableVersion: info.version,
        message: this.updateAvailableMessage(info.version),
      });
      if (this.manualCheck) {
        this.manualCheck = false;
        const window = this.getWindow?.() ?? null;
        void this.dialogInstance.showMessageBox(window as never, {
          type: "info",
          title: "Update Available",
          message: this.isPackaged
            ? `A new version of SuiteLeaf (${info.version}) is available. Downloading in the background…`
            : this.updateAvailableMessage(info.version),
          buttons: ["OK"],
        });
      }
    });

    this.updater.on("update-not-available", () => {
      const version = this.appInstance?.getVersion?.() ?? "";
      this.setStatus({
        state: "not-available",
        availableVersion: undefined,
        percent: undefined,
        message: version
          ? `SuiteLeaf is up to date (version ${version}).`
          : "SuiteLeaf is up to date.",
      });
      if (this.manualCheck) {
        this.manualCheck = false;
        const window = this.getWindow?.() ?? null;
        void this.dialogInstance.showMessageBox(window as never, {
          type: "info",
          title: "No Updates Available",
          message: version
            ? `SuiteLeaf is up to date (version ${version}).`
            : "SuiteLeaf is up to date.",
          buttons: ["OK"],
        });
      }
    });

    this.updater.on("download-progress", (progress: ProgressInfo) => {
      this.setStatus({
        state: "downloading",
        percent: Math.round(progress.percent ?? 0),
        message: `Downloading update (${Math.round(progress.percent ?? 0)}%)…`,
      });
    });

    this.updater.on("error", (err: Error) => {
      if (this.pendingMacUpdate) {
        this.pendingMacUpdate = undefined;
        this.manualCheck = false;
        void this.showMacUpdateError(err);
        return;
      }
      this.setStatus({
        state: "error",
        message: `Unable to check for updates: ${err?.message || "Unknown error"}`,
      });
      if (this.manualCheck) {
        this.manualCheck = false;
        const window = this.getWindow?.() ?? null;
        void this.dialogInstance.showMessageBox(window as never, {
          type: "error",
          title: "Update Check Failed",
          message: `Unable to check for updates: ${err?.message || "Unknown error"}`,
          buttons: ["OK"],
        });
      }
    });

    this.updater.on("update-downloaded", (info: UpdateInfo) => {
      if (this.nativeUpdater) {
        // The ZIP has arrived, but Squirrel still needs to verify and stage it.
        this.pendingMacUpdate = info;
        this.setStatus({
          state: "downloading",
          availableVersion: info.version,
          percent: 100,
          message: `Preparing version ${info.version} for installation…`,
        });
        return;
      }
      void this.showUpdateReady(info);
    });

    this.nativeUpdater?.on("update-downloaded", () => {
      const info = this.pendingMacUpdate;
      this.pendingMacUpdate = undefined;
      if (info) void this.showUpdateReady(info);
    });
  }

  private async showUpdateReady(info: UpdateInfo): Promise<void> {
    this.setStatus({
      state: "downloaded",
      availableVersion: info.version,
      percent: 100,
      message: `Version ${info.version} is ready to install.`,
    });
    const window = this.getWindow?.();
    const options: MessageBoxOptions = {
      type: "info",
      title: "Update Ready",
      message: `SuiteLeaf version ${info.version} has been downloaded. Restart now to install the update?`,
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1,
    };
    const { response } = await (window
      ? this.dialogInstance.showMessageBox(window, options)
      : this.dialogInstance.showMessageBox(options));
    if (response === 0 && this.status.availableVersion === info.version) this.installUpdate();
  }

  private async showMacUpdateError(error: Error): Promise<void> {
    const message = "macOS could not prepare the SuiteLeaf update. You can install it manually from GitHub Releases.";
    this.setStatus({ state: "error", message, percent: undefined });
    const window = this.getWindow?.();
    const options: MessageBoxOptions = {
      type: "error",
      title: "Update Could Not Be Prepared",
      message,
      detail: error.message,
      buttons: ["Open GitHub Releases", "Close"],
      defaultId: 0,
      cancelId: 1,
    };
    const { response } = await (window
      ? this.dialogInstance.showMessageBox(window, options)
      : this.dialogInstance.showMessageBox(options));
    if (response === 0) {
      const url = `https://github.com/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}/releases`;
      await shell.openExternal(url);
    }
  }

  public async checkForUpdates(manual = false): Promise<void> {
    if (this.pendingMacUpdate) return;
    if (!this.canCheckForUpdates()) {
      this.setStatus({
        state: "unavailable",
        message: "Automatic updates are only available in packaged releases of SuiteLeaf.",
      });
      if (manual) {
        const window = this.getWindow?.() ?? null;
        await this.dialogInstance.showMessageBox(window as never, {
          type: "info",
          title: "Check for Updates",
          message: "Automatic updates are only available in packaged releases of SuiteLeaf.",
          buttons: ["OK"],
        });
      }
      return;
    }

    if (!this.updater) return;

    this.manualCheck = manual;
    this.setStatus({ state: "checking", message: "Checking GitHub Releases…" });
    try {
      await this.updater.checkForUpdates();
    } catch (err) {
      if (this.status.state === "error") return;
      this.setStatus({
        state: "error",
        message: `Unable to check for updates: ${(err as Error)?.message || "Unknown error"}`,
      });
      if (manual) {
        this.manualCheck = false;
        const window = this.getWindow?.() ?? null;
        await this.dialogInstance.showMessageBox(window as never, {
          type: "error",
          title: "Update Check Failed",
          message: `Unable to check for updates: ${(err as Error)?.message || "Unknown error"}`,
          buttons: ["OK"],
        });
      }
    }
  }

  /** Run an update check triggered from the Settings page (no blocking modal dialogs). */
  public async checkForUpdatesFromRenderer(): Promise<DesktopUpdateStatus> {
    if (this.pendingMacUpdate) return this.status;
    if (!this.canCheckForUpdates()) {
      return this.setStatus({
        state: "unavailable",
        message: "Automatic updates are only available in packaged releases of SuiteLeaf.",
      });
    }
    if (!this.updater) {
      return this.setStatus({
        state: "error",
        message: "Updater is not available in this build.",
      });
    }
    this.manualCheck = false;
    this.setStatus({ state: "checking", message: "Checking GitHub Releases…" });
    try {
      const result = await this.updater.checkForUpdates();
      const info = result?.updateInfo;
      if (
        info?.version &&
        info.version !== this.status.currentVersion &&
        this.status.state === "checking"
      ) {
        return this.setStatus({
          state: "available",
          availableVersion: info.version,
          message: this.updateAvailableMessage(info.version),
        });
      }
      if (this.status.state === "checking") {
        return this.setStatus({
          state: "not-available",
          availableVersion: undefined,
          message: `SuiteLeaf is up to date (version ${this.status.currentVersion}).`,
        });
      }
      return this.status;
    } catch (err) {
      if (this.status.state === "error") return this.status;
      return this.setStatus({
        state: "error",
        message: `Unable to check for updates: ${(err as Error)?.message || "Unknown error"}`,
      });
    }
  }

  public installUpdate(): void {
    if (this.status.state === "downloaded") this.updater?.quitAndInstall();
  }

  public stop(): void {
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = undefined;
    }
  }
}

let instance: DesktopAutoUpdater | undefined;

export function initDesktopAutoUpdater(options?: AutoUpdaterOptions): DesktopAutoUpdater {
  if (!instance) {
    instance = new DesktopAutoUpdater(options);
  }
  return instance;
}

export function getDesktopAutoUpdater(): DesktopAutoUpdater | undefined {
  return instance;
}
