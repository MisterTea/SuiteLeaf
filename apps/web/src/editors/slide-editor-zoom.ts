import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

type Point = { x: number; y: number };
type ZoomAnchor = { slide: Point; viewport: Point };

const MAX_ZOOM = 4;

function slidePoint(canvas: HTMLElement, point: Point): Point {
  const bounds = canvas.getBoundingClientRect();
  return { x: (point.x - bounds.left) / bounds.width, y: (point.y - bounds.top) / bounds.height };
}

export function useSlideEditorZoom(stageRef: RefObject<HTMLDivElement | null>, disabled: boolean) {
  const [view, setView] = useState<{ scale: number; anchor?: ZoomAnchor }>({ scale: 1 });
  const scale = disabled ? 1 : view.scale;

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const canvas = stage?.querySelector<HTMLElement>(".slide-canvas");
    if (!stage || !canvas) return;
    if (scale === 1) {
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
    } else if (view.anchor) {
      const { slide, viewport } = view.anchor;
      const bounds = canvas.getBoundingClientRect();
      stage.scrollLeft += bounds.left + bounds.width * slide.x - viewport.x;
      stage.scrollTop += bounds.top + bounds.height * slide.y - viewport.y;
    }
  }, [stageRef, scale, view]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || disabled) return;
    let pinch: { distance: number; scale: number; slide: Point } | null = null;
    const update = (event: TouchEvent) => {
      if (event.touches.length !== 2) return;
      if (!pinch && (event.type !== "touchstart" || stage.classList.contains("is-editing-text"))) return;
      const canvas = stage.querySelector<HTMLElement>(".slide-canvas");
      if (!canvas?.offsetWidth) return;
      const [first, second] = Array.from(event.touches);
      if (!stage.contains(first.target as Node) || !stage.contains(second.target as Node)) return;
      const viewport = { x: (first.clientX + second.clientX) / 2, y: (first.clientY + second.clientY) / 2 };
      const distance = Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY));
      event.preventDefault();
      if (!pinch) {
        pinch = { distance, scale: Number(stage.style.getPropertyValue("--slide-editor-zoom")) || 1, slide: slidePoint(canvas, viewport) };
        stage.dataset.pinching = "true";
      } else {
        setView({
          scale: Math.min(MAX_ZOOM, Math.max(1, pinch.scale * distance / pinch.distance)),
          anchor: { slide: pinch.slide, viewport },
        });
      }
    };
    const end = (event: TouchEvent) => {
      if (event.touches.length < 2) pinch = null;
      if (event.touches.length === 0) delete stage.dataset.pinching;
    };
    stage.addEventListener("touchstart", update, { passive: false });
    stage.addEventListener("touchmove", update, { passive: false });
    stage.addEventListener("touchend", end);
    stage.addEventListener("touchcancel", end);
    return () => {
      stage.removeEventListener("touchstart", update);
      stage.removeEventListener("touchmove", update);
      stage.removeEventListener("touchend", end);
      stage.removeEventListener("touchcancel", end);
      delete stage.dataset.pinching;
    };
  }, [stageRef, disabled]);

  const setScale = (next: number) => {
    const stage = stageRef.current;
    const canvas = stage?.querySelector<HTMLElement>(".slide-canvas");
    if (!stage || !canvas?.offsetWidth) {
      setView({ scale: next });
      return;
    }
    const bounds = stage.getBoundingClientRect();
    const viewport = { x: bounds.left + stage.clientWidth / 2, y: bounds.top + stage.clientHeight / 2 };
    setView({ scale: next, anchor: { slide: slidePoint(canvas, viewport), viewport } });
  };

  return { scale, setScale };
}
