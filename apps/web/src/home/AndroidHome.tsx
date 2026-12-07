import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FileText,
  FolderOpen,
  Leaf,
  PenTool,
  Presentation,
  Settings,
  Table2,
  Trash2,
} from "lucide-react";
import {
  createFile,
  type AndroidUpdateInfo,
  type FileRecord,
  type Kind,
} from "@suiteleaf/core";
import { storage } from "../storage";
import { message } from "../error-message";
import { OpeningDialog } from "../drive/drive-dialog";
import { stageAndroidFile } from "../android/opened-file";
import "./android-home.css";

const NEW_ITEMS: { kind: Kind; label: string; title: string }[] = [
  { kind: "doc", label: "Document", title: "Untitled document" },
  { kind: "sheet", label: "Spreadsheet", title: "Untitled spreadsheet" },
  { kind: "slide", label: "Presentation", title: "Untitled presentation" },
  { kind: "drawing", label: "Drawing", title: "Untitled drawing" },
];

function KindIcon({ kind }: { kind: Kind }) {
  switch (kind) {
    case "sheet":
      return <Table2 size={20} aria-hidden="true" />;
    case "slide":
      return <Presentation size={20} aria-hidden="true" />;
    case "drawing":
      return <PenTool size={20} aria-hidden="true" />;
    default:
      return <FileText size={20} aria-hidden="true" />;
  }
}

function formatUpdated(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Focused Android main page: open any file from Google Drive or device storage
 * via Android's system file picker, create a new document/sheet/slide/drawing,
 * or reopen recent files without the full SuiteDrive browser.
 */
export function AndroidHome() {
  const navigate = useNavigate();
  const [files, setFiles] = useState<FileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const openRequest = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const updater = window.suiteleaf?.updater;
  const [update, setUpdate] = useState<AndroidUpdateInfo | null>(() => updater?.getAvailable() ?? null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState("");

  useEffect(() => {
    if (!updater) return;
    const unsubscribe = updater.onAvailable(setUpdate);
    setUpdate(updater.getAvailable());
    return unsubscribe;
  }, [updater]);

  const installUpdate = async () => {
    if (!updater || installingUpdate) return;
    setInstallingUpdate(true);
    setUpdateError("");
    try {
      await updater.install();
    } catch (err) {
      setUpdateError(message(err));
    } finally {
      setInstallingUpdate(false);
    }
  };

  const activeStorage = () => window.suiteleaf ?? storage;

  const refresh = useCallback(async () => {
    try {
      const all = await activeStorage().list();
      const visible = all
        .filter((r) => !r.trashedAt)
        .sort((a, b) =>
          (b.file.updatedAt ?? "").localeCompare(a.file.updatedAt ?? ""),
        );
      setFiles(visible);
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unsub = window.suiteleaf?.onFilesChanged?.(() => void refresh());
    return () => unsub?.();
  }, [refresh]);

  useEffect(() => () => openRequest.current?.abort(), []);

  const openFile = async (
    load: (signal: AbortSignal) => Promise<FileRecord | null | undefined>,
    name: string | null = null,
  ) => {
    if (openRequest.current) return;
    const controller = new AbortController();
    openRequest.current = controller;
    setOpening(name);
    setError("");
    try {
      const record = await load(controller.signal);
      if (record && !controller.signal.aborted) {
        stageAndroidFile(record);
        void navigate(`/file/${record.file.id}`);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e));
    } finally {
      if (openRequest.current === controller && !controller.signal.aborted) {
        openRequest.current = null;
        setOpening(null);
      }
    }
  };
  const handleOpen = () => {
    const bridge = window.suiteleaf;
    if (!bridge) return;
    return openFile((signal) => bridge.open({
      signal,
      onSelected: () => {
        if (!signal.aborted) setOpening("file");
      },
    }));
  };

  const handleOpenRecent = (recent: FileRecord) =>
    openFile(async (signal) => {
      const id = recent.file.id;
      const bridge = window.suiteleaf;
      const record = bridge?.openRecent
        ? await bridge.openRecent(id, signal)
        : await activeStorage().get(id);
      if (!record) throw new Error("This file could not be found.");
      return record;
    }, recent.file.title || "file");

  const cancelOpen = () => {
    openRequest.current?.abort();
    openRequest.current = null;
    setOpening(null);
  };

  const handleCreate = async (kind: Kind, defaultTitle: string) => {
    setError("");
    try {
      const file = createFile(kind, defaultTitle);
      const saved = await activeStorage().save({ file });
      void navigate(`/file/${saved.file.id}`);
    } catch (e) {
      setError(message(e));
    }
  };

  const handleRemove = async (id: string) => {
    setError("");
    try {
      await activeStorage().remove(id);
      setFiles((prev) => prev.filter((r) => r.file.id !== id));
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <div className="android-home" inert={opening !== null}>
      {opening !== null && <OpeningDialog name={opening} onCancel={cancelOpen} />}
      <header className="android-home-header">
        <span className="logo">
          <span className="logo-mark">
            <Leaf size={23} aria-hidden="true" />
          </span>
          SuiteLeaf
        </span>
        <button
          type="button"
          className="android-home-settings"
          aria-label="Settings"
          onClick={() => void navigate("/settings")}
        >
          <Settings size={20} aria-hidden="true" />
        </button>
      </header>

      <main className="android-home-main">
        {update && updater ? (
          <section className="android-home-update" aria-label="App update">
            <div className="android-home-update-actions">
              <p role="status">SuiteLeaf {update.version} is available.</p>
              <button type="button" disabled={installingUpdate} onClick={() => void installUpdate()}>
                {installingUpdate ? "Downloading update…" : "Install update"}
              </button>
            </div>
            {updateError ? <p className="android-home-error" role="alert">{updateError}</p> : null}
          </section>
        ) : null}
        {error ? (
          <div className="android-home-error" role="alert">
            {error}
          </div>
        ) : null}

        <section className="android-home-open" aria-label="Open file">
          <button
            type="button"
            className="android-open-btn"
            onClick={() => void handleOpen()}
          >
            <FolderOpen size={22} aria-hidden="true" />
            <span>
              <strong>Open a file</strong>
              <small>Google Drive, device storage, or cloud apps</small>
            </span>
          </button>
        </section>

        <section className="android-home-create" aria-labelledby="android-create-heading">
          <h2 id="android-create-heading">Create new</h2>
          <div className="android-create-grid">
            {NEW_ITEMS.map(({ kind, label, title }) => (
              <button
                key={kind}
                type="button"
                className={`android-create-card kind-${kind}`}
                onClick={() => void handleCreate(kind, title)}
              >
                <span className="android-create-icon">
                  <KindIcon kind={kind} />
                </span>
                <span>{label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="android-home-recents" aria-labelledby="android-recents-heading">
          <h2 id="android-recents-heading">Recent files</h2>
          {loading ? (
            <p className="android-home-empty">Loading…</p>
          ) : files.length === 0 ? (
            <p className="android-home-empty">
              No recent files yet. Open a file from Google Drive or create a new one above.
            </p>
          ) : (
            <ul className="android-recents-list">
              {files.map((record) => {
                const linked = Boolean(record.path?.startsWith("content://"));
                return (
                  <li key={record.file.id} className="android-recent-row">
                    <button
                      type="button"
                      className="android-recent-open"
                      onClick={() => void handleOpenRecent(record)}
                    >
                      <span className={`android-recent-icon kind-${record.file.kind}`}>
                        <KindIcon kind={record.file.kind} />
                      </span>
                      <span className="android-recent-meta">
                        <strong>{record.file.title || "Untitled"}</strong>
                        <small>
                          {linked ? "Linked file" : "On device"}
                          {record.file.updatedAt ? ` · ${formatUpdated(record.file.updatedAt)}` : ""}
                        </small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="android-recent-remove"
                      aria-label={`Remove ${record.file.title || "Untitled"}`}
                      onClick={() => void handleRemove(record.file.id)}
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
