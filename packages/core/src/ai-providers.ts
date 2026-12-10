/**
 * Shared AI provider definitions, model catalogs, and local Ollama / LM Studio
 * helpers (including automatic model download & progress monitoring) shared
 * between SuiteLeaf and SuiteMail.
 */

export type AiProvider =
  | "ollama"
  | "lmstudio"
  | "claude"
  | "openai"
  | "gemini"
  | "copilot"
  | "pi";

export interface ProviderModelOption {
  id: string;
  label: string;
}

export interface ModelDownloadProgress {
  status: string;
  completed?: number;
  total?: number;
  percent?: number;
}

export const DEFAULT_OLLAMA_URL = "http://localhost:11434";
export const DEFAULT_LMSTUDIO_URL = "http://localhost:1234";
export const DEFAULT_PI_SERVER_URL = "http://127.0.0.1:18420";
export const COPILOT_INFERENCE_URL = "https://models.github.ai/inference";
export const OPENAI_API_URL = "https://api.openai.com/v1";
export const ANTHROPIC_API_URL = "https://api.anthropic.com";
export const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta";

export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  ollama: "Ollama",
  lmstudio: "LM Studio",
  claude: "Claude (Anthropic)",
  openai: "OpenAI",
  gemini: "Gemini (Google)",
  copilot: "GitHub Copilot",
  pi: "Pi Harness (Local Server)",
};

export const DEFAULT_PROVIDER_MODELS: Record<AiProvider, string> = {
  ollama: "gemma4:e4b",
  lmstudio: "gemma-4-e4b",
  claude: "claude-haiku-4-5-20251001",
  openai: "gpt-4o-mini",
  gemini: "gemini-4-hydrogen",
  copilot: "openai/gpt-4o-mini",
  pi: "gemma-4-e4b",
};

export const PROVIDER_MODELS: Record<
  Exclude<AiProvider, "ollama" | "lmstudio">,
  ProviderModelOption[]
> = {
  claude: [
    { id: "claude-haiku-4-5-20251001", label: "Claude Haiku 4.5" },
    { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
    { id: "claude-opus-4-6", label: "Claude Opus 4.6" },
    { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4" },
    { id: "claude-opus-4-20250514", label: "Claude Opus 4" },
  ],
  openai: [
    { id: "gpt-4o-mini", label: "GPT-4o Mini" },
    { id: "gpt-4o", label: "GPT-4o" },
    { id: "gpt-4.1-nano", label: "GPT-4.1 Nano" },
    { id: "gpt-4.1-mini", label: "GPT-4.1 Mini" },
    { id: "gpt-4.1", label: "GPT-4.1" },
    { id: "gpt-5-mini", label: "GPT-5 Mini" },
    { id: "gpt-5", label: "GPT-5" },
  ],
  gemini: [
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
    { id: "gemini-4-neon", label: "Gemini 4 Neon" },
    { id: "gemini-4-carbon", label: "Gemini 4 Carbon" },
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
    { id: "gemini-flash-latest", label: "Gemini Flash Latest" },
  ],
  copilot: [
    { id: "openai/gpt-4o-mini", label: "GPT-4o Mini (Low)" },
    { id: "openai/gpt-4.1-nano", label: "GPT-4.1 Nano (Low)" },
    { id: "openai/gpt-4.1-mini", label: "GPT-4.1 Mini (High)" },
    { id: "openai/gpt-4o", label: "GPT-4o (High)" },
    { id: "openai/gpt-4.1", label: "GPT-4.1" },
  ],
  pi: [
    { id: "gemma-4-e4b", label: "Gemma 4 E4B" },
    { id: "gemma-4-e4b-it", label: "Gemma 4 E4B Instruct" },
    { id: "gemma-4-26b", label: "Gemma 4 26B" },
  ],
};

const RETIRED_GEMINI_MODEL_ALIASES: Record<string, string> = {
  "gemini-2.5-flash-preview-05-20": "gemini-4-hydrogen",
  "gemini-2.5-flash": "gemini-4-hydrogen",
  "gemini-2.5-pro-preview-05-06": "gemini-4-neon",
  "gemini-4-argon": "gemini-4-carbon",
};

/** Normalize a stored provider model ID, migrating retired preview IDs to their GA replacements. */
export function normalizeProviderModel(provider: AiProvider, model: string): string {
  const trimmed = model.trim();
  if (!trimmed) return DEFAULT_PROVIDER_MODELS[provider];
  if (provider === "gemini" && trimmed in RETIRED_GEMINI_MODEL_ALIASES) {
    return RETIRED_GEMINI_MODEL_ALIASES[trimmed];
  }
  return trimmed;
}

export function isAiProvider(value: unknown): value is AiProvider {
  return (
    value === "ollama" ||
    value === "lmstudio" ||
    value === "claude" ||
    value === "openai" ||
    value === "gemini" ||
    value === "copilot" ||
    value === "pi"
  );
}

/**
 * Rewrite `localhost` to `127.0.0.1` so local Ollama / LM Studio / Pi servers
 * bound to IPv4 loopback do not fail on IPv6-first resolvers.
 */
export function ipv4LoopbackUrl(url: string): string {
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname === "localhost") parsed.hostname = "127.0.0.1";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return trimmed
      .replace(/\/\/localhost\b/i, "//127.0.0.1")
      .replace(/\/+$/, "");
  }
}

/** Strip `/v1` or completion paths to get the bare server origin for native API endpoints (`/api/pull`, `/api/v1/models/download`). */
export function serverRootUrl(serverUrl: string): string {
  const clean = ipv4LoopbackUrl(serverUrl);
  if (!clean) return "";
  return clean
    .replace(/\/v1\/chat\/completions$/i, "")
    .replace(/\/v1\/completions$/i, "")
    .replace(/\/v1$/i, "")
    .replace(/\/+$/, "");
}

/** Normalize a local Ollama / LM Studio / Pi server address to its OpenAI-compatible `/v1` base URL. */
export function openAiBaseUrl(serverUrl: string): string {
  const root = serverRootUrl(serverUrl);
  return root ? `${root}/v1` : "";
}

export function providerBaseUrl(provider: AiProvider, customUrl?: string): string {
  switch (provider) {
    case "ollama":
      return openAiBaseUrl(customUrl || DEFAULT_OLLAMA_URL);
    case "lmstudio":
      return openAiBaseUrl(customUrl || DEFAULT_LMSTUDIO_URL);
    case "pi":
      return openAiBaseUrl(customUrl || DEFAULT_PI_SERVER_URL);
    case "openai":
      return customUrl?.trim() ? openAiBaseUrl(customUrl) : OPENAI_API_URL;
    case "copilot":
      return COPILOT_INFERENCE_URL;
    case "claude":
      return ANTHROPIC_API_URL;
    case "gemini":
      return GEMINI_API_URL;
  }
}

export function providerRequiresApiKey(provider: AiProvider): boolean {
  return (
    provider === "claude" ||
    provider === "openai" ||
    provider === "gemini" ||
    provider === "copilot"
  );
}

/**
 * Detect Ollama / LM Studio model-not-found errors, including
 * `{"error":{"type":"not_found_error"}}`, HTTP 404, or "model ... not found".
 */
export function isModelNotFoundError(err: unknown, httpStatus?: number): boolean {
  if (httpStatus === 404) return true;
  if (!err) return false;
  if (typeof err === "string") {
    try {
      const parsed = JSON.parse(err) as { error?: { type?: string; code?: string; message?: string }; type?: string };
      if (parsed?.error?.type === "not_found_error" || parsed?.type === "not_found_error") return true;
      if (parsed?.error?.code === "model_not_found") return true;
    } catch {
      // Check raw string below.
    }
    return (
      /"type"\s*:\s*"not_found_error"/i.test(err) ||
      /not_found_error/i.test(err) ||
      /model\b.*\bnot found/i.test(err) ||
      /no models? loaded/i.test(err)
    );
  }
  if (typeof err === "object") {
    const obj = err as {
      status?: number;
      type?: string;
      code?: string;
      message?: string;
      error?: { type?: string; code?: string; message?: string };
    };
    if (obj.status === 404) return true;
    if (obj.type === "not_found_error" || obj.error?.type === "not_found_error") return true;
    if (obj.code === "model_not_found" || obj.error?.code === "model_not_found") return true;
    if (typeof obj.message === "string" && isModelNotFoundError(obj.message)) return true;
    if (typeof obj.error?.message === "string" && isModelNotFoundError(obj.error.message)) return true;
  }
  return false;
}

/** List available models from a local Ollama or LM Studio server (`/v1/models`). */
export async function listLocalModels(
  serverUrl: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<string[]> {
  const base = openAiBaseUrl(serverUrl);
  if (!base) return [];
  try {
    const res = await fetchFn(`${base}/models`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: { id?: string }[] };
    return (data.data ?? [])
      .map((m) => (typeof m.id === "string" ? m.id.trim() : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Instruct a local Ollama server to pull `model` via `POST /api/pull` and
 * monitor the streaming NDJSON download progress until complete.
 */
export async function pullOllamaModel(
  serverUrl: string,
  model: string,
  onProgress?: (progress: ModelDownloadProgress) => void,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<void> {
  const root = serverRootUrl(serverUrl || DEFAULT_OLLAMA_URL);
  if (!root) throw new Error("Enter an Ollama server URL.");
  const target = model.trim() || DEFAULT_PROVIDER_MODELS.ollama;
  onProgress?.({ status: `Pulling ${target} from Ollama…`, percent: 0 });

  const res = await fetchFn(`${root}/api/pull`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: target, stream: true }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      text.trim() || `Ollama failed to pull ${target} (HTTP ${res.status}).`,
    );
  }

  const handleLine = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    let chunk: { status?: string; completed?: number; total?: number; error?: string };
    try {
      chunk = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (chunk.error) throw new Error(chunk.error);
    const total = typeof chunk.total === "number" && chunk.total > 0 ? chunk.total : undefined;
    const completed = typeof chunk.completed === "number" ? chunk.completed : undefined;
    const percent =
      total !== undefined && completed !== undefined
        ? Math.min(100, Math.round((completed / total) * 100))
        : chunk.status === "success"
          ? 100
          : undefined;
    onProgress?.({
      status: chunk.status || `Pulling ${target}…`,
      completed,
      total,
      percent,
    });
  };

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) handleLine(line);
    }
    if (buffer.trim()) handleLine(buffer);
  } else {
    const text = await res.text();
    for (const line of text.split("\n")) handleLine(line);
  }
}

/**
 * Ensure `model` is available and loaded in LM Studio. If missing, requests
 * LM Studio to download it (`POST /api/v1/models/download`), monitors progress,
 * and loads it (`POST /api/v1/models/load`).
 */
export async function ensureLmStudioModel(
  serverUrl: string,
  model: string,
  onProgress?: (progress: ModelDownloadProgress) => void,
  fetchFn: typeof fetch = globalThis.fetch,
  options?: { forceDownload?: boolean; pollIntervalMs?: number },
): Promise<void> {
  const root = serverRootUrl(serverUrl || DEFAULT_LMSTUDIO_URL);
  if (!root) throw new Error("Enter an LM Studio server URL.");
  const target = model.trim() || DEFAULT_PROVIDER_MODELS.lmstudio;

  if (!options?.forceDownload) {
    const installed = await listLocalModels(root, fetchFn);
    if (installed.some((id) => id === target || id.endsWith(`/${target}`))) {
      return;
    }
  }

  onProgress?.({ status: `Downloading ${target} in LM Studio…`, percent: 0 });
  const downloadRes = await fetchFn(`${root}/api/v1/models/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: target }),
  });

  if (downloadRes.status === 404 || downloadRes.status === 405) {
    throw new Error(
      `Model "${target}" is not installed in LM Studio. Download it in LM Studio or run: lms get ${target}`,
    );
  }
  if (!downloadRes.ok) {
    const text = await downloadRes.text().catch(() => "");
    throw new Error(
      text.trim() || `LM Studio failed to download ${target} (HTTP ${downloadRes.status}).`,
    );
  }

  const downloadData = (await downloadRes.json().catch(() => ({}))) as {
    job_id?: string;
    status?: string;
    total_size_bytes?: number;
    downloaded_bytes?: number;
    error?: string;
  };
  if (downloadData.error) throw new Error(downloadData.error);

  if (
    downloadData.job_id &&
    downloadData.status !== "completed" &&
    downloadData.status !== "already_downloaded"
  ) {
    const pollMs = options?.pollIntervalMs ?? 500;
    for (let i = 0; i < 1200; i++) {
      const statusRes = await fetchFn(
        `${root}/api/v1/models/download/status/${encodeURIComponent(downloadData.job_id)}`,
        { method: "GET", headers: { Accept: "application/json" } },
      );
      if (!statusRes.ok) break;
      const job = (await statusRes.json().catch(() => ({}))) as {
        status?: string;
        downloaded_bytes?: number;
        total_size_bytes?: number;
        error?: string;
      };
      if (job.error || job.status === "failed") {
        throw new Error(job.error || `LM Studio failed to download ${target}.`);
      }
      const total = job.total_size_bytes;
      const completed = job.downloaded_bytes;
      const percent =
        typeof total === "number" && total > 0 && typeof completed === "number"
          ? Math.min(100, Math.round((completed / total) * 100))
          : job.status === "completed"
            ? 100
            : undefined;
      onProgress?.({
        status: job.status === "completed" ? `Downloaded ${target}` : `Downloading ${target}…`,
        completed,
        total,
        percent,
      });
      if (job.status === "completed" || job.status === "already_downloaded") break;
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }

  onProgress?.({ status: `Loading ${target} in LM Studio…`, percent: 100 });
  const loadRes = await fetchFn(`${root}/api/v1/models/load`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: target }),
  }).catch(() => null);
  if (loadRes && !loadRes.ok && loadRes.status !== 404 && loadRes.status !== 405) {
    const text = await loadRes.text().catch(() => "");
    throw new Error(text.trim() || `LM Studio failed to load ${target} (HTTP ${loadRes.status}).`);
  }
}

export interface ProviderConnectionConfig {
  provider: AiProvider;
  model: string;
  serverUrl?: string;
  apiKey?: string;
}

export interface ProviderConnectionResult {
  ok: boolean;
  message: string;
}

async function readApiErrorMessage(res: Response): Promise<string> {
  try {
    const raw = await res.text();
    if (!raw.trim()) return "";
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
      const msg = parsed?.error?.message || parsed?.message;
      if (typeof msg === "string" && msg.trim()) return msg.trim().slice(0, 200);
    } catch {
      // Fall back to raw text.
    }
    return raw.trim().slice(0, 200);
  } catch {
    return "";
  }
}

/** Test connectivity to any configured provider (auto-pulling missing Ollama / LM Studio models). */
export async function testProviderConnection(
  config: ProviderConnectionConfig,
  fetchFn: typeof fetch = globalThis.fetch,
  onProgress?: (progress: ModelDownloadProgress) => void,
): Promise<ProviderConnectionResult> {
  const { provider, model, serverUrl, apiKey } = config;
  const targetModel = model.trim() || DEFAULT_PROVIDER_MODELS[provider];
  try {
    if (provider === "ollama" || provider === "lmstudio" || provider === "pi") {
      const base = providerBaseUrl(provider, serverUrl);
      if (!base) return { ok: false, message: "Enter a server URL." };
      const key = provider === "pi" ? "pi-harness" : provider;
      const ping = () =>
        fetchFn(`${base}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify({
            model: targetModel,
            max_tokens: 10,
            messages: [{ role: "user", content: "Say hi" }],
          }),
        });

      let res = await ping();
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        if (isModelNotFoundError(text, res.status)) {
          if (provider === "ollama") {
            await pullOllamaModel(serverUrl || DEFAULT_OLLAMA_URL, targetModel, onProgress, fetchFn);
            res = await ping();
          } else if (provider === "lmstudio") {
            await ensureLmStudioModel(serverUrl || DEFAULT_LMSTUDIO_URL, targetModel, onProgress, fetchFn, {
              forceDownload: true,
            });
            res = await ping();
          }
        }
        if (!res.ok) {
          const retryText = text || (await res.text().catch(() => ""));
          return {
            ok: false,
            message: retryText.slice(0, 160) || `Server returned HTTP ${res.status}.`,
          };
        }
      }
      return { ok: true, message: "Connected!" };
    }

    if (!apiKey?.trim()) {
      return { ok: false, message: "Enter an API key first." };
    }

    if (provider === "claude") {
      const res = await fetchFn(`${ANTHROPIC_API_URL}/v1/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey.trim(),
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: targetModel,
          max_tokens: 10,
          messages: [{ role: "user", content: "Say hi" }],
        }),
      });
      if (!res.ok) {
        const detail = await readApiErrorMessage(res);
        return {
          ok: false,
          message: detail || `Anthropic returned HTTP ${res.status}.`,
        };
      }
      return { ok: true, message: "Connected!" };
    }

    if (provider === "gemini") {
      const encoded = encodeURIComponent(targetModel);
      const res = await fetchFn(
        `${GEMINI_API_URL}/models/${encoded}:generateContent?key=${encodeURIComponent(apiKey.trim())}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: "Say hi" }] }],
          }),
        },
      );
      if (!res.ok) {
        const detail = await readApiErrorMessage(res);
        return {
          ok: false,
          message: detail || `Gemini returned HTTP ${res.status}.`,
        };
      }
      return { ok: true, message: "Connected!" };
    }

    // openai or copilot
    const base = providerBaseUrl(provider, serverUrl);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey.trim()}`,
    };
    if (provider === "copilot") {
      headers["X-GitHub-Api-Version"] = "2022-11-28";
    }
    const res = await fetchFn(`${base}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: targetModel,
        max_tokens: 10,
        messages: [{ role: "user", content: "Say hi" }],
      }),
    });
    if (!res.ok) {
      const detail = await readApiErrorMessage(res);
      return {
        ok: false,
        message: detail || `Provider returned HTTP ${res.status}.`,
      };
    }
    return { ok: true, message: "Connected!" };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Connection failed.",
    };
  }
}
