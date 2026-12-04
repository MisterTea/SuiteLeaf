import { useState, useSyncExternalStore } from "react";
import { AI_MODELS } from "@suiteleaf/core/ai";
import {
  AI_PROVIDER_LABELS,
  DEFAULT_LMSTUDIO_URL,
  DEFAULT_OLLAMA_URL,
  DEFAULT_PI_SERVER_URL,
  DEFAULT_PROVIDER_MODELS,
  PROVIDER_MODELS,
  testProviderConnection,
  type AiProvider,
  type ModelDownloadProgress,
} from "@suiteleaf/core/ai-providers";
import { useMode } from "../mode";
import { completionsUrl } from "./openai-completions";
import {
  activeProviderApiKey,
  activeProviderModel,
  activeProviderServerUrl,
  onAiPreferencesChanged,
  readAiPreferences,
  readModelName,
  writeAiPreferences,
} from "./preferences";

export function useAiPreferences() {
  return useSyncExternalStore(onAiPreferencesChanged, readAiPreferences);
}

/** Where the header says the assistant is running. */
export function assistantWhere(demo: boolean, cluster: boolean): string {
  if (demo) return "in this browser";
  const prefs = readAiPreferences();
  if (prefs.place === "remote") {
    try {
      return new URL(completionsUrl(prefs.endpoint)).host;
    } catch {
      return "a remote endpoint";
    }
  }
  if (window.suiteleaf?.platform === "android" && window.suiteleaf.ai) {
    return "on this device (AICore)";
  }
  if (cluster) return "on the server";
  return AI_PROVIDER_LABELS[prefs.provider];
}

/** The name shown on the panel. Built-in models use their short name; anything else is shown as typed. */
export function assistantLabel(name?: string): string {
  const prefs = readAiPreferences();
  const resolved =
    name ??
    (prefs.place === "remote"
      ? readModelName()
      : window.suiteleaf?.platform === "android" && window.suiteleaf.ai
        ? "aicore-full"
        : activeProviderModel(prefs));
  return resolved in AI_MODELS
    ? AI_MODELS[resolved as keyof typeof AI_MODELS].short
    : resolved;
}

const REMOVAL = new Set([
  "That model was removed.",
  "That model is not on this computer.",
  "That file is not a downloaded model.",
  "That model was not removed.",
]);

/** Remove the selected built-in model file. The status does not name the file. */
export function RemoveDownloadedModel({
  fileName,
  onRemove,
}: {
  fileName: string;
  onRemove: (fileName: string) => Promise<string>;
}) {
  const [note, setNote] = useState("");
  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (!fileName) {
            setNote("That file is not a downloaded model.");
            return;
          }
          void onRemove(fileName)
            .then((sentence) => {
              setNote(
                REMOVAL.has(sentence)
                  ? sentence
                  : "That model was not removed.",
              );
            })
            .catch(() => setNote("That model was not removed."));
        }}
      >
        Remove downloaded model
      </button>
      {note ? <p role="status">{note}</p> : null}
    </>
  );
}

/** Turns the assistant on or off without opening a prompt. */
export function AssistantOptIn() {
  const prefs = useAiPreferences();
  return (
    <label className="assistant-opt-in">
      <input
        type="checkbox"
        checked={prefs.enabled}
        onChange={(event) =>
          writeAiPreferences({ enabled: event.target.checked })
        }
      />
      Assistant
    </label>
  );
}

export function RemoteEndpointFields() {
  const prefs = useAiPreferences();
  return (
    <>
      <label>
        Endpoint
        <input
          aria-label="Endpoint"
          type="url"
          placeholder="http://127.0.0.1:8080/v1"
          value={prefs.endpoint}
          spellCheck={false}
          onChange={(event) => writeAiPreferences({ endpoint: event.target.value })}
        />
      </label>
      <label>
        API key
        <input
          aria-label="API key"
          type="password"
          autoComplete="off"
          value={prefs.apiKey}
          onChange={(event) => writeAiPreferences({ apiKey: event.target.value })}
        />
      </label>
    </>
  );
}

const PROVIDER_ORDER: AiProvider[] = [
  "ollama",
  "lmstudio",
  "claude",
  "openai",
  "gemini",
  "copilot",
  "pi",
];

function providerHint(provider: AiProvider): string {
  switch (provider) {
    case "ollama":
      return `Connect to a local Ollama server (${DEFAULT_OLLAMA_URL}). Missing models like ${DEFAULT_PROVIDER_MODELS.ollama} are pulled automatically.`;
    case "lmstudio":
      return `Connect to a local LM Studio server (${DEFAULT_LMSTUDIO_URL}). Missing models like ${DEFAULT_PROVIDER_MODELS.lmstudio} are fetched automatically.`;
    case "pi":
      return "Connect to a local Pi Harness OpenAI-compatible server. No cloud API key required.";
    case "claude":
      return "Uses Anthropic Claude via the bundled Pi harness.";
    case "openai":
      return "Uses OpenAI via the bundled Pi harness.";
    case "gemini":
      return "Uses Google Gemini via the bundled Pi harness.";
    case "copilot":
      return "Uses GitHub Models via a GitHub PAT with models:read permission.";
  }
}

function apiKeyLabel(
  provider: Exclude<AiProvider, "ollama" | "lmstudio" | "pi">,
): string {
  switch (provider) {
    case "claude":
      return "Anthropic API Key";
    case "openai":
      return "OpenAI API Key";
    case "gemini":
      return "Google AI API Key";
    case "copilot":
      return "GitHub Personal Access Token";
  }
}

function apiKeyPlaceholder(
  provider: Exclude<AiProvider, "ollama" | "lmstudio" | "pi">,
): string {
  switch (provider) {
    case "claude":
      return "sk-ant-...";
    case "openai":
      return "sk-...";
    case "gemini":
      return "AI...";
    case "copilot":
      return "ghp_...";
  }
}

/** Shared SuiteLeaf / SuiteMail provider chooser (Ollama, LM Studio, Claude, OpenAI, Gemini, Copilot, Pi). */
export function AssistantProviderSettings() {
  const prefs = useAiPreferences();
  const [testing, setTesting] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<ModelDownloadProgress | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const provider = prefs.provider;
  const activeModel = activeProviderModel(prefs);
  const activeKey = activeProviderApiKey(prefs);
  const activeUrl = activeProviderServerUrl(prefs);

  const handleModelChange = (value: string) => {
    setTestResult(null);
    switch (provider) {
      case "ollama":
        writeAiPreferences({ ollamaModel: value });
        break;
      case "lmstudio":
        writeAiPreferences({ lmstudioModel: value });
        break;
      case "pi":
        writeAiPreferences({ piModel: value });
        break;
      case "claude":
        writeAiPreferences({ claudeModel: value });
        break;
      case "openai":
        writeAiPreferences({ openaiModel: value });
        break;
      case "gemini":
        writeAiPreferences({ geminiModel: value });
        break;
      case "copilot":
        writeAiPreferences({ copilotModel: value });
        break;
    }
  };

  const handleApiKeyChange = (value: string) => {
    setTestResult(null);
    switch (provider) {
      case "claude":
        writeAiPreferences({ claudeApiKey: value });
        break;
      case "openai":
        writeAiPreferences({ openaiApiKey: value });
        break;
      case "gemini":
        writeAiPreferences({ geminiApiKey: value });
        break;
      case "copilot":
        writeAiPreferences({ copilotApiKey: value });
        break;
    }
  };

  const runConnectionTest = async () => {
    setTesting(true);
    setTestResult(null);
    setDownloadProgress(null);
    try {
      const result = await testProviderConnection(
        {
          provider,
          model: activeModel,
          serverUrl: activeUrl,
          apiKey: activeKey,
        },
        globalThis.fetch,
        (progress) => setDownloadProgress(progress),
      );
      setTestResult(result);
    } finally {
      setTesting(false);
      setDownloadProgress(null);
    }
  };

  return (
    <div className="assistant-provider-settings">
      <label className="assistant-field">
        <span>AI Provider</span>
        <select
          aria-label="AI Provider"
          value={provider}
          onChange={(event) => {
            setTestResult(null);
            setDownloadProgress(null);
            writeAiPreferences({
              provider: event.target.value as AiProvider,
              place: "server",
            });
          }}
        >
          {PROVIDER_ORDER.map((id) => (
            <option key={id} value={id}>
              {AI_PROVIDER_LABELS[id]}
            </option>
          ))}
        </select>
      </label>

      <p className="assistant-provider-hint">{providerHint(provider)}</p>

      {provider === "ollama" ? (
        <>
          <label className="assistant-field">
            <span>Server URL</span>
            <input
              aria-label="Server URL"
              type="url"
              value={prefs.ollamaServerUrl}
              placeholder={DEFAULT_OLLAMA_URL}
              spellCheck={false}
              onChange={(event) => {
                setTestResult(null);
                writeAiPreferences({ ollamaServerUrl: event.target.value });
              }}
            />
          </label>
          <label className="assistant-field">
            <span>Model Name</span>
            <input
              aria-label="Model Name"
              value={prefs.ollamaModel}
              placeholder={DEFAULT_PROVIDER_MODELS.ollama}
              spellCheck={false}
              onChange={(event) => handleModelChange(event.target.value)}
            />
          </label>
        </>
      ) : provider === "lmstudio" ? (
        <>
          <label className="assistant-field">
            <span>Server URL</span>
            <input
              aria-label="Server URL"
              type="url"
              value={prefs.lmstudioServerUrl}
              placeholder={DEFAULT_LMSTUDIO_URL}
              spellCheck={false}
              onChange={(event) => {
                setTestResult(null);
                writeAiPreferences({ lmstudioServerUrl: event.target.value });
              }}
            />
          </label>
          <label className="assistant-field">
            <span>Model Name</span>
            <input
              aria-label="Model Name"
              value={prefs.lmstudioModel}
              placeholder={DEFAULT_PROVIDER_MODELS.lmstudio}
              spellCheck={false}
              onChange={(event) => handleModelChange(event.target.value)}
            />
          </label>
        </>
      ) : provider === "pi" ? (
        <>
          <label className="assistant-field">
            <span>Server URL</span>
            <input
              aria-label="Server URL"
              type="url"
              value={prefs.piServerUrl}
              placeholder={DEFAULT_PI_SERVER_URL}
              spellCheck={false}
              onChange={(event) => {
                setTestResult(null);
                writeAiPreferences({ piServerUrl: event.target.value });
              }}
            />
          </label>
          <label className="assistant-field">
            <span>Model</span>
            <select
              aria-label="Model"
              value={prefs.piModel}
              onChange={(event) => handleModelChange(event.target.value)}
            >
              {PROVIDER_MODELS.pi.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <>
          <label className="assistant-field">
            <span>{apiKeyLabel(provider)}</span>
            <input
              aria-label={apiKeyLabel(provider)}
              type="password"
              autoComplete="off"
              value={activeKey}
              placeholder={apiKeyPlaceholder(provider)}
              onChange={(event) => handleApiKeyChange(event.target.value)}
            />
          </label>
          <label className="assistant-field">
            <span>Model</span>
            <select
              aria-label="Model"
              value={activeModel}
              onChange={(event) => handleModelChange(event.target.value)}
            >
              {PROVIDER_MODELS[provider].map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      {downloadProgress ? (
        <div className="assistant-download-progress" role="status">
          <span>
            {downloadProgress.status}
            {typeof downloadProgress.percent === "number"
              ? ` (${downloadProgress.percent}%)`
              : ""}
          </span>
          {typeof downloadProgress.percent === "number" ? (
            <progress max={100} value={downloadProgress.percent} />
          ) : null}
        </div>
      ) : null}

      <div className="assistant-provider-actions">
        <button
          type="button"
          disabled={testing}
          onClick={() => void runConnectionTest()}
        >
          {testing ? "Testing…" : "Test Connection"}
        </button>
        {testResult ? (
          <span
            role="status"
            className={
              testResult.ok ? "assistant-test-ok" : "assistant-test-fail"
            }
          >
            {testResult.message}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Serverless mode keeps the in-page model and does not offer this choice. */
export function AssistantSettings() {
  const { demo } = useMode();
  const prefs = useAiPreferences();
  if (demo) return null;
  const isAndroid = window.suiteleaf?.platform === "android";
  return (
    <details className="agent-setup">
      <summary>Assistant settings</summary>
      <label className="agent-review">
        <input
          type="checkbox"
          aria-label="Hold edits until Accept"
          checked={prefs.reviewEdits}
          onChange={(event) =>
            writeAiPreferences({ reviewEdits: event.target.checked })
          }
        />
        Hold edits until Accept
      </label>
      {isAndroid ? (
        <>
          <fieldset>
            <legend>Where the assistant runs</legend>
            <label>
              <input
                type="radio"
                name="ai-place"
                checked={prefs.place === "server"}
                onChange={() => writeAiPreferences({ place: "server" })}
              />
              On this device (Android AICore)
            </label>
            <label>
              <input
                type="radio"
                name="ai-place"
                checked={prefs.place === "remote"}
                onChange={() => writeAiPreferences({ place: "remote" })}
              />
              OpenAI-compatible endpoint
            </label>
            {prefs.place === "remote" ? (
              <label>
                <input
                  type="checkbox"
                  aria-label="Send the open document"
                  checked={prefs.sendDocument}
                  onChange={(event) =>
                    writeAiPreferences({ sendDocument: event.target.checked })
                  }
                />
                Send the open document to this endpoint
              </label>
            ) : null}
          </fieldset>
          {prefs.place === "remote" ? (
            <>
              <label>
                Model
                <input
                  aria-label="Model"
                  value={prefs.model}
                  spellCheck={false}
                  onChange={(event) =>
                    writeAiPreferences({ model: event.target.value })
                  }
                />
              </label>
              <RemoteEndpointFields />
            </>
          ) : null}
          <p>
            {prefs.place === "remote"
              ? "SuiteLeaf sends each prompt to this endpoint's /v1/completions API."
              : "SuiteLeaf runs Gemini Nano (Full capability) on-device through Android AICore."}
          </p>
        </>
      ) : (
        <AssistantProviderSettings />
      )}
    </details>
  );
}
