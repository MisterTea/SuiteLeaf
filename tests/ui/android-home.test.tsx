// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createFile, type DesktopBridge, type FileRecord } from "@suiteleaf/core";
import { createAndroidUpdaterBridge } from "../../apps/web/src/android/android-updater";
import { AndroidHome } from "../../apps/web/src/home/AndroidHome";

describe("AndroidHome", () => {
  const records = new Map<string, FileRecord>();

  beforeEach(() => {
    records.clear();
    const doc = createFile("doc", "Trip Plan");
    records.set(doc.id, { file: doc, path: "content://com.google.android.apps.docs.storage/document/1" });

    const bridge: Partial<DesktopBridge> = {
      platform: "android",
      list: vi.fn(async () => Array.from(records.values())),
      get: vi.fn(async (id: string) => records.get(id)),
      save: vi.fn(async (record: FileRecord) => {
        records.set(record.file.id, record);
        return record;
      }),
      remove: vi.fn(async (id: string) => {
        records.delete(id);
      }),
      open: vi.fn(async () => {
        const opened = createFile("slide", "Drive Deck");
        const rec: FileRecord = {
          file: opened,
          path: "content://com.google.android.apps.docs.storage/document/2",
        };
        records.set(opened.id, rec);
        return rec;
      }),
      onFilesChanged: vi.fn(() => () => {}),
    };
    (window as unknown as { suiteleaf?: DesktopBridge }).suiteleaf = bridge as DesktopBridge;
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { suiteleaf?: DesktopBridge }).suiteleaf;
  });

  it("shows Open a file, Create new actions, and Linked recent files without SuiteDrive sidebar", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<AndroidHome />} />
          <Route path="/file/:id" element={<div>Opened editor</div>} />
          <Route path="/settings" element={<div>Settings view</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole("button", { name: /Open a file/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Document" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Spreadsheet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Presentation" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Drawing" })).toBeTruthy();
    expect(screen.queryByText(/Connect Google Drive/i)).toBeNull();

    await waitFor(() => {
      expect(screen.getByText("Trip Plan")).toBeTruthy();
      expect(screen.getByText(/Linked file/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Open a file/i }));
    await waitFor(() => {
      expect(screen.getByText("Opened editor")).toBeTruthy();
    });
  });

  it("creates a new document and navigates to the editor", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<AndroidHome />} />
          <Route path="/file/:id" element={<div>Created editor</div>} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Document" }));
    await waitFor(() => {
      expect(screen.getByText("Created editor")).toBeTruthy();
    });
  });

  it("offers the update found at startup and installs it only when tapped", async () => {
    const check = vi.fn(async () => ({ value: { version: "0.2.3", body: "" } }));
    const install = vi.fn(async () => {});
    install.mockRejectedValueOnce(new Error("Could not download the update"));
    const updater = createAndroidUpdaterBridge({ check, install }, { autoStart: false });
    window.suiteleaf!.updater = updater;
    render(<MemoryRouter><AndroidHome /></MemoryRouter>);
    expect(screen.queryByRole("region", { name: "App update" })).toBeNull();

    await act(() => updater.checkAutomatically());
    expect(check).toHaveBeenCalledWith({ manual: false, startup: true });
    const banner = screen.getByRole("region", { name: "App update" });
    expect(within(banner).getByRole("status").textContent).toContain("SuiteLeaf 0.2.3");
    expect(install).not.toHaveBeenCalled();

    fireEvent.click(within(banner).getByRole("button", { name: "Install update" }));
    expect((await within(banner).findByRole("alert")).textContent).toBe("Could not download the update");
    await act(async () => fireEvent.click(within(banner).getByRole("button", { name: "Install update" })));
    expect(install).toHaveBeenCalledTimes(2);
    expect(within(banner).queryByRole("alert")).toBeNull();
  });

  it("shows progress after file selection and ignores a cancelled open that finishes late", async () => {
    const open = vi.mocked(window.suiteleaf!.open);
    let selected!: () => void;
    let finish!: (record: FileRecord) => void;
    let signal: AbortSignal | undefined;
    open.mockImplementationOnce((options) => {
      selected = options!.onSelected!;
      signal = options?.signal;
      return new Promise((resolve) => { finish = resolve; });
    });
    open.mockRejectedValueOnce(new Error("Could not read file: provider offline"));
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<AndroidHome />} />
          <Route path="/file/:id" element={<div>Opened editor</div>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByText("Trip Plan");
    fireEvent.click(screen.getByRole("button", { name: /Open a file/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => selected());
    const dialog = screen.getByRole("dialog", { name: "Opening file" });
    expect(within(dialog).getByRole("progressbar")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Open a file/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("provider offline");
    await act(async () => finish({ file: createFile("doc", "Late file") }));
    expect(screen.queryByText("Opened editor")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps a linked recent file in the opening dialog until it is ready", async () => {
    let finish!: (record: FileRecord) => void;
    const openRecent = vi.fn<NonNullable<DesktopBridge["openRecent"]>>(
      () => new Promise((resolve) => { finish = resolve; }),
    );
    window.suiteleaf!.openRecent = openRecent;
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<AndroidHome />} />
          <Route path="/file/:id" element={<div>Opened editor</div>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Trip Plan/ }));
    const record = [...records.values()][0];
    expect(openRecent).toHaveBeenCalledWith(record.file.id, expect.any(AbortSignal));
    expect(screen.getByRole("dialog", { name: "Opening Trip Plan" })).toBeTruthy();
    expect(screen.queryByText("Opened editor")).toBeNull();
    await act(async () => finish(record));
    expect(await screen.findByText("Opened editor")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
