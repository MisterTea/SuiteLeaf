import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { slidePointScale, type Presentation, type Slide } from "@suiteleaf/core";
import { MarpBackdrop, type MarpPages } from "./slide-marp-backdrop";
import { loadEmbeddedFonts } from "./slide-fonts";
import { SlideFace, type SlideFaceHooks } from "./slide-face";
import { isFittedDeck, slideBackground, slideBackgroundPaint } from "./slide-surface-paint";

/** The editor's canvas at its widest. Every other view draws the slide at this size and scales it. */
export const SLIDE_DRAW_WIDTH = 960;

export { SlideFace, SlideNumber, type SlideBoxProps, type SlideFaceHooks } from "./slide-face";
export {
  intersectsSlide,
  isFittedDeck,
  slideBackground,
  slideBackgroundPaint,
  softEdgeMask,
} from "./slide-surface-paint";
export { croppedPictureStyle, pictureCropBox } from "./slide-picture-crop";

/**
 * The slide exactly as the editor draws it at its widest, scaled to fit its
 * holder like a picture of it. Thumbnails, the slideshow, handouts, and
 * printing all show this, so none of them can drift from the editor. A MARP
 * deck shows MARP's drawing behind the boxes, as the editor does; a lazy still
 * loads that drawing once it scrolls near the screen.
 */
type StillProps = {
  deck: Presentation;
  slide: Slide | undefined;
  index: number;
  pages?: MarpPages | null;
  hooks?: SlideFaceHooks;
  /** Media controls can be used, as in the slideshow. */
  interactive?: boolean;
  /** Revealed MARP list items in a running show; omitted for editor and print stills. */
  fragmentStep?: number;
  lazy?: boolean;
  className?: string;
  children?: ReactNode;
};

const sameAssets = (a: Presentation["marpAssets"], b: Presentation["marpAssets"]) =>
  a === b ||
  (!!a &&
    !!b &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([path, uri]) => b[path] === uri));

/** The parts of a deck that change how one of its slides is drawn. */
const sameLook = (a: Presentation, b: Presentation) =>
  a === b ||
  (a.width === b.width &&
    a.height === b.height &&
    !!a.marp === !!b.marp &&
    isFittedDeck(a) === isFittedDeck(b) &&
    a.master === b.master &&
    !!a.slideNumbers === !!b.slideNumbers &&
    sameAssets(a.marpAssets, b.marpAssets));

/** Unchanged slides skip redrawing when another slide of the deck changes. */
export const sameStill = (a: StillProps, b: StillProps) =>
  a.slide === b.slide &&
  a.index === b.index &&
  a.hooks === b.hooks &&
  a.interactive === b.interactive &&
  a.fragmentStep === b.fragmentStep &&
  a.lazy === b.lazy &&
  a.className === b.className &&
  a.children === b.children &&
  !!a.pages === !!b.pages &&
  a.pages?.pages[a.index] === b.pages?.pages[b.index] &&
  sameLook(a.deck, b.deck);

export const SlideStill = memo(function SlideStill({
  deck,
  slide,
  index,
  pages = null,
  hooks,
  interactive = false,
  fragmentStep,
  lazy = false,
  className = "",
  children,
}: StillProps) {
  const width = SLIDE_DRAW_WIDTH;
  const height = (SLIDE_DRAW_WIDTH * (deck.height || 540)) / (deck.width || 960);
  const holder = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(!lazy);
  const [painted, setPainted] = useState(false);
  const drawn = !!deck.marp && !!pages;

  useLayoutEffect(() => {
    void loadEmbeddedFonts(deck.fonts);
  }, [deck.fonts]);

  useLayoutEffect(() => {
    const box = holder.current;
    if (!box) return;
    const measure = () => {
      const rect = box.getBoundingClientRect();
      const w = rect.width || box.clientWidth;
      const h = rect.height || box.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(w / width, h / height);
      // Set the fit in the same layout pass so a new surface cannot paint at 1×.
      box.style.setProperty("--slide-fit-x", `${(w - width * scale) / 2}px`);
      box.style.setProperty("--slide-fit-y", `${(h - height * scale) / 2}px`);
      box.style.setProperty("--slide-fit", String(scale));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [width, height]);

  useEffect(() => {
    if (near) return;
    const box = holder.current;
    if (!box || typeof IntersectionObserver === "undefined") return setNear(true);
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, [near]);

  return (
    <div
      ref={holder}
      className={`slide-still${interactive ? " slide-still-live" : ""}${className ? ` ${className}` : ""}`}
    >
      <div
        className={`slide-surface${isFittedDeck(deck) ? " marp-fit" : ""}${drawn && (painted || fragmentStep !== undefined) ? " marp-painted" : ""}`}
        style={{
          width,
          height,
          // Print pages are 96dpi CSS pixels, 4/3 of the point size. Table rows
          // use cqw, so this drawing surface has to be the container. Otherwise
          // cqw is the page and every row paints a third too tall.
          containerType: "inline-size",
          transform: "translate(var(--slide-fit-x, 0px), var(--slide-fit-y, 0px)) scale(var(--slide-fit, 0))",
          ["--slide-pt" as string]: String(slidePointScale(deck.width, deck.pointWidth)),
          ["--slide-unit" as string]: `${SLIDE_DRAW_WIDTH / (deck.width || 960)}px`,
          ...slideBackgroundPaint(slideBackground(deck, slide)),
        }}
      >
        {drawn && near ? (
          <MarpBackdrop pages={pages} index={index} live={null} plain fragmentStep={fragmentStep} onPainted={setPainted} />
        ) : null}
        <SlideFace key={slide?.id} deck={deck} slide={slide} index={index} hooks={hooks} still={!interactive} loadMedia={near} />
        {children}
      </div>
    </div>
  );
}, sameStill);
