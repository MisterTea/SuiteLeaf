import type { SlideMatch } from "./slide-find";
import { useContext, useRef, useState, type ReactNode, type RefObject } from "react";
import { EditorStatusTarget } from "../editor-status-target";
import { useSlideCanvasFit, useSlideMobileTextZoom } from "./slide-mobile-text-zoom";
import { slidePointScale, type Slide, type SlideElement, type SlideFile } from "@suiteleaf/core";
import { slidePictureToEdit } from "./svg-picture-edit";
import { hasTextRuns } from "./slide-runs";
import { SlideTextBody } from "./slide-text";
import { slideTextTrialEnabled } from "./slide-text-trial";
import { SlideSpellMirror } from "./grid-spelling-ui";
import { proofingLanguage } from "./proofing-language";
import { editorFadeAttrs, editorFadeClass } from "./slide-fade-in";
import { SlideAnimationMarks } from "./slide-animation-marks";
import { deckToMarp } from "./slide-marp";
import { MarpBackdrop, type MarpPages } from "./slide-marp-backdrop";
import { SlideFace, type SlideBoxProps, type SlideFaceHooks } from "./slide-surface";
import { MarpSplitHandle } from "./slide-marp-split";
import { MarpTextarea, type MarpDraft } from "./slide-marp-textarea";
import { continueList, listShortcut } from "./slide-list";
import type { ResizeHandle, SlidesEditorState } from "./slide-editor-state";
import type { DeckHistoryApi } from "./slide-editor-history";
import { SLIDE_IMAGE_TYPES, type SlideElementActions, type SlideUpdates } from "./slide-editor-elements";
import type { SlideTextFormat } from "./slide-editor-text";
import { masterPageLabel } from "./slide-master-view";
import { deckMasters } from "./slide-master";
import { slideBackground } from "./slide-surface-paint";

/** The editor's part of the shared drawing: selection, editing, handles, and table cells. */
export function editorCanvasHooks(
  state: SlidesEditorState,
  {
    file,
    readOnly,
    liveId,
    onError,
    onElementMouseDown,
    onElementPointerDown,
    onElementPointerUp,
    updateElement,
    rememberCaret,
    selectElement,
    revealMarkdown,
    editEquation,
    findMatch,
  }: Pick<SlideUpdates, "updateElement"> &
    Pick<SlideTextFormat, "rememberCaret"> &
    Pick<SlideElementActions, "selectElement"> & {
      file: SlideFile;
      readOnly: boolean;
      liveId: string | null;
      onError: (s: string) => void;
      onElementMouseDown: (e: React.MouseEvent, elementId: string, handle?: ResizeHandle) => void;
      onElementPointerDown: (e: React.PointerEvent, elementId: string, handle?: ResizeHandle) => void;
      onElementPointerUp: (e: React.PointerEvent) => void;
      findMatch?: SlideMatch;
      editEquation?: (element: SlideElement) => boolean;
      revealMarkdown: (lines?: [number, number]) => void;
    },
) {
  const {
    deck, editingId, setEditingId, editingRef, spellCaret, setSpellCaret, selectedElementId,
    setSelectedElementId, selectedElementRef, readOnlyRef, textRange, activeRef, setSvgEdit,
    marpOpen, tableCell, setTableCell,
  } = state;

  const renderHandles = (elementId: string) => (
    <div className="selection-handles" onPointerDown={(e) => {
      const handle = (e.target as HTMLElement).className.match(/handle-(nw|ne|se|sw|n|e|s|w)\b/)?.[1] as ResizeHandle | undefined;
      if (handle) onElementPointerDown(e, elementId, handle);
    }} onPointerUp={onElementPointerUp}>
      <div
        className="resize-handle handle-nw"
        onMouseDown={(e) => onElementMouseDown(e, elementId, "nw")}
      />
      <div
        className="resize-handle handle-n"
        onMouseDown={(e) => onElementMouseDown(e, elementId, "n")}
      />
      <div
        className="resize-handle handle-ne"
        onMouseDown={(e) => onElementMouseDown(e, elementId, "ne")}
      />
      <div
        className="resize-handle handle-e"
        onMouseDown={(e) => onElementMouseDown(e, elementId, "e")}
      />
      <div
        className="resize-handle handle-se"
        onMouseDown={(e) => onElementMouseDown(e, elementId, "se")}
      />
      <div
        className="resize-handle handle-s"
        onMouseDown={(e) => onElementMouseDown(e, elementId, "s")}
      />
      <div
        className="resize-handle handle-sw"
        onMouseDown={(e) => onElementMouseDown(e, elementId, "sw")}
      />
      <div
        className="resize-handle handle-w"
        onMouseDown={(e) => onElementMouseDown(e, elementId, "w")}
      />
    </div>
  );

  /**
   * The editor's words: the box being typed in, and plain text, which is typed into directly.
   * A textarea cannot hang each list item's marker, so list items never use one.
   */
  const editorText = (el: SlideElement) =>
    editingId === el.id || hasTextRuns(el) || el.hang || slideTextTrialEnabled() ? (
        <>
        {!hasTextRuns(el) && !el.hang && slideTextTrialEnabled() ? <SlideSpellMirror
          text={el.content || ""} fileId={file.id}
          language={proofingLanguage(deck.proofingLanguage)}
          caret={spellCaret?.id === el.id ? spellCaret.at : null}
        /> : null}
        <SlideTextBody
          content={el.content}
          revision={state.textRevision}
          runs={el.runs}
          bold={el.bold}
          italic={el.italic}
          underline={el.underline}
          kern={el.kern}
          hang={el.hang}
          fontFamily={el.fontFamily}
          fontSize={el.fontSize}
          lineHeight={el.lineHeight}
          lineHeightPt={el.lineHeightPt}
          align={el.align}
          nowrap={el.nowrap}
          placeholder={el.placeholder}
          editing={editingId === el.id && !readOnly}
          onText={(runs, opts) => {
            updateElement(
              el.id,
              {
                content: runs.map((run) => run.text).join(""),
                runs: hasTextRuns({ runs }) ? runs : undefined,
                bold: false,
                italic: false,
                underline: false,
                ...(opts?.bullet ? { bullet: true } : {}),
              },
              { typing: true },
            );
          }}
          onCaret={(sel) => { rememberCaret(el.id, sel); setSpellCaret(sel ? { id: el.id, at: sel.start } : null); }}
        />
        </>
      ) : (
        <>
          <SlideSpellMirror
            text={el.content || ""}
            fileId={file.id}
            language={proofingLanguage(deck.proofingLanguage)}
            caret={spellCaret?.id === el.id ? spellCaret.at : null}
          />
          <textarea
            className="element-textarea"
            readOnly={readOnly}
            value={el.content || ""}
            placeholder={el.placeholder ?? "Click to add text"}
            onFocus={(e) => {
              selectElement(el.id);
              setSpellCaret({
                id: el.id,
                at: e.currentTarget.selectionStart ?? 0,
              });
            }}
            onBlur={() =>
              setSpellCaret((current) =>
                current?.id === el.id ? null : current,
              )
            }
            onSelect={(e) =>
              setSpellCaret({
                id: el.id,
                at: e.currentTarget.selectionStart ?? 0,
              })
            }
            onKeyDown={(e) => {
              if (!readOnly && e.key === "Tab" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                const node = e.currentTarget;
                node.setRangeText("\t", node.selectionStart, node.selectionEnd, "end");
                updateElement(el.id, { content: node.value }, { typing: true });
                return;
              }
              if (
                e.key !== "Enter" ||
                e.shiftKey ||
                e.altKey ||
                e.metaKey ||
                e.ctrlKey
              )
                return;
              const node = e.currentTarget;
              const caret = node.selectionStart ?? 0;
              if ((node.selectionEnd ?? caret) !== caret) return;
              const next = continueList(node.value, caret);
              if (!next) return;
              e.preventDefault();
              updateElement(
                el.id,
                { content: next.text },
                { typing: true },
              );
              const pos = next.caret;
              requestAnimationFrame(() =>
                node.setSelectionRange(pos, pos),
              );
            }}
            onChange={(e) => {
              const raw = e.target.value;
              const caret = e.target.selectionStart ?? raw.length;
              const next =
                e.target.selectionEnd === caret
                  ? listShortcut(raw, caret)
                  : null;
              updateElement(
                el.id,
                {
                  content: next?.text ?? raw,
                  ...(next?.bullet ? { bullet: true } : {}),
                },
                { typing: true },
              );
              setSpellCaret({ id: el.id, at: next?.caret ?? caret });
              if (!next) return;
              const node = e.target;
              const pos = next.caret;
              requestAnimationFrame(() =>
                node.setSelectionRange(pos, pos),
              );
            }}
          />
        </>
    );
  const canvasHooks: SlideFaceHooks = {
    box: (el) => {
      const isSelected = el.id === selectedElementId;
      const position = { "data-element-id": el.id, "data-x": el.x, "data-y": el.y };
      if (el.type === "shape" && el.marpHtml)
        return {
          className: isSelected ? " selected" : "",
          props: {
            ...position,
            "aria-label": "HTML block. Double-click to edit it in the markdown.",
            title: "HTML block. Double-click to edit it in the markdown.",
            onMouseDown: (e) => onElementMouseDown(e, el.id),
            onClick: (e) => e.stopPropagation(),
            onDoubleClick: (e) => {
              e.stopPropagation();
              revealMarkdown(el.marpLines);
            },
          },
        };
      const live = (el.type === "text" || el.type === "table") && el.id === liveId;
      const props: SlideBoxProps = {
        ...position,
        ...editorFadeAttrs(el),
        onMouseDown: (e) => onElementMouseDown(e, el.id),
        onClick: (e) => e.stopPropagation(),
        onPointerDown: (e) => onElementPointerDown(e, el.id),
        onPointerUp: onElementPointerUp,
      };
      if (el.type === "text") {
        props.onMouseDown = (e) => {
          if ((e.target as HTMLElement).closest?.("a[href]")) return;
          const inEditor = (e.target as HTMLElement).closest?.(".element-editor");
          if (editingRef.current === el.id && inEditor) return;
          onElementMouseDown(e, el.id);
        };
        props.onDoubleClick = (e) => {
          e.stopPropagation();
          if (readOnlyRef.current) return;
          if ((el.math || (e.target as HTMLElement).closest?.("[data-slide-math]")) && editEquation?.(el)) return;
          editingRef.current = el.id;
          textRange.current = null;
          setEditingId(el.id);
          selectedElementRef.current = el.id;
          setSelectedElementId(el.id);
        };
      }
      const svgPicture = slidePictureToEdit(deck, activeRef.current, el);
      if (svgPicture) {
        if ("edit" in svgPicture)
          props.title = `Double-click to edit ${svgPicture.edit.asset ?? "this picture"} in Drawing`;
        props.onDoubleClick = (e) => {
          e.stopPropagation();
          if ("edit" in svgPicture) setSvgEdit(svgPicture.edit);
          else if ("missing" in svgPicture)
            onError(
              `${svgPicture.missing} did not come in with the deck. Import the deck's folder to bring it in, then try again.`,
            );
          else onError("This picture's SVG could not be read.");
        };
      }
      if (el.type === "image" && el.href)
        props.onMouseDown = (e) => {
          if ((e.target as HTMLElement).closest?.("a[href]")) return;
          onElementMouseDown(e, el.id);
        };
      if (el.type === "audio" || el.type === "video")
        props.onMouseDown = (e) => {
          if ((e.target as HTMLElement).closest?.(".slide-media-play, .slide-video-controls, .slide-video-tap")) return;
          e.preventDefault();
          onElementMouseDown(e, el.id);
        };
      return {
        className: `${isSelected ? " selected" : ""}${live ? " marp-live" : ""}${editorFadeClass(el)}${findMatch?.field.element.id === el.id && !findMatch.field.cell ? " slide-find-match" : ""}`,
        props,
      };
    },
    text: (el) =>
      editingId === el.id || !(el.preformatted || el.math || el.content?.includes("$"))
        ? editorText(el)
        : undefined,
    after: (el) =>
      el.type === "shape" && el.marpHtml ? (
        <span className="marp-html-label">HTML</span>
      ) : el.id === selectedElementId && !readOnly && !marpOpen && !deck.marp ? (
        renderHandles(el.id)
      ) : null,
    cell: (el, row, col) => ({
      className: [
        tableCell?.id === el.id && tableCell.row === row && tableCell.col === col
          ? "slide-cell-selected" : "",
        findMatch?.field.element.id === el.id && findMatch.field.cell?.row === row && findMatch.field.cell.col === col
          ? "slide-find-match" : "",
      ].filter(Boolean).join(" "),
      onMouseDown: (event) => {
        event.stopPropagation();
        onElementMouseDown(event, el.id);
        setTableCell({ id: el.id, row, col });
      },
    }),
  };
  return canvasHooks;
}

const NOTES_HEIGHT_KEY = "suiteleaf.notesHeight";
const DEFAULT_NOTES_HEIGHT = 72;
const MIN_NOTES_HEIGHT = 40;
const COLLAPSE_NOTES_HEIGHT = 20;
const NOTES_DRAG_THRESHOLD = 4;

function storedNotesHeight() {
  try {
    const value = Number(localStorage.getItem(NOTES_HEIGHT_KEY));
    return Number.isFinite(value) && value >= MIN_NOTES_HEIGHT && value <= 600
      ? Math.round(value)
      : DEFAULT_NOTES_HEIGHT;
  } catch {
    return DEFAULT_NOTES_HEIGHT;
  }
}

function saveNotesHeight(height: number) {
  try {
    localStorage.setItem(NOTES_HEIGHT_KEY, String(Math.round(height)));
  } catch {
    // The height still applies until the page closes.
  }
}

/** The slide being edited, the markdown beside it, and its speaker notes. */
export function SlideCanvasStage({
  state,
  readOnly,
  zoom,
  slideComments,
  activeSlide,
  shownSlide,
  currentSlideIndex,
  canvasHooks,
  marpPages,
  marpSplit,
  setMarpSplit,
  marpInvalid,
  marpPending,
  fittedView,
  showBackdrop,
  liveLines,
  liveText,
  marpDraft,
  markdownSource,
  typingOnCanvas,
  relayoutMarp,
  selectElement,
  updateSlide,
  onMarpChange,
  followMarkdownCaret,
  insertImageFile,
}: Pick<DeckHistoryApi, "typingOnCanvas" | "relayoutMarp"> &
  Pick<SlideElementActions, "selectElement"> &
  Pick<SlideElementActions, "insertImageFile"> &
  Pick<SlideUpdates, "updateSlide"> & {
    state: SlidesEditorState;
    readOnly: boolean;
    zoom: number;
    slideComments: { notice: ReactNode; marks: ReactNode; dock: ReactNode };
    activeSlide: Slide;
    shownSlide: Slide | undefined;
    currentSlideIndex: number;
    canvasHooks: SlideFaceHooks;
    marpPages: MarpPages | null;
    marpSplit: number;
    setMarpSplit: (next: number, done: boolean) => void;
    marpInvalid: string | null;
    marpPending: boolean;
    fittedView: boolean;
    showBackdrop: boolean;
    liveLines: [number, number] | null;
    liveText?: string | null;
    marpDraft: RefObject<MarpDraft | null>;
    markdownSource?: string;
    onMarpChange: (text: string) => void;
    followMarkdownCaret: (text: string, line: number) => void;
  }) {
  const {
    deck, marpOpen, setMarpOpen, stageRef, textPress, setFocusedBox, marpStale, painted, setPainted,
    editingRef, setEditingId, textRange,
    canvasMotion, snapGuide, marpWarnings, marpAreaRef, showNotes, setShowNotes,
  } = state;
  const statusTarget = useContext(EditorStatusTarget);
  const [notesHeight, setNotesHeight] = useState(storedNotesHeight);
  const notesHeightRef = useRef(notesHeight);
  notesHeightRef.current = notesHeight;
  const [draggingNotes, setDraggingNotes] = useState(false);
  const notesDragRef = useRef<{
    startY: number;
    startHeight: number;
    moved: boolean;
    maxHeight: number;
  } | null>(null);
  const suppressNotesClickRef = useRef(false);
  const endNotesDrag = () => {
    const active = notesDragRef.current;
    if (!active) return;
    notesDragRef.current = null;
    setDraggingNotes(false);
    if (active.moved) {
      suppressNotesClickRef.current = true;
      window.setTimeout(() => {
        suppressNotesClickRef.current = false;
      }, 0);
      saveNotesHeight(notesHeightRef.current);
    }
  };
  useSlideCanvasFit(stageRef, deck.width || 960);
  useSlideMobileTextZoom(stageRef, shownSlide, state.editingId ?? state.focusedBox, readOnly);
  return (
    <div className={`slides-canvas-stage${draggingNotes ? " notes-resizing" : ""}`} ref={statusTarget}>
      {state.editingId ? (
        <div className="slide-mobile-tap-hint" aria-hidden="true">
          Tap outside to finish
        </div>
      ) : null}
      {state.masterView ? (
        <div className="master-view-bar" role="status">
          <strong>{masterPageLabel(state.activeSlideId).label}</strong>
          <label className="master-picker">
            Master
            <select
              aria-label="Master"
              value={state.editingMasterId}
              onChange={(event) => state.switchMasterRef.current(event.target.value)}
            >
              {deckMasters(deck).map((master) => (
                <option key={master.id} value={master.id}>{master.name}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => state.addMasterRef.current()}
            disabled={readOnly || deckMasters(deck).length >= 8}
          >
            New master
          </button>
          <span>Objects on this master show on slides that use it. Layouts set their placeholders.</span>
          <button type="button" onClick={() => state.closeMasterRef.current()}>
            Close Master View
          </button>
        </div>
      ) : null}
      {slideComments.notice}
      {deck.marp ? (
        <button
          type="button"
          className="mobile-marp-view-toggle"
          aria-pressed={marpOpen}
          onClick={() => {
            marpDraft.current?.flush();
            selectElement(null);
            setMarpOpen(!marpOpen);
          }}
        >
          {marpOpen ? "Show slide editor" : "Show markdown"}
        </button>
      ) : null}
      <div
        className={`slide-stage-row${deck.marp && marpOpen ? " showing-markdown" : ""}`}
        style={deck.marp && marpOpen ? { ["--marp-split" as string]: marpSplit } : undefined}
      >
      <div
        className={`slide-stage-viewport${state.editingId ? " is-editing-text" : ""}${zoom > 1 ? " is-zoomed" : ""}`}
        style={{
          ["--slide-editor-zoom" as string]: zoom,
          touchAction: zoom > 1 ? "pan-x pan-y" : readOnly ? "pan-y pinch-zoom" : "pan-y",
        }}
        ref={stageRef}
        tabIndex={-1}
        onPointerDownCapture={(event) => {
          if (!(event.target as HTMLElement).closest("[data-element-id]")) {
            state.ignoreCanvasClick.current = false;
            textPress.current = false;
          }
        }}
        onPointerDown={(event) => {
          if (zoom > 1 && event.pointerType === "touch") return;
          if ((event.target as HTMLElement).closest("[data-element-id], .slides-toolbar")) return;
          if (editingRef.current || state.focusedBox) {
            editingRef.current = null;
            setEditingId(null);
            setFocusedBox(null);
            selectElement(null);
          }
        }}
        onClick={(e) => {
          // Selecting an object can move it below a newly opened toolbar before
          // the browser synthesizes its touch click on the canvas background.
          const ignore = state.ignoreCanvasClick.current;
          if (ignore) {
            state.ignoreCanvasClick.current = false;
            if (typeof ignore === "object") {
              if (Math.abs(ignore.x - e.clientX) < 5 && Math.abs(ignore.y - e.clientY) < 5) {
                return;
              }
            } else {
              return;
            }
          }
          if ((e.target as HTMLElement).closest?.("[data-element-id], .slides-toolbar")) {
            return;
          }
          editingRef.current = null;
          setEditingId(null);
          setFocusedBox(null);
          selectElement(null);
        }}
        onFocusCapture={(e) => {
          const box = (e.target as HTMLElement).closest?.<HTMLElement>("[data-element-id]");
          setFocusedBox(box?.dataset.elementId ?? null);
        }}
        onBlurCapture={(e) => {
          const box = (e.target as HTMLElement).closest?.("[data-element-id]");
          const target = e.relatedTarget as HTMLElement | null;
          const next = target?.closest?.("[data-element-id]");
          if (box && box === next) return;
          if (target?.closest?.(".slides-toolbar")) return;
          if (editingRef.current && box?.getAttribute("data-element-id") === editingRef.current) {
            // When typing on a mobile on-screen keyboard, autocorrect and key touches
            // dispatch blur with relatedTarget === null while still actively editing.
            // On desktop or when not using a coarse pointer, exit editing immediately.
            const isMobileTouch = typeof window !== "undefined" && (window.innerWidth <= 700 || window.matchMedia("(pointer: coarse)").matches);
            if (!target && isMobileTouch) return;
            editingRef.current = null;
            setEditingId(null);
            textRange.current = null;
          }
          if (box && state.focusedBox === box.getAttribute("data-element-id") && !next)
            setFocusedBox(null);
          if (!marpStale.current) return;
          window.setTimeout(() => {
            if (marpStale.current && !typingOnCanvas()) relayoutMarp();
          });
        }}
      >
        {deck.marp && marpInvalid ? (
          <div className="marp-invalid" role="alert">
            <strong>The markdown is invalid.</strong>
            <p>{marpInvalid}</p>
            <p>The slides will show again once the markdown is fixed.</p>
          </div>
        ) : (
        <div
          className={`slide-canvas slide-surface print-slide${fittedView ? " marp-fit" : ""}${marpPending ? " marp-pending" : ""}${showBackdrop && painted ? " marp-painted" : ""}${canvasMotion ? ` deck-motion-${canvasMotion.type}` : ""}`}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = readOnly ? "none" : "copy";
          }}
          onDrop={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            if (readOnly) return;
            const image = Array.from(event.dataTransfer.files).find((file) =>
              SLIDE_IMAGE_TYPES.includes(file.type),
            );
            if (image) insertImageFile(image);
          }}
          aria-busy={marpPending || undefined}
          style={{
            backgroundColor: slideBackground(deck, shownSlide),
            aspectRatio: `${deck.width || 960} / ${deck.height || 540}`,
            ["--slide-aspect" as string]: String((deck.width || 960) / (deck.height || 540)),
            ["--deck-motion" as string]: `${canvasMotion?.ms ?? 0}ms`,
            ["--slide-pt-base" as string]: String(slidePointScale(deck.width, deck.pointWidth)),
            ["--slide-draw" as string]: `${deck.width || 960}px`,
          }}
        >
          <div className="slide-canvas-fit">
            {showBackdrop ? (
              <MarpBackdrop
                pages={marpPages}
                index={currentSlideIndex}
                live={liveLines}
                liveText={liveText}
                onPainted={setPainted}
              />
            ) : null}
            <SlideFace
              deck={deck}
              slide={shownSlide}
              index={currentSlideIndex}
              hooks={canvasHooks}
            />
            <SlideAnimationMarks slide={shownSlide} width={deck.width || 960} height={deck.height || 540} />
            {slideComments.marks}
            {snapGuide?.x != null ? (
              <div
                className="slide-snap-guide"
                style={{ left: `${(snapGuide.x / (deck.width || 960)) * 100}%` }}
              />
            ) : null}
            {snapGuide?.y != null ? (
              <div
                className="slide-snap-guide horizontal"
                style={{ top: `${(snapGuide.y / (deck.height || 540)) * 100}%` }}
              />
            ) : null}
          </div>
        </div>
        )}
      </div>
      {deck.marp && marpOpen ? (
        <MarpSplitHandle split={marpSplit} onSplit={setMarpSplit} />
      ) : null}
      {deck.marp && marpOpen ? (
        <aside className="marp-pane" aria-label="Markdown">
          <div className="marp-pane-header">
            <div className="marp-pane-header-title">
              <span className="marp-pane-title-text">Markdown</span>
              <span className="marp-pane-badge">MARP</span>
            </div>
            <div className="marp-pane-status" title="Changes sync live with the slide preview">
              <span className="marp-status-dot" />
              <span className="marp-status-label">Live Sync</span>
            </div>
          </div>
          {marpInvalid
            ? null
            : marpWarnings.map((warning) => (
                <p className="marp-warning" key={warning}>
                  {warning}
                </p>
              ))}
          <MarpTextarea
            source={markdownSource ?? deckToMarp(deck)}
            readOnly={readOnly}
            invalid={!!marpInvalid}
            onCommit={onMarpChange}
            areaRef={marpAreaRef}
            draftRef={marpDraft}
            onCaretLine={followMarkdownCaret}
          />
        </aside>
      ) : null}
      {slideComments.dock}
      </div>

      {state.masterView ? null : <div id="slide-speaker-notes" className={`speaker-notes-pane${showNotes ? " open" : ""}${draggingNotes ? " dragging" : ""}`}>
        <div
          className={`notes-drag-handle${draggingNotes ? " dragging" : ""}`}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize speaker notes"
          aria-valuemin={MIN_NOTES_HEIGHT}
          aria-valuemax={600}
          aria-valuenow={showNotes ? notesHeight : 0}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            suppressNotesClickRef.current = false;
            const stageHeight = e.currentTarget.closest(".slides-canvas-stage")?.clientHeight ?? 600;
            notesDragRef.current = {
              startY: e.clientY,
              startHeight: showNotes ? notesHeightRef.current : 0,
              moved: false,
              maxHeight: Math.max(160, Math.floor(stageHeight * 0.6)),
            };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const drag = notesDragRef.current;
            if (!drag) return;
            const deltaY = drag.startY - e.clientY;
            if (!drag.moved) {
              if (Math.abs(deltaY) < NOTES_DRAG_THRESHOLD) return;
              drag.moved = true;
              setDraggingNotes(true);
            }
            const raw = drag.startHeight + deltaY;
            if (raw < COLLAPSE_NOTES_HEIGHT) {
              setShowNotes(false);
              return;
            }
            const next = Math.round(Math.min(drag.maxHeight, Math.max(MIN_NOTES_HEIGHT, raw)));
            setShowNotes(true);
            notesHeightRef.current = next;
            setNotesHeight(next);
          }}
          onPointerUp={endNotesDrag}
          onPointerCancel={endNotesDrag}
          onLostPointerCapture={endNotesDrag}
          onClick={() => {
            if (suppressNotesClickRef.current) {
              suppressNotesClickRef.current = false;
              return;
            }
            setShowNotes(!showNotes);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setShowNotes(!showNotes);
              return;
            }
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            const stageHeight = e.currentTarget.closest(".slides-canvas-stage")?.clientHeight ?? 600;
            const maxHeight = Math.max(160, Math.floor(stageHeight * 0.6));
            const step = e.shiftKey ? 48 : 16;
            const base = showNotes ? notesHeightRef.current : 0;
            const raw = base + (e.key === "ArrowUp" ? step : -step);
            if (raw < COLLAPSE_NOTES_HEIGHT) {
              setShowNotes(false);
              return;
            }
            const next = Math.round(Math.min(maxHeight, Math.max(MIN_NOTES_HEIGHT, raw)));
            setShowNotes(true);
            notesHeightRef.current = next;
            setNotesHeight(next);
            saveNotesHeight(next);
          }}
          title={
            showNotes ? "Collapse speaker notes" : "Expand speaker notes"
          }
        >
          <div className="notes-drag-bar" />
        </div>
        {showNotes ? (
          <textarea
            className="notes-textarea"
            style={{ height: `${notesHeight}px` }}
            readOnly={readOnly || !!marpInvalid}
            placeholder="Click to add speaker notes"
            value={activeSlide?.notes || ""}
            onChange={(e) =>
              updateSlide(
                { notes: e.target.value },
                activeSlide ? `notes:${activeSlide.id}` : undefined,
              )
            }
          />
        ) : null}
      </div>}
    </div>
  );
}
