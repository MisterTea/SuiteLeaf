import type { AssistantMessage, Message, Tool, ToolResultMessage } from "@earendil-works/pi-ai";
import { AI_MODELS } from "@suiteleaf/core/ai";
import type { ChatFormat } from "./chat-format";
import type { ParsedCall } from "./gemma";

export const AICORE_TOOL_CALL = "<tool_call>";
export const AICORE_TOOL_CALL_END = "</tool_call>";

const userText = (message: Message & { role: "user" }) =>
  typeof message.content === "string"
    ? message.content
    : message.content.map((p) => (p.type === "text" ? p.text : "")).join("");

const resultText = (m: ToolResultMessage) =>
  m.content.map((part) => (part.type === "text" ? part.text : "")).join("");

function renderAiCorePrompt(
  systemPrompt: string,
  tools: Tool[],
  messages: Message[],
  raw: (message: AssistantMessage) => string | undefined,
  limits?: { snapshot: number; history: number; currentUser?: Message },
): string {
  const sections: string[] = [];
  sections.push(systemPrompt.trim());

  if (tools.length > 0) {
    const toolDefs = tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
    sections.push(
      `Available tools (call by replying with ${AICORE_TOOL_CALL}{"name":"<tool>","arguments":{...}}${AICORE_TOOL_CALL_END}):\n` +
        JSON.stringify(toolDefs),
    );
  }

  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "user") {
      const text = userText(message).trim();
      const context = limits ? compactAppState(text, limits.snapshot) : text;
      sections.push(`User: ${limits && message !== limits.currentUser ? excerpt(context, limits.history) : context}`);
    } else if (message.role === "toolResult") {
      const text = resultText(message).trim();
      sections.push(`Tool result (${message.toolName}): ${limits ? excerpt(text, limits.history) : text}`);
    } else if (message.role === "assistant") {
      const rawText = raw(message);
      if (rawText !== undefined) {
        const text = rawText.trim();
        sections.push(`Assistant: ${limits ? excerpt(text, limits.history) : text}`);
      } else {
        const parts: string[] = [];
        for (const item of message.content) {
          if (item.type === "text" && item.text.trim()) parts.push(item.text.trim());
          if (item.type === "toolCall") {
            parts.push(
              `${AICORE_TOOL_CALL}${JSON.stringify({ name: item.name, arguments: item.arguments })}${AICORE_TOOL_CALL_END}`,
            );
          }
        }
        if (parts.length) {
          const text = parts.join("\n");
          sections.push(`Assistant: ${limits ? excerpt(text, limits.history) : text}`);
        }
      }
    }
  }

  sections.push("Assistant:");
  return sections.join("\n\n");
}

function excerpt(text: string, limit: number) {
  if (text.length <= limit) return text;
  // Leave surrogate pairs intact when cutting an excerpt.
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "\n[Remaining context omitted.]";
}

function compactAppState(text: string, limit: number) {
  return text.replace(/(<app_state>\n)([\s\S]*?)(\n<\/app_state>)/g, (_, open, state, close) =>
    open + excerpt(state, limit) + close,
  );
}

/** Smaller prompts preserve the current request and give recent tool results room. */
export function aicoreFallbackPrompts(
  systemPrompt: string,
  tools: Tool[],
  messages: Message[],
  raw: (message: AssistantMessage) => string | undefined,
): string[] {
  const reversedIndex = [...messages].reverse().findIndex((message) => message.role === "user");
  const userIndex = reversedIndex < 0 ? -1 : messages.length - 1 - reversedIndex;
  const current = messages[userIndex];
  const subsequent = messages.slice(userIndex + 1);
  const request = current?.role === "user" ? compactAppState(userText(current), 0).toLowerCase() : "";
  const words = new Set(request.match(/[a-z]+/g));
  const latestResult = [...subsequent].reverse().find((message) => message.role === "toolResult");
  const ranked = tools.map((tool) => {
    const relevant = tool.name.split("_").filter((word) => word.length > 2 && words.has(word)).length;
    const priority = tool.name === "read_presentation" || tool.name === latestResult?.toolName;
    return { tool, score: relevant + (priority ? 10 : 0) };
  }).sort((a, b) => b.score - a.score);

  const instructions = systemPrompt + "\nIf context was omitted, state the scope of your answer when it matters." +
    (tools.some((tool) => tool.name === "read_presentation")
      ? " Use read_presentation with from_slide and to_slide to read small groups of slides when you need more detail."
      : "");
  return [
    { snapshot: 4800, history: 2800, tools: 10, messages: 4 },
    { snapshot: 1800, history: 1600, tools: 5, messages: 2 },
    { snapshot: 480, history: 800, tools: 2, messages: 2 },
  ].map((limits) => {
    const previousCount = Math.max(0, limits.messages - subsequent.length);
    const start = Math.max(0, userIndex - previousCount);
    return renderAiCorePrompt(
      instructions,
      ranked.slice(0, limits.tools).map(({ tool }) => tool),
      [...messages.slice(start, userIndex + 1), ...subsequent.slice(-limits.messages)],
      raw,
      { ...limits, currentUser: current, snapshot: latestResult ? Math.min(limits.snapshot, 480) : limits.snapshot },
    );
  });
}

function parseAiCoreCall(body: string): ParsedCall {
  const trimmed = body.trim();
  try {
    const parsed = JSON.parse(trimmed) as { name?: unknown; arguments?: unknown };
    if (typeof parsed.name === "string" && parsed.name) {
      const args =
        parsed.arguments && typeof parsed.arguments === "object" && !Array.isArray(parsed.arguments)
          ? (parsed.arguments as Record<string, unknown>)
          : {};
      return { name: parsed.name, arguments: args, raw: body };
    }
  } catch {
    // Fall through to error.
  }
  return { name: "", arguments: {}, raw: body, error: "Invalid JSON tool call." };
}

/** Prompt format for Android AICore (ML Kit GenAI Prompt API, ModelPreference.FULL). */
export const aicoreFormat: ChatFormat = {
  info: AI_MODELS["aicore-full"],
  toolCall: [AICORE_TOOL_CALL, AICORE_TOOL_CALL_END],
  thinking: { marker: "", open: "", close: "" },
  startsThinking: false,
  bareCall: '{"name":',
  render: renderAiCorePrompt,
  parseCall: (body) => parseAiCoreCall(body),
  draftName: (body) => /"name"\s*:\s*"([^"]+)"/.exec(body)?.[1],
  trimStops: (text) => text.trimEnd(),
};
