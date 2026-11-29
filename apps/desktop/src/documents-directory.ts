import { watch, type FSWatcher } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { DocumentScanProgress } from "@suiteleaf/core";
import type { FileStore } from "./store";

/** Native notifications plus reconciliation for cloud clients that drop events. */
export class DocumentsDirectory {
  private watcher?: FSWatcher;
  private timer?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;
  private directory?: string;
  private controller?: AbortController;
  constructor(
    private store: FileStore,
    private changed: () => void,
  ) {}
  async set(
    directory: string,
    onProgress?: (progress: DocumentScanProgress) => void,
    options?: { rebuild?: boolean },
  ) {
    const next = resolve(directory);
    const previous = this.directory;
    this.close();
    this.directory = next;
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    try {
      await mkdir(next, { recursive: true });
      signal.throwIfAborted();
      const changed = await this.store.syncFolder(next, previous, onProgress, { ...options, signal });
      signal.throwIfAborted();
      const schedule = () => this.schedule(next, signal);
      try {
        this.watcher = watch(next, { recursive: true }, schedule);
        this.watcher.on("error", schedule);
      } catch {
        // Initial indexing and periodic reconciliation also work without native notifications.
        this.watcher?.close();
        this.watcher = undefined;
      }
      this.poll = setInterval(schedule, 15000);
      this.poll.unref();
      if (changed || options?.rebuild) this.changed();
      // Catch changes made while the initial snapshot was being read.
      schedule();
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
  private schedule(directory: string, signal: AbortSignal) {
    if (signal.aborted) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.store
        .syncFolder(directory, undefined, undefined, { signal })
        .then((changed) => {
          if (changed && !signal.aborted) this.changed();
        })
        .catch(() => {
          /* Keep the last registry while the folder is unavailable. */
        });
    }, 250);
    this.timer.unref();
  }
  close() {
    this.controller?.abort();
    this.watcher?.close();
    clearTimeout(this.timer);
    clearInterval(this.poll);
    this.directory = undefined;
    this.watcher = undefined;
  }
}
