import { useEffect, useState, type FormEvent } from "react";
import { Leaf, X } from "lucide-react";
import {
  completeHandoff,
  getSession,
  onSession,
  providers as loadProviders,
  sessionEndReason,
  signIn,
  signUp,
  socialStartUrl,
  type AuthProviders,
} from "../node-client";
import { probeServer, switchMode } from "../mode";
import { useServerSync } from "./status";
import { useAgentHost } from "../ai/host";
import { signInSnapshot, signInTools } from "../ai/tools/cluster";

export function useNodeSession() {
  const [session, setSession] = useState(getSession);
  useEffect(() => onSession(setSession), []);
  return session;
}

const providerLabels: Record<string, string> = {
  google: "Google",
  github: "GitHub",
  nextcloud: "Nextcloud",
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The cluster-mode sign-in page for one server. */
export function SignInScreen({
  serverUrl,
  onDisconnect,
}: {
  serverUrl: string;
  onDisconnect?: () => Promise<void>;
}) {
  const [inviteToken] = useState(
    () =>
      new URLSearchParams(location.hash.split("?")[1] ?? "").get("invite") ??
      "",
  );
  const [mode, setMode] = useState<"signin" | "signup">(
    inviteToken ? "signup" : "signin",
  );
  const [available, setAvailable] = useState<AuthProviders | null>(null);
  const [form, setForm] = useState({
    identifier: "",
    password: "",
    name: "",
    email: "",
    username: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const clustered = Boolean(useServerSync(serverUrl)?.peers);
  const [ended] = useState(sessionEndReason);
  const host = new URL(serverUrl).host;
  useAgentHost("signin", () => ({
    kind: "home",
    snapshot: () => signInSnapshot(host),
    tools: signInTools({
      host,
      signedIn: () => !!getSession(),
      canLeave: !!onDisconnect,
      leave: () => onDisconnect?.() ?? Promise.resolve(),
    }),
  }));

  useEffect(() => {
    const passwordOnly: AuthProviders = {
      providers: [],
      emailAndPassword: true,
      username: true,
    };
    loadProviders(serverUrl).then(setAvailable).catch(() => setAvailable(passwordOnly));
  }, [serverUrl]);

  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => {
      if (mode === "signin")
        return signIn(serverUrl, form.identifier.trim(), form.password);
      const details = {
        name: form.name.trim() || form.username.trim() || form.email.trim(),
        email: form.email.trim(),
        username: form.username.trim(),
        password: form.password,
      };
      return inviteToken
        ? signUp(serverUrl, details, inviteToken)
        : signUp(serverUrl, details);
    });
  };

  const social = (provider: string) =>
    void run(async () => {
      const start = socialStartUrl(serverUrl, provider);
      if (window.suiteleaf?.authWindow) {
        const token = await window.suiteleaf.authWindow(start);
        if (token) await completeHandoff(serverUrl, token);
      } else window.location.href = start;
    });

  return (
    <div className="sign-in-screen">
      <form
        className="gdocs-dialog sign-in-card"
        aria-label="Sign in to SuiteLeaf"
        onSubmit={submit}
      >
        <span className="logo">
          <span className="logo-mark">
            <Leaf size={23} />
          </span>
          SuiteLeaf
        </span>
        <div className="dialog-header">
          <h2>
            {mode === "signin" ? "Sign in" : "Create an account"}
            <small>{host}</small>
          </h2>
        </div>
        <div className="dialog-body">
          {ended && mode === "signin" ? (
            <p className="sign-in-ended" role="status">
              {ended === "signed-out"
                ? `You signed out of ${host}. Your SuiteDrive files stay on the server.`
                : ended === "idle"
                  ? "This device is idle. Sign in again. Changes you made are safe on this device."
                  : "Your session ended. Sign in again to keep working in SuiteDrive. Changes you made are safe on this device."}
            </p>
          ) : null}
          {mode === "signin" && clustered ? (
            <p className="dialog-note sign-in-cluster-note">
              This server shares accounts and files with your
              organization&apos;s other SuiteLeaf servers. An account made on
              any of them works here.
            </p>
          ) : null}
          {available?.providers.length ? (
            <div className="provider-buttons">
              {available.providers.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="provider-button"
                  disabled={busy}
                  onClick={() => social(p)}
                >
                  Continue with {providerLabels[p] ?? p}
                </button>
              ))}
              <span className="provider-divider">or</span>
            </div>
          ) : null}
          {mode === "signin" ? (
            <div className="floating-field">
              <label htmlFor="node-identifier">Email or username</label>
              <input
                id="node-identifier"
                autoComplete="username"
                autoFocus
                required
                {...field("identifier")}
              />
            </div>
          ) : (
            <>
              <div className="floating-field">
                <label htmlFor="node-name">Name</label>
                <input id="node-name" autoComplete="name" {...field("name")} />
              </div>
              <div className="floating-field">
                <label htmlFor="node-email">Email</label>
                <input
                  id="node-email"
                  type="email"
                  autoComplete="email"
                  required
                  {...field("email")}
                />
              </div>
              <div className="floating-field">
                <label htmlFor="node-username">Username (optional)</label>
                <input
                  id="node-username"
                  autoComplete="username"
                  pattern="[A-Za-z0-9_.]{3,30}"
                  {...field("username")}
                />
              </div>
            </>
          )}
          <div className="floating-field">
            <label htmlFor="node-password">Password</label>
            <input
              id="node-password"
              type="password"
              autoComplete={
                mode === "signin" ? "current-password" : "new-password"
              }
              minLength={8}
              required
              {...field("password")}
            />
          </div>
          {error ? (
            <p className="dialog-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="dialog-footer">
          <button
            type="button"
            className="dialog-text-btn"
            hidden={available?.inviteOnly && !inviteToken}
            onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
          >
            {mode === "signin" ? "Create an account" : "I have an account"}
          </button>
          <button
            type="submit"
            className="dialog-primary-btn"
            disabled={busy || !available}
          >
            {busy
              ? "Working…"
              : mode === "signin"
                ? "Sign in"
                : "Create account"}
          </button>
        </div>
        {onDisconnect ? (
          <button
            type="button"
            className="dialog-text-btn sign-in-disconnect"
            disabled={busy}
            onClick={() => void run(onDisconnect)}
          >
            Work on this computer without a server
          </button>
        ) : null}
      </form>
    </div>
  );
}

/** Single-node mode: connect and authenticate to a SuiteLeaf server before switching modes. */
export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [available, setAvailable] = useState<AuthProviders | null>(null);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [form, setForm] = useState({
    identifier: "",
    password: "",
    name: "",
    email: "",
    username: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  const submitServer = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const resolved = await probeServer(url);
      // Remember the server and open its sign-in screen. Password sign-in
      // does not wait on the optional social-provider list.
      await switchMode({ kind: "cluster", serverUrl: resolved });
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  const submitAuth = async (e: FormEvent) => {
    e.preventDefault();
    if (!serverUrl) return;
    setBusy(true);
    setError("");
    try {
      if (authMode === "signin") {
        await signIn(serverUrl, form.identifier.trim(), form.password);
      } else {
        await signUp(serverUrl, {
          name: form.name.trim() || form.username.trim() || form.email.trim(),
          email: form.email.trim(),
          username: form.username.trim(),
          password: form.password,
        });
      }
      await switchMode({ kind: "cluster", serverUrl });
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  const social = (provider: string) => {
    if (!serverUrl) return;
    void (async () => {
      setBusy(true);
      setError("");
      try {
        const start = socialStartUrl(serverUrl, provider);
        if (window.suiteleaf?.authWindow) {
          const token = await window.suiteleaf.authWindow(start);
          if (token) {
            await completeHandoff(serverUrl, token);
            await switchMode({ kind: "cluster", serverUrl });
            return;
          }
          setBusy(false);
        } else {
          await switchMode({ kind: "cluster", serverUrl });
          window.location.href = start;
        }
      } catch (e) {
        setError(message(e));
        setBusy(false);
      }
    })();
  };

  if (serverUrl) {
    const host = new URL(serverUrl).host;
    return (
      <div className="modal-overlay" onClick={onClose}>
        <form
          className="gdocs-dialog node-dialog sign-in-card"
          role="dialog"
          aria-label="Sign in to SuiteLeaf"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.key === "Escape" && onClose()}
          onSubmit={(e) => void submitAuth(e)}
        >
          <div className="dialog-header">
            <h2>
              {authMode === "signin" ? "Sign in" : "Create an account"}
              <small>{host}</small>
            </h2>
            <button
              type="button"
              className="dialog-close-btn"
              aria-label="Close"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
          <div className="dialog-body">
            {available?.providers.length ? (
              <div className="provider-buttons">
                {available.providers.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="provider-button"
                    disabled={busy}
                    onClick={() => social(p)}
                  >
                    Continue with {providerLabels[p] ?? p}
                  </button>
                ))}
                <span className="provider-divider">or</span>
              </div>
            ) : null}
            {authMode === "signin" ? (
              <div className="floating-field">
                <label htmlFor="connect-identifier">Email or username</label>
                <input
                  id="connect-identifier"
                  autoComplete="username"
                  autoFocus
                  required
                  {...field("identifier")}
                />
              </div>
            ) : (
              <>
                <div className="floating-field">
                  <label htmlFor="connect-name">Name</label>
                  <input id="connect-name" autoComplete="name" {...field("name")} />
                </div>
                <div className="floating-field">
                  <label htmlFor="connect-email">Email</label>
                  <input
                    id="connect-email"
                    type="email"
                    autoComplete="email"
                    required
                    {...field("email")}
                  />
                </div>
                <div className="floating-field">
                  <label htmlFor="connect-username">Username (optional)</label>
                  <input
                    id="connect-username"
                    autoComplete="username"
                    pattern="[A-Za-z0-9_.]{3,30}"
                    {...field("username")}
                  />
                </div>
              </>
            )}
            <div className="floating-field">
              <label htmlFor="connect-password">Password</label>
              <input
                id="connect-password"
                type="password"
                autoComplete={
                  authMode === "signin" ? "current-password" : "new-password"
                }
                minLength={8}
                required
                {...field("password")}
              />
            </div>
            {error ? (
              <p className="dialog-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <div className="dialog-footer">
            <button
              type="button"
              className="dialog-text-btn"
              disabled={busy}
              onClick={() => {
                setServerUrl(null);
                setAvailable(null);
                setError("");
              }}
            >
              Change server
            </button>
            <button
              type="button"
              className="dialog-text-btn"
              hidden={available?.inviteOnly}
              onClick={() => {
                setAuthMode(authMode === "signin" ? "signup" : "signin");
                setError("");
              }}
            >
              {authMode === "signin" ? "Create an account" : "I have an account"}
            </button>
            <button type="submit" className="dialog-primary-btn" disabled={busy}>
              {busy
                ? "Working…"
                : authMode === "signin"
                  ? "Sign in"
                  : "Create account"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <form
        className="gdocs-dialog node-dialog"
        role="dialog"
        aria-label="Connect to a SuiteLeaf server"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        onSubmit={(e) => void submitServer(e)}
      >
        <div className="dialog-header">
          <h2>Connect to a SuiteLeaf server</h2>
          <button
            type="button"
            className="dialog-close-btn"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <div className="dialog-body">
          <p className="dialog-note">
            On a server, you sign in and your files live in SuiteDrive, shared
            across your organization&apos;s servers. Files on this computer stay
            here; you can switch back at any time.
          </p>
          <div className="floating-field">
            <label htmlFor="server-url">Server address</label>
            <input
              id="server-url"
              autoFocus
              required
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="suiteleaf.example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          {error ? (
            <p className="dialog-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="dialog-footer">
          <button type="button" className="dialog-text-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="dialog-primary-btn" disabled={busy}>
            {busy ? "Connecting…" : "Connect"}
          </button>
        </div>
      </form>
    </div>
  );
}
