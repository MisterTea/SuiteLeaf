import { SlideAnimationRibbon } from "./slide-animation-ribbon";
import { useAnimationPreview } from "./slide-animation-preview";
import { SlideEquationDialog, equationRun, hasSlideEquation, slideEquations } from "./slide-equation-dialog";
import { SlidePrintDeck } from "./slide-print";
import { SlideAccessPanel } from "./slide-access-notes";
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { applySlidePictureEdit } from "./svg-picture-edit";

const EmbeddedDrawing = lazy(() => import("./drawing-embed"));
import { titleTextColor, slideAccessWrites, type SlideFile } from "@suiteleaf/core";
import { SlideHandouts } from "./slide-handouts";
import { WordArtDialog } from "./slide-word-art";
import type { EditorActions } from "../ui";
import { deletedSlidesMessage } from "./slide-editing";
import { resetToTheme } from "./slide-theme";
import { useSlideComments } from "./slide-comments-ui";
import { MARP_FIT_REVISION } from "./slide-marp-fit";
import { marpProblem } from "./slide-marp-source";
import { useMarpPages } from "./slide-marp-backdrop";
import { useMarpSplit } from "./slide-marp-split";
import { slideSelectionLabel, type RemoteSlideSelection, type SlideSelection } from "../collab/selection";
import type * as Y from "yjs";
import { useSlidesEditorState } from "./slide-editor-state";
import { useDeckHistory } from "./slide-editor-history";
import { slideCommands, slideOrderActions } from "./slide-editor-commands";
import { useMarpEditing } from "./slide-editor-marp";
import { SlideContextMenu, SlideThumbnails, useThumbnailDrag, type SlideDrag } from "./slide-editor-thumbnails";
import { slideDesign } from "./slide-editor-design";
import { slideElementActions, useSlideUpdates } from "./slide-editor-elements";
import { slideTextFormat } from "./slide-editor-text";
import { useSlideMobileSwipe } from "./slide-mobile-swipe";
import { useSlideEditorZoom } from "./slide-editor-zoom";
import { useElementDrag } from "./slide-editor-drag";
import { useSlideExports } from "./slide-editor-exports";
import { useShowControls, useShowPlayback } from "./slide-editor-show";
import { useSlidesAgentHost } from "./slide-editor-agent";
import { useSlideEditorActions, useSlideEditorKeys } from "./slide-editor-actions";
import { SlideFindPanel, useSlideFind } from "./slide-find-panel";
import { useSlideClipboardPaste } from "./slide-clipboard-paste";
import { editorCanvasHooks, SlideCanvasStage } from "./slide-editor-canvas";
import { SlidesToolbar } from "./slide-editor-toolbar";
import { SlideFormatTools, SlideTextToolbar } from "./slide-editor-format-tools";
import { SlideEditorPanels } from "./slide-editor-panels";
import { SlideShowOverlay } from "./slide-editor-presenter";
import { SlideDriveItemContext } from "./slide-media";
import { VideoDownloadDialog } from "./slide-video-gate";

export default function Slides({
  file,
  onChange,
  onActions,
  onError,
  readOnly = false,
  fileId,
  driveItemId,
  slideId,
  onSlideUrl,
  collabDoc = null,
  remoteSelections = [],
  onLocalSelection,
  onUndoConflict,
}: {
  file: SlideFile;
  onChange: (content: SlideFile["content"], op?: unknown) => void;
  onActions: (actions: EditorActions) => void;
  onError: (s: string) => void;
  /** Viewers can present, but not change slides or text. */
  readOnly?: boolean;
  /** The open file, so each slide can be a link. */
  fileId?: string;
  /** SuiteDrive item ID, so `slmedia://` blobs can be fetched and cached locally. */
  driveItemId?: string;
  /** The slide named in the address. A reload opens this slide. */
  slideId?: string;
  /** Keep the address on the slide that is showing. */
  onSlideUrl?: (slideId: string) => void;
  /** Shared room. Remote slides are applied without being written back. */
  collabDoc?: Y.Doc | null;
  /** Another person's slide. It does not change the slide on this screen. */
  remoteSelections?: RemoteSlideSelection[];
  onLocalSelection?: (selection: SlideSelection) => void;
  onUndoConflict?: (text: string) => void;
}) {
  const baseState = useSlidesEditorState({ file, slideId, onSlideUrl, onChange, readOnly });
  const history = useDeckHistory(baseState, {
    collabDoc,
    onLocalSelection,
    slideId,
    onChange,
    onError,
    onUndoConflict,
  });
  const state = { ...baseState, historyMarks: history.historyMarks };
  const {
    deck, activeSlideId, selectedElementId, editingId, focusedBox, tableCell, notice,
    contextMenu, setContextMenu, presenting, accessOpen, wordArtOpen, setWordArtOpen,
    handoutsOpen, setHandoutsOpen, svgEdit, setSvgEdit, setPanel, apiRef, deckRef, commitRef,
    anchorRef, readOnlyRef, imageInputRef, audioInputRef, videoInputRef,
  } = state;
  const { applySelection, commit, undo, redo, marpDraft } = history;
  const find = useSlideFind(state, history);

  // Active slide
  const activeSlide =
    deck.slides[activeSlideId] || deck.slides[deck.slideOrder[0]];
  const animationRoot = useRef<HTMLDivElement>(null);
  const [selectedAnimationKey, setSelectedAnimationKey] = useState<string | null>(null);
  const animationPreview = useAnimationPreview(animationRoot, activeSlide);
  const selectedElement =
    activeSlide?.elements.find((el) => el.id === selectedElementId) || null;
  /** The box being typed in. It shows its own words over MARP's drawing. */
  const liveId = editingId ?? focusedBox ?? tableCell?.id ?? null;
  const liveElement =
    (liveId &&
      (history.displaySlide(activeSlide)?.elements.find((el) => el.id === liveId) ??
        activeSlide?.elements.find((el) => el.id === liveId))) ||
    null;
  const textElement = history.displaySlide(activeSlide)?.elements.find(
    (el) => el.id === (selectedElement?.id ?? editingId),
  );
  const liveLines = liveElement?.marpLines || null;
  const liveText = liveElement?.type === "text" ? liveElement.content || null : null;
  const slideComments = useSlideComments({
    deck,
    activeSlideId: activeSlide?.id ?? activeSlideId,
    selectedElementId,
    presenting,
    commit,
    onActivate: (slideId, elementId) => {
      anchorRef.current = slideId;
      applySelection(slideId, [slideId], elementId);
    },
  });
  const {
    openComposer: openSlideComment,
    togglePanel: toggleSlideCommentPanel,
    openResolved: openSlideResolved,
  } = slideComments;

  const zoom = useSlideEditorZoom(state.stageRef, readOnly);
  useSlideMobileSwipe(state.stageRef, (direction) => {
    const order = state.deckRef.current.slideOrder;
    const index = order.indexOf(state.activeRef.current);
    const id = order[index + direction];
    if (id) applySelection(id, [id], null);
  }, readOnly, {
    enabled: zoom.scale === 1,
    overObjects: !!deck.marp,
    editingId: state.editingId,
    selectedId: state.selectedElementId,
  });

  const ordering = slideOrderActions(state, { commit, applySelection, onError });
  const { addSlide, duplicateCurrentSlide, deleteCurrentSlide, moveSlides } = ordering;

  // Drag thumbnails to reorder. `over` is the gap (0..n) the group would land in.
  const [slideDrag, setSlideDrag] = useState<SlideDrag | null>(null);
  const dragRef = useRef<typeof slideDrag>(null);
  const thumbnailsRef = useRef<HTMLDivElement>(null);
  const suppressThumbnailClick = useRef(false);

  /** The deck for tests to read, with embedded pictures named rather than copied. */
  const displayDeck = history.displayDeck;
  const storedDeck = history.materialize(displayDeck);
  const deckSnapshot = useMemo(
    () =>
      JSON.stringify(
        storedDeck.marpAssets ? { ...storedDeck, marpAssets: Object.keys(storedDeck.marpAssets) } : storedDeck,
      ),
    [storedDeck],
  );
  const marpInvalid = useMemo(
    () => (deck.marp && deck.marpSource !== undefined ? marpProblem(deck.marpSource) : null),
    [deck.marp, deck.marpSource],
  );
  const marpPending =
    !!deck.marp && deck.marpSource !== undefined && !marpInvalid && deck.marpFit !== MARP_FIT_REVISION;
  /** Draw boxes scaled to the canvas, as the fit placed them, also while the next fit runs. */
  const fittedView = !!deck.marpFit || (!!deck.marp && deck.marpSource !== undefined);
  const showBackdrop = !!deck.marp && deck.marpSource !== undefined && !marpInvalid && !deck.marpSourceDirty;
  /**
   * One drawing serves the editor's backdrop, the thumbnails, and the slideshow.
   * It holds still while a box on the slide is being typed in.
   */
  const marpPages = useMarpPages(deck, { paused: !!(liveLines || (liveId && liveElement?.type === "text")), mediaId: driveItemId });
  const [marpSplit, setMarpSplit] = useMarpSplit();
  /** The slides on either side of the show stay loaded, so MARP's drawing is ready on arrival. */
  const marpShow = !!deck.marp && !!marpPages;

  const { revealMarkdown, followMarkdownCaret, onMarpChange } = useMarpEditing(state, {
    ...history,
    marpInvalid,
  });
  useThumbnailDrag(state, { dragRef, setSlideDrag, thumbnailsRef, suppressThumbnailClick });

  const design = slideDesign(state, { activeSlide, commit });
  const { applyLayoutToSlide, shownSlide } = design;
  apiRef.current = {
    addSlide,
    applyLayout: applyLayoutToSlide,
    openTheme: () => setPanel("theme"),
    openTransition: () => setPanel("transition"),
  };

  const { updateSlide, updateElement } = useSlideUpdates(state, history.publishLive, history.editText);
  const objects = slideElementActions(state, { commit, updateElement, onError });
  const { selectElement, addTextBox, addShape, addWordArt, deleteSelectedElement } = objects;
  const textFormat = slideTextFormat(state, { updateElement, textDeck: history.textDeck });
  const { toggleBold, toggleItalic, toggleUnderline, alignText } = textFormat;
  const {
    copySelection,
    cutSelection,
    pasteClipboard,
    runCommand,
    applyAnimation,
    applyFadeToSelection,
    fadeReason,
  } = slideCommands(state, { ...history, ...ordering, ...objects, ...textFormat });

  const [equationTarget, setEquationTarget] = useState<string | null>(null);
  const latestApi = {
    openFind: find.openFind,
    findAvailability: find.findAvailability,
    undo,
    redo,
    cut: cutSelection,
    copy: copySelection,
    paste: pasteClipboard,
    insertTextBox: addTextBox,
    insertEquation: () => setEquationTarget(""),
    insertImage: () => imageInputRef.current?.click(),
    insertAudio: () => audioInputRef.current?.click(),
    insertVideo: () => videoInputRef.current?.click(),
    insertShape: addShape,
    insertWordArt: () => setWordArtOpen(true),
    newSlide: () => addSlide(),
    duplicate: duplicateCurrentSlide,
    deleteSlides: deleteCurrentSlide,
    move: moveSlides,
    toggleBold,
    toggleItalic,
    toggleUnderline,
    align: alignText,
    fadeOnClick: applyFadeToSelection,
    fadeOnClickReason: () => fadeReason(),
    animate: applyAnimation,
    animationReason: fadeReason,
    run: runCommand,
  };
  const api = useRef(latestApi);
  api.current = latestApi;

  const { onElementMouseDown, onElementPointerDown, onElementPointerUp } = useElementDrag(state, {
    activeSlide,
    updateElement,
    publishLive: history.publishLive,
  });
  const deckExports = useSlideExports(state, { file, marpDraft, driveItemId });
  const { printing, printSlides } = deckExports;
  const showControls = useShowControls(state, { file, marpDraft, marpPages, driveItemId, onError, applySelection });
  const { beginShow, endShow, videoGate } = showControls;
  useSlidesAgentHost(state, { file, commit, applySelection, beginShow, endShow, ...deckExports });

  const currentSlideIndex = Math.max(0, deck.slideOrder.indexOf(activeSlideId));
  useSlideEditorActions(state, {
    ...history,
    ...ordering,
    ...deckExports,
    beginShow,
    onActions,
    onChange,
    api,
    openSlideComment,
    toggleSlideCommentPanel,
    openSlideResolved,
  });
  const holdPaste = useSlideClipboardPaste(state, {
    insertImageFile: objects.insertImageFile,
    pasteClipboard,
    marpDraft,
    onMarpChange,
    onError,
  });
  useSlideEditorKeys(state, { api, beginShow, holdPaste });
  const playback = useShowPlayback(state, { ...showControls, activeSlide, marpPages });

  const equationElement = activeSlide?.elements.find((element) => element.id === equationTarget);
  const equationChoices = equationElement ? slideEquations(equationElement) : [];
  const editEquation = (element: (typeof activeSlide.elements)[number]) => {
    if (readOnly || !hasSlideEquation(element)) return false;
    setEquationTarget(element.id);
    return true;
  };

  const canvasHooks = editorCanvasHooks(state, {
    file,
    readOnly,
    liveId,
    onError,
    onElementMouseDown,
    onElementPointerDown,
    onElementPointerUp,
    updateElement,
    rememberCaret: textFormat.rememberCaret,
    selectElement,
    revealMarkdown,
    editEquation,
    findMatch: find.match?.field.slideId === activeSlideId ? find.match : undefined,
  });

  return (
    <SlideDriveItemContext.Provider value={driveItemId}>
    {videoGate ? <VideoDownloadDialog gate={videoGate} /> : null}
    <div
      ref={animationRoot}
      className="slides-editor"
      data-deck-snapshot={deckSnapshot}
    >
      {equationTarget !== null && !readOnly && (
        <SlideEquationDialog key={equationTarget} equations={equationChoices}
          onClose={() => setEquationTarget(null)}
          onSave={(source, index) => {
            const choice = equationChoices[index];
            if (equationElement && choice && source !== choice.source.trim()) {
              if (equationElement.math) {
                updateElement(equationElement.id, { content: source });
              } else {
                const runs = [...(equationElement.runs ?? [])];
                runs.splice(choice.index, choice.count, equationRun(source, runs[choice.index]));
                updateElement(equationElement.id, { runs, content: runs.map((run) => run.text).join("") });
              }
            } else if (!equationTarget) {
              objects.insertOnActive([{
                id: crypto.randomUUID(), type: "text", x: deck.width / 4, y: deck.height / 3,
                width: deck.width / 2, height: deck.height / 4, align: "center",
                fontSize: 24, content: source, math: true,
              }]);
            }
            setEquationTarget(null);
          }}
        />
      )}
      <SlidePrintDeck active={printing} deck={deck} />
      {notice && !presenting ? (
        <div className="slides-notice" role="status">
          <span>{deletedSlidesMessage(notice.count)}</span>
          <span aria-hidden="true">·</span>
          <button type="button" onClick={undo}>
            Undo
          </button>
        </div>
      ) : null}
      {contextMenu ? (
        <SlideContextMenu
          contextMenu={contextMenu}
          setContextMenu={setContextMenu}
          duplicateCurrentSlide={duplicateCurrentSlide}
          deleteCurrentSlide={deleteCurrentSlide}
          moveSlides={moveSlides}
          slideHidden={ordering.slideHidden}
          toggleSlideHidden={ordering.toggleSlideHidden}
        />
      ) : null}
      {/* Slides Toolbar */}
      <SlidesToolbar
        state={state}
        readOnly={readOnly}
        zoom={zoom.scale}
        setZoom={zoom.setScale}
        activeSlide={activeSlide}
        currentSlideIndex={currentSlideIndex}
        undo={undo}
        redo={redo}
        addSlide={addSlide}
        {...objects}
        insertEquation={() => setEquationTarget("")}
        editEquation={selectedElement && hasSlideEquation(selectedElement)
          ? () => editEquation(selectedElement) : undefined}
        printSlides={printSlides}
        beginShow={beginShow}
        startCast={showControls.startCast}
        castReason={showControls.castReason}
        castError={showControls.castError}
        formatTools={
          <SlideFormatTools
            state={state}
            activeSlide={activeSlide}
            selectedElement={selectedElement}
            commit={commit}
            updateElement={updateElement}
            deleteSelectedElement={deleteSelectedElement}
            {...textFormat}
            {...design}
          />
        }
      />

      {find.panel ? <SlideFindPanel {...find.panel} /> : null}

      {state.panel === "animation" && activeSlide && <SlideAnimationRibbon deck={deck} slide={activeSlide}
        selectedElementId={selectedElementId} selectedKey={selectedAnimationKey} readOnly={readOnly}
        onChange={commit} onApplyEffect={applyAnimation} onPreview={animationPreview.play} playing={animationPreview.playing}
        onStop={animationPreview.stop} onClose={() => { animationPreview.stop(); setPanel(null); }} />}

      {textElement?.type === "text" ? (
        <SlideTextToolbar
          state={state}
          selectedElement={textElement}
          readOnly={readOnly}
          updateElement={updateElement}
          {...textFormat}
        />
      ) : (
        <div
          className="slides-toolbar slide-text-toolbar slide-text-toolbar-placeholder"
          aria-hidden="true"
        />
      )}

      {selectedElement?.themeOverride && deck.theme && !deck.marp ? (
        <div className="theme-override-bar" role="status">
          <span>Overrides theme</span>
          <button
            type="button"
            onClick={() =>
              updateElement(
                selectedElement.id,
                resetToTheme(selectedElement, deck.theme!),
              )
            }
          >
            Reset to theme
          </button>
        </div>
      ) : null}

      {/* Main Slides Editor Body */}
      {accessOpen ? (
        <SlideAccessPanel
          elements={activeSlide?.elements ?? []}
          order={activeSlide?.readingOrder}
          title={activeSlide?.title ?? ""}
          background={activeSlide?.background?.color ?? "#ffffff"}
          textColor={titleTextColor(activeSlide?.elements ?? [], activeSlide?.title ?? "")}
          texts={Object.fromEntries(
            (activeSlide?.elements ?? [])
              .filter((element) => element.type === "text")
              .map((element) => [element.id, element.content ?? ""]),
          )}
          tables={Object.fromEntries(
            (activeSlide?.elements ?? [])
              .filter((element) => element.type === "table")
              .map((element) => [element.id, element.rows ?? []]),
          )}
          onMove={(order) => updateSlide({ readingOrder: order })}
          onEdit={(nextPieces, nextTexts) => {
            for (const write of slideAccessWrites(activeSlide?.elements ?? [], nextPieces, nextTexts)) {
              const id = write.id;
              if ("alt" in write) {
                updateElement(id, { alt: write.alt }, { coalesce: `access-${id}` });
              } else if ("decorative" in write) {
                updateElement(id, { decorative: write.decorative }, { coalesce: `access-${id}` });
              } else if ("content" in write) {
                updateElement(id, { content: write.content }, { coalesce: `access-${id}` });
              } else {
                updateElement(id, { rows: write.rows }, { coalesce: `access-${id}` });
              }
            }
          }}
        />
      ) : null}
      {remoteSelections.length ? (
        <p className="slides-remote-selections">
          {remoteSelections
            .map((selection) =>
              slideSelectionLabel(selection, deck.slides[selection.slideId]?.title),
            )
            .join(", ")}
        </p>
      ) : null}
      <div className="slides-main">
        {/* Left Thumbnails Panel */}
        <SlideThumbnails
          state={state}
          readOnly={readOnly}
          fileId={fileId}
          marpPages={marpPages}
          slideDrag={slideDrag}
          setSlideDrag={setSlideDrag}
          dragRef={dragRef}
          thumbnailsRef={thumbnailsRef}
          suppressThumbnailClick={suppressThumbnailClick}
          applySelection={applySelection}
          {...ordering}
        />

        {/* Center Slide Canvas */}
        <SlideCanvasStage
          state={state}
          readOnly={readOnly}
          zoom={zoom.scale}
          slideComments={slideComments}
          activeSlide={activeSlide}
          shownSlide={history.displaySlide(shownSlide)}
          currentSlideIndex={currentSlideIndex}
          canvasHooks={canvasHooks}
          marpPages={marpPages}
          marpSplit={marpSplit}
          setMarpSplit={setMarpSplit}
          marpInvalid={marpInvalid}
          marpPending={marpPending}
          fittedView={fittedView}
          showBackdrop={showBackdrop}
          liveLines={liveLines}
          liveText={liveText}
          marpDraft={marpDraft}
          markdownSource={displayDeck.marpSource}
          typingOnCanvas={history.typingOnCanvas}
          relayoutMarp={history.relayoutMarp}
          selectElement={selectElement}
          updateSlide={updateSlide}
          onMarpChange={onMarpChange}
          followMarkdownCaret={followMarkdownCaret}
          insertImageFile={objects.insertImageFile}
        />
        <SlideEditorPanels
          animationKey={selectedAnimationKey}
          onAnimationSelect={setSelectedAnimationKey}
          onAnimationPreview={animationPreview.play}
          state={state}
          file={file}
          activeSlide={activeSlide}
          applyDeck={history.applyDeck}
          applySelection={applySelection}
          commit={commit}
          updateElement={updateElement}
          selectElement={selectElement}
          {...design}
        />
      </div>

      {/* Presentation Fullscreen Mode Modal */}
      {presenting ? (
        <SlideShowOverlay
          state={state}
          file={file}
          marpShow={marpShow}
          marpPages={marpPages}
          controls={showControls}
          playback={playback}
        />
      ) : null}
      {wordArtOpen ? (
        <WordArtDialog
          onCancel={() => setWordArtOpen(false)}
          onInsert={(text, style) => {
            addWordArt(text, style);
            setWordArtOpen(false);
          }}
        />
      ) : null}
      {handoutsOpen ? (
        <SlideHandouts deck={deck} onClose={() => setHandoutsOpen(false)} />
      ) : null}
      {svgEdit ? (
        <Suspense fallback={null}>
          <EmbeddedDrawing
            svg={svgEdit.svg}
            name={svgEdit.asset ?? undefined}
            parentTitle={file.title}
            readOnly={readOnly}
            onClose={(svg) => {
              setSvgEdit(null);
              if (svg === null || readOnlyRef.current) return;
              const applied = applySlidePictureEdit(deckRef.current, svgEdit, svg);
              if ("error" in applied) onError(applied.error);
              else commitRef.current(applied.deck);
            }}
          />
        </Suspense>
      ) : null}
    </div>
    </SlideDriveItemContext.Provider>
  );
}
