import { marpAudienceDocument, marpFragmentStep, showBuildIds, showBuildSteps } from "./slide-marp-fragments";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { collectSlmediaHashes, filename, type Slide, type SlideFile } from "@suiteleaf/core";
import { mediaBlobStore } from "../media-blob-store";
import { showAudienceHooks } from "./slide-show-audience";
import { useSlideCast } from "./use-slide-cast";
import type { MarpPages } from "./slide-marp-render";
import { exportBinary } from "../storage";
import { downloadDeckVideos, videoSlmediaHashes, type VideoGateState } from "./slide-video-gate";
import {
  formatElapsed,
  nextSlideTitle,
  showAdvanceDelay,
  showFrame,
  shownElapsedMs,
  slideTitleText,
} from "./presenter-display";
import { audienceLines, openAudienceScreen } from "./audience-screen";
import { masterForSlide } from "./slide-master";
import { transitionMs } from "./slide-theme";
import {
  moveShowCursor,
  samePlace,
  shownSlideIndex,
  startOfShow,
} from "./slide-fade-in";
import {
  fullscreenExitEndsShow,
  orientationFlipped,
  safeExitFullscreen,
  safeRequestFullscreen,
  slideshowFullscreenEnabled,
} from "./slide-show-fullscreen";
import type { SlideFaceHooks } from "./slide-surface";
import type { MarpDraft } from "./slide-marp-textarea";
import type { DeckHistoryApi } from "./slide-editor-history";
import type { SlidesEditorState } from "./slide-editor-state";

/** Starting, stepping, and ending the slideshow. */
export function useShowControls(
  state: SlidesEditorState,
  {
    file,
    marpDraft,
    marpPages,
    driveItemId,
    onError,
    applySelection,
  }: {
    file: SlideFile;
    marpDraft: RefObject<MarpDraft | null>;
    marpPages?: MarpPages | null;
    driveItemId?: string;
    onError: (message: string) => void;
    applySelection: DeckHistoryApi["applySelection"];
  },
) {
  const {
    deckRef, activeRef, anchorRef, masterViewRef, returnSlideRef, presentingRef,
    showCursorRef, setShowCursor, setShowSpeakerNotes, setBlankScreen, setShowStartedAt,
    setClock, setTimerPaused, setFrozenElapsedMs, setPresenting, moveShowRef, recorderRef,
    setRecording,
  } = state;
  const applySelectionRef = useRef(applySelection);
  applySelectionRef.current = applySelection;

  const [controlsVisible, setControlsVisible] = useState(true);
  const [videoGate, setVideoGate] = useState<VideoGateState | null>(null);
  const videoAbort = useRef<AbortController | null>(null);
  const [startNotice, setStartNotice] = useState("");
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controlsHoveredRef = useRef(false);
  const showFullscreenRef = useRef(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  const startShow = useCallback((fromIndex: number, withNotes?: boolean, fullscreen = true) => {
    marpDraft.current?.flush();
    window.getSelection()?.removeAllRanges();
    const order = deckRef.current.slideOrder;
    const shown = (index: number) => deckRef.current.slides[order[index]]?.hidden !== true;
    const first = shownSlideIndex(fromIndex, order.length, 1, shown)
      ?? shownSlideIndex(Math.min(fromIndex - 1, order.length - 1), order.length, -1, shown);
    if (first === null) {
      onError("Unhide a slide before starting the slideshow.");
      return;
    }
    const next = startOfShow(first);
    setStartNotice(deckRef.current.slides[order[fromIndex]]?.hidden
      ? `Skipping slide ${fromIndex + 1} because it’s hidden. Starting on slide ${first + 1}.`
      : "");
    showCursorRef.current = next;
    setShowCursor(next);
    if (withNotes !== undefined) setShowSpeakerNotes(withNotes);
    setBlankScreen(null);
    setControlsVisible(true);
    const now = Date.now();
    setShowStartedAt(now);
    setClock(now);
    setTimerPaused(false);
    setFrozenElapsedMs(0);
    setPresenting(true);
    // Browsers only allow fullscreen from inside the click or key press.
    // Android WebView's fullscreen view crashes when the phone rotates.
    const root = document.documentElement;
    const allowFullscreen = fullscreen && slideshowFullscreenEnabled();
    if (!allowFullscreen) showFullscreenRef.current = false;
    else if (document.fullscreenElement) showFullscreenRef.current = true;
    else {
      showFullscreenRef.current = true;
      void safeRequestFullscreen(root).then(
        () => {
          if (!showFullscreenRef.current) safeExitFullscreen();
        },
        () => {
          showFullscreenRef.current = false;
        },
      );
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor state's refs and setters are stable
  }, [onError]);

  useEffect(() => {
    if (!startNotice) return;
    const timeout = window.setTimeout(() => setStartNotice(""), 5000);
    return () => window.clearTimeout(timeout);
  }, [startNotice]);

  const beginShow = useCallback((fromIndex: number, withNotes?: boolean, fullscreen = true) => {
    marpDraft.current?.flush();
    const videos = new Set(videoSlmediaHashes(deckRef.current));
    const images = collectSlmediaHashes(deckRef.current).filter((hash) => !videos.has(hash));
    if (!videos.size && !images.length) {
      startShow(fromIndex, withNotes, fullscreen);
      return;
    }
    videoAbort.current?.abort();
    const controller = new AbortController();
    videoAbort.current = controller;
    // Fullscreen has to start in this click. The download modal may outlive the gesture.
    if (fullscreen && slideshowFullscreenEnabled() && !document.fullscreenElement) {
      showFullscreenRef.current = true;
      void safeRequestFullscreen(document.documentElement).then(
        () => undefined,
        () => {
          showFullscreenRef.current = false;
        },
      );
    }
    const leaveFullscreen = () => {
      if (!showFullscreenRef.current) return;
      showFullscreenRef.current = false;
      if (document.fullscreenElement) safeExitFullscreen();
    };
    const run = async () => {
      let failed: string[] = [];
      let loadingImages = images.length > 0;
      const cancel = () => {
        controller.abort();
        setVideoGate(null);
        leaveFullscreen();
      };
      const retry = () => beginShow(fromIndex, withNotes, fullscreen);
      try {
        if (loadingImages) {
          const result = await mediaBlobStore.prefetchDeck({ content: deckRef.current }, {
            itemId: driveItemId,
            signal: controller.signal,
            hashes: images,
            decodeImages: true,
            onProgress: (completed, total) => {
              if (controller.signal.aborted) return;
              setVideoGate({ images: true, completed, total, loadedBytes: 0, error: null, onCancel: cancel, onRetry: retry });
            },
          });
          if (controller.signal.aborted) return;
          if (result.failed) throw new Error("Some slideshow images could not be loaded.");
          loadingImages = false;
        }
        const result = await downloadDeckVideos(deckRef.current, {
          itemId: driveItemId,
          signal: controller.signal,
          onProgress: (completed, total, loadedBytes) => {
            if (total === 0 || controller.signal.aborted) return;
            setVideoGate({
              completed,
              total,
              loadedBytes,
              error: null,
              onCancel: () => {
                controller.abort();
                setVideoGate(null);
                leaveFullscreen();
              },
              onRetry: () => beginShow(fromIndex, withNotes, fullscreen),
              onPresentAnyway: () => {
                controller.abort();
                setVideoGate(null);
                startShow(fromIndex, withNotes, fullscreen);
              },
            });
          },
        });
        if (controller.signal.aborted) return;
        failed = result.failed;
        if (result.needed === 0) {
          setVideoGate(null);
          startShow(fromIndex, withNotes, fullscreen);
          return;
        }
        if (failed.length === 0) {
          setVideoGate(null);
          startShow(fromIndex, withNotes, fullscreen);
          return;
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        failed = ["download"];
        void err;
      }
      if (controller.signal.aborted) return;
      setVideoGate({
        completed: 0,
        total: Math.max(failed.length, 1),
        loadedBytes: 0,
        images: loadingImages,
        error: loadingImages ? "Some slideshow images could not be loaded." : "Some videos could not be downloaded.",
        onCancel: () => {
          controller.abort();
          setVideoGate(null);
          leaveFullscreen();
        },
        onRetry: () => beginShow(fromIndex, withNotes, fullscreen),
        onPresentAnyway: loadingImages ? undefined : () => {
          setVideoGate(null);
          startShow(fromIndex, withNotes, fullscreen);
        },
      });
    };
    void run();
  // deckRef is stable for the life of the editor.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driveItemId, marpDraft, startShow]);

  const casting = useSlideCast(state, marpPages, beginShow);

  moveShowRef.current = (where) => {
    window.getSelection()?.removeAllRanges();
    setBlankScreen(null);
    const order = deckRef.current.slideOrder;
    const current = showCursorRef.current;
    const shown = (index: number) => deckRef.current.slides[order[index]]?.hidden !== true;
    const next = moveShowCursor(
      current,
      where,
      (index) =>
        showBuildIds(deckRef.current, index),
      order.length,
      (index) => showBuildSteps(deckRef.current, index),
      shown,
    );
    if (samePlace(current, next) && current.enteringId === next.enteringId)
      return;
    showCursorRef.current = next;
    setShowCursor(next);
  };

  const endShow = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    casting.stopCast();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    setRecording(false);
    if (recorder) {
      void recorder.stop().then(async (blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (!bytes.length) return;
        await exportBinary(filename(file.title, "webm"), bytes, blob.type || "video/webm");
      });
    }
    if (presentingRef.current) {
      const landedId = deckRef.current.slideOrder[showCursorRef.current.slideIndex];
      if (landedId) {
        if (masterViewRef.current) {
          returnSlideRef.current = landedId;
        } else if (landedId !== activeRef.current) {
          anchorRef.current = landedId;
          applySelectionRef.current(landedId, [landedId], null);
        }
      }
    }
    setPresenting(false);
    setStartNotice("");
    if (showFullscreenRef.current) {
      showFullscreenRef.current = false;
      if (document.fullscreenElement) safeExitFullscreen();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor state's refs and setters are stable
  }, [file.title, casting.stopCast]);

  return {
    ...casting,
    startNotice,
    controlsVisible,
    setControlsVisible,
    idleTimerRef,
    controlsHoveredRef,
    showFullscreenRef,
    overlayRef,
    beginShow,
    endShow,
    videoGate,
  };
}

export type ShowControls = ReturnType<typeof useShowControls>;

/** The running slideshow: its keys, timers, transitions, recording, and audience screen. */
export function useShowPlayback(
  state: SlidesEditorState,
  {
    activeSlide,
    endShow,
    idleTimerRef,
    controlsHoveredRef,
    setControlsVisible,
    showFullscreenRef,
    overlayRef,
    marpPages,
  }: Pick<
    ShowControls,
    | "endShow"
    | "idleTimerRef"
    | "controlsHoveredRef"
    | "setControlsVisible"
    | "showFullscreenRef"
    | "overlayRef"
  > & { activeSlide: Slide; marpPages?: MarpPages | null },
) {
  const {
    deck, deckRef, presenting, presentSlideIndex, showCursor, blankScreen,
    setBlankScreen, timerPaused, setShowSpeakerNotes, showSpeakerNotes, setClock, clock,
    showStartedAt, frozenElapsedMs, showMotion, setShowMotion, reducedMotion, recording,
    recorderRef, audiencePopup, moveShowRef,
  } = state;
  const viewportRef = useRef({ width: 0, height: 0 });
  const orientationAtRef = useRef(0);

  useEffect(() => {
    const slide = deckRef.current.slides[deckRef.current.slideOrder[presentSlideIndex]];
    const wait = showAdvanceDelay({
      presenting,
      blank: blankScreen != null,
      paused: timerPaused,
      seconds: slide?.advanceSeconds,
    });
    if (wait == null) return;
    const timer = window.setTimeout(() => moveShowRef.current("next"), wait);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor state's refs and setters are stable
  }, [presenting, presentSlideIndex, showCursor.revealed, blankScreen, timerPaused]);

  useEffect(() => {
    document.body.classList.toggle("slides-presenting", presenting);
    return () => {
      document.body.classList.remove("slides-presenting");
    };
  }, [presenting]);

  // Keyboard navigation and auto-hiding controls for presentation mode
  useEffect(() => {
    if (!presenting) return;
    const toggleBlank = (color: string) =>
      setBlankScreen((prev) => (prev === color ? null : color));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        if ((e.ctrlKey || e.metaKey) && e.key === "a") {
          const target = e.target as HTMLElement | null;
          if (!target?.closest(".presenter-notes-panel")) {
            e.preventDefault();
            window.getSelection()?.removeAllRanges();
          }
        }
        return;
      }
      switch (e.key) {
        case "ArrowRight":
        case "ArrowDown":
        case "PageDown":
        case " ":
        case "n":
          moveShowRef.current("next");
          break;
        case "ArrowLeft":
        case "ArrowUp":
        case "PageUp":
        case "Backspace":
        case "p":
          moveShowRef.current("prev");
          break;
        case "Home":
          moveShowRef.current("home");
          break;
        case "End":
          moveShowRef.current("end");
          break;
        case "b":
        case "B":
        case ".":
          toggleBlank("#000000");
          break;
        case "w":
        case "W":
        case ",":
          toggleBlank("#ffffff");
          break;
        case "s":
        case "S":
          setShowSpeakerNotes((prev) => !prev);
          break;
        case "Escape":
          endShow();
          break;
        default:
          return;
      }
      e.preventDefault();
    };

    const scheduleHide = () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => {
        if (!controlsHoveredRef.current) setControlsVisible(false);
      }, 2500);
    };
    const onMouseMove = () => {
      setControlsVisible(true);
      scheduleHide();
    };
    orientationAtRef.current = 0;
    viewportRef.current = { width: window.innerWidth, height: window.innerHeight };
    const markResize = () => {
      const next = { width: window.innerWidth, height: window.innerHeight };
      if (orientationFlipped(viewportRef.current, next)) orientationAtRef.current = performance.now();
      viewportRef.current = next;
    };
    const markOrientation = () => {
      orientationAtRef.current = performance.now();
    };
    const onFullscreenChange = () => {
      // The browser can consume Escape before it reaches the slideshow's key handler.
      // Rotating the phone also drops fullscreen. That is a resize, not Escape,
      // and calling exitFullscreen while the WebView is rotating crashes it.
      if (document.fullscreenElement || !showFullscreenRef.current) return;
      if (!fullscreenExitEndsShow({ now: performance.now(), orientationAt: orientationAtRef.current })) {
        showFullscreenRef.current = false;
        return;
      }
      endShow();
    };
    scheduleHide();

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("resize", markResize);
    window.addEventListener("orientationchange", markOrientation);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("resize", markResize);
      window.removeEventListener("orientationchange", markOrientation);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor state's refs and setters are stable
  }, [presenting, endShow]);

  useEffect(() => {
    if (!presenting) return;
    overlayRef.current?.focus();
    return () => {
      if (showFullscreenRef.current && document.fullscreenElement) {
        showFullscreenRef.current = false;
        safeExitFullscreen();
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor state's refs and setters are stable
  }, [presenting]);

  useEffect(() => {
    if (!presenting || !showSpeakerNotes) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor state's refs and setters are stable
  }, [presenting, showSpeakerNotes]);

  const showArmed = useRef(false);
  if (!presenting) {
    showArmed.current = false;
    if (showMotion.type) setShowMotion({ index: -1, type: null });
  } else if (!showArmed.current) {
    showArmed.current = true;
    if (showMotion.index !== presentSlideIndex)
      setShowMotion({ index: presentSlideIndex, type: null });
  } else if (showMotion.index !== presentSlideIndex) {
    const incoming = deck.slides[deck.slideOrder[presentSlideIndex]]?.transition;
    const ms = transitionMs(incoming, reducedMotion);
    setShowMotion({
      index: presentSlideIndex,
      type: ms > 0 && incoming && incoming.type !== "none" ? incoming.type : null,
    });
  }
  const showMotionClass =
    showMotion.index === presentSlideIndex && showMotion.type
      ? ` deck-motion-${showMotion.type}`
      : "";

  const presentSlide =
    deck.slides[deck.slideOrder[presentSlideIndex]] || activeSlide;
  useEffect(() => {
    if (!recording) return;
    const master = masterForSlide(deck, presentSlide);
    recorderRef.current?.paint(
      presentSlide,
      deck.width || 960,
      deck.height || 540,
      master.elements,
      master.background?.color,
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor state's refs and setters are stable
  }, [recording, presentSlide, deck]);
  const shownAt = (index: number) => deck.slides[deck.slideOrder[index]]?.hidden !== true;
  const upcoming = shownSlideIndex(presentSlideIndex + 1, deck.slideOrder.length, 1, shownAt);
  const nextPresentSlide = upcoming === null ? undefined : deck.slides[deck.slideOrder[upcoming]];
  const fadeIdsAt = (index: number) =>
    showBuildIds(deck, index);
  const stepsAt = (index: number) =>
    showBuildSteps(deck, index);
  const cannotAdvance = samePlace(
    showCursor,
    moveShowCursor(showCursor, "next", fadeIdsAt, deck.slideOrder.length, stepsAt, shownAt),
  );
  const cannotRetreat = samePlace(
    showCursor,
    moveShowCursor(showCursor, "prev", fadeIdsAt, deck.slideOrder.length, stepsAt, shownAt),
  );
  const fadeWaiting = showCursor.revealed < fadeIdsAt(presentSlideIndex).length;
  const elapsedSeconds = Math.floor(
    shownElapsedMs(clock - showStartedAt, timerPaused, frozenElapsedMs) / 1000,
  );
  const elapsedLabel = formatElapsed(elapsedSeconds);

  /** The audience sees fade-on-click objects only once they are revealed. */
  const audienceHooks = (slide: Slide | undefined): SlideFaceHooks => showAudienceHooks(slide, showCursor);

  const slideHeading = (slide: Slide) => slideTitleText(slide.elements, masterForSlide(deck, slide).elements);
  const frame = showFrame({
    slideIndex: presentSlideIndex,
    slideCount: deck.slideOrder.length,
    notes: presentSlide?.notes ?? "",
    nextTitle: nextSlideTitle(
      upcoming,
      nextPresentSlide ? slideHeading(nextPresentSlide) : undefined,
    ),
    elapsedMs: elapsedSeconds * 1000,
    blank: Boolean(blankScreen),
  });
  useEffect(() => {
    if (!presenting) return;
    const popup = audiencePopup.current;
    if (!popup || popup.closed) return;
    const slide = deck.slides[deck.slideOrder[presentSlideIndex]];
    openAudienceScreen(
      popup,
      frame.audience,
      slide ? audienceLines(slide.elements, showCursor.revealed, masterForSlide(deck, slide).elements) : [],
      marpPages?.pages[presentSlideIndex] ? marpAudienceDocument(marpPages.pages[presentSlideIndex].plain, marpFragmentStep(deck, presentSlideIndex, showCursor.revealed)) : undefined,
    );
  }, [presenting, presentSlideIndex, blankScreen, deck, showCursor.revealed, marpPages]);

  return {
    showMotionClass,
    presentSlide,
    nextPresentSlide,
    cannotAdvance,
    cannotRetreat,
    fadeWaiting,
    elapsedLabel,
    audienceHooks,
    frame,
  };
}

export type ShowPlayback = ReturnType<typeof useShowPlayback>;
