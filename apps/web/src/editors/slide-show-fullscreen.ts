/** How long a rotation counts as the reason fullscreen went away. */
export const SHOW_ORIENTATION_GRACE_MS = 400;

/**
 * The Android app's WebView implements element fullscreen as a custom view.
 * Capacitor dismisses that view immediately, and rotating while it is up
 * crashes the WebView. The slideshow overlay already covers the screen.
 */
export function slideshowUsesBrowserFullscreen(ua: string, platform?: string): boolean {
  if (platform === "android") return false;
  return !(/Android/i.test(ua) && /;\s*wv\)/.test(ua));
}

export function slideshowFullscreenEnabled(): boolean {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const platform = typeof window === "undefined" ? undefined : window.suiteleaf?.platform;
  return slideshowUsesBrowserFullscreen(ua, platform);
}

/** Portrait became landscape, or the other way around. */
export function orientationFlipped(
  previous: { width: number; height: number },
  next: { width: number; height: number },
): boolean {
  if (previous.width < 2 || previous.height < 2 || next.width < 2 || next.height < 2) return false;
  const wasPortrait = previous.height > previous.width;
  const nowPortrait = next.height > next.width;
  return wasPortrait !== nowPortrait;
}

/**
 * Escape leaves fullscreen without a rotation. A fullscreen exit in the
 * moment the viewport turns is the device rotating, and the show stays up.
 */
export function fullscreenExitEndsShow(input: {
  now: number;
  orientationAt: number;
  graceMs?: number;
}): boolean {
  const grace = input.graceMs ?? SHOW_ORIENTATION_GRACE_MS;
  return !(input.orientationAt > 0 && input.now >= input.orientationAt && input.now - input.orientationAt < grace);
}

/** Width of the on-screen slide. An unmeasured overlay keeps the viewport units. */
export function showSlideCssWidth(input: {
  availWidth: number;
  availHeight: number;
  deckWidth: number;
  deckHeight: number;
  notes: boolean;
}): string {
  const deckW = input.deckWidth || 960;
  const deckH = input.deckHeight || 540;
  const ratio = deckW / deckH;
  if (!(input.availWidth > 1) || !(input.availHeight > 1)) {
    return input.notes
      ? `min(62vw, calc((100vh - 112px) * ${deckW} / ${deckH}))`
      : `min(100vw, calc(100vh * ${deckW} / ${deckH}))`;
  }
  const fitted = input.notes
    ? Math.min(input.availWidth * 0.62, input.availHeight * ratio)
    : Math.min(input.availWidth, input.availHeight * ratio);
  return `${Math.round(fitted)}px`;
}

/** Android WebView throws synchronously when fullscreen is already closing. */
export function safeExitFullscreen(): void {
  try {
    const pending = document.exitFullscreen?.();
    if (pending && typeof pending.catch === "function") void pending.catch(() => {});
  } catch {
    // The device is rotating and the WebView has already left fullscreen.
  }
}

export function safeRequestFullscreen(root: HTMLElement): Promise<void> {
  try {
    const pending = root.requestFullscreen?.();
    if (!pending) return Promise.reject(new Error("Fullscreen is unavailable."));
    return Promise.resolve(pending).then(() => undefined);
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error("Fullscreen is unavailable."));
  }
}
