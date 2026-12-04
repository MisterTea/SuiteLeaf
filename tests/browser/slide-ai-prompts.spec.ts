import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1400, height: 900 } });

/** Build an OpenAI-compatible SSE body for a single assistant turn (tool calls or final text). */
function openAiSse(turn: {
  text?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
}): string {
  const chunks: string[] = [];
  const push = (delta: Record<string, unknown>, finish_reason: string | null = null) => {
    chunks.push(
      `data: ${JSON.stringify({
        id: "chatcmpl-test",
        object: "chat.completion.chunk",
        created: 1700000000,
        model: "gemma4:e4b",
        choices: [{ index: 0, delta, finish_reason }],
      })}\n\n`,
    );
  };

  if (turn.toolCalls?.length) {
    turn.toolCalls.forEach((call, index) => {
      push({
        role: "assistant",
        tool_calls: [
          {
            index,
            id: call.id,
            type: "function",
            function: {
              name: call.name,
              arguments: JSON.stringify(call.arguments),
            },
          },
        ],
      });
    });
    push({}, "tool_calls");
  } else {
    push({ role: "assistant", content: turn.text ?? "Done." });
    push({}, "stop");
  }

  chunks.push("data: [DONE]\n\n");
  return chunks.join("");
}

test("creates an empty slide deck and uses AI prompts to add and verify content", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("suiteleaf.ai.enabled", "1");
    localStorage.setItem("suiteleaf.ai.review", "off");
    localStorage.setItem("suiteleaf.ai.ollamaServerUrl", "http://127.0.0.1:4173/mock-ollama");
  });

  // Mock the default local provider endpoint (Ollama OpenAI-compatible chat completions).
  let turn = 0;
  await page.route("**/mock-ollama/v1/chat/completions", async (route) => {
    turn++;
    const body =
      turn === 1
        ? openAiSse({
            toolCalls: [
              {
                id: "call_1",
                name: "set_slide_text",
                arguments: {
                  slide: 1,
                  title: "Quarterly Launch",
                  subtitle: "Q4 Roadmap",
                },
              },
            ],
          })
        : turn === 2
          ? openAiSse({ text: "Updated slide 1 with the title Quarterly Launch and subtitle Q4 Roadmap." })
          : turn === 3
            ? openAiSse({
                toolCalls: [
                  {
                    id: "call_2",
                    name: "add_slide",
                    arguments: {
                      layout: "title-body",
                      title: "Key Milestones",
                      body: "Alpha release\nBeta rollout",
                    },
                  },
                ],
              })
            : turn === 4
              ? openAiSse({
                  toolCalls: [
                    {
                      id: "call_3",
                      name: "set_speaker_notes",
                      arguments: {
                        slide: 2,
                        notes: "Mention the October deadline.",
                      },
                    },
                  ],
                })
              : openAiSse({ text: "Added slide 2 with Key Milestones and speaker notes." });

    await route.fulfill({
      status: 200,
      contentType: "text/event-stream; charset=utf-8",
      body,
    });
  });

  // 1. Create an empty slide deck via the UI.
  await page.goto("/");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: /^New presentation/ }).click();
  await expect(page.getByLabel("File title")).toHaveValue("Untitled presentation");
  await expect(page.locator(".slide-canvas")).toBeVisible();
  const slidesList = page.getByRole("listbox", { name: "Slides" }).getByRole("option");
  await expect(slidesList).toHaveCount(1);

  // 2. Open the AI assistant sidebar via the AI button.
  await page.getByRole("button", { name: "AI assistant" }).click();
  const panel = page.getByRole("complementary", { name: "AI assistant" });
  await expect(panel).toBeVisible();

  const composer = panel.getByRole("textbox", { name: "Ask the assistant" });
  const send = panel.getByRole("button", { name: "Send" });

  // 3. Prompt 1: populate the empty title slide.
  await composer.fill("Set the title slide to Quarterly Launch and subtitle Q4 Roadmap");
  await send.click();
  await expect(panel).toHaveAttribute("data-agent-state", "done", { timeout: 20000 });
  await expect(panel).toContainText("Updated slide 1 with the title Quarterly Launch");

  // Verify slide 1 content on the live canvas.
  const canvas = page.locator(".slide-canvas");
  await expect(canvas).toContainText("Quarterly Launch");
  await expect(canvas).toContainText("Q4 Roadmap");

  // 4. Prompt 2: add a second slide with bullet points and speaker notes.
  await composer.fill(
    "Add a second slide titled Key Milestones with Alpha release and Beta rollout, and add speaker notes about the October deadline",
  );
  await send.click();
  await expect(panel).toHaveAttribute("data-agent-state", "done", { timeout: 20000 });
  await expect(panel).toContainText("Added slide 2 with Key Milestones");

  // Verify slide count, slide 2 canvas content, speaker notes, and full presentation state.
  await expect(slidesList).toHaveCount(2);
  await expect(canvas).toContainText("Key Milestones");
  await expect(canvas).toContainText("Alpha release");
  await expect(canvas).toContainText("Beta rollout");
  await expect(page.getByRole("textbox", { name: "Click to add speaker notes" })).toHaveValue(
    "Mention the October deadline.",
  );

  const summary = await page.evaluate(() => window.__suiteleafAgent!.callTool("read_presentation", {}));
  expect(summary).toContain("Slide 1");
  expect(summary).toContain("Quarterly Launch");
  expect(summary).toContain("Q4 Roadmap");
  expect(summary).toContain("Slide 2");
  expect(summary).toContain("Key Milestones");
  expect(summary).toContain("Alpha release");
  expect(summary).toContain("Beta rollout");
  expect(summary).toContain("Mention the October deadline.");

  // Switch back to slide 1 via thumbnail and verify slide 1 content is intact.
  await slidesList.nth(0).click();
  await expect(canvas).toContainText("Quarterly Launch");
  await expect(canvas).toContainText("Q4 Roadmap");
});

test("Android AICore uses Gemini Nano Full via the AI button to add slide content", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("suiteleaf.ai.enabled", "1");
    localStorage.setItem("suiteleaf.ai.review", "off");

    const eventListeners: Array<(ev: Record<string, unknown>) => void> = [];
    const statusListeners: Array<(st: Record<string, unknown>) => void> = [];
    let callCount = 0;

    const emit = (ev: Record<string, unknown>) => {
      eventListeners.forEach((fn) => fn(ev));
    };

    Object.assign(window, {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => "android",
        Plugins: {
          SuiteLeafAndroid: {
            addListener: async (name: string, fn: (arg: Record<string, unknown>) => void) => {
              if (name === "aicoreEvent") eventListeners.push(fn);
              if (name === "aicoreStatus") statusListeners.push(fn);
              return { remove: async () => {} };
            },
            aicoreStatus: async () => ({ state: "ready", featureStatus: "AVAILABLE" }),
            aicoreLoad: async () => ({ state: "ready", featureStatus: "AVAILABLE", loadMs: 12 }),
            aicoreAbort: async () => {},
            aicoreGenerate: async ({ id }: { id: string }) => {
              callCount++;
              const text =
                callCount === 1
                  ? '<tool_call>{"name":"set_slide_text","arguments":{"slide":1,"title":"Field Notes","subtitle":"Android AICore"}}</tool_call>'
                  : callCount === 2
                    ? '<tool_call>{"name":"add_slide","arguments":{"layout":"title-body","title":"Observations","body":"Sunny skies"}}</tool_call>'
                    : "Added Field Notes and Observations slides using Android AICore.";
              setTimeout(() => {
                emit({ id, type: "text", text });
                emit({
                  id,
                  type: "done",
                  reason: "stop",
                  promptTokens: 32,
                  cachedTokens: 0,
                  outputTokens: 24,
                  promptMs: 5,
                  generateMs: 15,
                });
              }, 10);
            },
          },
        },
      },
    });
  });

  await page.goto("/#/");
  await page.getByRole("button", { name: "Presentation", exact: true }).click();
  await expect(page.locator(".slide-canvas")).toBeVisible();
  const slidesList = page.getByRole("listbox", { name: "Slides" }).getByRole("option");
  await expect(slidesList).toHaveCount(1);

  const aiButton = page.getByRole("button", { name: "AI assistant" });
  await expect(aiButton).toHaveAttribute("title", "Ask Gemini Nano, the on-device assistant");
  await aiButton.click();

  const panel = page.getByRole("complementary", { name: "AI assistant" });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Gemini Nano · on this device (AICore)");

  await panel
    .getByRole("textbox", { name: "Ask the assistant" })
    .fill("Title this deck Field Notes and add a slide titled Observations with Sunny skies");
  await panel.getByRole("button", { name: "Send" }).click();

  await expect(panel).toHaveAttribute("data-agent-state", "done", { timeout: 20000 });
  await expect(panel).toContainText("Added Field Notes and Observations slides using Android AICore.");

  await expect(slidesList).toHaveCount(2);
  await expect(page.locator(".slide-canvas")).toContainText("Observations");
  await expect(page.locator(".slide-canvas")).toContainText("Sunny skies");

  const summary = await page.evaluate(() => window.__suiteleafAgent!.callTool("read_presentation", {}));
  expect(summary).toContain("Field Notes");
  expect(summary).toContain("Android AICore");
  expect(summary).toContain("Observations");
  expect(summary).toContain("Sunny skies");
});
