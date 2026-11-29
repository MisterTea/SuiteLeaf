import { useState, useSyncExternalStore } from "react";
import { AI_MODELS } from "@suiteleaf/core/ai";
import { useMode } from "../mode";
import { completionsUrl } from "./openai-completions";
import { readAiPreferences, readModelName, writeAiPreferences, onAiPreferencesChanged, type AiPlace } from "./preferences";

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
  if (!cluster && window.suiteleaf?.ai) return "on this computer";
  return "on the server";
}

/** The name shown on the panel. Built-in models use their short name; anything else is shown as typed. */
export function assistantLabel(name = readModelName()): string {
  return name in AI_MODELS ? AI_MODELS[name as keyof typeof AI_MODELS].short : name;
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
              setNote(REMOVAL.has(sentence) ? sentence : "That model was not removed.");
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
        onChange={(event) => writeAiPreferences({ enabled: event.target.checked })}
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

/** Serverless mode keeps the in-page model and does not offer this choice. */
export function AssistantSettings() {
  const { demo, mode } = useMode();
  const prefs = useAiPreferences();
  if (demo) return null;
  const cluster = mode.kind === "cluster";
  const isAndroid = window.suiteleaf?.platform === "android";
  const onComputer = (!cluster || isAndroid) && !!window.suiteleaf?.ai;
  const placeLabel =
    !onComputer
      ? "On the server"
      : isAndroid
        ? "On this device (Android AICore)"
        : "On this computer";
  const hint = prefs.place === "remote"
    ? "SuiteLeaf sends each prompt to this endpoint's /v1/completions API. FrogNano is the model name unless you change it."
    : onComputer
      ? isAndroid
        ? "SuiteLeaf runs Gemini Nano (Full capability) on-device through Android AICore."
        : "The first time you ask the assistant, SuiteLeaf downloads the selected model to this computer if it is not already here, then runs it."
      : "The connected server runs the assistant using a model on the server or a hosted provider configured by its administrator.";
  return (
    <details className="agent-setup">
      <summary>Assistant settings</summary>
      <label className="agent-review">
        <input
          type="checkbox"
          aria-label="Hold edits until Accept"
          checked={prefs.reviewEdits}
          onChange={(event) => writeAiPreferences({ reviewEdits: event.target.checked })}
        />
        Hold edits until Accept
      </label>
      <fieldset>
        <legend>Where the assistant runs</legend>
        <label>
          <input
            type="radio"
            name="ai-place"
            checked={prefs.place === "server"}
            onChange={() => writeAiPreferences({ place: "server" satisfies AiPlace })}
          />
          {placeLabel}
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
              onChange={(event) => writeAiPreferences({ sendDocument: event.target.checked })}
            />
            Send the open document to this endpoint
          </label>
        ) : null}
      </fieldset>
      {isAndroid && prefs.place !== "remote" ? null : (
        <label>
          Model
          <input
            aria-label="Model"
            list="suiteleaf-ai-models"
            value={prefs.model}
            spellCheck={false}
            onChange={(event) => writeAiPreferences({ model: event.target.value })}
            onBlur={() => {
              if (!readModelName()) writeAiPreferences({ model: "frognano-4b" });
            }}
          />
          <datalist id="suiteleaf-ai-models">
            <option value="frognano-4b" />
            <option value="gemma-4-e4b" />
            <option value="muse-glimmer-30b" />
          </datalist>
        </label>
      )}
      {prefs.place === "remote" ? <RemoteEndpointFields /> : null}
      <p>{hint}</p>
      {window.suiteleaf?.ai?.removeDownloaded ? (
        <RemoveDownloadedModel
          fileName={prefs.model in AI_MODELS ? AI_MODELS[prefs.model as keyof typeof AI_MODELS].gguf.file : ""}
          onRemove={(fileName) => window.suiteleaf!.ai!.removeDownloaded!(fileName)}
        />
      ) : null}
    </details>
  );
}
