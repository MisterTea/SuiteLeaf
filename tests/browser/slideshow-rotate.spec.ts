import { test, expect, type Page } from "@playwright/test";

// Galaxy S26 Ultra class WebView, the client that crashed on rotation.
const ANDROID_WEBVIEW =
  "Mozilla/5.0 (Linux; Android 17; SM-S947U1 Build/CP2A.260605.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0.8127.92 Mobile Safari/537.36";

test.use({
  viewport: { width: 412, height: 915 },
  hasTouch: true,
  isMobile: true,
  userAgent: ANDROID_WEBVIEW,
});

async function startShow(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("button", { name: "New presentation" }).click();
  await page.waitForSelector(".slide-canvas");
  const present = page.getByRole("button", { name: "Slideshow", exact: true });
  await present.scrollIntoViewIfNeeded();
  await present.click();
  const show = page.locator(".presenter-overlay");
  await expect(show).toBeVisible();
  await expect(show.locator(".slide-text").first()).toBeVisible();
}

function slideBox(page: Page) {
  return page.locator(".presenter-slide-box");
}

/** The slide stays on screen, fits the viewport, and keeps the deck's shape. */
async function expectFitted(page: Page, viewport: { width: number; height: number }) {
  const box = await slideBox(page).boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  expect(box.width).toBeGreaterThan(40);
  expect(box.height).toBeGreaterThan(40);
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 2);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 2);
  expect(box.width / box.height).toBeCloseTo(960 / 540, 1);
}

test("rotating during a slideshow reflows the slide and keeps the show running", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("crash", () => errors.push("page crashed"));
  await startShow(page);
  const show = page.locator(".presenter-overlay");
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);

  const portrait = { width: 412, height: 915 };
  await expectFitted(page, portrait);
  const portraitWidth = (await slideBox(page).boundingBox())!.width;

  const landscape = { width: 915, height: 412 };
  await page.setViewportSize(landscape);
  await expect(show).toBeVisible();
  await expect(show.locator(".slide-text").first()).toBeVisible();
  await expect(show).toContainText("Slide 1 of 1");
  await expect.poll(async () => (await slideBox(page).boundingBox())?.width ?? 0).toBeGreaterThan(portraitWidth);
  await expectFitted(page, landscape);

  await page.setViewportSize(portrait);
  await expect(show).toBeVisible();
  await expect(show.locator(".slide-text").first()).toBeVisible();
  await expectFitted(page, portrait);

  // Speaker notes change the frame. Turning the phone again must not tear the show down.
  await page.keyboard.press("s");
  await expect(show.getByRole("complementary", { name: "Speaker notes" })).toBeVisible();
  await page.setViewportSize(landscape);
  await expect(show).toBeVisible();
  await expect(show.getByRole("complementary", { name: "Speaker notes" })).toBeVisible();
  await expect(show.locator(".slide-text").first()).toBeVisible();
  const notesBox = await slideBox(page).boundingBox();
  expect(notesBox).not.toBeNull();
  expect(notesBox!.x + notesBox!.width).toBeLessThanOrEqual(landscape.width + 2);
  expect(notesBox!.y + notesBox!.height).toBeLessThanOrEqual(landscape.height + 2);

  await page.keyboard.press("Escape");
  await expect(show).toHaveCount(0);
  expect(errors).toEqual([]);
});
