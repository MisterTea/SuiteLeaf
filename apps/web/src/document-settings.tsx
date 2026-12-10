import { useEffect, useState } from "react";
import { ArrowLeft, Code2, Download, FolderPlus, LogIn, Monitor, Moon, RefreshCw, Settings, Sun } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { AndroidUpdateInfo, DesktopUpdateStatus, DocumentScanProgress, DocumentScanStatus, GoogleDriveStatus } from "@suiteleaf/core";
import { AssistantOptIn, AssistantProviderSettings } from "./ai/assistant-settings";
import { AndroidAiSettings } from "./android/AndroidAiSettings";
import { ConnectDialog } from "./drive/SignIn";
import { useMode } from "./mode";
import { useTheme, type ThemeMode } from "./theme";
import {
  createSampleDocumentsAtRoot,
  SHOWCASE_SAMPLE_DOCUMENTS,
} from "./sample-documents";
import { message } from "./error-message";

function countLabel(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function scanStatus(scan: DocumentScanProgress) {
  if (scan.total == null) {
    const where =
      scan.folders > 0
        ? `Looking through ${countLabel(scan.folders, "folder")}`
        : "Looking through folders";
    return `${where}… ${countLabel(scan.files, "file")} found`;
  }
  if (scan.total === 0) return "No documents to read";
  return `Reading ${scan.files} of ${countLabel(scan.total, "file")}`;
}

export function SettingsButton() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="sidebar-icon-button"
      aria-label="Settings"
      title="Settings"
      onClick={() => navigate("/settings")}
    >
      <Settings size={18} aria-hidden="true" />
    </button>
  );
}

function AppearanceSection() {
  const { mode, setThemeMode } = useTheme();
  const options: { id: ThemeMode; label: string; icon: typeof Monitor }[] = [
    { id: "system", label: "System", icon: Monitor },
    { id: "light", label: "Light", icon: Sun },
    { id: "dark", label: "Dark", icon: Moon },
  ];
  return (
    <section className="settings-card" aria-labelledby="appearance-title">
      <h2 id="appearance-title">Appearance</h2>
      <p>Choose how SuiteLeaf looks on this device.</p>
      <div
        className="settings-theme-group"
        role="radiogroup"
        aria-label="Theme"
      >
        {options.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={mode === id}
            className={`settings-theme-option${mode === id ? " active" : ""}`}
            onClick={() => setThemeMode(id)}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Keep the native application menu available while editing a document. */
export function DocumentSettings() {
  const navigate = useNavigate();
  useEffect(() => {
    const show = () => navigate("/settings");
    window.addEventListener("suiteleaf:settings", show);
    const unsubscribe = window.suiteleaf?.onMenu((action) => {
      if (action === "settings") show();
    });
    return () => {
      unsubscribe?.();
      window.removeEventListener("suiteleaf:settings", show);
    };
  }, [navigate]);
  return null;
}

function UpdatesSection() {
  const updater = window.suiteleaf?.desktopUpdater;
  const [status, setStatus] = useState<DesktopUpdateStatus | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!updater) return;
    let cancelled = false;
    void updater.status().then((current) => {
      if (!cancelled) setStatus(current);
    });
    const unsubscribe = updater.onStatus((next) => {
      setStatus(next);
      if (next.state !== "checking") setChecking(false);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [updater]);

  const handleCheck = () => {
    if (!updater) return;
    setChecking(true);
    void updater
      .check()
      .then((next) => setStatus(next))
      .catch((err) =>
        setStatus({
          state: "error",
          currentVersion: status?.currentVersion ?? "",
          message: `Unable to check for updates: ${err instanceof Error ? err.message : String(err)}`,
        }),
      )
      .finally(() => setChecking(false));
  };

  return (
    <section className="settings-card" aria-labelledby="updates-title">
      <h2 id="updates-title">Updates</h2>
      {updater ? (
        <>
          <p>
            Check GitHub Releases for a newer version of SuiteLeaf
            {status?.currentVersion ? ` (current version ${status.currentVersion})` : ""}.
          </p>
          {status?.message ? (
            <p className="settings-update-status" role="status">
              {status.message}
            </p>
          ) : null}
          {status?.state === "downloading" && typeof status.percent === "number" ? (
            <progress max={100} value={status.percent} className="settings-update-progress" />
          ) : null}
          <div className="settings-actions">
            {status?.state === "downloaded" ? (
              <button
                type="button"
                onClick={() => void updater.install()}
              >
                <Download size={14} aria-hidden="true" />
                Restart &amp; update
              </button>
            ) : (
              <button
                type="button"
                disabled={checking || status?.state === "checking" || status?.state === "downloading"}
                onClick={handleCheck}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {checking || status?.state === "checking"
                  ? "Checking…"
                  : "Check for updates"}
              </button>
            )}
          </div>
        </>
      ) : (
        <p>
          Automatic updates are available in the SuiteLeaf desktop app.
        </p>
      )}
    </section>
  );
}

type SettingsTab = "general" | "developer";

const SAMPLE_KIND_LABEL: Record<string, string> = {
  doc: "Doc",
  sheet: "Sheet",
  slide: "Slide",
  drawing: "Drawing",
  form: "Form",
};

function DeveloperSettings({ cluster }: { cluster: boolean }) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [createdCount, setCreatedCount] = useState<number | null>(null);
  const [sampleError, setSampleError] = useState("");

  const handleCreateSamples = () => {
    setCreating(true);
    setSampleError("");
    setCreatedCount(null);
    void createSampleDocumentsAtRoot(cluster)
      .then((created) => {
        setCreatedCount(created.length);
      })
      .catch((err) => {
        setSampleError(message(err));
      })
      .finally(() => {
        setCreating(false);
      });
  };

  return (
    <section
      className="settings-card"
      aria-labelledby="developer-samples-title"
    >
      <h2 id="developer-samples-title">Sample documents</h2>
      <p>
        Generate a curated showcase of SuiteLeaf documents at the root of
        SuiteDrive to explore Docs, Sheets, Slides, and Drawings.
      </p>
      <ul className="settings-sample-list">
        {SHOWCASE_SAMPLE_DOCUMENTS.map((sample) => (
          <li key={sample.id} className="settings-sample-item">
            <span className={`settings-sample-badge kind-${sample.kind}`}>
              {SAMPLE_KIND_LABEL[sample.kind] ?? sample.kind}
            </span>
            <div className="settings-sample-meta">
              <strong>{sample.title}</strong>
              <span>{sample.summary}</span>
            </div>
          </li>
        ))}
      </ul>
      {createdCount !== null ? (
        <p className="settings-sample-status" role="status">
          Created {countLabel(createdCount, "sample document")} at the root of
          SuiteDrive.
        </p>
      ) : null}
      {sampleError ? <p role="alert">{sampleError}</p> : null}
      <div className="settings-actions">
        <button
          type="button"
          disabled={creating}
          onClick={handleCreateSamples}
        >
          <FolderPlus size={14} aria-hidden="true" />
          {creating ? "Creating sample documents…" : "Create sample documents"}
        </button>
        {createdCount !== null ? (
          <button type="button" onClick={() => navigate("/")}>
            Open SuiteDrive
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function SettingsPage() {
  const { mode, locked } = useMode();
  const cluster = mode.kind === "cluster";
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab: SettingsTab =
    searchParams.get("tab") === "developer" ? "developer" : "general";
  const setActiveTab = (next: SettingsTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "general") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true });
  };
  const [directory, setDirectory] = useState("");
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [documentScan, setDocumentScan] = useState<DocumentScanStatus | null>(null);
  const [driveStatus, setDriveStatus] = useState<GoogleDriveStatus | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState("");
  const updater = window.suiteleaf?.updater;
  const [updateInfo, setUpdateInfo] = useState<AndroidUpdateInfo | null>(
    () => updater?.getAvailable() ?? null,
  );
  const [updateBusy, setUpdateBusy] = useState<"checking" | "installing" | null>(null);
  const [updateNote, setUpdateNote] = useState("");
  const [updateError, setUpdateError] = useState("");
  const scan = documentScan?.progress;
  const available = !!window.suiteleaf?.chooseDocumentsDirectory;
  const googleDrive = cluster ? undefined : window.suiteleaf?.googleDrive;
  const isAndroid = window.suiteleaf?.platform === "android";
  useEffect(() => {
    if (!updater) return;
    setUpdateInfo(updater.getAvailable());
    return updater.onAvailable((next) => setUpdateInfo(next));
  }, [updater]);
  useEffect(() => {
    if (!googleDrive) return;
    let cancelled = false;
    void googleDrive
      .status()
      .then((s) => {
        if (!cancelled) setDriveStatus(s);
      })
      .catch((e) => {
        if (!cancelled) setDriveError(String(e));
      });
    const unsubscribe = googleDrive.onStatus((s) => {
      if (!cancelled) setDriveStatus(s);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [googleDrive]);
  useEffect(() => {
    if (isAndroid || cluster) return;
    const bridge = window.suiteleaf;
    let cancelled = false;
    let receivedUpdate = false;
    const applyStatus = (status: DocumentScanStatus | null) => {
      if (cancelled) return;
      setDocumentScan(status);
      if (status) setDirectory(status.directory);
    };
    const unsubscribe = bridge?.onDocumentScanStatus?.((status) => {
      receivedUpdate = true;
      applyStatus(status);
    });
    const initial = bridge?.getDocumentScanStatus?.() ??
      bridge?.getDocumentsDirectory?.().then((path) => ({ directory: path, progress: null }));
    void initial?.then((status) => {
      if (!receivedUpdate) applyStatus(status);
    }).catch((e) => {
      if (!cancelled && !receivedUpdate) setError(String(e));
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [isAndroid, cluster]);
  return (
    <main className="settings-page">
      <header className="settings-header">
        <button
          type="button"
          aria-label="Back to files"
          onClick={() => navigate("/")}
        >
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <h1>Settings</h1>
      </header>
      <div
        className="settings-tabs"
        role="tablist"
        aria-label="Settings sections"
        onKeyDown={(event) => {
          if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
            event.preventDefault();
            const next: SettingsTab =
              activeTab === "general" ? "developer" : "general";
            setActiveTab(next);
            document.getElementById(`settings-tab-${next}`)?.focus();
          }
        }}
      >
        <button
          type="button"
          id="settings-tab-general"
          role="tab"
          aria-selected={activeTab === "general"}
          aria-controls="settings-panel-general"
          className="settings-tab"
          onClick={() => setActiveTab("general")}
        >
          <Settings size={15} aria-hidden="true" />
          General
        </button>
        <button
          type="button"
          id="settings-tab-developer"
          role="tab"
          aria-selected={activeTab === "developer"}
          aria-controls="settings-panel-developer"
          className="settings-tab"
          onClick={() => setActiveTab("developer")}
        >
          <Code2 size={15} aria-hidden="true" />
          Developer
        </button>
      </div>
      {activeTab === "developer" ? (
        <div
          id="settings-panel-developer"
          role="tabpanel"
          aria-labelledby="settings-tab-developer"
        >
          <DeveloperSettings cluster={cluster} />
        </div>
      ) : (
      <div
        id="settings-panel-general"
        role="tabpanel"
        aria-labelledby="settings-tab-general"
      >
      <AppearanceSection />
      {isAndroid ? (
        <AndroidAiSettings />
      ) : (
        <section className="settings-card" aria-labelledby="assistant-title">
          <h2 id="assistant-title">Assistant</h2>
          <p>
            {window.suiteleaf?.ai && !cluster
              ? "Turn the assistant on or off. Using the assistant can download a model onto this computer."
              : "Turn the assistant on or off for this app."}
          </p>
          <AssistantOptIn />
          <AssistantProviderSettings />
        </section>
      )}
      {!locked && !isAndroid && !cluster ? (
        <section className="settings-card" aria-labelledby="server-title">
          <h2 id="server-title">Server</h2>
          <p>
            Connect this app to a SuiteLeaf server. Files then live in
            SuiteDrive for your organization. Files already on this computer stay here.
          </p>
          <button type="button" onClick={() => setConnecting(true)}>
            <LogIn size={14} aria-hidden="true" />
            Connect to a server
          </button>
        </section>
      ) : null}
      {connecting && !isAndroid ? <ConnectDialog onClose={() => setConnecting(false)} /> : null}
      <UpdatesSection />
      {googleDrive ? (
        <section
          className="settings-card"
          aria-labelledby="google-drive-sync-title"
        >
          <h2 id="google-drive-sync-title">Google Drive Sync</h2>
          <p>
            Syncs your document library metadata with{" "}
            <strong>{driveStatus?.folderName ?? "My Drive/SuiteLeaf"}</strong> so
            you can edit or present on Desktop later. Document contents download
            on demand when opened.
          </p>
          {driveStatus?.connected ? (
            <>
              <p className="settings-directory">
                Connected{driveStatus.accountEmail ? ` as ${driveStatus.accountEmail}` : ""} ·{" "}
                {driveStatus.folderName}
              </p>
              {driveStatus.lastSyncedAt ? (
                <p>
                  Last synced: {new Date(driveStatus.lastSyncedAt).toLocaleString()}
                  {driveStatus.pendingUploads > 0
                    ? ` · ${countLabel(driveStatus.pendingUploads, "pending upload")}`
                    : ""}
                </p>
              ) : null}
            </>
          ) : (
            <p>Not connected. New files stay on this device until you sign in.</p>
          )}
          {(driveError || driveStatus?.error) ? (
            <p role="alert">{driveError || driveStatus?.error}</p>
          ) : null}
          <div className="settings-actions">
            {driveStatus?.connected ? (
              <>
                <button
                  type="button"
                  disabled={driveBusy || driveStatus.syncing}
                  onClick={() => {
                    setDriveBusy(true);
                    setDriveError("");
                    void window.suiteleaf?.rescanDocumentsDirectory?.()
                      .catch((e) => setDriveError(String(e)))
                      .finally(() => setDriveBusy(false));
                  }}
                >
                  {driveStatus.syncing || driveBusy ? "Syncing…" : "Sync now"}
                </button>
                <button
                  type="button"
                  disabled={driveBusy}
                  onClick={() => {
                    setDriveBusy(true);
                    setDriveError("");
                    void googleDrive
                      .signOut()
                      .catch((e) => setDriveError(String(e)))
                      .finally(() => setDriveBusy(false));
                  }}
                >
                  Sign out
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={driveBusy}
                onClick={() => {
                  setDriveBusy(true);
                  setDriveError("");
                  void googleDrive
                    .signIn()
                    .then((s) => setDriveStatus(s))
                    .catch((e) => setDriveError(String(e)))
                    .finally(() => setDriveBusy(false));
                }}
              >
                {driveBusy ? "Connecting…" : "Sign in with Google"}
              </button>
            )}
          </div>
        </section>
      ) : !isAndroid && !cluster ? (
        <section
          className="settings-card"
          aria-labelledby="document-directory-title"
        >
          <h2 id="document-directory-title">Document directory</h2>
          {available ? (
            <>
              <p>
                SuiteLeaf scans this folder and its subfolders for documents and
                keeps your library in sync.
              </p>
              <p>
                Choose a Google Drive or Dropbox folder to sync saved documents
                with your cloud storage.
              </p>
              <p className="settings-directory">{directory || "Loading…"}</p>
              {(error || documentScan?.error) && <p role="alert">{error || documentScan?.error}</p>}
              {scan && (
                <label className="settings-scan">
                  <span>{scanStatus(scan)}</span>
                  <progress
                    {...(scan.total == null
                      ? {}
                      : {
                          max: Math.max(scan.total, 1),
                          value: scan.total === 0 ? 1 : scan.files,
                        })}
                  />
                </label>
              )}
              <div className="settings-actions">
                <button
                  type="button"
                  disabled={choosing}
                  onClick={() => {
                    setChoosing(true);
                    setError("");
                    void window.suiteleaf!.chooseDocumentsDirectory!()
                      .then((path) => {
                        if (path) setDirectory(path);
                      })
                      .catch((e) => setError(String(e)))
                      .finally(() => setChoosing(false));
                  }}
                >
                  Choose folder…
                </button>
                {window.suiteleaf?.rescanDocumentsDirectory && (
                  <button
                    type="button"
                    disabled={choosing || rescanning || !!scan}
                    onClick={() => {
                      setRescanning(true);
                      setError("");
                      void window.suiteleaf!.rescanDocumentsDirectory!()
                        .catch((e) => setError(String(e)))
                        .finally(() => setRescanning(false));
                    }}
                  >
                    {scan || rescanning ? "Scanning…" : "Rescan everything"}
                  </button>
                )}
              </div>
              <p>
                Choosing a new directory clears the saved-file index and rebuilds
                it in the background. Your files and recovery drafts stay in place.
              </p>
              {window.suiteleaf?.rescanDocumentsDirectory && (
                <p>
                  Rescan reads every document in this folder again and removes
                  library entries from other folders. Recovery drafts stay in the
                  library.
                </p>
              )}
            </>
          ) : (
            <p>
              Files are saved in this browser. Use the SuiteLeaf desktop app to
              choose a document directory on your computer.
            </p>
          )}
        </section>
      ) : null}
      {updater ? (
        <section className="settings-card" aria-labelledby="app-updates-title">
          <h2 id="app-updates-title">App Updates</h2>
          <p>
            SuiteLeaf checks for updates on startup and lets you install new
            releases directly inside the app.
          </p>
          {updateInfo ? (
            <>
              <p className="settings-directory">
                Update available: v{updateInfo.version}
              </p>
              {updateInfo.body ? <p>{updateInfo.body}</p> : null}
            </>
          ) : updateNote ? (
            <p role="status">{updateNote}</p>
          ) : null}
          {updateError ? <p role="alert">{updateError}</p> : null}
          <div className="settings-actions">
            {updateInfo ? (
              <button
                type="button"
                disabled={updateBusy !== null}
                onClick={() => {
                  setUpdateBusy("installing");
                  setUpdateError("");
                  void updater
                    .install()
                    .catch((e) => setUpdateError(e instanceof Error ? e.message : String(e)))
                    .finally(() => setUpdateBusy(null));
                }}
              >
                {updateBusy === "installing" ? "Downloading & installing…" : `Update to v${updateInfo.version}`}
              </button>
            ) : null}
            <button
              type="button"
              disabled={updateBusy !== null}
              onClick={() => {
                setUpdateBusy("checking");
                setUpdateError("");
                setUpdateNote("");
                void updater
                  .check({ manual: true })
                  .then((found) => {
                    setUpdateInfo(found);
                    if (!found) setUpdateNote("SuiteLeaf is up to date.");
                  })
                  .catch((e) => setUpdateError(e instanceof Error ? e.message : String(e)))
                  .finally(() => setUpdateBusy(null));
              }}
            >
              {updateBusy === "checking" ? "Checking…" : "Check for updates"}
            </button>
          </div>
        </section>
      ) : null}
      </div>
      )}
    </main>
  );
}
