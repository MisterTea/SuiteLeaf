import { useLayoutEffect, useMemo, useRef } from "react";
import type { Slide } from "@suiteleaf/core";
import { animationSteps } from "./slide-animation-editing";
import { FadeOnClickMark } from "./slide-fade-mark";

const BADGE_GAP = 4;
const PARAGRAPHS = "[data-office-paragraph], .slide-para:not([data-office-paragraph])";

function animationMarks(slide: Slide | undefined) {
  return animationSteps(slide).map(({ click, actions }) => {
    const lead = actions[0];
    // A paragraph build locates the badge more precisely on the lead object.
    const anchor = actions.find((action) => action.id === lead.id && action.paragraphs) ?? lead;
    return {
      number: click,
      element: slide!.elements[anchor.index],
      paragraph: anchor.paragraphs?.start,
    };
  });
}

/** Keep edit-mode badges above the artwork, including clipped images and SVG shapes. */
export function SlideAnimationMarks({ slide, width, height }: {
  slide: Slide | undefined;
  width: number;
  height: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const marks = useMemo(() => animationMarks(slide), [slide]);
  useLayoutEffect(() => {
    const overlay = host.current;
    const face = overlay?.parentElement;
    if (!overlay || !face) return;

    const measure = () => {
      const bounds = overlay.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const canvasWidth = overlay.clientWidth;
      const canvasHeight = overlay.clientHeight;
      const scaleX = canvasWidth / bounds.width;
      const scaleY = canvasHeight / bounds.height;
      const boxes = new Map(
        Array.from(face.querySelectorAll<HTMLElement | SVGElement>(".slide-element[data-element-id]"),
          (box) => [box.dataset.elementId, box]),
      );
      const placed: { left: number; top: number; right: number; bottom: number }[] = [];
      const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));
      const positions = marks.map(({ element, paragraph }, index) => {
        const badge = overlay.children[index] as HTMLElement;
        const box = boxes.get(element.id);
        const paragraphs = paragraph === undefined ? undefined : box?.querySelectorAll<HTMLElement>(PARAGRAPHS);
        const line = paragraph === undefined || !paragraphs ? undefined
          : Array.from(paragraphs).filter((node) => !node.parentElement?.closest(".slide-para"))[paragraph];
        const rect = (line ?? box)?.getBoundingClientRect();
        const badgeWidth = badge.offsetWidth;
        const badgeHeight = badge.offsetHeight;
        const x = rect ? (rect.left - bounds.left) * scaleX : element.x / width * canvasWidth;
        const y = rect ? (rect.top - bounds.top) * scaleY : element.y / height * canvasHeight;
        const lineHeight = line ? parseFloat(getComputedStyle(line).lineHeight) ||
          parseFloat(getComputedStyle(line).fontSize) * 1.2 || 20 : 0;
        const left = clamp(x - (line ? badgeWidth + 6 : 0), canvasWidth - badgeWidth);
        const preferredTop = clamp(
          y + (line ? (lineHeight - badgeHeight) / 2 : -badgeHeight - BADGE_GAP),
          canvasHeight - badgeHeight,
        );
        let top = preferredTop;
        const overlaps = (other: typeof placed[number]) =>
          left < other.right + BADGE_GAP && left + badgeWidth + BADGE_GAP > other.left &&
          top < other.bottom + BADGE_GAP && top + badgeHeight + BADGE_GAP > other.top;
        for (let other = placed.find(overlaps); other; other = placed.find(overlaps))
          top = other.bottom + BADGE_GAP;
        if (top + badgeHeight > canvasHeight) {
          top = preferredTop;
          for (let other = placed.find(overlaps); other; other = placed.find(overlaps))
            top = other.top - badgeHeight - BADGE_GAP;
          if (top < 0) top = preferredTop;
        }
        placed.push({ left, top, right: left + badgeWidth, bottom: top + badgeHeight });
        return { badge, left, top };
      });
      for (const { badge, left, top } of positions) {
        badge.style.left = `${left}px`;
        badge.style.top = `${top}px`;
      }
    };
    measure();
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    resize?.observe(overlay);
    const mutation = new MutationObserver((records) => {
      if (records.some((record) => !overlay.contains(record.target))) measure();
    });
    mutation.observe(face, { childList: true, subtree: true, characterData: true, attributes: true });
    let disposed = false;
    void document.fonts?.ready.then(() => { if (!disposed) measure(); });
    return () => { disposed = true; resize?.disconnect(); mutation.disconnect(); };
  }, [marks, width, height]);

  if (marks.length === 0) return null;
  return (
    <div ref={host} className="slide-animation-marks">
      {marks.map(({ number, element, paragraph }) => (
        <span
          key={number}
          className="slide-animation-mark"
          data-animation-element={element.id}
          data-animation-paragraph={paragraph}
        >
          <FadeOnClickMark element={element} sequence={number} />
        </span>
      ))}
    </div>
  );
}
