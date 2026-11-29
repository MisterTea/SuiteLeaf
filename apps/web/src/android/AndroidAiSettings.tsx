import { lazy, Suspense } from "react";
import { AssistantOptIn, RemoteEndpointFields, useAiPreferences } from "../ai/assistant-settings";
import { writeAiPreferences } from "../ai/preferences";

const AiCoreSettings = lazy(() => import("@supermail/AiCoreSettings"));

export function AndroidAiSettings() {
  const prefs = useAiPreferences();
  const remote = prefs.place === "remote";
  return (
    <section className="settings-card" aria-labelledby="android-ai-title">
      <h2 id="android-ai-title">AI</h2>
      <AssistantOptIn />
      <div className="settings-ai-fields">
        <label>
          AI Provider
          <select
            value={remote ? "remote" : "aicore"}
            onChange={(event) => writeAiPreferences({ place: event.target.value === "remote" ? "remote" : "server" })}
          >
            <option value="aicore">AiCore</option>
            <option value="remote">OpenAI-compatible endpoint</option>
          </select>
        </label>
        {remote && (
          <>
            <RemoteEndpointFields />
            <label>
              Model
              <input value={prefs.model} onChange={(event) => writeAiPreferences({ model: event.target.value })} />
            </label>
          </>
        )}
      </div>
      {!remote && (
        <Suspense fallback={<p role="status">Loading AiCore settings…</p>}>
          <AiCoreSettings />
        </Suspense>
      )}
    </section>
  );
}
