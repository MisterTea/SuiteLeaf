import { expect, test } from "@playwright/test";

for (const [width, locked] of [[320, false], [320, true], [390, true], [700, true], [1024, true]] as const) {
  test(`SuiteDrive top menubar, header actions, sort, and controls fit at ${width}px (${locked ? "locked" : "disconnect available"})`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.addInitScript((locked) => {
      if (!locked) {
        localStorage.setItem("suiteleaf:mode", JSON.stringify({
          kind: "cluster",
          serverUrl: location.origin,
        }));
      }
      localStorage.setItem("suiteleaf:node-session", JSON.stringify({
        url: location.origin,
        token: "layout-token",
        user: { id: "u1", name: "Ann", role: "admin" },
      }));
    }, locked);
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      const body = path === "/api/node/info"
        ? (locked ? { name: "SuiteLeaf node", mode: "cluster", auth: { enabled: true } } : {})
        : path === "/api/auth/get-session"
          ? { session: {}, user: { id: "u1", name: "Ann", role: "admin" } }
          : {
              items: path === "/api/drive/items" ? [
                {
                  id: "presentation",
                  kind: "file",
                  name: "Presentation.slslides",
                  size: 4096,
                  role: "owner",
                  available: true,
                  updatedAt: "2026-10-02T10:00:00.000Z",
                },
                {
                  id: "notes",
                  kind: "file",
                  name: "Notes.sldoc",
                  size: 256,
                  role: "owner",
                  available: true,
                  updatedAt: "2026-10-05T10:00:00.000Z",
                },
              ] : [],
              folders: [],
              notices: [],
            };
      return route.fulfill({ json: body });
    });
    await page.goto("/");

    // Workspace heading removed; New button is the topmost item in main
    await expect(page.locator(".cluster-note")).toHaveCount(0);
    await expect(page.locator(".sidebar")).toHaveCount(0);
    const menubar = page.locator("header.cluster-menubar");
    await expect(menubar).toBeVisible();
    await expect(menubar.getByRole("button", { name: "Mail" })).toHaveCount(0);
    const adminBtn = menubar.getByRole("button", { name: "Admin" });
    const logo = menubar.locator(".logo");
    const chip = menubar.locator(".account-chip");
    await expect(adminBtn).toBeVisible();
    const logoBox = (await logo.boundingBox())!;
    const adminBox = (await adminBtn.boundingBox())!;
    const chipBox = (await chip.boundingBox())!;
    const centerY = (box: { y: number; height: number }) => box.y + box.height / 2;
    expect(Math.abs(centerY(adminBox) - centerY(logoBox))).toBeLessThanOrEqual(1.5);
    expect(Math.abs(centerY(chipBox) - centerY(logoBox))).toBeLessThanOrEqual(1.5);
    const newBtn = page.getByRole("button", { name: "New", exact: true });
    await expect(newBtn).toBeVisible();
    const menubarBox = (await menubar.boundingBox())!;
    const newBox = (await newBtn.boundingBox())!;
    expect(newBox.y).toBeGreaterThanOrEqual(menubarBox.y + menubarBox.height - 1);

    // AI button is to the right of the Import button; bug button floats at bottom-right
    const importBtn = page.getByRole("button", { name: "Import" });
    const aiBtn = page.locator(".file-section > header .ai-button");
    const bugBtn = page.locator(".debug-button-floating");
    await expect(importBtn).toBeVisible();
    await expect(aiBtn).toBeVisible();
    await expect(bugBtn).toBeVisible();
    const importBox = (await importBtn.boundingBox())!;
    const aiBox = (await aiBtn.boundingBox())!;
    const bugBox = (await bugBtn.boundingBox())!;
    expect(aiBox.x).toBeGreaterThanOrEqual(importBox.x + importBox.width - 1);
    expect(bugBox.x + bugBox.width).toBeGreaterThan(width - 40);
    expect(bugBox.y + bugBox.height).toBeGreaterThan(700 - 40);

    // Top menubar controls stay in viewport and fit without horizontal overflow
    const settings = menubar.getByRole("button", { name: "Settings", exact: true });
    const account = menubar.locator(".account-chip");
    const signOut = page.getByRole("button", { name: "Sign out", exact: true });
    await expect(settings).toBeInViewport({ ratio: 1 });
    const settingsBox = (await settings.boundingBox())!;
    const accountBox = (await account.boundingBox())!;
    expect(settingsBox.x + settingsBox.width).toBeLessThanOrEqual(accountBox.x);
    await expect(signOut).toBeInViewport({ ratio: 1 });
    if (!locked) {
      await expect(menubar.getByRole("button", { name: "Disconnect from server" })).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    if (width <= 700) {
      expect(settingsBox.width).toBeGreaterThanOrEqual(44);
      expect(settingsBox.height).toBeGreaterThanOrEqual(44);
      const target = (await signOut.boundingBox())!;
      expect(target.width).toBeGreaterThanOrEqual(44);
      expect(target.height).toBeGreaterThanOrEqual(44);
      for (const viewport of [
        { width, height: 520 },
        { width: 844, height: 390 },
        { width, height: 700 },
      ]) {
        await page.setViewportSize(viewport);
        await expect(signOut).toBeInViewport({ ratio: 1 });
      }
    }

    // Sticky top menubar remains visible while scrolling
    await page.evaluate(() => {
      document.body.style.paddingBottom = "100vh";
      window.scrollTo(0, 250);
    });
    const scrolled = await page.evaluate(() => window.scrollY);
    expect(scrolled).toBeGreaterThan(100);
    await expect(signOut).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => {
      document.body.style.paddingBottom = "";
      window.scrollTo(0, 0);
    });

    // Sort icon button and Select all checkbox sit on the same row just above the first item
    const sortBtn = page.getByRole("button", { name: "Sort" });
    const selectAll = page.getByRole("checkbox", { name: "Select all" });
    const firstItem = page.locator(".drive-list .drive-row").first();
    const firstCheckbox = firstItem.getByRole("checkbox");
    await expect(sortBtn).toBeVisible();
    await expect(selectAll).toBeVisible();
    await expect(firstItem).toBeVisible();
    await expect(firstCheckbox).toBeVisible();
    const sortBox = (await sortBtn.boundingBox())!;
    const selectAllBox = (await selectAll.boundingBox())!;
    const firstBox = (await firstItem.boundingBox())!;
    const firstCheckboxBox = (await firstCheckbox.boundingBox())!;
    expect(Math.abs(selectAllBox.y + selectAllBox.height / 2 - (sortBox.y + sortBox.height / 2))).toBeLessThan(6);
    expect(Math.abs(selectAllBox.x - firstCheckboxBox.x)).toBeLessThan(2);
    expect(sortBox.y + sortBox.height).toBeLessThanOrEqual(firstBox.y + 1);
    expect(firstBox.y - (sortBox.y + sortBox.height)).toBeLessThan(24);

    // Selecting all checks every row and shows bulk actions without horizontal overflow
    await selectAll.click();
    await expect(page.getByRole("toolbar", { name: "Selected items actions" })).toBeVisible();
    await expect(page.getByText("2 selected")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await selectAll.click();
    await expect(page.getByRole("toolbar", { name: "Selected items actions" })).toHaveCount(0);

    await sortBtn.click();
    await page.getByRole("menuitemradio", { name: "File size" }).click();
    await expect(page.locator(".drive-list .drive-item-name").first()).toHaveText("Presentation.slslides");

    const toolbar = page.locator(".drive-toolbar");
    await toolbar.scrollIntoViewIfNeeded();
    const bounds = (await toolbar.boundingBox())!;
    const buttons = toolbar.locator("button");
    await expect(buttons).toHaveCount(4);
    const rectangles = [];
    for (const button of await buttons.all()) {
      await expect(button).toBeInViewport();
      const rect = (await button.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(bounds.x - 1);
      expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
      rectangles.push(rect);
    }
    for (let i = 0; i < rectangles.length; i++) {
      for (let j = i + 1; j < rectangles.length; j++) {
        const a = rectangles[i]!;
        const b = rectangles[j]!;
        const overlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1
          && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;
        expect(overlap).toBe(false);
      }
    }
    if (width <= 390) expect(new Set(rectangles.map((rect) => Math.round(rect.y))).size).toBeGreaterThan(1);
    if (width === 390) {
      await page.screenshot({ path: "test-results/suitedrive-mobile-wrapped.png" });
      const trigger = page.getByRole("button", { name: "More actions for Presentation.slslides" });
      await trigger.evaluate((button) => {
        document.body.style.paddingBottom = "100vh";
        button.scrollIntoView({ block: "end" });
      });
      await trigger.click();
      const menu = page.getByRole("menu", { name: "Actions for Presentation.slslides" });
      await expect(menu).toBeInViewport({ ratio: 1 });
      expect((await menu.boundingBox())!.y).toBeLessThan((await trigger.boundingBox())!.y);
      await menu.getByRole("button", { name: "Rename Presentation.slslides" }).click();
      await expect(page.getByRole("dialog", { name: "Rename" })).toBeVisible();
    }
    if (!locked) {
      await settings.click();
      await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Back to files" }).click();
      await expect(settings).toBeVisible();
    }
  });
}

test("local home keeps the Settings gear at the right edge of the top bar", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route("**/api/node/info", (route) => route.fulfill({ json: {} }));
  await page.goto("/");

  const header = page.locator(".home-top");
  const settings = header.getByRole("button", { name: "Settings", exact: true });
  await expect(settings).toBeInViewport({ ratio: 1 });
  const headerBox = (await header.boundingBox())!;
  const settingsBox = (await settings.boundingBox())!;
  expect(Math.abs(settingsBox.x + settingsBox.width - headerBox.x - headerBox.width)).toBeLessThan(1);
  await settings.click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
});
