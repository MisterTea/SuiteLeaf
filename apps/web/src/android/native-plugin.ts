export interface PluginListenerHandle {
  remove(): Promise<void>;
}

export interface GoogleDriveAuthResult {
  accessToken: string;
  email?: string;
}

export interface NativeOpenDocumentResult {
  canceled?: boolean;
  uri?: string;
  writable?: boolean;
}

export interface NativeReadDocumentResult {
  uri: string;
  name?: string;
  mimeType?: string;
  base64: string;
}

export interface NativeExportDocumentResult {
  canceled?: boolean;
  uri?: string;
  path?: string;
}

export interface NativeAiCoreStatus {
  state: "idle" | "loading" | "ready" | "error";
  featureStatus?: "AVAILABLE" | "DOWNLOADABLE" | "DOWNLOADING" | "UNAVAILABLE";
  progress?: number;
  message?: string;
  loadMs?: number;
  downloadRequiresConsent?: boolean;
}

export type NativeAiCoreEvent =
  | { id: string; type: "text"; text: string }
  | {
      id: string;
      type: "done";
      reason: "stop" | "length" | "aborted";
      promptTokens: number;
      cachedTokens: number;
      outputTokens: number;
      promptMs: number;
      generateMs: number;
    }
  | { id: string; type: "error"; message: string };

export interface NativeOpenDocumentReadResult {
  source: string;
  size: number;
  uri: string;
  name?: string;
  mimeType?: string;
}

export interface SuiteLeafAndroidNativePlugin {
  authorizeGoogleDrive(options: { forceRefresh?: boolean; scope: string }): Promise<GoogleDriveAuthResult>;
  revokeGoogleDrive(): Promise<void>;
  openDocument(): Promise<NativeOpenDocumentResult>;
  readDocumentUri(options: { uri: string; requestId?: string }): Promise<NativeReadDocumentResult>;
  openDocumentRead?(options: { uri: string; requestId?: string }): Promise<NativeOpenDocumentReadResult>;
  openSlideRead?(options: { uri: string; requestId?: string }): Promise<{ source?: string; size?: number }>;
  readSlideRange?(options: { source: string; offset: number; length: number }): Promise<{ base64: string }>;
  closeSlideRead?(options: { source: string }): Promise<void>;
  cancelDocumentRead(options: { requestId: string }): Promise<void>;
  beginDocumentWrite?(): Promise<{ handle: string }>;
  writeDocumentChunk?(options: { handle: string; base64: string }): Promise<void>;
  finishDocumentWrite?(options: { handle: string; uri: string }): Promise<{ ok: boolean }>;
  abortDocumentWrite?(options: { handle: string }): Promise<void>;
  writeDocumentUri?(options: { uri: string; base64: string }): Promise<{ ok: boolean }>;
  exportDocument(options: { name: string; mimeType: string; base64?: string; writeHandle?: string }): Promise<NativeExportDocumentResult>;
  printDocument(options: { title?: string }): Promise<void>;
  aicoreStatus(): Promise<NativeAiCoreStatus>;
  aicoreLoad(options?: { allowMeteredDownload: boolean }): Promise<NativeAiCoreStatus>;
  aicoreGenerate(options: {
    id: string;
    prompt: string;
    fallbackPrompts?: string[];
    maxTokens: number;
    temperature?: number;
    topK?: number;
  }): Promise<void>;
  aicoreAbort(options: { id: string }): Promise<void>;
  addListener(
    eventName: "aicoreEvent",
    listenerFunc: (event: NativeAiCoreEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "aicoreStatus",
    listenerFunc: (status: NativeAiCoreStatus) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "appResumed",
    listenerFunc: () => void,
  ): Promise<PluginListenerHandle>;
}

export interface AndroidUpdaterNativePlugin {
  check(options?: { manual?: boolean; startup?: boolean }): Promise<{
    value?: { version: string; body?: string | null } | null;
  }>;
  install(): Promise<void>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    SuiteLeafAndroid?: SuiteLeafAndroidNativePlugin;
    AndroidUpdater?: AndroidUpdaterNativePlugin;
  };
}

export function getAndroidNativePlugin(): SuiteLeafAndroidNativePlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== "android") return null;
  return cap.Plugins?.SuiteLeafAndroid ?? null;
}

export function getAndroidUpdaterNativePlugin(): AndroidUpdaterNativePlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!cap?.isNativePlatform?.() || cap.getPlatform?.() !== "android") return null;
  return cap.Plugins?.AndroidUpdater ?? null;
}
