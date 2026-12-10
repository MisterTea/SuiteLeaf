import type { Api, KnownApi, Model } from "@earendil-works/pi-ai";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { AiStatus } from "@suiteleaf/core/ai";
import {
  AI_PROVIDER_LABELS,
  ensureLmStudioModel,
  isModelNotFoundError,
  providerBaseUrl,
  providerRequiresApiKey,
  pullOllamaModel,
  type ModelDownloadProgress,
} from "@suiteleaf/core/ai-providers";
import type { LocalModel } from "./backend";
import {
  activeProviderApiKey,
  activeProviderModel,
  activeProviderServerUrl,
  type AiPreferences,
} from "./preferences";

/** Build a Pi harness (`@earendil-works/pi-ai`) model descriptor for the active provider. */
export function piProviderModelDescriptor(prefs: AiPreferences): Model<KnownApi> {
  const modelId = activeProviderModel(prefs);
  const baseUrl = providerBaseUrl(prefs.provider, activeProviderServerUrl(prefs));
  const common = {
    id: modelId,
    name: `${modelId} (${AI_PROVIDER_LABELS[prefs.provider]})`,
    baseUrl,
    input: ["text"] as ("text" | "image")[],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: false,
    contextWindow: 128_000,
    maxTokens: 8192,
  };

  switch (prefs.provider) {
    case "claude":
      return {
        ...common,
        api: "anthropic-messages",
        provider: "anthropic",
        headers: { "anthropic-dangerous-direct-browser-access": "true" },
      };
    case "gemini":
      return {
        ...common,
        api: "google-generative-ai",
        provider: "google",
      };
    case "copilot":
      return {
        ...common,
        api: "openai-completions",
        provider: "github-copilot",
        headers: { "X-GitHub-Api-Version": "2022-11-28" },
      };
    case "openai":
    case "ollama":
    case "lmstudio":
    case "pi":
      return {
        ...common,
        api: "openai-completions",
        provider: "openai",
      };
  }
}

/**
 * Wrap `fetch` for Ollama and LM Studio so that a `not_found_error` (or 404)
 * automatically triggers pulling / downloading the model with progress updates,
 * then retries the request once.
 */
function createAutoPullFetch(
  prefs: AiPreferences,
  onProgress?: (progress: ModelDownloadProgress) => void,
): typeof fetch | undefined {
  if (prefs.provider !== "ollama" && prefs.provider !== "lmstudio") return undefined;
  const serverUrl = activeProviderServerUrl(prefs);
  const model = activeProviderModel(prefs);
  const provider = prefs.provider;

  return async (input, init) => {
    const res = await globalThis.fetch(input, init);
    if (res.ok) return res;
    const bodyText = await res.clone().text().catch(() => "");
    if (!isModelNotFoundError(bodyText, res.status)) return res;

    if (provider === "ollama") {
      await pullOllamaModel(serverUrl, model, onProgress, globalThis.fetch);
    } else {
      await ensureLmStudioModel(serverUrl, model, onProgress, globalThis.fetch, {
        forceDownload: true,
      });
    }
    return globalThis.fetch(input, init);
  };
}

/** Stream through the bundled Pi harness (`@earendil-works/pi-ai` `streamSimple`). */
export function createPiProviderStreamFn(
  prefs: AiPreferences,
  onProgress?: (progress: ModelDownloadProgress) => void,
): StreamFn {
  const apiKey =
    prefs.provider === "ollama"
      ? "ollama"
      : prefs.provider === "lmstudio"
        ? "lm-studio"
        : prefs.provider === "pi"
          ? "pi-harness"
          : activeProviderApiKey(prefs).trim();

  const customFetch = createAutoPullFetch(prefs, onProgress);

  return (model, context, options) =>
    streamSimple(model as Model<Api>, context, {
      ...options,
      apiKey: apiKey || options?.apiKey,
      ...(customFetch ? { fetch: customFetch } : {}),
    });
}

/** Status/load adapter for a Pi-harness provider (Ollama / LM Studio / Claude / OpenAI / Gemini / Copilot / Pi). */
export function piProviderLocalModel(prefs: AiPreferences): LocalModel {
  const modelName = activeProviderModel(prefs);
  const label = AI_PROVIDER_LABELS[prefs.provider];
  let status: AiStatus = {
    state: "idle",
    backend: "remote",
    model: modelName,
    message: label,
  };
  const listeners = new Set<(next: AiStatus) => void>();
  const set = (next: AiStatus) => {
    status = next;
    listeners.forEach((l) => l(status));
  };

  return {
    status: () => status,
    onStatus(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async load() {
      if (providerRequiresApiKey(prefs.provider) && !activeProviderApiKey(prefs).trim()) {
        const err: AiStatus = {
          state: "error",
          backend: "remote",
          model: modelName,
          message: `Configure your ${label} API key in Settings → Assistant.`,
        };
        set(err);
        return err;
      }
      if (prefs.provider === "ollama" || prefs.provider === "lmstudio" || prefs.provider === "pi") {
        const url = activeProviderServerUrl(prefs).trim();
        if (!url) {
          const err: AiStatus = {
            state: "error",
            backend: "remote",
            model: modelName,
            message: `Enter a ${label} server URL in Settings → Assistant.`,
          };
          set(err);
          return err;
        }
      }
      const ready: AiStatus = {
        state: "ready",
        backend: "remote",
        model: modelName,
        message: label,
      };
      set(ready);
      return ready;
    },
    generate(_request, onEvent) {
      onEvent({
        type: "error",
        message: "Use the Pi harness stream for provider completions.",
      });
      return () => {};
    },
  };
}
