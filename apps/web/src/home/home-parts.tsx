import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Leaf,
  FileText,
  Sheet,
  Presentation,
  ClipboardList,
  Plus,
  CircleAlert,
  Trash2,
  FolderOpen,
  Star,
  Clock,
  Unplug,
  X,
} from "lucide-react";
import type { AndroidUpdateInfo, GoogleDriveStatus } from "@suiteleaf/core";
import { DrawingIcon, NewDrawingCard, type NewKind } from "../drawing-home";
import { formsEnabled } from "../flags";
import { forgetLeftServer, leftServer } from "../mode";
import type { LibraryFilter } from "../library-trash";

export function AndroidUpdateBanner() {
  const updater = window.suiteleaf?.updater;
  const [update, setUpdate] = useState<AndroidUpdateInfo | null>(
    () => updater?.getAvailable() ?? null,
  );
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!updater) return;
    setUpdate(updater.getAvailable());
    return updater.onAvailable((next) => setUpdate(next));
  }, [updater]);

  if (!updater || dismissed || !update) return null;

  return (
    <div className="notice" role="status">
      <span>
        SuiteLeaf <strong>v{update.version}</strong> is available.
        {error ? ` (${error})` : ""}
      </span>
      <button
        type="button"
        disabled={installing}
        onClick={() => {
          setInstalling(true);
          setError("");
          void updater
            .install()
            .catch((e) => setError(e instanceof Error ? e.message : String(e)))
            .finally(() => setInstalling(false));
        }}
      >
        {installing ? "Updating…" : "Update now"}
      </button>
      <button
        type="button"
        aria-label="Dismiss update notice"
        onClick={() => setDismissed(true)}
      >
        <X size={16} />
      </button>
    </div>
  );
}

export function GoogleDriveBanner() {
  const googleDrive = window.suiteleaf?.googleDrive;
  const [status, setStatus] = useState<GoogleDriveStatus | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!googleDrive) return;
    let cancelled = false;
    void googleDrive.status().then((s) => {
      if (!cancelled) setStatus(s);
    });
    const unsub = googleDrive.onStatus((s) => {
      if (!cancelled) setStatus(s);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [googleDrive]);

  if (!googleDrive || dismissed || !status || status.connected) return null;

  return (
    <div className="notice" role="status">
      <span>
        Connect Google Drive to sync with <strong>{status.folderName}</strong> for
        desktop editing.
        {error ? ` (${error})` : ""}
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError("");
          void googleDrive
            .signIn()
            .then((next) => setStatus(next))
            .catch((e) => setError(e instanceof Error ? e.message : String(e)))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Connecting…" : "Connect Google Drive"}
      </button>
      <button
        type="button"
        aria-label="Dismiss Google Drive notice"
        onClick={() => setDismissed(true)}
      >
        <X size={16} />
      </button>
    </div>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <span className="logo-mark">
        <Leaf size={23} />
      </span>
      SuiteLeaf
    </span>
  );
}
export function NewMenu({
  onCreate,
  folder,
}: {
  onCreate: (kind: NewKind) => void;
  /** The SuiteDrive folder new files go in, when it isn't the top level. */
  folder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const where = folder ? <small>In {folder}</small> : null;
  const pick = (kind: NewKind) => {
    setOpen(false);
    onCreate(kind);
  };
  const toggleOpen = () => {
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const maxLeft = Math.max(12, window.innerWidth - 368);
      setAnchor({
        top: Math.min(rect.bottom + 8, Math.max(12, window.innerHeight - 360)),
        left: Math.min(Math.max(12, rect.left), maxLeft),
      });
    }
    setOpen((prev) => !prev);
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const items = Array.from(
          popoverRef.current?.querySelectorAll<HTMLButtonElement>(".new-card") ?? [],
        );
        if (!items.length) return;
        event.preventDefault();
        const idx = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === "ArrowDown"
            ? items[(idx + 1) % items.length]
            : items[(idx - 1 + items.length) % items.length];
        next?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="new-menu-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggleOpen}
      >
        <Plus size={16} />
        New
      </button>
      {open
        ? createPortal(
            <div
              className="new-kind-backdrop"
              onClick={(event) => {
                if (event.target === event.currentTarget) setOpen(false);
              }}
            >
              <div
                ref={popoverRef}
                className="gdocs-dialog new-kind-dialog new-kind-popover"
                style={anchor ? { top: anchor.top, left: anchor.left } : undefined}
                role="dialog"
                aria-modal="true"
                aria-labelledby="new-kind-title"
              >
                <div className="new-kind-sheet-handle" aria-hidden="true" />
                <div className="dialog-header">
                  <h2 id="new-kind-title">What do you want to make?</h2>
                  <button
                    type="button"
                    className="dialog-close-btn"
                    aria-label="Close"
                    onClick={() => setOpen(false)}
                  >
                    <X size={18} />
                  </button>
                </div>
                <div className="new-kind-list">
                  <button type="button" className="new-card" onClick={() => pick("doc")}>
                    <span className="app-icon doc">
                      <FileText size={22} />
                    </span>
                    <span>
                      <strong>New document</strong>
                      {where ?? <small>A fresh page for your next idea</small>}
                    </span>
                  </button>
                  <button type="button" className="new-card" onClick={() => pick("sheet")}>
                    <span className="app-icon sheet">
                      <Sheet size={22} />
                    </span>
                    <span>
                      <strong>New spreadsheet</strong>
                      {where ?? <small>A little structure for the big picture</small>}
                    </span>
                  </button>
                  <button type="button" className="new-card" onClick={() => pick("slide")}>
                    <span className="app-icon slide">
                      <Presentation size={22} />
                    </span>
                    <span>
                      <strong>New presentation</strong>
                      {where ?? <small>A clean canvas for your next pitch</small>}
                    </span>
                  </button>
                  <button type="button" className="new-card" onClick={() => pick("marp")}>
                    <span className="app-icon slide">
                      <FileText size={22} />
                    </span>
                    <span>
                      <strong>New MARP deck</strong>
                      {where ?? <small>A markdown presentation, in one or two columns</small>}
                    </span>
                  </button>
                  <NewDrawingCard onCreate={pick} where={where} />
                  {formsEnabled ? (
                    <button type="button" className="new-card" onClick={() => pick("form")}>
                      <span className="app-icon form">
                        <ClipboardList size={22} />
                      </span>
                      <span>
                        <strong>New form</strong>
                        {where ?? <small>Questions and answers in one file</small>}
                      </span>
                    </button>
                  ) : null}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
export function ErrorBanner({
  error,
  onDismiss,
}: {
  error: string;
  onDismiss: () => void;
}) {
  return error ? (
    <div className="error" role="alert">
      <CircleAlert size={18} />
      {error}
      <button aria-label="Dismiss error" onClick={onDismiss}>
        ×
      </button>
    </div>
  ) : null;
}
/** One-time confirmation after disconnecting, like a "signed out" page. */
export function LeftServerNotice() {
  const [host, setHost] = useState(leftServer);
  useEffect(forgetLeftServer, []);
  return host ? (
    <div className="notice" role="status">
      <Unplug size={18} />
      <span>
        Disconnected from {host} and signed out. Files in SuiteDrive stay on the
        server; connect again to open them.
      </span>
      <button aria-label="Dismiss" onClick={() => setHost(null)}>
        ×
      </button>
    </div>
  ) : null;
}
export function LocalSidebar({
  filter,
  setFilter,
  setSort,
  demo,
}: {
  filter: LibraryFilter;
  setFilter: (filter: LibraryFilter) => void;
  setSort: (sort: { by: "name" | "edited"; desc: boolean }) => void;
  demo: boolean;
}) {
  return (
    <aside className="sidebar">
      <Logo />
      <div className="sidebar-links">
        <button
          className={filter === "recent" ? "selected" : ""}
          onClick={() => setFilter("recent")}
        >
          <Clock size={18} />
          Recents
        </button>
        <button
          className={filter === "all" ? "selected" : ""}
          onClick={() => setFilter("all")}
        >
          <FolderOpen size={18} />
          All files
        </button>
        <button
          className={filter === "starred" ? "selected" : ""}
          onClick={() => {
            setFilter("starred");
            setSort({ by: "edited", desc: true });
          }}
        >
          <Star size={18} />
          Starred
        </button>
        <button
          className={filter === "doc" ? "selected" : ""}
          onClick={() => setFilter("doc")}
        >
          <FileText size={18} />
          Documents
        </button>
        <button
          className={filter === "sheet" ? "selected" : ""}
          onClick={() => setFilter("sheet")}
        >
          <Sheet size={18} />
          Spreadsheets
        </button>
        <button
          className={filter === "slide" ? "selected" : ""}
          onClick={() => setFilter("slide")}
        >
          <Presentation size={18} />
          Presentations
        </button>
        <button
          className={filter === "drawing" ? "selected" : ""}
          onClick={() => setFilter("drawing")}
        >
          <DrawingIcon size={18} />
          Drawings
        </button>
        {formsEnabled ? (
        <button
          className={filter === "form" ? "selected" : ""}
          onClick={() => setFilter("form")}
        >
          <ClipboardList size={18} />
          Forms
        </button>
        ) : null}
        <button
          className={filter === "trash" ? "selected" : ""}
          onClick={() => setFilter("trash")}
        >
          <Trash2 size={18} />
          Trash
        </button>
      </div>
      <div className="sidebar-foot">
        <div className="local-note">
          <span className="local-dot" />
          {demo
            ? "Demo: files are saved in this browser."
            : window.suiteleaf?.platform === "android"
              ? "Your files, synced with Google Drive."
              : window.suiteleaf
                ? "Your files, on this computer."
                : "Your workspace, in this browser."}
          <small>
            {demo
              ? "Download a copy to keep your work."
              : window.suiteleaf?.platform === "android"
                ? "My Drive/SuiteLeaf · downloads on demand."
                : window.suiteleaf
                  ? "Offline ready. No account needed."
                  : "Offline ready. Download a file to back it up or move it."}
          </small>
        </div>
      </div>
    </aside>
  );
}
