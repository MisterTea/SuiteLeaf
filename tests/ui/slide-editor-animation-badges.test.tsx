// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { openSlides, setupSlidesDom, words } from "./slide-editor-harness";

vi.mock("../../apps/web/src/editors/themes/beam_ut.css?raw", () => ({ default: "/* @theme beam_ut */" }));
setupSlidesDom();

describe("animation badges in the slide editor", () => {
  it("shows paragraph animation 1 before a whole-object animation 2", () => {
    const elements = [
      words("bullets", "Public imagination\nEconomy\nPolitics", {
        runs: [{ text: "Public imagination" }, { text: "\n", paragraphBreak: true }, { text: "Economy" }, { text: "\n", paragraphBreak: true }, { text: "Politics" }],
        paragraphBuilds: [
          { start: 0, end: 0, order: 1 },
          { start: 1, end: 1, order: 4 },
        ],
      }),
      words("caption", "The Economist, 2021", {
        animation: "appear-on-click", animationOrder: 2,
      }),
      words("leaving", "Previous example", { animationExit: { order: 3 } }),
    ];
    const editor = openSlides({ slides: { a: elements } });
    expect(screen.getByLabelText("Animation 1").parentElement?.dataset.animationParagraph).toBe("0");
    expect(screen.getByLabelText("Animation 4").parentElement?.dataset.animationParagraph).toBe("1");
    expect(screen.getByLabelText("Animation 2").parentElement?.dataset.animationElement).toBe("caption");
    expect(screen.getByLabelText("Animation 3").parentElement?.dataset.animationElement).toBe("leaving");
    expect(editor.elements("a")).toEqual(elements);
  });
});

it("uses one badge per step, including for an imported image and its animated border", () => {
  const image = words("image", "", {
    type: "image",
    src: "data:image/png;base64,iVBORw0KGgo=",
    sourceShapeId: "12",
    animation: "appear-on-click",
    animationOrder: 1,
    animationExit: { order: 4 },
  });
  openSlides({ slides: { a: [
    { ...image, id: "border", type: "shape", animationExit: undefined },
    image,
    words("caption", "Caption", {
      animation: "appear-on-click", animationOrder: 2, animationTrigger: "after",
    }),
    words("body", "First\nSecond", { paragraphBuilds: [
      { start: 0, end: 0, order: 3 },
      { start: 1, end: 1, order: 3, trigger: "with" },
    ] }),
  ] } });
  expect(screen.getAllByLabelText(/^Animation \d+$/).map((badge) => badge.textContent))
    .toEqual(["1", "2", "3"]);
  expect(screen.getByLabelText("Animation 1").parentElement?.dataset.animationElement).toBe("image");
  expect(screen.getByLabelText("Animation 2").parentElement?.dataset.animationParagraph).toBe("0");
  expect(screen.getByLabelText("Animation 3").parentElement?.dataset.animationElement).toBe("image");
});
