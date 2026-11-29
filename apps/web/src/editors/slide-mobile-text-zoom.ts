import { useLayoutEffect, type RefObject } from "react";
import type { Slide } from "@suiteleaf/core";

/**
 * Keep `--canvas-fit` synced with the rendered canvas width in JS so slide text
 * scales properly on browsers without `atan2(<length>, <length>)` (e.g. Chrome <= 133).
 */
export function useSlideCanvasFit(
  stageRef: RefObject<HTMLDivElement | null>,
  deckWidth: number,
) {
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const designWidth = Math.max(1, deckWidth || 960);
    const sync = () => {
      const canvas = stage.querySelector<HTMLElement>(".slide-canvas");
      const fit = canvas?.querySelector<HTMLElement>(".slide-canvas-fit");
      if (!canvas || !fit) return;
      const width = canvas.clientWidth;
      if (width > 0) fit.style.setProperty("--canvas-fit", String(width / designWidth));
    };
    sync();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    const canvas = stage.querySelector<HTMLElement>(".slide-canvas");
    if (canvas) observer?.observe(canvas);
    observer?.observe(stage);
    window.addEventListener("resize", sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [stageRef, deckWidth]);
}

/** Enlarge the canvas itself so text metrics and pointer coordinates stay in sync. */
export function useSlideMobileTextZoom(
  stageRef: RefObject<HTMLDivElement | null>,
  slide: Slide | undefined,
  focusedBox: string | null,
  readOnly: boolean,
) {
  const element = slide?.elements.find((box) => box.id === focusedBox);
  const { id, type, x, y, width, height, rotation } = element ?? {};
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || !id || type !== "text" || readOnly) return;
    const canvas = stage.querySelector<HTMLElement>(".slide-canvas");
    const fitLayer = canvas?.querySelector<HTMLElement>(".slide-canvas-fit");
    const box = Array.from(fitLayer?.querySelectorAll<HTMLElement>(".slide-text[data-element-id]") ?? [])
      .find((node) => node.dataset.elementId === id);
    if (!canvas || !fitLayer || !box) return;
    const viewport = window.visualViewport;
    const coarsePointer = window.matchMedia?.("(pointer: coarse)");
    let savedScroll: { left: number; top: number } | undefined;
    let frame = 0;

    const restore = () => {
      if (!savedScroll) return;
      delete stage.dataset.textZoom;
      stage.style.removeProperty("--slide-text-zoom-width");
      stage.style.removeProperty("--slide-text-zoom-left");
      stage.style.removeProperty("--slide-text-zoom-top");
      stage.scrollLeft = savedScroll.left;
      stage.scrollTop = savedScroll.top;
      savedScroll = undefined;
    };

    const fit = () => {
      if (window.innerWidth > 700 && !coarsePointer?.matches) {
        restore();
        return;
      }

      const stageRect = stage.getBoundingClientRect();
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const left = Math.max(stageRect.left, viewportLeft);
      const top = Math.max(stageRect.top, viewportTop);
      const right = Math.min(stageRect.right, viewportLeft + (viewport?.width ?? window.innerWidth));
      const bottom = Math.min(stageRect.bottom, viewportTop + (viewport?.height ?? window.innerHeight));
      const availableWidth = right - left;
      const availableHeight = bottom - top;
      const boxRect = box.getBoundingClientRect();
      if (availableWidth <= 0 || availableHeight <= 0 || !boxRect.width || !boxRect.height) return;

      const gutter = Math.min(16, availableWidth / 8, availableHeight / 8);
      const scale = Math.min(
        (availableWidth - 2 * gutter) / boxRect.width,
        (availableHeight - 2 * gutter) / boxRect.height,
      );
      const canvasWidth = canvas.getBoundingClientRect().width;
      const contentWidth = fitLayer.getBoundingClientRect().width;
      const nextWidth = canvasWidth + contentWidth * (scale - 1);
      if (Math.abs(nextWidth - canvasWidth) > 0.5 || !savedScroll) {
        stage.style.setProperty("--slide-text-zoom-width", `${nextWidth}px`);
      }
      if (!savedScroll) savedScroll = { left: stage.scrollLeft, top: stage.scrollTop };
      stage.dataset.textZoom = "true";

      // Position the canvas directly so boxes near either slide edge can still be centered.
      const canvasRect = canvas.getBoundingClientRect();
      const fittedBox = box.getBoundingClientRect();
      const boxCenterX = fittedBox.left + fittedBox.width / 2 - canvasRect.left;
      const boxCenterY = fittedBox.top + fittedBox.height / 2 - canvasRect.top;
      stage.style.setProperty("--slide-text-zoom-left", `${(left + right) / 2 - stageRect.left - stage.clientLeft - boxCenterX}px`);
      stage.style.setProperty("--slide-text-zoom-top", `${(top + bottom) / 2 - stageRect.top - stage.clientTop - boxCenterY}px`);
    };
    const scheduleFit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(stage);
    window.addEventListener("resize", scheduleFit);
    viewport?.addEventListener("resize", scheduleFit);
    viewport?.addEventListener("scroll", scheduleFit);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", scheduleFit);
      viewport?.removeEventListener("resize", scheduleFit);
      viewport?.removeEventListener("scroll", scheduleFit);
      cancelAnimationFrame(frame);
      restore();
    };
  }, [stageRef, slide?.id, id, type, x, y, width, height, rotation, readOnly]);
}
