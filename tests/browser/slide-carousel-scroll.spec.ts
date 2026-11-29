import { test, expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("slide carousel delegates swipes to native touch scrolling", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: /^New presentation/ }).click();
  for (let i = 0; i < 12; i++) await page.locator(".add-slide-sidebar-btn").click();
  const list = page.locator(".thumbnails-list");
  await list.evaluate(node => { node.scrollLeft = 0; });
  const active = await page.locator(".thumbnail-row.active").getAttribute("data-slide-id");
  const bounds = (await list.boundingBox())!;
  const y = bounds.y + bounds.height / 2;
  const session = await page.context().newCDPSession(page);
  await list.evaluate(node => {
    node.setAttribute("data-native-cancels", "0");
    node.addEventListener("pointercancel", () => node.setAttribute("data-native-cancels", "1"));
  });
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 280, y }] });
  for (let x = 260; x >= 100; x -= 20) {
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    await page.waitForTimeout(16);
  }
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  // A real native pan cancels application pointer handling. Synthetic touch
  // events exercise that handoff; momentum timing belongs to the platform.
  await expect(list).toHaveAttribute("data-native-cancels", "1");
  await expect.poll(() => list.evaluate(node => node.scrollLeft)).toBeGreaterThan(50);
  await expect(page.locator(".thumbnail-row.active")).toHaveAttribute("data-slide-id", active!);
  await expect(page.getByRole("button", { name: "Done", exact: true })).toHaveCount(0);
  await session.detach();
});

test("pinching zooms the slide in place and swipes pan until Fit is restored", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: /^New presentation/ }).click();
  await page.locator(".add-slide-sidebar-btn").click();
  const firstSlide = page.locator(".thumbnail-row").first();
  const secondSlide = page.locator(".thumbnail-row").nth(1);
  await firstSlide.click();
  await expect(firstSlide).toHaveClass(/active/);
  const stage = page.locator(".slide-stage-viewport");
  const canvas = stage.locator(".slide-canvas");
  const zoom = page.getByRole("combobox", { name: "Slide zoom" });
  const fit = (await canvas.boundingBox())!;
  const x = fit.x + fit.width * 0.4;
  const y = fit.y + fit.height / 2;
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", points: { x: number; y: number }[]) =>
    session.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  const swipe = async (from: number, to: number) => {
    await touch("touchStart", [{ x: from, y }]);
    for (let step = 1; step <= 8; step++) {
      await touch("touchMove", [{ x: from + (to - from) * step / 8, y }]);
    }
    await touch("touchEnd", []);
  };

  await touch("touchStart", [{ x: x - 30, y }, { x: x + 30, y }]);
  await touch("touchMove", [{ x: x - 75, y }, { x: x + 75, y }]);
  await touch("touchEnd", []);
  await expect(zoom).toHaveValue("2.5");
  const enlarged = (await canvas.boundingBox())!;
  expect(enlarged.width / fit.width).toBeCloseTo(2.5, 1);
  expect(Math.abs(enlarged.x + enlarged.width * 0.4 - x)).toBeLessThan(3);
  expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);

  await stage.evaluate((node) => { node.scrollLeft = 0; });
  await swipe(280, 120);
  const scrollLeft = () => stage.evaluate((node) => node.scrollLeft);
  await expect.poll(scrollLeft).toBeGreaterThan(50);
  await expect(firstSlide).toHaveClass(/active/);
  await stage.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
  const rightEdge = await scrollLeft();
  await swipe(120, 280);
  await expect.poll(scrollLeft).toBeLessThan(rightEdge - 50);
  await expect(firstSlide).toHaveClass(/active/);

  await zoom.selectOption("1");
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeCloseTo(fit.width, 0);
  await swipe(280, 120);
  await expect(secondSlide).toHaveClass(/active/);
  await session.detach();
});
