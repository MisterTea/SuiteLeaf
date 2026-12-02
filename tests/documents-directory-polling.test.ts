import { afterEach, expect, it, vi } from "vitest";
import { watch } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { DocumentsDirectory } from "../apps/desktop/src/documents-directory";
import type { FileStore } from "../apps/desktop/src/store";
import type { DocumentScanProgress } from "../packages/core/src";

vi.mock("node:fs", () => ({ watch: vi.fn() }));
vi.mock("node:fs/promises", () => ({ mkdir: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("indexes and keeps polling when native watching is unavailable", async () => {
  vi.useFakeTimers();
  vi.mocked(watch).mockImplementation(() => {
    throw Object.assign(new Error("Watching is unsupported"), {
      code: "ENOSYS",
    });
  });
  const syncFolder = vi.fn().mockResolvedValue(false);
  const changed = vi.fn();
  const directory = new DocumentsDirectory(
    { syncFolder } as unknown as FileStore,
    changed,
  );
  const first = resolve("polling-first"),
    second = resolve("polling-second");
  try {
    await directory.set(first);
    expect(mkdir).toHaveBeenCalledWith(first, { recursive: true });
    const options = { signal: expect.any(AbortSignal) };
    expect(syncFolder).toHaveBeenCalledWith(first, undefined, undefined, options);
    await vi.advanceTimersByTimeAsync(250);
    syncFolder.mockClear();
    syncFolder.mockResolvedValueOnce(true);
    await vi.advanceTimersByTimeAsync(15000);
    expect(syncFolder).toHaveBeenCalledExactlyOnceWith(first, undefined, undefined, options);
    expect(changed).toHaveBeenCalledOnce();

    await directory.set(second);
    expect(syncFolder).toHaveBeenLastCalledWith(second, first, undefined, options);
    await vi.advanceTimersByTimeAsync(250);
    syncFolder.mockClear();
    await vi.advanceTimersByTimeAsync(15000);
    expect(syncFolder).toHaveBeenCalledExactlyOnceWith(second, undefined, undefined, options);

    directory.close();
    syncFolder.mockClear();
    await vi.advanceTimersByTimeAsync(30000);
    expect(syncFolder).not.toHaveBeenCalled();
  } finally {
    directory.close();
  }
});

it("forwards scan progress when a directory change asks for it", async () => {
  vi.mocked(watch).mockImplementation(() => {
    throw new Error("Unsupported");
  });
  const syncFolder = vi.fn(
    async (
      _directory: string,
      _previous: string | undefined,
      onProgress?: (progress: DocumentScanProgress) => void,
    ) => {
      onProgress?.({ files: 0, folders: 1, total: 2 });
      onProgress?.({ files: 2, folders: 1, total: 2 });
      return false;
    },
  );
  const onProgress = vi.fn();
  const directory = new DocumentsDirectory(
    { syncFolder } as unknown as FileStore,
    vi.fn(),
  );
  try {
    await directory.set(resolve("progress"), onProgress);
    expect(syncFolder).toHaveBeenCalledWith(resolve("progress"), undefined, onProgress, {
      signal: expect.any(AbortSignal),
    });
    expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([
      { files: 0, folders: 1, total: 2 },
      { files: 2, folders: 1, total: 2 },
    ]);
  } finally {
    directory.close();
  }
});

it("does not queue a poll of the old folder behind a folder change", async () => {
  vi.useFakeTimers();
  vi.mocked(watch).mockImplementation(() => {
    throw new Error("Unsupported");
  });
  const syncFolder = vi.fn().mockResolvedValue(false);
  const directory = new DocumentsDirectory(
    { syncFolder } as unknown as FileStore,
    vi.fn(),
  );
  const first = resolve("old-folder");
  const second = resolve("new-folder");
  try {
    await directory.set(first);
    const scan = Promise.withResolvers<boolean>();
    syncFolder.mockClear();
    syncFolder.mockReturnValueOnce(scan.promise);
    const switching = directory.set(second);
    await vi.advanceTimersByTimeAsync(16000);
    expect(syncFolder).toHaveBeenCalledExactlyOnceWith(second, first, undefined, { signal: expect.any(AbortSignal) });
    scan.resolve(true);
    await switching;
    await vi.advanceTimersByTimeAsync(250);
    expect(syncFolder).toHaveBeenLastCalledWith(second, undefined, undefined, { signal: expect.any(AbortSignal) });
  } finally {
    directory.close();
  }
});

it("still rejects an unreadable initial directory without starting polling", async () => {
  vi.useFakeTimers();
  vi.mocked(watch).mockImplementation(() => {
    throw new Error("Unsupported");
  });
  const syncFolder = vi.fn().mockRejectedValue(new Error("Folder unavailable"));
  const directory = new DocumentsDirectory(
    { syncFolder } as unknown as FileStore,
    vi.fn(),
  );
  try {
    await expect(directory.set(resolve("unavailable"))).rejects.toThrow(
      "Folder unavailable",
    );
    syncFolder.mockClear();
    await vi.advanceTimersByTimeAsync(30000);
    expect(syncFolder).not.toHaveBeenCalled();
  } finally {
    directory.close();
  }
});

it("stops a superseded scan from restoring the old directory's watcher", async () => {
  const first = resolve("previous-directory");
  const second = resolve("chosen-directory");
  let finishPrevious!: (changed: boolean) => void;
  const syncFolder = vi.fn()
    .mockImplementationOnce(() => new Promise((resolve) => { finishPrevious = resolve; }))
    .mockResolvedValue(false);
  const changed = vi.fn();
  const directory = new DocumentsDirectory({ syncFolder } as unknown as FileStore, changed);
  try {
    const previous = directory.set(first);
    await vi.waitFor(() => expect(syncFolder).toHaveBeenCalledOnce());
    const signal = syncFolder.mock.calls[0][3].signal as AbortSignal;
    await directory.set(second);
    expect(signal.aborted).toBe(true);
    finishPrevious(true);
    await previous;
    expect(watch).toHaveBeenCalledExactlyOnceWith(second, { recursive: true }, expect.any(Function));
    expect(changed).not.toHaveBeenCalled();
  } finally {
    finishPrevious?.(false);
    directory.close();
  }
});
