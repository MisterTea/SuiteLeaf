import { describe, expect, it } from "vitest";
import {
  fullscreenExitEndsShow,
  orientationFlipped,
  showSlideCssWidth,
  slideshowUsesBrowserFullscreen,
} from "../apps/web/src/editors/slide-show-fullscreen";

const ANDROID_WEBVIEW =
  "Mozilla/5.0 (Linux; Android 17; SM-S947U1 Build/CP2A.260605.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0.8127.92 Mobile Safari/537.36";

describe("slideshow fullscreen while the phone rotates", () => {
  it("skips the browser fullscreen API in the Android WebView", () => {
    expect(slideshowUsesBrowserFullscreen(ANDROID_WEBVIEW)).toBe(false);
    expect(slideshowUsesBrowserFullscreen("Mozilla/5.0", "android")).toBe(false);
    expect(
      slideshowUsesBrowserFullscreen(
        "Mozilla/5.0 (Linux; Android 17; SM-S947U1) AppleWebKit/537.36 Chrome/158.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(true);
    expect(slideshowUsesBrowserFullscreen("Mozilla/5.0 (X11; Linux x86_64) Chrome/153.0.0.0")).toBe(true);
  });

  it("keeps the show when fullscreen ends because the viewport turned", () => {
    expect(orientationFlipped({ width: 412, height: 915 }, { width: 915, height: 412 })).toBe(true);
    expect(orientationFlipped({ width: 915, height: 412 }, { width: 412, height: 915 })).toBe(true);
    expect(orientationFlipped({ width: 1280, height: 800 }, { width: 1265, height: 800 })).toBe(false);
    expect(orientationFlipped({ width: 0, height: 0 }, { width: 915, height: 412 })).toBe(false);
    expect(fullscreenExitEndsShow({ now: 1000, orientationAt: 900 })).toBe(false);
    expect(fullscreenExitEndsShow({ now: 5000, orientationAt: 900 })).toBe(true);
    expect(fullscreenExitEndsShow({ now: 1000, orientationAt: 0 })).toBe(true);
  });

  it("fits the slide to the measured viewport in either orientation", () => {
    expect(
      showSlideCssWidth({
        availWidth: 412,
        availHeight: 915,
        deckWidth: 960,
        deckHeight: 540,
        notes: false,
      }),
    ).toBe("412px");
    // 412 * 960/540 = 732.4, which fits the 915-wide landscape viewport.
    expect(
      showSlideCssWidth({
        availWidth: 915,
        availHeight: 412,
        deckWidth: 960,
        deckHeight: 540,
        notes: false,
      }),
    ).toBe("732px");
    expect(
      showSlideCssWidth({
        availWidth: 0,
        availHeight: 0,
        deckWidth: 960,
        deckHeight: 540,
        notes: false,
      }),
    ).toBe("min(100vw, calc(100vh * 960 / 540))");
  });
});
