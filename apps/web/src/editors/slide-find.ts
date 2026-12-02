import type {
  Presentation,
  Slide,
  SlideElement,
  TextRun,
} from "@suiteleaf/core";
import { plainText, replaceRunRange } from "./slide-runs";

type Field = {
  slideId: string;
  element: SlideElement;
  order: number;
  cell?: { row: number; col: number };
  text: string;
  runs?: TextRun[];
};

export type SlideMatch = {
  field: Field;
  from: number;
  to: number;
  key: string;
};

export function findSlideText(
  deck: Presentation,
  query: string,
  matchCase: boolean,
): SlideMatch[] {
  if (!query) return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(literal, matchCase ? "gu" : "giu");
  const matches: SlideMatch[] = [];
  let order = 0;
  const scan = (
    slideId: string,
    element: SlideElement,
    fallback: string,
    runs?: TextRun[],
    cell?: Field["cell"],
  ) => {
    const text = runs?.length ? plainText(runs) : fallback;
    const field: Field = { slideId, element, order: order++, text, runs, cell };
    const scanRange = (start: number, end: number) => {
      for (const hit of text.slice(start, end).matchAll(pattern)) {
        const from = start + hit.index;
        const to = from + hit[0].length;
        const key = JSON.stringify([
          slideId,
          element.id,
          cell?.row,
          cell?.col,
          from,
          hit[0],
        ]);
        matches.push({ field, from, to, key });
      }
    };
    // Equations are edited as a unit in the equation editor.
    let start = 0;
    let offset = 0;
    for (const run of runs ?? []) {
      const end = offset + run.text.length;
      if (run.math || run.fraction) {
        scanRange(start, offset);
        start = end;
      }
      offset = end;
    }
    scanRange(start, text.length);
  };

  for (const id of deck.slideOrder) {
    for (const el of deck.slides[id]?.elements ?? []) {
      if (el.type === "text" && !el.math)
        scan(id, el, el.content ?? "", el.runs);
      if (el.type === "table") {
        el.rows?.forEach((row, r) =>
          row.forEach((cell, c) => {
            scan(id, el, cell, el.cellMarks?.[r]?.[c]?.runs, {
              row: r,
              col: c,
            });
          }),
        );
      }
    }
  }
  return matches;
}

/** Matches come from the same deck snapshot and are in ascending order. */
export function replaceSlideMatches(
  deck: Presentation,
  matches: SlideMatch[],
  replacement: string,
) {
  const byField = new Map<Field, SlideMatch[]>();
  for (const match of matches) {
    if (match.field.text.slice(match.from, match.to) === replacement) continue;
    const list = byField.get(match.field);
    if (list) list.push(match);
    else byField.set(match.field, [match]);
  }
  if (!byField.size) return deck;

  const changes = new Map<SlideElement, SlideElement>();
  for (const [field, hits] of byField) {
    let content = field.text;
    let runs = field.runs;
    if (runs?.length) {
      for (const hit of hits.toReversed()) {
        runs = replaceRunRange(runs, hit.from, hit.to, replacement);
      }
      content = plainText(runs);
    } else {
      const pieces: string[] = [];
      let from = 0;
      for (const hit of hits) {
        pieces.push(content.slice(from, hit.from), replacement);
        from = hit.to;
      }
      pieces.push(content.slice(from));
      content = pieces.join("");
    }

    const element = changes.get(field.element) ?? field.element;
    const cell = field.cell;
    if (!cell) {
      changes.set(field.element, {
        ...element,
        content,
        ...(runs ? { runs } : {}),
      });
      continue;
    }
    const rows = element.rows!.map((row, r) =>
      r === cell.row
        ? row.map((text, c) => (c === cell.col ? content : text))
        : row,
    );
    const cellMarks = field.runs?.length
      ? element.cellMarks?.map((row, r) =>
          r === cell.row
            ? row.map((mark, c) => (c === cell.col ? { ...mark, runs } : mark))
            : row,
        )
      : element.cellMarks;
    changes.set(field.element, { ...element, rows, cellMarks });
  }

  const slides = { ...deck.slides };
  const changedSlides = new Set(
    [...byField.keys()].map((field) => field.slideId),
  );
  for (const id of changedSlides) {
    const slide: Slide = slides[id];
    slides[id] = {
      ...slide,
      elements: slide.elements.map((el) => changes.get(el) ?? el),
    };
  }
  return { ...deck, slides };
}
