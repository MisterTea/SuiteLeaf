// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Slide } from "@suiteleaf/core";
import { useSlideMobileTextZoom } from "../../apps/web/src/editors/slide-mobile-text-zoom";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(width = 390, readOnly = false, type = "text") {
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(width);
  const stage = document.createElement("div");
  stage.innerHTML = `<div class="slide-canvas" style="width: 100%; background: red">
    <div class="slide-canvas-fit"><div class="slide-text" data-element-id="text"></div></div>
  </div>`;
  const canvas = stage.firstElementChild as HTMLElement;
  const fit = canvas.querySelector(".slide-canvas-fit")!;
  const box = canvas.querySelector(".slide-text")!;
  const zoomWidth = () => parseFloat(stage.style.getPropertyValue("--slide-text-zoom-width"));
  const canvasWidth = () => zoomWidth() || 374;
  vi.spyOn(canvas, "getBoundingClientRect").mockImplementation(() => ({
    left: 8, top: 12, width: canvasWidth(),
  }) as DOMRect);
  vi.spyOn(fit, "getBoundingClientRect").mockImplementation(() => ({ width: canvasWidth() }) as DOMRect);
  vi.spyOn(box, "getBoundingClientRect").mockImplementation(() => {
    const scale = canvasWidth() / 960;
    return { left: 8 + 400 * scale, top: 12 + 300 * scale, width: 400 * scale, height: 80 * scale } as DOMRect;
  });
  vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 390, bottom: 300 } as DOMRect);
  const slide = { id: "slide", elements: [{ id: "text", type, x: 400, y: 300, width: 400, height: 80 }] } as Slide;
  const ref = { current: stage };
  const hook = renderHook(({ focused }) => useSlideMobileTextZoom(ref, slide, focused, readOnly), {
    initialProps: { focused: null as string | null },
  });
  return { ...hook, stage, canvas, zoomWidth };
}

it("zooms the focused box and restores canvas sizing and scroll when editing ends", () => {
  vi.useFakeTimers();
  const { stage, canvas, rerender, zoomWidth } = setup();
  stage.scrollLeft = 5;
  stage.scrollTop = 10;
  const style = canvas.getAttribute("style");
  rerender({ focused: "text" });
  expect(stage.dataset.textZoom).toBe("true");
  expect(zoomWidth()).toBeCloseTo(859.2);
  expect(parseFloat(stage.style.getPropertyValue("--slide-text-zoom-left"))).toBeCloseTo(-342);
  expect(parseFloat(stage.style.getPropertyValue("--slide-text-zoom-top"))).toBeCloseTo(-154.3);
  act(() => {
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersToNextFrame();
  });
  expect(zoomWidth()).toBeCloseTo(859.2);
  stage.scrollLeft = 15;
  stage.scrollTop = 20;
  rerender({ focused: null });
  expect(stage.dataset.textZoom).toBeUndefined();
  expect(stage.style.getPropertyValue("--slide-text-zoom-width")).toBe("");
  expect(canvas.getAttribute("style")).toBe(style);
  expect(stage.scrollLeft).toBe(5);
  expect(stage.scrollTop).toBe(10);
});

it.each([[1024, false, "text"], [390, true, "text"], [390, false, "image"]] as const)(
  "leaves the view unchanged at width %s, readOnly %s, type %s",
  (width, readOnly, type) => {
    const { stage, rerender } = setup(width, readOnly, type);
    rerender({ focused: "text" });
    expect(stage.dataset.textZoom).toBeUndefined();
    expect(stage.style.getPropertyValue("--slide-text-zoom-width")).toBe("");
  },
);
