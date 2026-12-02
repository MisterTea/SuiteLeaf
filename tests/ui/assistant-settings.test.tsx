// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { AssistantSettings } from "../../apps/web/src/ai/assistant-settings";
import { ModeContext } from "../../apps/web/src/mode";
import { readAiPreferences, reloadAiPreferences } from "../../apps/web/src/ai/preferences";

afterEach(() => {
  cleanup();
  try {
    localStorage.clear();
  } catch {
    // Node's localStorage is absent unless a storage file is configured.
  }
  reloadAiPreferences();
});

function renderSettings(demo: boolean, kind: "single" | "cluster" = "single") {
  return render(
    <ModeContext.Provider
      value={{
        mode: kind === "cluster" ? { kind, serverUrl: "https://suiteleaf.test" } : { kind: "single" },
        locked: demo,
        demo,
      }}
    >
      <AssistantSettings />
    </ModeContext.Provider>,
  );
}

it("hides assistant settings in serverless mode", () => {
  renderSettings(true);
  expect(screen.queryByText("Assistant settings")).toBeNull();
});

it("lets someone choose an AI provider and configure Ollama, LM Studio, or cloud keys", async () => {
  renderSettings(false, "single");
  const user = userEvent.setup();
  await user.click(screen.getByText("Assistant settings"));
  const providerSelect = screen.getByRole("combobox", { name: "AI Provider" }) as HTMLSelectElement;
  expect(providerSelect.value).toBe("ollama");
  expect((screen.getByLabelText("Server URL") as HTMLInputElement).value).toBe("http://localhost:11434");
  expect((screen.getByLabelText("Model Name") as HTMLInputElement).value).toBe("gemma4:e4b");
  await user.clear(screen.getByLabelText("Model Name"));
  await user.type(screen.getByLabelText("Model Name"), "gemma4");
  expect(readAiPreferences().ollamaModel).toBe("gemma4");
  await user.selectOptions(providerSelect, "lmstudio");
  expect(readAiPreferences().provider).toBe("lmstudio");
  expect((screen.getByLabelText("Server URL") as HTMLInputElement).value).toBe("http://localhost:1234");
  expect((screen.getByLabelText("Model Name") as HTMLInputElement).value).toBe("gemma-4-e4b");
  await user.selectOptions(providerSelect, "openai");
  expect(readAiPreferences().provider).toBe("openai");
  expect(screen.getByLabelText("OpenAI API Key")).toBeTruthy();
  expect(
    (screen.getByRole("checkbox", { name: "Hold edits until Accept" }) as HTMLInputElement).checked,
  ).toBe(false);
  await user.click(screen.getByRole("checkbox", { name: "Hold edits until Accept" }));
  expect(readAiPreferences().reviewEdits).toBe(true);
});
