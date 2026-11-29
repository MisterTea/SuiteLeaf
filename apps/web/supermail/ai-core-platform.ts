import { platformInvoke as invoke } from "@supermail/platform";
import { getAndroidNativePlugin, type NativeAiCoreStatus } from "../src/android/native-plugin";

export * from "@supermail/platform";

const statuses = {
  AVAILABLE: "available",
  DOWNLOADABLE: "downloadable",
  DOWNLOADING: "downloading",
  UNAVAILABLE: "unavailable",
} as const;

/** Adapt SuiteMail's settings commands to SuiteLeaf's existing native model. */
export async function platformInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (command !== "aicore_is_available" && command !== "aicore_prepare") {
    return invoke<T>(command, args);
  }
  const plugin = getAndroidNativePlugin();
  if (!plugin) return invoke<T>(command, args);

  const native: NativeAiCoreStatus = command === "aicore_prepare"
    ? await plugin.aicoreLoad({ allowMeteredDownload: args?.allowMeteredDownload === true })
    : await plugin.aicoreStatus();
  const status = statuses[native.featureStatus ?? "UNAVAILABLE"];
  const available = status === "available";
  return {
    available,
    supported_models: available ? ["full"] : [],
    status,
    message: native.message ?? (available ? "AiCore FULL is ready." : "AiCore FULL is unavailable."),
    downloadPercentage: native.progress === undefined ? undefined : Math.round(native.progress * 100),
    downloadRequiresConsent: native.downloadRequiresConsent,
  } as T;
}
