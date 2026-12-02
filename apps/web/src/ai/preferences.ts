import { AI_MODELS, type AiModelId } from "@suiteleaf/core/ai";
import {
  DEFAULT_LMSTUDIO_URL,
  DEFAULT_OLLAMA_URL,
  DEFAULT_PI_SERVER_URL,
  DEFAULT_PROVIDER_MODELS,
  isAiProvider,
  type AiProvider,
} from "@suiteleaf/core/ai-providers";

const PLACE = "suiteleaf.ai.place";
const MODEL = "suiteleaf.ai.model";
const ENDPOINT = "suiteleaf.ai.endpoint";
const API_KEY = "suiteleaf.ai.apiKey";
const ENABLED = "suiteleaf.ai.enabled";
const LOCAL_ONLY = "suiteleaf.ai.localOnly";
const SEND_DOCUMENT = "suiteleaf.ai.sendDocument";
const REVIEW_EDITS = "suiteleaf.ai.reviewEdits";

const PROVIDER = "suiteleaf.ai.provider";
const OLLAMA_URL = "suiteleaf.ai.ollamaServerUrl";
const OLLAMA_MODEL = "suiteleaf.ai.ollamaModel";
const LMSTUDIO_URL = "suiteleaf.ai.lmstudioServerUrl";
const LMSTUDIO_MODEL = "suiteleaf.ai.lmstudioModel";
const PI_URL = "suiteleaf.ai.piServerUrl";
const PI_MODEL = "suiteleaf.ai.piModel";
const CLAUDE_MODEL = "suiteleaf.ai.claudeModel";
const OPENAI_MODEL = "suiteleaf.ai.openaiModel";
const GEMINI_MODEL = "suiteleaf.ai.geminiModel";
const COPILOT_MODEL = "suiteleaf.ai.copilotModel";
const CLAUDE_KEY = "suiteleaf.ai.claudeApiKey";
const OPENAI_KEY = "suiteleaf.ai.openaiApiKey";
const GEMINI_KEY = "suiteleaf.ai.geminiApiKey";
const COPILOT_KEY = "suiteleaf.ai.copilotApiKey";

export const DEFAULT_MODEL = "frognano-4b";

/** Where the assistant runs outside serverless mode. */
export type AiPlace = "server" | "remote";

export interface AiPreferences {
  /** The assistant is on until this is turned off. Editing does not need it. */
  enabled: boolean;
  /**
   * When true, a remote endpoint is refused. Choosing that endpoint turns this off.
   */
  localOnly: boolean;
  place: AiPlace;
  /** Model id sent to a server or a remote endpoint. FrogNano unless the user chooses another. */
  model: string;
  /** OpenAI-compatible base URL, used when `place` is `remote`. */
  endpoint: string;
  /** Optional bearer token for the remote endpoint. Kept in this browser. */
  apiKey: string;
  /** When true, a remote endpoint may receive the open document. */
  sendDocument: boolean;
  /** When true, document edits wait until Accept. Other tools still run. */
  reviewEdits: boolean;
  /** Shared SuiteLeaf / SuiteMail AI provider selection. */
  provider: AiProvider;
  /** Local Ollama server URL. */
  ollamaServerUrl: string;
  /** Local Ollama model name. */
  ollamaModel: string;
  /** Local LM Studio server URL. */
  lmstudioServerUrl: string;
  /** Local LM Studio model name. */
  lmstudioModel: string;
  /** Local Pi harness server URL. */
  piServerUrl: string;
  /** Pi harness model id. */
  piModel: string;
  claudeModel: string;
  openaiModel: string;
  geminiModel: string;
  copilotModel: string;
  claudeApiKey: string;
  openaiApiKey: string;
  geminiApiKey: string;
  copilotApiKey: string;
}

const listeners = new Set<() => void>();
let snapshot = load();

function stored(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function setOrRemove(key: string, value: string) {
  if (value) localStorage.setItem(key, value);
  else localStorage.removeItem(key);
}

function load(): AiPreferences {
  const place = stored(PLACE);
  const model = stored(MODEL).trim();
  const rawProvider = stored(PROVIDER).trim();
  const provider: AiProvider = isAiProvider(rawProvider) ? rawProvider : "ollama";
  return {
    enabled: stored(ENABLED) !== "0",
    localOnly: stored(LOCAL_ONLY) !== "0",
    place: place === "remote" ? "remote" : "server",
    model: model || DEFAULT_MODEL,
    endpoint: stored(ENDPOINT).trim(),
    apiKey: stored(API_KEY),
    sendDocument: stored(SEND_DOCUMENT) === "1",
    reviewEdits: stored(REVIEW_EDITS) === "1",
    provider,
    ollamaServerUrl: stored(OLLAMA_URL).trim() || DEFAULT_OLLAMA_URL,
    ollamaModel: stored(OLLAMA_MODEL).trim() || DEFAULT_PROVIDER_MODELS.ollama,
    lmstudioServerUrl: stored(LMSTUDIO_URL).trim() || DEFAULT_LMSTUDIO_URL,
    lmstudioModel: stored(LMSTUDIO_MODEL).trim() || DEFAULT_PROVIDER_MODELS.lmstudio,
    piServerUrl: stored(PI_URL).trim() || DEFAULT_PI_SERVER_URL,
    piModel: stored(PI_MODEL).trim() || DEFAULT_PROVIDER_MODELS.pi,
    claudeModel: stored(CLAUDE_MODEL).trim() || DEFAULT_PROVIDER_MODELS.claude,
    openaiModel: stored(OPENAI_MODEL).trim() || DEFAULT_PROVIDER_MODELS.openai,
    geminiModel: stored(GEMINI_MODEL).trim() || DEFAULT_PROVIDER_MODELS.gemini,
    copilotModel: stored(COPILOT_MODEL).trim() || DEFAULT_PROVIDER_MODELS.copilot,
    claudeApiKey: stored(CLAUDE_KEY),
    openaiApiKey: stored(OPENAI_KEY),
    geminiApiKey: stored(GEMINI_KEY),
    copilotApiKey: stored(COPILOT_KEY),
  };
}

export function readAiPreferences(): AiPreferences {
  return snapshot;
}

/** Active model name for the currently selected provider. */
export function activeProviderModel(prefs: AiPreferences = snapshot): string {
  switch (prefs.provider) {
    case "ollama":
      return prefs.ollamaModel || DEFAULT_PROVIDER_MODELS.ollama;
    case "lmstudio":
      return prefs.lmstudioModel || DEFAULT_PROVIDER_MODELS.lmstudio;
    case "pi":
      return prefs.piModel || DEFAULT_PROVIDER_MODELS.pi;
    case "claude":
      return prefs.claudeModel || DEFAULT_PROVIDER_MODELS.claude;
    case "openai":
      return prefs.openaiModel || DEFAULT_PROVIDER_MODELS.openai;
    case "gemini":
      return prefs.geminiModel || DEFAULT_PROVIDER_MODELS.gemini;
    case "copilot":
      return prefs.copilotModel || DEFAULT_PROVIDER_MODELS.copilot;
  }
}

/** Active API key for the currently selected provider (empty for local providers). */
export function activeProviderApiKey(prefs: AiPreferences = snapshot): string {
  switch (prefs.provider) {
    case "claude":
      return prefs.claudeApiKey;
    case "openai":
      return prefs.openaiApiKey;
    case "gemini":
      return prefs.geminiApiKey;
    case "copilot":
      return prefs.copilotApiKey;
    case "ollama":
    case "lmstudio":
    case "pi":
      return "";
  }
}

/** Active server URL for local providers (`ollama` / `lmstudio` / `pi`). */
export function activeProviderServerUrl(prefs: AiPreferences = snapshot): string {
  if (prefs.provider === "ollama") return prefs.ollamaServerUrl || DEFAULT_OLLAMA_URL;
  if (prefs.provider === "lmstudio") return prefs.lmstudioServerUrl || DEFAULT_LMSTUDIO_URL;
  if (prefs.provider === "pi") return prefs.piServerUrl || DEFAULT_PI_SERVER_URL;
  return "";
}

/** The model name the user chose, or FrogNano. */
export function readModelName(): string {
  return snapshot.model || DEFAULT_MODEL;
}

/** A built-in model id, when the chosen name is one this app runs itself. */
export function knownModel(): AiModelId {
  const name = readModelName();
  return name in AI_MODELS ? (name as AiModelId) : DEFAULT_MODEL;
}

export function writeAiPreferences(next: Partial<AiPreferences>) {
  snapshot = { ...snapshot, ...next };
  if (next.model !== undefined) snapshot.model = next.model.trim();
  if (next.endpoint !== undefined) snapshot.endpoint = next.endpoint.trim();
  if (next.ollamaServerUrl !== undefined)
    snapshot.ollamaServerUrl = next.ollamaServerUrl.trim();
  if (next.ollamaModel !== undefined)
    snapshot.ollamaModel = next.ollamaModel.trim();
  if (next.lmstudioServerUrl !== undefined)
    snapshot.lmstudioServerUrl = next.lmstudioServerUrl.trim();
  if (next.lmstudioModel !== undefined)
    snapshot.lmstudioModel = next.lmstudioModel.trim();
  if (next.piServerUrl !== undefined)
    snapshot.piServerUrl = next.piServerUrl.trim();
  if (next.piModel !== undefined)
    snapshot.piModel = next.piModel.trim();
  if (next.provider !== undefined && !isAiProvider(next.provider)) {
    snapshot.provider = "ollama";
  }
  if (next.place !== undefined) {
    snapshot.place = next.place === "remote" ? "remote" : "server";
    if (next.localOnly === undefined) snapshot.localOnly = snapshot.place !== "remote";
  }
  try {
    localStorage.setItem(ENABLED, snapshot.enabled ? "1" : "0");
    localStorage.setItem(LOCAL_ONLY, snapshot.localOnly ? "1" : "0");
    localStorage.setItem(PLACE, snapshot.place);
    localStorage.setItem(MODEL, snapshot.model || DEFAULT_MODEL);
    localStorage.setItem(ENDPOINT, snapshot.endpoint);
    localStorage.setItem(SEND_DOCUMENT, snapshot.sendDocument ? "1" : "0");
    localStorage.setItem(REVIEW_EDITS, snapshot.reviewEdits ? "1" : "0");
    setOrRemove(API_KEY, snapshot.apiKey);

    localStorage.setItem(PROVIDER, snapshot.provider);
    localStorage.setItem(OLLAMA_URL, snapshot.ollamaServerUrl);
    localStorage.setItem(OLLAMA_MODEL, snapshot.ollamaModel);
    localStorage.setItem(LMSTUDIO_URL, snapshot.lmstudioServerUrl);
    localStorage.setItem(LMSTUDIO_MODEL, snapshot.lmstudioModel);
    localStorage.setItem(PI_URL, snapshot.piServerUrl);
    localStorage.setItem(PI_MODEL, snapshot.piModel);
    localStorage.setItem(CLAUDE_MODEL, snapshot.claudeModel);
    localStorage.setItem(OPENAI_MODEL, snapshot.openaiModel);
    localStorage.setItem(GEMINI_MODEL, snapshot.geminiModel);
    localStorage.setItem(COPILOT_MODEL, snapshot.copilotModel);
    setOrRemove(CLAUDE_KEY, snapshot.claudeApiKey);
    setOrRemove(OPENAI_KEY, snapshot.openaiApiKey);
    setOrRemove(GEMINI_KEY, snapshot.geminiApiKey);
    setOrRemove(COPILOT_KEY, snapshot.copilotApiKey);
  } catch {
    // Private mode can refuse storage; the choice still applies until reload.
  }
  listeners.forEach((listener) => listener());
}

export function onAiPreferencesChanged(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Tests and a fresh page start from what is stored now. */
export function reloadAiPreferences() {
  snapshot = load();
  listeners.forEach((listener) => listener());
}
