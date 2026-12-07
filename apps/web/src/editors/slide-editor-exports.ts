import { useCallback, useRef, type RefObject } from "react";
import { filename, serializeFile, type SlideFile } from "@suiteleaf/core";
import { exportBinary, exportText, printDocument } from "../storage";
import { mediaBlobStore } from "../media-blob-store";
import { useSlidePrint } from "./slide-print";
import { slidePlainText } from "./slide-plain-text";
import { deckToHtml } from "./slide-html";
import { deckToMarp } from "./slide-marp";
import type { MarpDraft } from "./slide-marp-textarea";
import type { SlidesEditorState } from "./slide-editor-state";

/** Printing, and saving the deck as text, HTML, markdown, PowerPoint, or pictures. */
export function useSlideExports(
  state: SlidesEditorState,
  { file, marpDraft, driveItemId }: { file: SlideFile; marpDraft: RefObject<MarpDraft | null>; driveItemId?: string },
) {
  const { deckRef } = state;

  // Export handlers
  const { printing, print: printDeck } = useSlidePrint(file.title, printDocument);
  const printSlides = useCallback(async () => {
    marpDraft.current?.flush();
    await mediaBlobStore.materialize(deckRef.current, driveItemId);
    return printDeck();
  }, [deckRef, driveItemId, marpDraft, printDeck]);

  const exportTxt = async () => {
    const current = deckRef.current;
    await exportText(filename(file.title, "txt"), slidePlainText(file.title, current.slideOrder, current.slides));
  };

  const exportHtml = async () => {
    const current = await mediaBlobStore.materialize(deckRef.current, driveItemId);
    await exportText(filename(file.title, "html"), deckToHtml(current, file.title));
  };

  const exportMarp = async () => {
    const current = await mediaBlobStore.materialize(deckRef.current, driveItemId);
    await exportText(
      filename(file.title, "md"),
      current.marp && current.marpSource !== undefined ? current.marpSource : deckToMarp(current),
    );
  };

  const exportPptx = async () => {
    const { exportPptx: writePptx } = await import("@suiteleaf/core/pptx-export");
    const content = await mediaBlobStore.materialize(deckRef.current, driveItemId);
    await exportBinary(
      filename(file.title, "pptx"),
      await writePptx({ ...file, title: file.title, content }),
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    );
  };

  const exportPng = async () => {
    const save = window.suiteleaf?.exportSlidesPng;
    if (!save)
      throw new Error("PNG export is available in the SuiteLeaf desktop app.");
    const content = await mediaBlobStore.materialize(deckRef.current, driveItemId);
    await save(serializeFile({ ...file, title: file.title, content }));
  };

  const exportTxtRef = useRef(exportTxt);
  exportTxtRef.current = exportTxt;
  const exportHtmlRef = useRef(exportHtml);
  exportHtmlRef.current = exportHtml;
  const exportMarpRef = useRef(exportMarp);
  exportMarpRef.current = exportMarp;
  const exportPptxRef = useRef(exportPptx);
  exportPptxRef.current = exportPptx;
  const exportPngRef = useRef(exportPng);
  exportPngRef.current = exportPng;

  return {
    printing,
    printSlides,
    exportTxtRef,
    exportHtmlRef,
    exportMarpRef,
    exportPptxRef,
    exportPngRef,
  };
}

export type SlideExports = ReturnType<typeof useSlideExports>;
