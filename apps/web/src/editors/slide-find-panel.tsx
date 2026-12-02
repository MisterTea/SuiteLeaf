import { useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { matchCounter } from "./doc-find";
import type { DeckHistoryApi } from "./slide-editor-history";
import type { SlidesEditorState } from "./slide-editor-state";
import {
  findSlideText,
  replaceSlideMatches,
  type SlideMatch,
} from "./slide-find";
import "../styles/slide-find.css";

type FindMode = "find" | "replace";

export function useSlideFind(
  state: SlidesEditorState,
  history: Pick<
    DeckHistoryApi,
    | "applySelection"
    | "commit"
    | "displayDeck"
    | "finishText"
    | "flushMarpDraft"
  >,
) {
  const [mode, setMode] = useState<FindMode | null>(null);
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const {
    activeRef,
    anchorRef,
    deckRef,
    readOnlyRef,
    masterViewRef,
    presentingRef,
    handoutsRef,
    stageRef,
    setMarpOpen,
    masterView,
    presenting,
    handoutsOpen,
  } = state;
  const { displayDeck, finishText, flushMarpDraft, applySelection, commit } =
    history;
  const visible = !!mode && !masterView && !presenting && !handoutsOpen;
  const replace = mode === "replace" && !readOnlyRef.current;
  const matches = useMemo(
    () => (visible ? findSlideText(displayDeck, query, matchCase) : []),
    [visible, displayDeck, query, matchCase],
  );
  const selectedIndex = matches.findIndex((match) => match.key === selected);
  const match = matches[selectedIndex];

  useEffect(() => {
    if (visible) {
      input.current?.focus();
      input.current?.select();
    }
  }, [visible, mode]);

  const findAvailability = (requested: FindMode): true | string => {
    if (masterViewRef.current)
      return "Close Slide Master to search the presentation.";
    if (presentingRef.current || handoutsRef.current)
      return "Return to the editor to search the presentation.";
    if (requested === "replace" && readOnlyRef.current)
      return "This presentation is view only.";
    return true;
  };

  const reveal = (next?: SlideMatch) => {
    setSelected(next?.key ?? null);
    if (!next) return;
    const id = next.field.slideId;
    if (displayDeck.marp && window.innerWidth <= 700) setMarpOpen(false);
    if (activeRef.current !== id) {
      anchorRef.current = id;
      applySelection(id, [id], null);
    }
  };

  const search = (value: string, sensitive: boolean, deck = displayDeck) => {
    const found = findSlideText(deck, value, sensitive);
    reveal(
      found.find((hit) => hit.field.slideId === activeRef.current) ?? found[0],
    );
  };

  const openFind = (requested: FindMode) => {
    if (findAvailability(requested) !== true) return;
    if (!visible) {
      const active = document.activeElement;
      returnFocus.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : null;
    }
    input.current?.focus();
    input.current?.select();
    flushMarpDraft();
    finishText();
    if (!visible && query) search(query, matchCase, deckRef.current);
    setMode(requested);
  };

  const close = () => {
    setMode(null);
    setSelected(null);
    if (returnFocus.current?.isConnected) returnFocus.current.focus();
    else stageRef.current?.focus();
  };

  const move = (direction: number) => {
    if (!matches.length) return;
    const start = selectedIndex < 0 && direction < 0 ? 0 : selectedIndex;
    reveal(matches[(start + direction + matches.length) % matches.length]);
  };

  const replaceMatches = (all: boolean) => {
    if (!replace || findAvailability("replace") !== true) return;
    flushMarpDraft();
    finishText();
    const before = deckRef.current;
    const current = findSlideText(before, query, matchCase);
    const at = current.find((hit) => hit.key === selected);
    const hits = all ? current : at ? [at] : [];
    // A remote update can invalidate the selected occurrence before a click.
    if (!hits.length) return;
    const next = replaceSlideMatches(before, hits, replacement);
    if (next !== before) commit(next, undefined, false);
    if (next !== before && deckRef.current === before) return;

    const remaining = findSlideText(deckRef.current, query, matchCase);
    const following =
      at && !all
        ? remaining.find(
            (hit) =>
              hit.field.order > at.field.order ||
              (hit.field.order === at.field.order &&
                hit.from >= at.from + replacement.length),
          )
        : undefined;
    reveal(following ?? remaining[0]);
  };

  return {
    openFind,
    findAvailability,
    match,
    panel: visible
      ? {
          input,
          query,
          replacement,
          matchCase,
          replace,
          match,
          total: matches.length,
          selectedIndex,
          slideNumber: match
            ? displayDeck.slideOrder.indexOf(match.field.slideId) + 1
            : null,
          onQuery: (value: string) => {
            setQuery(value);
            search(value, matchCase);
          },
          onCase: (value: boolean) => {
            setMatchCase(value);
            search(query, value);
          },
          setReplacement,
          move,
          close,
          replaceMatches,
        }
      : null,
  };
}

export function SlideFindPanel({
  input,
  query,
  replacement,
  matchCase,
  replace,
  match,
  total,
  selectedIndex,
  slideNumber,
  onQuery,
  onCase,
  setReplacement,
  move,
  close,
  replaceMatches,
}: NonNullable<ReturnType<typeof useSlideFind>["panel"]>) {
  const findId = useId();
  const replaceId = useId();
  return (
    <div
      className="slide-find-panel"
      role="search"
      aria-label={replace ? "Find and replace" : "Find in presentation"}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        event.preventDefault();
        close();
      }}
    >
      <div className="slide-find-controls">
        <label htmlFor={findId}>Find</label>
        <input
          id={findId}
          ref={input}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            move(event.shiftKey ? -1 : 1);
          }}
        />
        <label className="slide-find-case">
          <input
            type="checkbox"
            checked={matchCase}
            onChange={(event) => onCase(event.target.checked)}
          />
          Match case
        </label>
        <button type="button" disabled={!total} onClick={() => move(-1)}>
          Previous
        </button>
        <button type="button" disabled={!total} onClick={() => move(1)}>
          Next
        </button>
        <button
          type="button"
          className="dialog-close-btn"
          aria-label="Close find"
          onClick={close}
        >
          <X size={17} />
        </button>
      </div>
      {replace ? (
        <div className="slide-find-controls">
          <label htmlFor={replaceId}>Replace with</label>
          <input
            id={replaceId}
            value={replacement}
            onChange={(event) => setReplacement(event.target.value)}
          />
          <button
            type="button"
            disabled={!match}
            onClick={() => replaceMatches(false)}
          >
            Replace
          </button>
          <button
            type="button"
            disabled={!total}
            onClick={() => replaceMatches(true)}
          >
            Replace all
          </button>
        </div>
      ) : null}
      {query ? (
        <div className="slide-find-result" role="status">
          <span>
            {matchCounter(query, total, selectedIndex)}
            {slideNumber ? ` · Slide ${slideNumber}` : ""}
          </span>
          {match ? (
            <span className="slide-find-excerpt">
              {match.from > 32 ? "…" : ""}
              {match.field.text.slice(Math.max(0, match.from - 32), match.from)}
              <mark>{match.field.text.slice(match.from, match.to)}</mark>
              {match.field.text.slice(match.to, match.to + 32)}
              {match.field.text.length > match.to + 32 ? "…" : ""}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
