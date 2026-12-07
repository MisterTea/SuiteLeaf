import { GripVertical, Play, Star, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Presentation, Slide } from "@suiteleaf/core";
import { animationLabel } from "./slide-fade-in";
import {
  animationGroupContains,
  animationSteps,
  changeAnimationEntry,
  moveAnimationToStep,
} from "./slide-animation-editing";

function dropTarget(container: Element, x: number, y: number) {
  const hit = document.elementFromPoint(x, y);
  const target = hit?.closest<HTMLElement>("[data-animation-drop]");
  return target && container.contains(target) ? target : null;
}

export function AnimationPane({
  deck,
  slideId,
  slide,
  onChange,
  onClose,
  onSelect,
  selectedElementId,
  selectedKey,
  onSelectEntry,
  onPreview,
  readOnly = false,
}: {
  deck: Presentation;
  slideId: string;
  slide: Slide | undefined;
  onChange: (next: Presentation) => void;
  onClose: () => void;
  onSelect: (elementId: string) => void;
  selectedElementId?: string | null;
  selectedKey?: string | null;
  onSelectEntry?: (key: string) => void;
  onPreview?: (step?: number) => void;
  readOnly?: boolean;
}) {
  const steps = animationSteps(slide);
  const rows = steps.flatMap((step) => step.actions);
  const scrollRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    key: string;
    pointer: number;
    x: number;
    y: number;
    active: boolean;
  } | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const [dropOver, setDropOver] = useState<string | null>(null);
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!draggingKey || !scroll) return;
    let frame: number;
    const scrollAtEdge = () => {
      const point = drag.current;
      if (!point) return;
      const { left, right, top, bottom } = scroll.getBoundingClientRect();
      if (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom) {
        const previous = scroll.scrollTop;
        const edge = 28;
        if (point.y < top + edge) scroll.scrollTop -= 8;
        if (point.y > bottom - edge) scroll.scrollTop += 8;
        if (scroll.scrollTop !== previous)
          setDropOver(dropTarget(scroll, point.x, point.y)?.dataset.animationDrop ?? null);
      }
      frame = requestAnimationFrame(scrollAtEdge);
    };
    frame = requestAnimationFrame(scrollAtEdge);
    return () => cancelAnimationFrame(frame);
  }, [draggingKey]);
  const change = (
    key: string,
    patch: Parameters<typeof changeAnimationEntry>[3],
  ) => {
    if (readOnly) return;
    const next = changeAnimationEntry(deck, slideId, key, patch);
    if (next) onChange(next);
  };
  const startDrag = (event: PointerEvent<HTMLElement>, key: string) => {
    if (readOnly || drag.current || event.button !== 0) return;
    drag.current = {
      key,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      active: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: PointerEvent) => {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    if (!start.active && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5)
      return;
    if (!start.active) setDraggingKey(start.key);
    start.active = true;
    start.x = event.clientX;
    start.y = event.clientY;
    setDropOver(dropTarget(event.currentTarget, start.x, start.y)?.dataset.animationDrop ?? null);
  };
  const endDrag = (event: PointerEvent, drop: boolean) => {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    drag.current = null;
    setDraggingKey(null);
    setDropOver(null);
    if (!drop || !start.active || readOnly) return;
    const target = dropTarget(event.currentTarget, event.clientX, event.clientY);
    if (!target) return;
    const next = moveAnimationToStep(
      deck,
      slideId,
      start.key,
      target.dataset.group
        ? { group: Number(target.dataset.group) }
        : { before: Number(target.dataset.before) },
    );
    if (next) onChange(next);
  };
  const gap = (before: number) => (
    <div
      className="animation-step-gap"
      data-animation-drop={`before-${before}`}
      data-before={before}
      data-drop-over={dropOver === `before-${before}` || undefined}
      aria-hidden="true"
    />
  );

  return (
    <aside
      className="slide-side-panel slide-animation-pane"
      aria-label="Animation pane"
    >
      <header>
        <h2>Animations</h2>
        <button type="button" aria-label="Close panel" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="slide-side-scroll" ref={scrollRef}>
        <button
          type="button"
          className="animation-play-all"
          disabled={!steps.length}
          onClick={() => onPreview?.()}
        >
          <Play size={16} fill="currentColor" />
          Play All
        </button>
        {steps.length === 0 ? (
          <p className="slide-side-note">
            No animations yet. Select an object, then choose an entrance effect
            in Animations.
          </p>
        ) : (
          <ol
            className="animation-pane-list"
            data-dragging={!!draggingKey || undefined}
            onPointerMove={moveDrag}
            onPointerUp={(event) => endDrag(event, true)}
            onPointerCancel={(event) => endDrag(event, false)}
            onLostPointerCapture={(event) => endDrag(event, false)}
          >
            {steps.map(({ click, actions }) => (
              <li key={actions[0].key}>
                {gap(click)}
                <section
                  className="animation-step"
                  aria-label={`Step ${click}`}
                  data-animation-drop={`group-${click}`}
                  data-group={click}
                  data-drop-over={dropOver === `group-${click}` || undefined}
                >
                  <header className="animation-step-header">
                    <h3>Step {click}</h3>
                    <button
                      type="button"
                      aria-label={`Preview step ${click}`}
                      onClick={() => onPreview?.(click)}
                    >
                      <Play size={13} />
                      Preview
                    </button>
                  </header>
                  <ul className="animation-step-actions">
                    {actions.map((row) => {
                      const selected =
                        animationGroupContains(row, selectedElementId) &&
                        (!selectedKey || row.key === selectedKey);
                      return (
                        <li
                          key={row.key}
                          className={`animation-row${selected ? " animation-row-selected" : ""}`}
                          data-drag-source={draggingKey === row.key || undefined}
                        >
                          <div className="animation-row-heading">
                            {!readOnly && (
                              <span
                                className="animation-drag-handle"
                                title={`Drag ${row.label} to another step`}
                                aria-hidden="true"
                                onPointerDown={(event) => startDrag(event, row.key)}
                              >
                                <GripVertical size={16} />
                              </span>
                            )}
                            <button
                              type="button"
                              title={row.label}
                              aria-pressed={selected}
                              onClick={() => {
                                onSelect(row.id);
                                onSelectEntry?.(row.key);
                              }}
                            >
                              <Star size={16} fill="currentColor" aria-hidden="true" />
                              <span className="animation-row-label">{row.label}</span>
                            </button>
                          </div>
                          <span className="animation-row-detail">
                            {row.exit
                              ? "Disappear"
                              : row.kind === "fade-on-click"
                                ? "Fade"
                                : animationLabel(row.kind)}{" "}
                            ·{" "}
                            {row.trigger === "after"
                              ? "After previous"
                              : row.trigger === "with"
                                ? "With previous"
                                : "On click"}{" "}
                            · {row.ms / 1000} s
                          </span>
                          <div className="animation-row-actions">
                            <button
                              type="button"
                              aria-label={`Move ${row.label} earlier`}
                              disabled={readOnly || row === rows[0]}
                              onClick={() => change(row.key, { move: -1 })}
                            >
                              Up
                            </button>
                            <button
                              type="button"
                              aria-label={`Move ${row.label} later`}
                              disabled={readOnly || row === rows.at(-1)}
                              onClick={() => change(row.key, { move: 1 })}
                            >
                              Down
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${row.label} animation`}
                              disabled={readOnly}
                              onClick={() => change(row.key, { remove: true })}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              </li>
            ))}
            <li role="presentation">{gap(steps.length + 1)}</li>
          </ol>
        )}
        {steps.length > 0 && !readOnly && (
          <p className="slide-side-note">
            Drag an animation into a step to join it, or between steps to start a new one.
          </p>
        )}
      </div>
    </aside>
  );
}
