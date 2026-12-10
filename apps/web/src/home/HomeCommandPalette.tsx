import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  FileText,
  LayoutTemplate,
  Monitor,
  Moon,
  Presentation,
  Search,
  Settings,
  Sheet,
  Sun,
  X,
} from "lucide-react";
import type { FileRecord } from "@suiteleaf/core";
import { setThemeMode } from "../theme";
import type { NewKind } from "../drawing-home";

interface PaletteItem {
  id: string;
  label: string;
  group: "Actions" | "Files" | "Appearance";
  hint?: string;
  run: () => void;
}

/**
 * Global Command Palette for Home / SuiteDrive (`Cmd+K` / `Ctrl+K`).
 * Adapts to a full-width top-anchored sheet on narrow mobile screens so the
 * virtual keyboard never obscures the input or top results.
 */
export function HomeCommandPalette({
  onCreate,
  records = [],
  onOpenFile,
}: {
  onCreate: (kind: NewKind) => void;
  records?: FileRecord[];
  onOpenFile?: (record: FileRecord) => void;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((prev) => !prev);
        setQuery("");
        setSelected(0);
      } else if (open && event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      queueMicrotask(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      setOpen(false);
      fn();
    };
    const base: PaletteItem[] = [
      {
        id: "new-doc",
        label: "New document",
        group: "Actions",
        hint: "Docs",
        run: closeAnd(() => onCreate("doc")),
      },
      {
        id: "new-sheet",
        label: "New spreadsheet",
        group: "Actions",
        hint: "Sheets",
        run: closeAnd(() => onCreate("sheet")),
      },
      {
        id: "new-slide",
        label: "New presentation",
        group: "Actions",
        hint: "Slides",
        run: closeAnd(() => onCreate("slide")),
      },
      {
        id: "new-marp",
        label: "New MARP deck",
        group: "Actions",
        hint: "Slides",
        run: closeAnd(() => onCreate("marp")),
      },
      {
        id: "new-drawing-mermaid",
        label: "New Mermaid diagram",
        group: "Actions",
        hint: "Drawings",
        run: closeAnd(() => onCreate("drawing-mermaid")),
      },
      {
        id: "new-drawing-svg",
        label: "New SVG drawing",
        group: "Actions",
        hint: "Drawings",
        run: closeAnd(() => onCreate("drawing-svg")),
      },
      {
        id: "templates",
        label: "Open Template Gallery",
        group: "Actions",
        run: closeAnd(() => navigate("/templates")),
      },
      {
        id: "settings",
        label: "Open Settings",
        group: "Actions",
        run: closeAnd(() => navigate("/settings")),
      },
      {
        id: "theme-system",
        label: "Theme: System",
        group: "Appearance",
        run: closeAnd(() => setThemeMode("system")),
      },
      {
        id: "theme-light",
        label: "Theme: Light",
        group: "Appearance",
        run: closeAnd(() => setThemeMode("light")),
      },
      {
        id: "theme-dark",
        label: "Theme: Dark",
        group: "Appearance",
        run: closeAnd(() => setThemeMode("dark")),
      },
    ];
    const fileItems: PaletteItem[] = records
      .filter((r) => !r.trashedAt)
      .slice(0, 25)
      .map((r) => ({
        id: `file-${r.file.id}`,
        label: r.file.title,
        group: "Files" as const,
        hint: r.file.kind,
        run: closeAnd(() =>
          onOpenFile ? onOpenFile(r) : navigate(`/file/${r.file.id}`),
        ),
      }));
    const q = query.trim().toLowerCase();
    const all = [...fileItems, ...base];
    if (!q) return all.slice(0, 12);
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.hint?.toLowerCase().includes(q) ?? false),
    );
  }, [navigate, onCreate, onOpenFile, query, records]);

  if (!open) return null;

  const activeIndex = items.length ? Math.min(selected, items.length - 1) : -1;

  const iconFor = (item: PaletteItem) => {
    if (item.id === "theme-dark") return <Moon size={15} aria-hidden="true" />;
    if (item.id === "theme-light") return <Sun size={15} aria-hidden="true" />;
    if (item.id === "theme-system") return <Monitor size={15} aria-hidden="true" />;
    if (item.id === "settings") return <Settings size={15} aria-hidden="true" />;
    if (item.id === "templates") return <LayoutTemplate size={15} aria-hidden="true" />;
    if (item.hint === "sheet" || item.hint === "Sheets")
      return <Sheet size={15} aria-hidden="true" />;
    if (item.hint === "slide" || item.hint === "Slides")
      return <Presentation size={15} aria-hidden="true" />;
    return <FileText size={15} aria-hidden="true" />;
  };

  return createPortal(
    <div
      className="home-palette-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      <div
        className="home-palette"
        role="dialog"
        aria-modal="true"
        aria-label="Quick command palette"
      >
        <div className="home-palette-input-row">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            aria-label="Search commands and files"
            placeholder="Jump to a file, create new, or switch theme…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && items.length) {
                e.preventDefault();
                setSelected((prev) => (prev + 1) % items.length);
              } else if (e.key === "ArrowUp" && items.length) {
                e.preventDefault();
                setSelected((prev) => (prev - 1 + items.length) % items.length);
              } else if (e.key === "Enter" && activeIndex >= 0) {
                e.preventDefault();
                items[activeIndex].run();
              }
            }}
          />
          <button
            type="button"
            className="home-palette-close"
            aria-label="Close command palette"
            onClick={() => setOpen(false)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="home-palette-list" role="listbox">
          {items.length === 0 ? (
            <p className="home-palette-empty">No matching commands or files.</p>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={`home-palette-item${idx === activeIndex ? " selected" : ""}`}
                onMouseEnter={() => setSelected(idx)}
                onClick={item.run}
              >
                <span className="home-palette-item-left">
                  {iconFor(item)}
                  <span>{item.label}</span>
                </span>
                <span className="home-palette-item-meta">
                  {item.hint ?? item.group}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
