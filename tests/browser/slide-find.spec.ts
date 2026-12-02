import { expect, test } from "@playwright/test";
import {
  createFile,
  type SlideElement,
  type SlideFile,
} from "../../packages/core/src";

test("Slides Edit menu finds and replaces across slides", async ({ page }) => {
  const file = createFile("slide", "Find across slides") as SlideFile;
  const firstId = file.content.slideOrder[0];
  const secondId = crypto.randomUUID();
  const first = file.content.slides[firstId];
  const box = (id: string, text: string): SlideElement => ({
    id,
    type: "text",
    x: 50,
    y: 50,
    width: 400,
    height: 80,
    content: text,
  });
  first.elements = [box("first-box", "First draft")];
  file.content.slides[secondId] = {
    ...first,
    id: secondId,
    elements: [box("second-box", "Second draft")],
  };
  file.content.slideOrder.push(secondId);

  await page.goto("/");
  await page
    .locator('input[type="file"]:not([webkitdirectory])')
    .setInputFiles({
      name: "Find across slides.slslides",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(file)),
    });

  await expect(
    page.locator(".slide-canvas").getByText("First draft"),
  ).toBeVisible();
  const edit = page.getByRole("button", { name: "Edit", exact: true });
  await edit.click();
  await page.getByRole("menu").getByText("Find", { exact: true }).click();
  const find = page.getByRole("search", { name: "Find in presentation" });
  const query = find.getByRole("textbox", { name: "Find" });
  await expect(query).toBeFocused();
  await query.fill("draft");
  await expect(find.getByRole("status")).toContainText("1 of 2 · Slide 1");
  await query.press("Enter");
  await expect(find.getByRole("status")).toContainText("2 of 2 · Slide 2");
  const highlighted = page.locator(
    '.slide-canvas [data-element-id="second-box"].slide-find-match',
  );
  await expect(highlighted).toBeInViewport();
  expect(
    await highlighted.evaluate(
      (element) => getComputedStyle(element).outlineStyle,
    ),
  ).toBe("solid");
  await query.press("Escape");
  await expect(find).toHaveCount(0);
  await expect(highlighted).toHaveCount(0);

  await edit.click();
  await page
    .getByRole("menu")
    .getByText("Find and replace", { exact: true })
    .click();
  const replace = page.getByRole("search", { name: "Find and replace" });
  await expect(replace.getByRole("textbox", { name: "Find" })).toHaveValue(
    "draft",
  );
  await replace.getByRole("textbox", { name: "Replace with" }).fill("edition");
  await replace.getByRole("button", { name: "Replace all" }).click();
  await expect(replace.getByRole("status")).toHaveText("No results");
  await expect(
    page.locator(".slide-canvas").getByText("Second edition"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Back to files" }).click();
  await page.getByRole("link", { name: file.title }).click();
  await expect(
    page.locator(".slide-canvas").getByText("First edition"),
  ).toBeVisible();
  await page.keyboard.press("ControlOrMeta+f");
  await page
    .getByRole("search")
    .getByRole("textbox", { name: "Find" })
    .fill("edition");
  await expect(page.getByRole("search").getByRole("status")).toContainText(
    "1 of 2",
  );
});
