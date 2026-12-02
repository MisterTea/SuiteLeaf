// @vitest-environment jsdom
import { sourceValue, sourceSelection, selectSourceRange } from "../../apps/web/src/editors/slide-source-control";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import * as Y from "yjs";
import { describe, expect, it, vi } from "vitest";
import type { Presentation } from "../../packages/core/src";
import { connectDocs } from "../../packages/core/src/collab";
import { exportText } from "../../apps/web/src/storage";
import { buildMarpFile } from "../../apps/web/src/editors/slide-marp-import";
import { fitMarpDeck, MARP_FIT_REVISION } from "../../apps/web/src/editors/slide-marp-fit";
import { slideTextEditor } from "../../apps/web/src/editors/slide-tiptap-selection";
import { mirrorSlides } from "../../apps/web/src/collab/slide-room";
import { noteSlideEdit } from "../../apps/web/src/collab/slide-undo";
import { box, openSlides, setupSlidesDom, words, type OpenOptions, mockImageDimensions } from "./slide-editor-harness";

vi.mock("../../apps/web/src/editors/themes/beam_ut.css?raw", () => ({ default: "/* @theme beam_ut */" }));
vi.mock("../../apps/web/src/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/web/src/storage")>()),
  exportText: vi.fn(async () => undefined),
}));
vi.mock("../../apps/web/src/editors/slide-marp-fit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../apps/web/src/editors/slide-marp-fit")>()),
  fitMarpDeck: vi.fn(async (deck: Presentation) => (await import("../marp-fixtures")).fakeFit(deck)),
}));

setupSlidesDom();

const SOURCE = `---
marp: true
---

# Launch plan

Ship the beta in May.

Then tell everyone.

<div class="note">Raw HTML</div>

---

# Risks

- Hiring
`;

function openMarp(markdown = SOURCE, options: OpenOptions & { change?: (deck: Presentation) => void } = {}) {
  const built = buildMarpFile("Plan", markdown).content;
  return openSlides({
    ...options,
    slides: {},
    edit: (deck) => {
      for (const key of Object.keys(deck)) delete (deck as Record<string, unknown>)[key];
      Object.assign(deck, structuredClone(built));
      options.change?.(deck);
    },
  });
}

const markdown = () => screen.getByLabelText("Presentation markdown") as HTMLTextAreaElement;
const fitted = (editor: ReturnType<typeof openSlides>) =>
  waitFor(() => expect(editor.deck().marpFit).toBe(MARP_FIT_REVISION), { timeout: 5000 });

const touch = (target: Element, type: string, x: number, y: number) => fireEvent(target,
  new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1,
    pointerType: "touch", isPrimary: true, clientX: x, clientY: y }));

async function onPhone(run: () => Promise<void>) {
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  try { await run(); }
  finally { Object.defineProperty(window, "innerWidth", { configurable: true, value: width }); }
}

describe("a MARP deck in the editor", () => {
  it("writes replacements back to the Markdown source across slides", async () => {
    const editor = openMarp("# Draft plan\n\n---\n\nShip the draft.");
    await fitted(editor);
    act(() => editor.slide().openFind("replace"));
    const panel = within(screen.getByRole("search", { name: "Find and replace" }));
    fireEvent.change(panel.getByRole("textbox", { name: "Find" }), { target: { value: "draft" } });
    fireEvent.change(panel.getByRole("textbox", { name: "Replace with" }), { target: { value: "final" } });
    fireEvent.click(panel.getByRole("button", { name: "Replace all" }));
    expect(editor.deck().marpSource).toContain("# final plan");
    expect(editor.deck().marpSource).toContain("Ship the final.");
    expect(editor.onError).not.toHaveBeenCalled();
  });

  it.each([false, true])("swipes over MARP content without reordering or saving it (readOnly=%s)", async (readOnly) => onPhone(async () => {
    const editor = openMarp(SOURCE, { readOnly });
    await fitted(editor);
    const before = editor.deck();
    editor.onChange.mockClear();
    const body = editor.elements().find((el) => el.content?.includes("Ship"))!;
    const target = box(body.id).querySelector(".element-editor, textarea") ?? box(body.id);
    touch(target, "pointerdown", 250, 150);
    touch(target, "pointermove", 160, 155);
    touch(target, "pointerup", 100, 155);
    expect(editor.active()).toBe(editor.order()[1]);
    const title = editor.elements(editor.order()[1]).find((el) => el.type === "text")!;
    touch(box(title.id), "pointerdown", 100, 150);
    touch(box(title.id), "pointermove", 200, 150);
    touch(box(title.id), "pointerup", 250, 150);
    expect(editor.active()).toBe(editor.order()[0]);
    const html = editor.elements().find((el) => el.marpHtml)!;
    touch(box(html.id), "pointerdown", 250, 150);
    touch(box(html.id), "pointermove", 160, 150);
    touch(box(html.id), "pointerup", 100, 150);
    expect(editor.active()).toBe(editor.order()[1]);
    expect(editor.deck()).toEqual(before);
    expect(editor.onChange).not.toHaveBeenCalled();
  }));

  it("keeps vertical MARP touch reordering separate from horizontal navigation", async () => onPhone(async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 960, height: 540,
    } as DOMRect);
    const editor = openMarp();
    await fitted(editor);
    const body = editor.elements().find((el) => el.content?.includes("Ship"))!;
    const first = editor.active();
    touch(box(body.id), "pointerdown", 100, body.y);
    touch(box(body.id), "pointerup", 100, body.y);
    editor.onChange.mockClear();
    touch(box(body.id), "pointerdown", 100, body.y);
    touch(box(body.id), "pointermove", 100, body.y + 20);
    // A gesture that started vertically stays a reorder even if it drifts sideways.
    touch(box(body.id), "pointermove", 300, 530);
    expect(editor.onChange).not.toHaveBeenCalled();
    touch(box(body.id), "pointerup", 300, 530);
    expect(editor.active()).toBe(first);
    expect(editor.onChange).toHaveBeenCalledTimes(1);
    const source = editor.deck().marpSource!;
    expect(source.indexOf("Then tell everyone.")).toBeLessThan(source.indexOf("Ship the beta"));
  }));

  it("leaves active MARP text editing and the markdown pane alone", async () => onPhone(async () => {
    const editor = openMarp();
    await fitted(editor);
    const body = editor.elements().find((el) => el.content?.includes("Ship"))!;
    for (let tap = 0; tap < 2; tap++) {
      touch(box(body.id), "pointerdown", 100, 150);
      touch(box(body.id), "pointerup", 100, 150);
    }
    const text = box(body.id).querySelector('[contenteditable="true"]')!;
    expect(text).not.toBeNull();
    touch(text, "pointerdown", 250, 150);
    touch(text, "pointermove", 160, 150);
    touch(text, "pointerup", 100, 150);
    expect(editor.active()).toBe(editor.order()[0]);
    fireEvent.click(screen.getByRole("button", { name: "Show markdown", exact: true }));
    touch(markdown(), "pointerdown", 250, 150);
    touch(markdown(), "pointermove", 160, 150);
    touch(markdown(), "pointerup", 100, 150);
    expect(editor.active()).toBe(editor.order()[0]);
  }));

  it("only commits MARP textbox edits after finishing editing by tapping away", () => onPhone(async () => {
    const editor = openMarp();
    await fitted(editor);
    const body = editor.elements().find((el) => el.content?.includes("Ship"))!;
    fireEvent.doubleClick(box(body.id));
    await waitFor(() => expect(box(body.id)?.querySelector(".ProseMirror")).toBeTruthy());
    const text = box(body.id).querySelector<HTMLElement>(".ProseMirror")!;
    expect(text).not.toBeNull();

    editor.onChange.mockClear();

    // Typing in the textbox
    act(() => {
      const live = slideTextEditor(text)!;
      live.commands.focus("end");
      live.commands.insertContent(" Really");
    });

    // Transient blur with no relatedTarget (e.g. mobile virtual keyboard key tap)
    fireEvent.blur(text);

    // Should NOT save on keystroke or transient blur
    expect(editor.onChange).not.toHaveBeenCalled();

    // Typing more
    act(() => {
      const live = slideTextEditor(text)!;
      live.commands.focus("end");
      live.commands.insertContent(" now");
    });
    expect(editor.onChange).not.toHaveBeenCalled();

    // Tap away onto canvas background
    const canvas = editor.container.querySelector(".slide-stage-viewport")!;
    touch(canvas, "pointerdown", 10, 10);
    touch(canvas, "pointerup", 10, 10);
    fireEvent.click(canvas);

    // Now it saves once with the final text
    expect(editor.onChange).toHaveBeenCalledTimes(1);
    const updated = editor.deck().marpSource!;
    expect(updated).toContain("Ship the beta in May. Really now");
  }));

  it("adds a three-column slide from the New slide menu", async () => {
    const editor = openMarp();
    await fitted(editor);
    fireEvent.click(screen.getByRole("button", { name: "+ New slide", exact: true }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Three columns", exact: true }));
    await waitFor(() => expect(editor.deck().slideOrder).toHaveLength(3));
    const deck = editor.deck();
    expect(deck.slides[deck.slideOrder[1]].layout).toBe("three-column");
    expect(deck.marpSource).toContain('<div class="three-columns">');
  });

  it("switches mobile views and commits pending markdown before returning to the slide", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    try {
      const editor = openMarp();
      await fitted(editor);
      expect(screen.queryByLabelText("Presentation markdown")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Show markdown", exact: true }));
      expect(sourceValue(markdown())).toBe(SOURCE);
      fireEvent.change(markdown(), { target: { value: SOURCE.replace("Ship the beta", "Ship the gamma") } });
      fireEvent.click(screen.getByRole("button", { name: "Show slide editor", exact: true }));
      expect(screen.queryByLabelText("Presentation markdown")).toBeNull();
      await waitFor(() => expect(editor.deck().marpSource).toContain("Ship the gamma"));
      fireEvent.click(screen.getByRole("button", { name: "Show markdown", exact: true }));
      expect(sourceValue(markdown())).toContain("Ship the gamma");
      editor.unmount();
      openMarp(SOURCE, { readOnly: true });
      fireEvent.click(screen.getByRole("button", { name: "Show markdown", exact: true }));
      expect(markdown().readOnly).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Show slide editor", exact: true }));
      expect(screen.queryByLabelText("Presentation markdown")).toBeNull();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    }
  });
  it("exports the markdown that was typed but not yet followed by the slides", async () => {
    const editor = openMarp();
    fireEvent.change(markdown(), { target: { value: SOURCE.replace("Ship the beta", "Ship the gamma") } });
    await act(() => editor.actions().export("txt"));
    expect(vi.mocked(exportText).mock.lastCall?.[1]).toContain("Ship the gamma");
    fireEvent.change(markdown(), { target: { value: SOURCE.replace("Ship the beta", "Ship the delta") } });
    await act(() => editor.actions().export("html"));
    expect(vi.mocked(exportText).mock.lastCall?.[1]).toContain("Ship the delta");
  });

  it("writes markdown for a MARP deck saved before its markdown was kept", async () => {
    const editor = openMarp(SOURCE, { change: (deck) => delete deck.marpSource });
    expect(sourceValue(markdown())).toContain("# Launch plan");
    expect(editor.onChange).toHaveBeenCalledWith(expect.objectContaining({ marpSource: expect.stringContaining("# Risks") }), expect.anything());
    const viewer = openMarp(SOURCE, { readOnly: true, change: (deck) => delete deck.marpSource });
    await fitted(viewer);
    expect(viewer.deck().marpSource).toContain("# Launch plan");
    expect(viewer.onChange).not.toHaveBeenCalled();
  });

  it("still settles the layout when measuring the slides fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fitMarpDeck).mockRejectedValueOnce(new Error("No frame to measure in"));
    const editor = openMarp();
    await fitted(editor);
    expect(error).toHaveBeenCalledWith("No frame to measure in");
  });

  it("selects the lines of an HTML block in the markdown on a double-click", async () => {
    const editor = openMarp();
    await fitted(editor);
    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    expect(screen.queryByLabelText("Presentation markdown")).toBeNull();
    const html = editor.elements().find((el) => el.marpHtml)!;
    fireEvent.doubleClick(box(html.id));
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    const area = markdown();
    expect(document.activeElement).toBe(area);
    expect(sourceValue(area).slice(sourceSelection(area).start, sourceSelection(area).end)).toBe('<div class="note">Raw HTML</div>');
  });

  it("shows where a chosen slide is written in the markdown", async () => {
    const editor = openMarp();
    await fitted(editor);
    fireEvent.click(document.querySelector(`.thumbnail-row[data-slide-id="${editor.order()[1]}"]`)!);
    const area = markdown();
    expect(sourceValue(area).slice(sourceSelection(area).start, sourceSelection(area).start + 12)).toBe("---\n\n# Risks");
  });

  it("moves a laid-out box to a new place in the reading order by dragging it, but not the title", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const full = this.matches(".slide-canvas, .slide-stage-viewport");
      return { left: 0, top: 0, width: full ? 960 : 0, height: full ? 540 : 0, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
    });
    const editor = openMarp();
    const body = () => editor.elements().filter((el) => el.type === "text" && el.placeholder !== "Click to add title");
    await fitted(editor);
    const moved = body().find((el) => el.content?.includes("Ship"))!;
    editor.onChange.mockClear();
    fireEvent.mouseDown(box(moved.id), { clientX: 100, clientY: moved.y });
    fireEvent.mouseMove(window, { clientX: 100, clientY: moved.y + 3 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 530 });
    expect(editor.onChange).not.toHaveBeenCalled();
    fireEvent.mouseUp(window);
    expect(editor.onChange).toHaveBeenCalledTimes(1);
    expect(sourceValue(markdown()).indexOf("Then tell everyone.")).toBeLessThan(sourceValue(markdown()).indexOf("Ship the beta"));

    const title = editor.elements().find((el) => el.placeholder === "Click to add title")!;
    const before = sourceValue(markdown());
    fireEvent.mouseDown(box(title.id), { clientX: 0, clientY: 0 });
    fireEvent.mouseMove(window, { clientX: 0, clientY: 300 });
    fireEvent.mouseUp(window);
    expect(sourceValue(markdown())).toBe(before);
  });

  it("adds pictures and text to the markdown's flow, and refuses sound, which markdown cannot hold", async () => {
    const editor = openMarp();
    act(() => editor.slide().insertTextBox());
    expect(editor.elements().at(-1)).toMatchObject({ placeholder: "Click to add text", fontSize: 20 });
    mockImageDimensions(600, 300);
    const image = document.querySelector<HTMLInputElement>('input[type="file"][accept^="image"]')!;
    fireEvent.change(image, { target: { files: [new File(["png"], "chart.png", { type: "image/png" })] } });
    await waitFor(() => expect(editor.elements().some((el) => el.type === "image")).toBe(true));
    expect(editor.elements().find((el) => el.type === "image")!.y).toBeLessThan(10000);

    await fitted(editor);
    const placed = editor.elements().map(({ id, x, y }) => ({ id, x, y }));
    const audio = document.querySelector<HTMLInputElement>('input[type="file"][accept^="audio"]')!;
    fireEvent.change(audio, { target: { files: [new File(["ID3"], "chime.mp3", { type: "audio/mpeg" })] } });
    await waitFor(() =>
      expect(editor.onError).toHaveBeenCalledWith(
        "Markdown cannot describe that change, so it was not made. Make it in the markdown instead.",
      ),
    );
    expect(editor.elements().some((el) => el.type === "audio")).toBe(false);
    const after = editor.elements();
    for (const { id, x, y } of placed) expect(after.find((el) => el.id === id)).toMatchObject({ x, y });
    act(() => editor.slide().insertTextBox());
    expect(editor.elements().at(-1)?.placeholder).toBeUndefined();
  });

  it("pastes a clipboard picture into the markdown at the caret", async () => {
    const editor = openMarp();
    await fitted(editor);
    const area = markdown();
    const before = sourceValue(area);
    const at = before.indexOf("Ship the beta");
    selectSourceRange(area, at, at);
    const file = new File(["png"], "chart.png", { type: "image/png" });
    const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(event, "clipboardData", {
      value: {
        files: [file],
        items: [{ kind: "file", type: file.type, getAsFile: () => file }],
        types: ["Files"],
        getData: () => "",
      },
    });
    area.dispatchEvent(event);
    await waitFor(() => expect(editor.deck().marpSource).toContain("![chart](media/chart.png)"));
    expect(editor.deck().marpAssets).toContain("media/chart.png");
    await fitted(editor);
    expect(editor.elements().some((el) => el.type === "image" && el.src === "media/chart.png")).toBe(true);
  });

  it("keeps the slide pane and the markdown at the width the border is dragged to", () => {
    openMarp();
    const handle = screen.getByRole("separator", { name: "Resize the slide and markdown panes" });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const pane = this.matches(".marp-pane");
      return { left: pane ? 600 : 0, right: pane ? 1000 : 600, width: pane ? 400 : 600, top: 0, bottom: 0, height: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
    });
    fireEvent.pointerDown(handle, { button: 2 });
    expect(handle.className).not.toContain("dragging");
    fireEvent.pointerMove(handle, { clientX: 300 });
    fireEvent.pointerDown(handle, { button: 0, clientX: 500 });
    expect(handle.className).toContain("dragging");
    expect(handle.parentElement!.className).toContain("marp-resizing");
    fireEvent.pointerMove(handle, { clientX: 700 });
    expect(handle.getAttribute("aria-valuenow")).toBe("70");
    fireEvent.pointerUp(handle);
    expect(localStorage.getItem("suiteleaf.marpSplit")).toBe("0.7");
    expect(handle.parentElement!.className).not.toContain("marp-resizing");
    fireEvent.pointerUp(handle);
    fireEvent.pointerDown(handle, { button: 0 });
    fireEvent.pointerCancel(handle);
    fireEvent.doubleClick(handle);
    expect(handle.getAttribute("aria-valuenow")).toBe("50");
    fireEvent.keyDown(handle, { key: "End" });
    expect(handle.getAttribute("aria-valuenow")).toBe("72");
    fireEvent.keyDown(handle, { key: "ArrowLeft", shiftKey: true });
    expect(handle.getAttribute("aria-valuenow")).toBe("62");
    fireEvent.keyDown(handle, { key: "Tab" });
    expect(handle.getAttribute("aria-valuenow")).toBe("62");
  });

  it("moves the markdown caret a screen at a time with Page Down and Page Up", () => {
    openMarp(`---\nmarp: true\n---\n\n${Array.from({ length: 40 }, (_, i) => `Line ${i}`).join("\n\n")}\n`);
    const area = markdown();
    vi.spyOn(area, "clientHeight", "get").mockReturnValue(100);
    area.focus();
    selectSourceRange(area, 0, 0);
    fireEvent.keyDown(area, { key: "PageDown" });
    const down = sourceSelection(area).start;
    expect(down).toBeGreaterThan(0);
    expect(sourceSelection(area).end).toBe(down);
    fireEvent.keyDown(area, { key: "PageDown", shiftKey: true });
    expect(sourceSelection(area).start).toBe(down);
    expect(sourceSelection(area).end).toBeGreaterThan(down);
    fireEvent.keyDown(area, { key: "PageUp" });
    fireEvent.keyDown(area, { key: "PageUp" });
    fireEvent.keyDown(area, { key: "PageUp" });
    expect(sourceSelection(area).start).toBe(0);
    selectSourceRange(area, sourceValue(area).length - 2, sourceValue(area).length - 2);
    for (let i = 0; i < 30; i++) fireEvent.keyDown(area, { key: "PageDown" });
    expect(sourceSelection(area).start).toBe(sourceValue(area).length);
    selectSourceRange(area, 10, 20, "backward");
    fireEvent.keyDown(area, { key: "PageUp", shiftKey: true });
    expect([sourceSelection(area).start, sourceSelection(area).end]).toEqual([3, 20]);
    fireEvent.keyDown(area, { key: "PageDown", metaKey: true });
    expect([sourceSelection(area).start, sourceSelection(area).end]).toEqual([3, 20]);
  });
});

describe("a shared room", () => {
  it("shows other people's slide edits and undoes only this person's own", async () => {
    const local = new Y.Doc();
    const remote = new Y.Doc();
    connectDocs(local, remote);
    const onUndoConflict = vi.fn();
    const editor = openSlides({ props: { collabDoc: local, onUndoConflict } });
    act(() => {
      mirrorSlides(remote, { slideOrder: ["a", "b", "c"], slides: { b: { id: "b", elements: [words("b-words", "From Ada")] } } }, { edited: ["b"] });
    });
    expect(editor.elements("b")[0].content).toBe("From Ada");
    act(() => {
      remote.getMap<string>("slideOrder").set("order", JSON.stringify(["c", "a", "b"]));
    });

    const snap = () => ({
      elements: new Map(local.getMap<string>("slideElements").entries()),
      slides: new Map(local.getMap<string>("slides").entries()),
    });
    const before = snap();
    mirrorSlides(local, { slideOrder: ["a", "b", "c"], slides: { a: { id: "a", elements: [words("a-words", "Mine")] } } }, { edited: ["a"] });
    const after = snap();
    noteSlideEdit(local, before.elements, after.elements, before.slides, after.slides);
    remote.getMap<string>("slideElements").set("a\u001fa-words", JSON.stringify(words("a-words", "Theirs")));
    act(() => editor.slide().undo());
    expect(onUndoConflict).toHaveBeenCalledWith(expect.stringContaining("changed by someone else"));
    act(() => editor.slide().redo());
    expect(onUndoConflict).toHaveBeenCalledTimes(1);
    act(() => editor.slide().newSlide());
    act(() => editor.slide().undo());
    act(() => editor.slide().redo());
  });
});
