import { ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import type { FileStore } from "./store";

export function registerSlidePackageIpc(store: FileStore, authorize: (event: IpcMainInvokeEvent) => void) {
  const leases = new WeakMap<WebContents, Map<string, string>>();

  ipcMain.handle("slides:open-package", async (event, id: unknown) => {
    authorize(event);
    if (typeof id !== "string") throw new Error("Invalid file ID.");
    const opened = await store.openSlidePackage(id);
    if (!opened?.slideSource) return opened;
    if (event.sender.isDestroyed()) {
      await store.closeSlidePackage(id, opened.slideSource);
      return undefined;
    }
    let active = leases.get(event.sender);
    if (!active) {
      const owned = new Map<string, string>();
      leases.set(event.sender, owned);
      active = owned;
      event.sender.once("destroyed", () => {
        for (const [fileId, source] of owned) void store.closeSlidePackage(fileId, source).catch(() => {});
      });
    }
    active.set(id, opened.slideSource);
    return opened;
  });

  ipcMain.handle("slides:read-media", (event, id: unknown, hash: unknown, source: unknown) => {
    authorize(event);
    if (typeof id !== "string" || typeof source !== "string" || typeof hash !== "string" ||
        !/^[a-f0-9]{64}$/.test(hash) || leases.get(event.sender)?.get(id) !== source) return null;
    return store.readSlideMedia(id, hash, source);
  });

  ipcMain.handle("slides:close-package", (event, id: unknown, source: unknown) => {
    authorize(event);
    const active = leases.get(event.sender);
    if (typeof id !== "string" || typeof source !== "string" || active?.get(id) !== source) return;
    active.delete(id);
    return store.closeSlidePackage(id, source);
  });
}
