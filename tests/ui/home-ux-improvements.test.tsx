// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() {
        return store.size;
      },
    },
    configurable: true,
  });
});

import { createFile } from "../../packages/core/src";
import { HomeCommandPalette } from "../../apps/web/src/home/HomeCommandPalette";
import { SettingsPage } from "../../apps/web/src/document-settings";
import { getThemeMode, setThemeMode } from "../../apps/web/src/theme";

afterEach(() => {
  cleanup();
  setThemeMode("system");
});

describe("UX improvements", () => {
  it("lets users switch between System, Light, and Dark themes in Settings", async () => {
    render(
      <MemoryRouter initialEntries={["/settings"]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    const darkRadio = screen.getByRole("radio", { name: "Dark" });
    const lightRadio = screen.getByRole("radio", { name: "Light" });
    const systemRadio = screen.getByRole("radio", { name: "System" });

    expect(systemRadio.getAttribute("aria-checked")).toBe("true");
    await user.click(darkRadio);
    expect(getThemeMode()).toBe("dark");
    expect(darkRadio.getAttribute("aria-checked")).toBe("true");

    await user.click(lightRadio);
    expect(getThemeMode()).toBe("light");
    expect(lightRadio.getAttribute("aria-checked")).toBe("true");
  });

  it("opens HomeCommandPalette with Ctrl+K, filters files and actions, and runs them", async () => {
    const onCreate = vi.fn();
    const onOpenFile = vi.fn();
    const doc = createFile("doc", "Quarterly Strategy");

    render(
      <MemoryRouter>
        <HomeCommandPalette
          onCreate={onCreate}
          records={[{ file: doc }]}
          onOpenFile={onOpenFile}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("dialog", { name: "Quick command palette" })).toBeNull();

    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog", { name: "Quick command palette" })).toBeTruthy();

    const input = screen.getByRole("textbox", { name: "Search commands and files" });
    fireEvent.change(input, { target: { value: "Quarterly" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onOpenFile).toHaveBeenCalledTimes(1);
    expect(onOpenFile.mock.calls[0][0].file.title).toBe("Quarterly Strategy");
    expect(screen.queryByRole("dialog", { name: "Quick command palette" })).toBeNull();

    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    const input2 = screen.getByRole("textbox", { name: "Search commands and files" });
    fireEvent.change(input2, { target: { value: "Mermaid" } });
    fireEvent.keyDown(input2, { key: "Enter" });
    expect(onCreate).toHaveBeenCalledWith("drawing-mermaid");
  });
});
