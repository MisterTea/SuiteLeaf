import { useEffect, useState } from "react";
import { getAndroidNativePlugin } from "./native-plugin";

/** Keep availability checks working in builds without the optional SuiteMail dependency. */
export default function AiCoreAvailability() {
  const [status, setStatus] = useState("Checking device support…");
  const [checking, setChecking] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    const plugin = getAndroidNativePlugin();
    const result = plugin?.aicoreStatus() ?? Promise.reject(new Error("Android AiCore is unavailable."));
    void result.then(
      (value) => {
        if (active) setStatus(value.message ?? (value.state === "ready" ? "AiCore FULL is ready." : "AiCore FULL is unavailable."));
      },
      (error: unknown) => {
        if (active) setStatus(error instanceof Error ? error.message : String(error));
      },
    ).finally(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, [revision]);

  return (
    <>
      <p role="status">{checking ? "Checking device support…" : status}</p>
      <button type="button" disabled={checking} onClick={() => {
        setChecking(true);
        setRevision((previous) => previous + 1);
      }}>
        Check availability
      </button>
    </>
  );
}
