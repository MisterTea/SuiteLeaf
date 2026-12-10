import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LMSTUDIO_URL,
  DEFAULT_OLLAMA_URL,
  DEFAULT_PROVIDER_MODELS,
  ensureLmStudioModel,
  ipv4LoopbackUrl,
  isModelNotFoundError,
  listLocalModels,
  normalizeProviderModel,
  openAiBaseUrl,
  providerBaseUrl,
  pullOllamaModel,
  testProviderConnection,
  type ModelDownloadProgress,
} from "../packages/core/src/ai-providers";

describe("shared AI providers", () => {
  it("uses gemma4:e4b for Ollama and gemma-4-e4b for LM Studio", () => {
    expect(DEFAULT_PROVIDER_MODELS.ollama).toBe("gemma4:e4b");
    expect(DEFAULT_PROVIDER_MODELS.lmstudio).toBe("gemma-4-e4b");
    expect(ipv4LoopbackUrl(DEFAULT_OLLAMA_URL)).toBe("http://127.0.0.1:11434");
    expect(openAiBaseUrl(DEFAULT_OLLAMA_URL)).toBe("http://127.0.0.1:11434/v1");
    expect(openAiBaseUrl(DEFAULT_LMSTUDIO_URL)).toBe("http://127.0.0.1:1234/v1");
    expect(providerBaseUrl("ollama", DEFAULT_OLLAMA_URL)).toBe("http://127.0.0.1:11434/v1");
    expect(providerBaseUrl("lmstudio", DEFAULT_LMSTUDIO_URL)).toBe("http://127.0.0.1:1234/v1");
    expect(providerBaseUrl("copilot")).toBe("https://models.github.ai/inference");
  });

  it("detects Ollama and LM Studio not_found_error payloads", () => {
    expect(isModelNotFoundError('{"error":{"type":"not_found_error"}}')).toBe(true);
    expect(isModelNotFoundError({ error: { type: "not_found_error" } })).toBe(true);
    expect(isModelNotFoundError("other error", 404)).toBe(true);
    expect(isModelNotFoundError("other error", 500)).toBe(false);
  });

  it("lists local models from /v1/models", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ data: [{ id: "gemma4:e4b" }] }),
    })) as unknown as typeof fetch;
    expect(await listLocalModels("http://localhost:11434", fetchMock)).toEqual(["gemma4:e4b"]);
  });

  it("pulls a missing Ollama model via /api/pull and reports download progress", async () => {
    const encoder = new TextEncoder();
    const lines = [
      JSON.stringify({ status: "pulling manifest" }),
      JSON.stringify({ status: "downloading", completed: 50, total: 100 }),
      JSON.stringify({ status: "success" }),
    ].join("\n") + "\n";
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(lines));
        controller.close();
      },
    });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: stream,
    })) as unknown as typeof fetch;

    const updates: ModelDownloadProgress[] = [];
    await pullOllamaModel("http://localhost:11434", "gemma4:e4b", (p) => updates.push(p), fetchMock);

    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:11434/api/pull",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "gemma4:e4b", stream: true }),
      }),
    );
    expect(updates.some((u) => u.percent === 50)).toBe(true);
    expect(updates.at(-1)).toMatchObject({ status: "success", percent: 100 });
  });

  it("auto-pulls Ollama model when testProviderConnection gets not_found_error", async () => {
    let completionsCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/v1/chat/completions")) {
        completionsCalls++;
        if (completionsCalls === 1) {
          return {
            ok: false,
            status: 404,
            text: async () => JSON.stringify({ error: { type: "not_found_error" } }),
          };
        }
        return { ok: true, status: 200, text: async () => "" };
      }
      if (url.endsWith("/api/pull")) {
        return {
          ok: true,
          status: 200,
          text: async () => `${JSON.stringify({ status: "success" })}\n`,
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const progress: ModelDownloadProgress[] = [];
    const res = await testProviderConnection(
      { provider: "ollama", serverUrl: "http://localhost:11434", model: "gemma4:e4b" },
      fetchMock,
      (p) => progress.push(p),
    );
    expect(res).toEqual({ ok: true, message: "Connected!" });
    expect(completionsCalls).toBe(2);
    expect(progress.some((p) => p.status === "success")).toBe(true);
  });

  it("downloads and loads a missing LM Studio model and monitors job status", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/v1/models")) {
        return { ok: true, status: 200, json: async () => ({ data: [] }) };
      }
      if (url.endsWith("/api/v1/models/download")) {
        return { ok: true, status: 200, json: async () => ({ job_id: "job-1", status: "downloading" }) };
      }
      if (url.endsWith("/api/v1/models/download/status/job-1")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: "completed", downloaded_bytes: 100, total_size_bytes: 100 }),
        };
      }
      if (url.endsWith("/api/v1/models/load")) {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const updates: ModelDownloadProgress[] = [];
    await ensureLmStudioModel(
      "http://localhost:1234",
      "gemma-4-e4b",
      (p) => updates.push(p),
      fetchMock,
      { pollIntervalMs: 1 },
    );
    expect(updates.some((u) => u.percent === 100)).toBe(true);
  });

  it("uses current Gemini models by default and migrates retired IDs", () => {
    expect(DEFAULT_PROVIDER_MODELS.gemini).toBe("gemini-4-hydrogen");
    expect(normalizeProviderModel("gemini", "gemini-2.5-flash-preview-05-20")).toBe("gemini-4-hydrogen");
    expect(normalizeProviderModel("gemini", "gemini-2.5-flash")).toBe("gemini-4-hydrogen");
    expect(normalizeProviderModel("gemini", "gemini-2.5-pro-preview-05-06")).toBe("gemini-4-neon");
    expect(normalizeProviderModel("gemini", "gemini-4-argon")).toBe("gemini-4-carbon");
    expect(normalizeProviderModel("gemini", "gemini-4-neon")).toBe("gemini-4-neon");
  });

  it("tests cloud provider connections (Gemini, OpenAI, Claude) and surfaces API error details", async () => {
    const okFetch = vi.fn(async () => ({ ok: true, status: 200, text: async () => "{}" })) as unknown as typeof fetch;
    expect(
      await testProviderConnection(
        { provider: "gemini", model: "gemini-4-hydrogen", apiKey: "AIza-test" },
        okFetch,
      ),
    ).toEqual({ ok: true, message: "Connected!" });
    expect(okFetch).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=AIza-test",
      expect.objectContaining({ method: "POST" }),
    );

    expect(
      await testProviderConnection(
        { provider: "openai", model: "gpt-4o-mini", apiKey: "sk-test" },
        okFetch,
      ),
    ).toEqual({ ok: true, message: "Connected!" });

    expect(
      await testProviderConnection(
        { provider: "claude", model: "claude-haiku-4-5-20251001", apiKey: "sk-ant-test" },
        okFetch,
      ),
    ).toEqual({ ok: true, message: "Connected!" });

    const errFetch = vi.fn(async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { message: "API key not valid." } }),
    })) as unknown as typeof fetch;
    expect(
      await testProviderConnection(
        { provider: "gemini", model: "gemini-2.5-flash", apiKey: "bad-key" },
        errFetch,
      ),
    ).toEqual({ ok: false, message: "API key not valid." });
  });
});
