import { getAndroidNativePlugin } from "../android/native-plugin";

const ANDROID_VIDEO_START_TIMEOUT_MS = 2500;

/** Start the normal player first. The Android decoder can stall before producing its first frame. */
export async function startSlideVideo(
  media: HTMLVideoElement,
  signal: AbortSignal,
  onPreparing: () => void,
): Promise<Blob | undefined> {
  const source = media.src;
  const playback = media.play();
  if (!getAndroidNativePlugin() || !source.startsWith("blob:") || typeof Worker === "undefined") {
    await playback;
    return;
  }

  let timeout: ReturnType<typeof setTimeout> | undefined;
  let cancel: () => void = () => {};
  try {
    const stalled = new Promise<boolean>((resolve, reject) => {
      timeout = setTimeout(() => resolve(true), ANDROID_VIDEO_START_TIMEOUT_MS);
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
    });
    const needsFallback = await Promise.race([
      playback.then(() => false, (error: unknown) => {
        if (error instanceof DOMException && error.name === "NotSupportedError") return true;
        throw error;
      }),
      stalled,
    ]);
    if (!needsFallback) return;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }

  signal.throwIfAborted();
  onPreparing();
  media.pause();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./slide-video-compat-worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<Blob | { error: string }>) => {
      finish();
      if (data instanceof Blob) resolve(data);
      else reject(new Error(data.error));
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message));
    };
    worker.postMessage(source);
  });
}
