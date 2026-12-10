// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const store = new Map<string, string>();
  const memory = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: memory,
    configurable: true,
  });
});
import type { DesktopBridge, DocumentScanProgress, DocumentScanStatus } from "../../packages/core/src";
import {
  DocumentSettings,
  SettingsButton,
  SettingsPage,
} from "../../apps/web/src/document-settings";
import { readAiPreferences, reloadAiPreferences } from "../../apps/web/src/ai/preferences";
import { ModeContext } from "../../apps/web/src/mode";
import * as driveFiles from "../../apps/web/src/drive/drive-files";
import { SHOWCASE_SAMPLE_DOCUMENTS } from "../../apps/web/src/sample-documents";

afterEach(() => {
  cleanup();
  delete window.suiteleaf;
});
function SettingsApp() {
  return (
    <MemoryRouter>
      <DocumentSettings />
      <Routes>
        <Route path="/" element={<SettingsButton />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Routes>
    </MemoryRouter>
  );
}
it("opens settings from the gear, selects a cloud folder, and returns to files", async () => {
  const choose = vi
    .fn()
    .mockResolvedValueOnce("/Dropbox/SuiteLeaf")
    .mockResolvedValueOnce(null);
  window.suiteleaf = {
    getDocumentsDirectory: async () => "/Users/test/Documents/SuiteLeaf",
    chooseDocumentsDirectory: choose,
    onMenu: () => () => {},
  } as unknown as DesktopBridge;
  render(<SettingsApp />);
  const user = userEvent.setup();
  const gear = screen.getByRole("button", { name: "Settings" });
  expect(gear.querySelector("svg")).toBeTruthy();
  await user.click(gear);
  expect(
    screen.getByRole("heading", { level: 1, name: "Settings" }),
  ).toBeTruthy();
  await screen.findByText("/Users/test/Documents/SuiteLeaf");
  await user.click(screen.getByRole("button", { name: "Choose folder…" }));
  await screen.findByText("/Dropbox/SuiteLeaf");
  await user.click(screen.getByRole("button", { name: "Choose folder…" }));
  expect(screen.getByText("/Dropbox/SuiteLeaf")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Back to files" }));
  expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
});
it("shows the new folder immediately and restores scan progress after leaving Settings", async () => {
  let finish: (path: string | null) => void = () => {};
  const oldFolder = "/Users/test/Documents/SuiteLeaf";
  const newFolder = "/Dropbox/SuiteLeaf";
  let status: DocumentScanStatus = { directory: oldFolder, progress: null };
  const scans = new Set<(status: DocumentScanStatus | null) => void>();
  window.suiteleaf = {
    getDocumentScanStatus: async () => status,
    chooseDocumentsDirectory: () =>
      new Promise<string | null>((resolve) => {
        finish = resolve;
      }),
    onDocumentScanStatus: (callback) => {
      scans.add(callback);
      return () => scans.delete(callback);
    },
    onMenu: () => () => {},
  } as unknown as DesktopBridge;
  render(<SettingsApp />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await screen.findByText(oldFolder);
  await user.click(screen.getByRole("button", { name: "Choose folder…" }));
  expect(screen.queryByRole("progressbar")).toBeNull();
  const emit = (progress: DocumentScanProgress | null) => {
    act(() => {
      status = { directory: newFolder, progress };
      for (const callback of scans) callback(status);
    });
  };
  emit({ files: 0, folders: 0 });
  await act(async () => finish(newFolder));
  expect(screen.getByText(newFolder)).toBeTruthy();
  const listing = screen.getByRole("progressbar", {
    name: "Looking through folders… 0 files found",
  }) as HTMLProgressElement;
  expect(listing.hasAttribute("value")).toBe(false);
  emit({ files: 1, folders: 1 });
  expect(
    screen.getByRole("progressbar", {
      name: "Looking through 1 folder… 1 file found",
    }).hasAttribute("value"),
  ).toBe(false);
  await user.click(screen.getByRole("button", { name: "Back to files" }));
  expect(scans.size).toBe(0);
  emit({ files: 1, folders: 3, total: 4 });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(await screen.findByText(newFolder)).toBeTruthy();
  const reading = await screen.findByRole("progressbar", {
    name: "Reading 1 of 4 files",
  }) as HTMLProgressElement;
  expect(reading.value).toBe(1);
  expect(reading.max).toBe(4);
  emit({ files: 1, folders: 1, total: 1 });
  expect(
    (screen.getByRole("progressbar", { name: "Reading 1 of 1 file" }) as HTMLProgressElement)
      .value,
  ).toBe(1);
  emit({ files: 0, folders: 1, total: 0 });
  const empty = screen.getByRole("progressbar", {
    name: "No documents to read",
  }) as HTMLProgressElement;
  expect(empty.value).toBe(1);
  expect(empty.max).toBe(1);
  emit(null);
  expect(screen.queryByRole("progressbar")).toBeNull();
  expect(screen.getByText(newFolder)).toBeTruthy();
});
it("rescans the current folder and shows progress while library entries are rebuilt", async () => {
  let finish: () => void = () => {};
  const scans = new Set<(status: DocumentScanStatus | null) => void>();
  const directory = "/Users/test/Documents/SuiteLeaf";
  const rescan = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  window.suiteleaf = {
    getDocumentsDirectory: async () => directory,
    chooseDocumentsDirectory: async () => null,
    rescanDocumentsDirectory: rescan,
    onDocumentScanStatus: (callback) => {
      scans.add(callback);
      return () => scans.delete(callback);
    },
    onMenu: () => () => {},
  } as unknown as DesktopBridge;
  render(<SettingsApp />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.getByText(/removes library entries from other folders/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Rescan everything" }));
  expect(rescan).toHaveBeenCalledOnce();
  const scanning = screen.getByRole("button", { name: "Scanning…" }) as HTMLButtonElement;
  const choose = screen.getByRole("button", { name: "Choose folder…" }) as HTMLButtonElement;
  expect(scanning.disabled).toBe(true);
  expect(choose.disabled).toBe(false);
  act(() => {
    for (const callback of scans) callback({ directory, progress: { files: 1, folders: 2, total: 3 } });
  });
  const bar = screen.getByRole("progressbar", {
    name: "Reading 1 of 3 files",
  }) as HTMLProgressElement;
  expect(bar.value).toBe(1);
  expect(bar.max).toBe(3);
  await act(async () => {
    for (const callback of scans) callback({ directory, progress: null });
    finish();
  });
  await screen.findByRole("button", { name: "Rescan everything" });
  expect(screen.queryByRole("progressbar")).toBeNull();
});
it("opens settings through the application settings action", async () => {
  render(<SettingsApp />);
  act(() => window.dispatchEvent(new Event("suiteleaf:settings")));
  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.getByText(/Files are saved in this browser/)).toBeTruthy();
});
it("starts with the assistant on, lets the user pick a provider, connects to a server, and checks for updates", async () => {
  localStorage.clear();
  reloadAiPreferences();
  const check = vi.fn(async () => ({
    state: "not-available" as const,
    currentVersion: "0.1.0",
    message: "SuiteLeaf is up to date (version 0.1.0).",
  }));
  window.suiteleaf = {
    ...(window.suiteleaf ?? {}),
    onMenu: () => () => {},
    desktopUpdater: {
      status: async () => ({ state: "idle", currentVersion: "0.1.0" }),
      check,
      install: async () => {},
      onStatus: () => () => {},
    },
  } as never;

  render(<SettingsApp />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.queryByRole("region", { name: "What SuiteLeaf includes" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Optional expansion" })).toBeNull();

  const assistant = screen.getByRole("checkbox", { name: "Assistant" }) as HTMLInputElement;
  expect(assistant.checked).toBe(true);
  expect(readAiPreferences().enabled).toBe(true);
  expect(readAiPreferences().provider).toBe("ollama");

  const providerSelect = screen.getByRole("combobox", { name: "AI Provider" }) as HTMLSelectElement;
  expect(providerSelect.value).toBe("ollama");
  await user.selectOptions(providerSelect, "lmstudio");
  expect(readAiPreferences().provider).toBe("lmstudio");
  expect(readAiPreferences().lmstudioServerUrl).toBe("http://localhost:1234");
  expect(readAiPreferences().lmstudioModel).toBe("gemma-4-e4b");

  await user.selectOptions(providerSelect, "claude");
  expect(readAiPreferences().provider).toBe("claude");
  expect(screen.getByLabelText("Anthropic API Key")).toBeTruthy();

  await user.click(assistant);
  expect(assistant.checked).toBe(false);
  expect(readAiPreferences().enabled).toBe(false);
  expect(localStorage.getItem("suiteleaf.ai.enabled")).toBe("0");

  await user.click(screen.getByRole("button", { name: "Connect to a server" }));
  expect(screen.getByRole("dialog", { name: "Connect to a SuiteLeaf server" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Check for updates" }));
  expect(check).toHaveBeenCalledTimes(1);
  expect(await screen.findByText("SuiteLeaf is up to date (version 0.1.0).")).toBeTruthy();
});
it("hides connect to a server when the mode cannot be switched", () => {
  render(
    <ModeContext.Provider
      value={{ mode: { kind: "single" }, locked: true, demo: true }}
    >
      <MemoryRouter initialEntries={["/settings"]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>
    </ModeContext.Provider>,
  );
  expect(screen.getByRole("checkbox", { name: "Assistant" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Connect to a server" })).toBeNull();
});
it("opens settings from the gear in cluster mode without local storage controls", async () => {
  render(
    <ModeContext.Provider
      value={{
        mode: { kind: "cluster", serverUrl: "https://suiteleaf.test" },
        locked: false,
        demo: false,
      }}
    >
      <SettingsApp />
    </ModeContext.Provider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "Assistant" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Document directory" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Connect to a server" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back to files" }));
  expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
});
it("switches to the Developer tab and creates sample documents at the root of SuiteDrive", async () => {
  const spy = vi
    .spyOn(driveFiles, "keepCreated")
    .mockImplementation(async (file) => ({ file }));
  try {
    render(
      <ModeContext.Provider
        value={{
          mode: { kind: "cluster", serverUrl: "https://suiteleaf.test" },
          locked: false,
          demo: false,
        }}
      >
        <SettingsApp />
      </ModeContext.Provider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Settings" }));

    const generalTab = screen.getByRole("tab", { name: "General" });
    const developerTab = screen.getByRole("tab", { name: "Developer" });
    expect(generalTab.getAttribute("aria-selected")).toBe("true");
    expect(developerTab.getAttribute("aria-selected")).toBe("false");

    await user.click(developerTab);
    expect(developerTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("heading", { name: "Sample documents" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Create sample documents" }));
    expect(
      await screen.findByText(
        `Created ${SHOWCASE_SAMPLE_DOCUMENTS.length} sample documents at the root of SuiteDrive.`,
      ),
    ).toBeTruthy();

    expect(spy).toHaveBeenCalledTimes(SHOWCASE_SAMPLE_DOCUMENTS.length);
    for (const call of spy.mock.calls) {
      expect(call[1]).toBeNull();
      expect(call[2]).toBe(true);
    }

    await user.click(screen.getByRole("button", { name: "Open SuiteDrive" }));
    expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
  } finally {
    spy.mockRestore();
  }
});
