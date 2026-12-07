import { editSlideText } from "./slide-text-helpers";
import { expect, test } from "@playwright/test";

test("imported bullets with leading blank paragraphs reveal one at a time", async ({ page }) => {
  const now = new Date().toISOString();
  const lines = ["▪ First", "▪ Second", "▪ Third"];
  const br = { text: "\n", paragraphBreak: true };
  const file = {
    format: "suiteleaf", version: 1, id: crypto.randomUUID(), kind: "slide",
    title: "Imported builds", createdAt: now, updatedAt: now,
    content: {
      id: crypto.randomUUID(), width: 960, height: 540, slideOrder: ["a"],
      slides: { a: { id: "a", elements: [{
        id: "bullets", type: "text", x: 50, y: 50, width: 800, height: 400, fontSize: 28,
        content: "\n\n" + lines.join("\n"),
        runs: [br, br, ...lines.flatMap(text => [br, { text }])],
        paragraphBuilds: lines.map((_, i) => ({ start: i + 2, end: i + 2, order: i + 1 })),
      }] } },
    },
  };
  await page.goto("/");
  await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles({
    name: "Imported builds.slslides", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const show = page.locator(".presenter-slide-box");
  const bullets = lines.map((_, i) => show.locator(`[data-element-id="bullets"] .slide-para[data-para-index="${i + 2}"]`));
  for (let revealed = 0; revealed <= 3; revealed++) {
    for (let i = 0; i < bullets.length; i++) {
      await expect(bullets[i]).toHaveText(lines[i]);
      if (i < revealed) await expect(bullets[i]).toBeVisible();
      else await expect(bullets[i]).toBeHidden();
    }
    if (revealed < 3) await show.click();
  }
  await page.keyboard.press("ArrowLeft");
  await expect(bullets[1]).toBeVisible();
  await expect(bullets[2]).toBeHidden();
});

test("animation ribbon and pane leave the slide visible and preview the painted object", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: /^New presentation/ }).click();
  await page.getByRole("button", { name: "Animations", exact: true }).click();
  const ribbon = page.getByRole("region", { name: "Animations ribbon" });
  const pane = page.getByRole("complementary", { name: "Animation pane" });
  const box = page.locator(".slide-canvas [data-element-id]").first();
  const unselectedRibbon = (await ribbon.boundingBox())!;
  const unselectedPane = (await pane.boundingBox())!;
  await box.click();
  await expect(ribbon.getByRole("button", { name: "Fly in", exact: true })).toBeEnabled();
  expect((await ribbon.boundingBox())!.height).toBe(unselectedRibbon.height);
  expect((await pane.boundingBox())!.height).toBe(unselectedPane.height);
  await ribbon.getByRole("button", { name: "Fly in", exact: true }).click();
  await page.getByLabel("Animation duration").fill("2");
  await ribbon.getByRole("button", { name: "Preview", exact: true }).click();
  await expect
    .poll(() => box.evaluate((el) => el.getAnimations().length))
    .toBeGreaterThan(0);
  await expect
    .poll(() => box.evaluate((el) => Number(getComputedStyle(el).opacity)))
    .toBeGreaterThan(0.1);
  await ribbon
    .getByRole("button", { name: "Stop preview", exact: true })
    .click();
  await expect
    .poll(() => box.evaluate((el) => el.getAnimations().length))
    .toBe(0);
  await expect(box).toHaveCSS("opacity", "1");
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 950 });
    await expect(
      ribbon.getByRole("button", { name: "Zoom", exact: true }),
    ).toBeInViewport();
    await expect(pane).toBeInViewport();
    const canvasRect = await page.locator(".slide-canvas").boundingBox();
    const paneRect = await pane.boundingBox();
    const ribbonRect = await ribbon.boundingBox();
    expect(canvasRect!.width).toBeGreaterThan(250);
    expect(canvasRect!.y).toBeGreaterThanOrEqual(
      ribbonRect!.y + ribbonRect!.height,
    );
    expect(canvasRect!.x + canvasRect!.width).toBeLessThanOrEqual(
      paneRect!.x + 1,
    );
  }
  await page.screenshot({ path: "test-results/slide-animations.png" });
});

test("slideshow plays entrance effects using the ribbon's with/after timing", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: /^New presentation/ }).click();
  await page.getByRole("button", { name: "Animations", exact: true }).click();
  const ribbon = page.getByRole("region", { name: "Animations ribbon" });
  const boxes = page.locator(".slide-canvas [data-element-id]");
  await boxes.nth(0).click();
  await ribbon.getByRole("button", { name: "Fade", exact: true }).click();
  await page.getByLabel("Animation duration").fill("1.2");
  await boxes.nth(1).click();
  await ribbon.getByRole("button", { name: "Wipe", exact: true }).click();
  await page.getByLabel("Animation start").selectOption("after");
  await page.getByLabel("Animation duration").fill("0.8");
  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const show = page.locator(".presenter-slide-box");
  await expect(show.locator("[data-fade='hidden']")).toHaveCount(2);
  await show.click();
  await expect(show.locator(".fade-on-click-enter")).toHaveCSS(
    "animation-duration",
    "1.2s",
  );
  await expect(show.locator(".wipe-on-click-enter")).toHaveCSS(
    "animation-delay",
    "1.2s",
  );
  await expect(show.locator(".wipe-on-click-enter")).toHaveCSS(
    "animation-duration",
    "0.8s",
  );
  await expect
    .poll(() =>
      show
        .locator(".wipe-on-click-enter")
        .evaluate((el) => Number(getComputedStyle(el).opacity)),
    )
    .toBe(1);
  await page.keyboard.press("Escape");
});

test("Appear preview visibly resets the slide before revealing each object", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: /^New presentation/ }).click();
  await page.getByRole("button", { name: "Animations", exact: true }).click();
  const ribbon = page.getByRole("region", { name: "Animations ribbon" });
  const boxes = page.locator(".slide-canvas [data-element-id]");
  for (const index of [0, 1]) {
    await boxes.nth(index).click();
    await ribbon.getByRole("button", { name: "Appear", exact: true }).click();
  }
  await ribbon.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(boxes.nth(0)).toHaveCSS("opacity", "0");
  await expect(boxes.nth(1)).toHaveCSS("opacity", "0");
  await expect(boxes.nth(0)).toHaveCSS("opacity", "1");
  await expect(boxes.nth(1)).toHaveCSS("opacity", "0");
  await expect(boxes.nth(1)).toHaveCSS("opacity", "1");
  await ribbon
    .getByRole("button", { name: "Stop preview", exact: true })
    .click();
  await expect(boxes.nth(0)).toHaveCSS("opacity", "1");
  await expect(boxes.nth(1)).toHaveCSS("opacity", "1");
  // A step preview also resets an already-visible Appear object.
  await page
    .getByRole("complementary", { name: "Animation pane" })
    .getByRole("button", { name: /^Preview / })
    .first()
    .click();
  await expect(boxes.nth(0)).toHaveCSS("opacity", "0");
  await expect(boxes.nth(0)).toHaveCSS("opacity", "1");
});

for (const sourceIds of [true, false]) {
  test(`one picture preview and slideshow reveal its frame together (source IDs=${sourceIds})`, async ({
    page,
  }) => {
    const slideId = "layered-slide";
    const now = new Date().toISOString();
    const file = {
      format: "suiteleaf",
      version: 1,
      id: crypto.randomUUID(),
      kind: "slide",
      title: "Layered picture",
      createdAt: now,
      updatedAt: now,
      content: {
        id: crypto.randomUUID(),
        width: 960,
        height: 540,
        slideOrder: [slideId],
        slides: { [slideId]: { id: slideId, elements: [] as unknown[] } },
      },
    };
    const base = {
      x: 100,
      y: 100,
      width: 400,
      height: 200,
      sourceShapeId: sourceIds ? "5" : undefined,
    };
    const src =
      "data:image/svg+xml;base64," +
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="tomato"/></svg>',
      ).toString("base64");
    file.content.slides[slideId].elements = [
      { ...base, id: "fill", type: "shape", shapeType: "rect", fill: "#ffffff" },
      { ...base, id: "picture", type: "image", src, alt: "Slide image", animation: "appear-on-click", animationOrder: 1 },
      {
        ...base,
        id: "outline",
        type: "shape",
        shapeType: "rect",
        fill: "transparent",
        stroke: "#000000",
        strokeWidth: 2,
      },
    ];
    await page.goto("/");
    await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles({
      name: "Layered picture.slslides",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(file)),
    });
    await page.getByRole("button", { name: "Animations", exact: true }).click();
    const layers = page.locator(".slide-canvas [data-element-id]");
    const badge = page.locator(".slide-animation-mark");
    await expect(badge).toHaveCount(1);
    await expect(badge).toHaveAttribute("data-animation-element", "picture");
    await expect(badge.getByLabel("Animation 1")).toBeVisible();
    await page
      .getByRole("button", { name: "Preview step 1", exact: true })
      .click();
    await expect
      .poll(() =>
        layers.evaluateAll((nodes) =>
          nodes.map((node) => getComputedStyle(node).opacity),
        ),
      )
      .toEqual(["0", "0", "0"]);
    await expect
      .poll(() =>
        layers.evaluateAll((nodes) =>
          nodes.map((node) => getComputedStyle(node).opacity),
        ),
      )
      .toEqual(["1", "1", "1"]);
    await page.getByRole("button", { name: "Stop preview", exact: true }).click();
    await expect
      .poll(() =>
        layers.evaluateAll((nodes) =>
          nodes.every((node) => node.getAnimations().length === 0),
        ),
      )
      .toBe(true);
    await page.getByRole("button", { name: "Slideshow", exact: true }).click();
    const shown = page.locator(".presenter-slide-box [data-element-id]");
    await expect.poll(() => shown.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).visibility),
    )).toEqual(["hidden", "hidden", "hidden"]);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => shown.evaluateAll((nodes) =>
      nodes.map((node) => [getComputedStyle(node).visibility, getComputedStyle(node).opacity]),
    )).toEqual([["visible", "1"], ["visible", "1"], ["visible", "1"]]);
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => shown.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).visibility),
    )).toEqual(["hidden", "hidden", "hidden"]);
  });
}

test("long bullet labels keep their opening words visible and truncate at the right edge", async ({
  page,
}) => {
  const now = new Date().toISOString();
  const lines = [
    "Do readings and attend lectures! That's your primary source for the material",
    "Do all assignments on time — that's a big chunk of the grade",
    "Prepare for the exams — historically these have been difficult for some",
  ];
  const file = {
    format: "suiteleaf",
    version: 1,
    id: crypto.randomUUID(),
    kind: "slide",
    title: "Bullet animations",
    createdAt: now,
    updatedAt: now,
    content: {
      id: crypto.randomUUID(),
      width: 960,
      height: 540,
      slideOrder: ["a"],
      slides: {
        a: {
          id: "a",
          elements: [
            {
              id: "bullets",
              type: "text",
              x: 50,
              y: 50,
              width: 800,
              height: 300,
              content: lines.join("\n"),
              paragraphBuilds: lines.map((_, index) => ({
                start: index,
                end: index,
                order: index + 1,
              })),
            },
          ],
        },
      },
    },
  };
  await page.goto("/");
  await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles({
    name: "Bullets.slslides",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.getByRole("button", { name: "Animations", exact: true }).click();
  const labels = page.locator(".animation-row-label");
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 950 });
    for (const label of await labels.all()) {
      await expect(label).toBeInViewport();
      const layout = await label.evaluate((node) => {
        const bounds = node.getBoundingClientRect();
        const button = node.closest("button")!.getBoundingClientRect();
        const range = document.createRange();
        range.setStart(node.firstChild!, 0);
        range.setEnd(node.firstChild!, 10);
        const start = range.getBoundingClientRect();
        return {
          left: bounds.left,
          right: bounds.right,
          buttonLeft: button.left,
          buttonRight: button.right,
          startLeft: start.left,
          startRight: start.right,
          overflow: node.scrollWidth > node.clientWidth,
          ellipsis: getComputedStyle(node).textOverflow,
          justify: getComputedStyle(node.closest("button")!).justifyContent,
        };
      });
      expect(layout.justify).toBe("flex-start");
      expect(layout.left).toBeGreaterThanOrEqual(layout.buttonLeft);
      expect(layout.right).toBeLessThanOrEqual(layout.buttonRight + 1);
      expect(layout.startLeft).toBeGreaterThanOrEqual(layout.left);
      expect(layout.startRight).toBeLessThan(layout.right);
      expect(layout.overflow).toBe(true);
      expect(layout.ellipsis).toBe("ellipsis");
    }
  }
});

test("highlighting a bullet before choosing an entrance preserves selection and animates just that bullet", async ({
  page,
}) => {
  const now = new Date().toISOString();
  const lines = ["• First bullet", "• Second bullet", "• Third bullet"];
  const file = {
    format: "suiteleaf",
    version: 1,
    id: crypto.randomUUID(),
    kind: "slide",
    title: "Selected bullets",
    createdAt: now,
    updatedAt: now,
    content: {
      id: crypto.randomUUID(),
      width: 960,
      height: 540,
      slideOrder: ["a"],
      slides: {
        a: {
          id: "a",
          elements: [
            {
              id: "bullets",
              type: "text",
              x: 50,
              y: 50,
              width: 800,
              height: 300,
              fontSize: 28,
              content: lines.join("\n"),
              runs: lines.flatMap((text, index) => [
                ...(index ? [{ text: "\n", paragraphBreak: true }] : []),
                { text },
              ]),
            },
          ],
        },
      },
    },
  };
  await page.goto("/");
  await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles({
    name: "Selected bullets.slslides",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.getByRole("button", { name: "Animations", exact: true }).click();
  await editSlideText(
    page.locator('.slide-canvas [data-element-id="bullets"]'),
  );
  const editor = page.locator(
    '.slide-canvas .element-editor[contenteditable="true"]',
  );
  await expect(editor).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  const target = await editor.evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !node.textContent?.includes("Second bullet"))
      node = walker.nextNode();
    const start = node!.textContent!.indexOf("Second bullet");
    const range = document.createRange();
    range.setStart(node!, start);
    range.setEnd(node!, start + "Second bullet".length);
    const rect = range.getBoundingClientRect();
    return {
      x: rect.left + 12,
      y: rect.top + rect.height / 2,
    };
  });
  await page.mouse.dblclick(target.x, target.y);
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toContain("Second");
  await page
    .getByRole("region", { name: "Animations ribbon" })
    .getByRole("button", { name: "Fly in", exact: true })
    .click();
  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const paragraphs = page.locator(
    '.presenter-slide-box [data-element-id="bullets"] .slide-para',
  );
  await expect(paragraphs).toHaveCount(3);
  await expect(paragraphs.nth(0)).toBeVisible();
  await expect(paragraphs.nth(1)).toBeHidden();
  await expect(paragraphs.nth(2)).toBeVisible();
  await page.locator(".presenter-slide-box").click();
  await expect(paragraphs.nth(1)).toHaveCSS(
    "animation-name",
    "fly-in-on-click",
  );
  await expect(paragraphs.nth(1)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".slide-canvas").click({ position: { x: 5, y: 5 } });
  await page.locator('.slide-canvas [data-element-id="bullets"]').click();
  await page
    .getByRole("region", { name: "Animations ribbon" })
    .getByRole("button", { name: "Zoom", exact: true })
    .click();
  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const whole = page.locator(
    '.presenter-slide-box [data-element-id="bullets"]',
  );
  await expect(whole).toBeHidden();
  await page.locator(".presenter-slide-box").click();
  await expect(whole).toHaveClass(/zoom-on-click-enter/);
  await expect(whole).toBeVisible();
});

test("animation steps preview together and accept mouse and touch drops", async ({ page }) => {
  const now = new Date().toISOString();
  const file = {
    format: "suiteleaf", version: 1, id: crypto.randomUUID(), kind: "slide",
    title: "Grouped animations", createdAt: now, updatedAt: now,
    content: {
      id: crypto.randomUUID(), width: 960, height: 540, slideOrder: ["a"],
      slides: { a: { id: "a", elements: ["A", "B", "C", "D", "E"].map((id, index) => ({
        id, content: id, type: "text", x: 40 + index * 120, y: 40, width: 100, height: 60,
        animation: "fade-on-click", animationOrder: index + 1,
        animationTrigger: index === 2 ? "with" : index === 4 ? "after" : "click",
      })) } },
    },
  };
  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.goto("/");
  await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles({
    name: "Grouped animations.slslides", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
  });
  await page.getByRole("button", { name: "Animations", exact: true }).click();
  const pane = page.getByRole("complementary", { name: "Animation pane" });
  const groups = pane.getByRole("region", { name: /^Step / });
  const actions = (step: number) => groups.nth(step - 1).locator(".animation-row-label");
  await expect(groups).toHaveCount(3);
  await expect(actions(1)).toHaveText(["A"]);
  await expect(actions(2)).toHaveText(["B", "C"]);
  await expect(actions(3)).toHaveText(["D", "E"]);

  await pane.getByRole("button", { name: "Preview step 2" }).click();
  const canvas = page.locator(".slide-canvas");
  const marks = canvas.locator(".slide-animation-mark");
  await expect(marks).toHaveText(["1", "2", "3"]);
  await expect(marks.nth(0)).toHaveAttribute("data-animation-element", "A");
  await expect(marks.nth(1)).toHaveAttribute("data-animation-element", "B");
  await expect(marks.nth(2)).toHaveAttribute("data-animation-element", "D");
  const delays = () => canvas.locator("[data-element-id]").evaluateAll((nodes) =>
    nodes.map((node) => node.getAnimations().map((animation) => animation.effect?.getTiming().delay)),
  );
  await expect.poll(delays).toEqual([[], [650], [650], [], []]);
  await page.getByRole("button", { name: "Stop preview", exact: true }).click();
  await pane.getByRole("button", { name: "Preview step 3" }).click();
  await expect.poll(delays).toEqual([[], [], [], [650], [1250]]);
  await page.getByRole("button", { name: "Stop preview", exact: true }).click();

  const handle = (name: string) => pane.locator(`[title="Drag ${name} to another step"]`);
  const point = async (locator: ReturnType<typeof page.locator>) => {
    const box = (await locator.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const from = await point(handle("C"));
  const intoGroup = await point(groups.nth(0));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(intoGroup.x, intoGroup.y, { steps: 5 });
  await page.mouse.up();
  await expect(actions(1)).toHaveText(["A", "C"]);
  await expect(actions(2)).toHaveText(["B"]);

  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const moved = await point(handle("C"));
  const between = await point(pane.locator('[data-before="2"]'));
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [moved] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [between] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(groups).toHaveCount(4);
  await expect(actions(1)).toHaveText(["A"]);
  await expect(actions(2)).toHaveText(["C"]);
  await expect(actions(3)).toHaveText(["B"]);
  await expect(actions(4)).toHaveText(["D", "E"]);
  await expect(marks).toHaveText(["1", "2", "3", "4"]);

  await page.getByRole("button", { name: "Slideshow", exact: true }).click();
  const show = page.locator(".presenter-slide-box");
  const object = (id: string) => show.locator(`[data-element-id="${id}"]`);
  await show.click();
  await expect(object("A")).toBeVisible();
  await expect(object("C")).toBeHidden();
  await show.click();
  await expect(object("C")).toBeVisible();
  await expect(object("B")).toBeHidden();
});
