// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import {
  box,
  openSlides,
  press,
  setupSlidesDom,
  words,
} from "./slide-editor-harness";

setupSlidesDom();

it("finds literal text in slide order, wraps, and highlights the current result", () => {
  const editor = openSlides({
    slides: {
      first: [words("other", "Budget draft")],
      second: [words("heading", "Plan.* and PLAN.*")],
      third: [words("closing", "Next is Plan.*")],
    },
  });
  press("f", { ctrlKey: true });
  const panel = screen.getByRole("search", { name: "Find in presentation" });
  const find = within(panel).getByRole("textbox", { name: "Find" });
  expect(document.activeElement).toBe(find);
  fireEvent.change(find, { target: { value: "Plan.*" } });
  expect(within(panel).getByRole("status").textContent).toContain(
    "1 of 3 · Slide 2",
  );
  expect(box("heading").classList.contains("slide-find-match")).toBe(true);
  expect(panel.querySelector("mark")?.textContent).toBe("Plan.*");
  press("Enter", {}, find);
  expect(panel.querySelector("mark")?.textContent).toBe("PLAN.*");
  fireEvent.click(within(panel).getByRole("button", { name: "Next" }));
  expect(editor.active()).toBe("third");
  fireEvent.click(within(panel).getByRole("button", { name: "Next" }));
  expect(editor.active()).toBe("second");
  fireEvent.click(within(panel).getByRole("checkbox", { name: "Match case" }));
  expect(within(panel).getByRole("status").textContent).toContain("1 of 2");
  fireEvent.click(within(panel).getByRole("button", { name: "Previous" }));
  expect(editor.active()).toBe("third");
  press("Escape", {}, find);
  expect(screen.queryByRole("search")).toBeNull();
  expect(box("closing").classList.contains("slide-find-match")).toBe(false);
});

it("replaces one or all, keeps styled runs and table marks, and undoes Replace all together", () => {
  const editor = openSlides({
    slides: {
      a: [
        words("title", "Update plan", {
          runs: [
            { text: "Up", bold: true },
            { text: "date" },
            { text: " plan", italic: true },
          ],
        }),
      ],
      b: [
        words("table", "", {
          type: "table",
          rows: [["Update", "Keep"]],
          cellMarks: [
            [
              { fill: "#fff000", runs: [{ text: "Update", color: "#123456" }] },
              {},
            ],
          ],
        }),
      ],
      c: [words("footer", "Update other")],
    },
  });
  press("H", { ctrlKey: true, shiftKey: true });
  const panel = screen.getByRole("search", { name: "Find and replace" });
  fireEvent.change(within(panel).getByRole("textbox", { name: "Find" }), {
    target: { value: "Update" },
  });
  fireEvent.change(
    within(panel).getByRole("textbox", { name: "Replace with" }),
    { target: { value: "Update now" } },
  );
  fireEvent.click(
    within(panel).getByRole("button", { name: "Replace", exact: true }),
  );
  expect(editor.elements("a")[0]).toMatchObject({
    content: "Update now plan",
    runs: [
      { text: "Update now", bold: true },
      { text: " plan", italic: true },
    ],
  });
  expect(editor.active()).toBe("b");
  expect(
    box("table").querySelector("td")?.classList.contains("slide-find-match"),
  ).toBe(true);

  fireEvent.change(
    within(panel).getByRole("textbox", { name: "Replace with" }),
    { target: { value: "$&" } },
  );
  fireEvent.click(within(panel).getByRole("button", { name: "Replace all" }));
  expect(editor.elements("a")[0].content).toBe("$& now plan");
  expect(editor.elements("b")[0]).toMatchObject({
    rows: [["$&", "Keep"]],
    cellMarks: [
      [{ fill: "#fff000", runs: [{ text: "$&", color: "#123456" }] }, {}],
    ],
  });
  expect(editor.elements("c")[0].content).toBe("$& other");
  expect(within(panel).getByRole("status").textContent).toBe("No results");
  act(() => editor.slide().undo());
  expect(editor.elements("a")[0].content).toBe("Update now plan");
  expect(editor.elements("b")[0].rows?.[0][0]).toBe("Update");
  expect(editor.elements("c")[0].content).toBe("Update other");
});

it("allows Find in view-only mode and refuses replacement", () => {
  const editor = openSlides({ readOnly: true });
  expect(editor.slide().findAvailability("replace")).toBe(
    "This presentation is view only.",
  );
  act(() => editor.slide().openFind("replace"));
  expect(screen.queryByRole("search")).toBeNull();
  act(() => editor.slide().openFind("find"));
  const panel = screen.getByRole("search", { name: "Find in presentation" });
  fireEvent.change(within(panel).getByRole("textbox", { name: "Find" }), {
    target: { value: "Close" },
  });
  expect(editor.active()).toBe("c");
  expect(within(panel).queryByRole("button", { name: /Replace/ })).toBeNull();
  expect(editor.onChange).not.toHaveBeenCalled();
});
