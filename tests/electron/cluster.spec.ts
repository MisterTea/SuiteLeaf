import { test, expect, _electron as electron } from "@playwright/test";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { createFile, type FileRecord } from "../../packages/core/src";

const binary = resolve("target/debug/suiteleaf-node");
const sidecar = resolve("services/auth/dist/server.mjs");

async function freePort() {
  return new Promise<number>((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
}

test("the desktop app works as a cluster client and can switch back", async () => {
  test.setTimeout(90_000);
  test.skip(
    !existsSync(binary) || !existsSync(sidecar),
    "Build first: cargo build -p suiteleaf-node && npm run build:auth",
  );
  const dir = await mkdtemp(join(tmpdir(), "suiteleaf-electron-cluster-"));
  const port = await freePort();
  const serverUrl = `http://127.0.0.1:${port}`;
  const config = join(dir, "server.toml");
  await writeFile(
    config,
    `[auth]\ncommand = ${JSON.stringify(["node", sidecar])}\n`,
  );
  const server = spawn(
    binary,
    [
      "run",
      "--init",
      "--config",
      config,
      "--data-dir",
      join(dir, "server"),
      "--http",
      `127.0.0.1:${port}`,
      "--public-url",
      serverUrl,
      "--listen",
      "/ip4/127.0.0.1/tcp/0",
    ],
    {
      env: {
        ...process.env,
        SUITELEAF_AUTH_SECRET: "electron-cluster-secret-0123456789abcdef",
        RUST_LOG: "warn",
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  try {
    await new Promise<void>((done, fail) => {
      server.once("exit", (code) => fail(new Error(`server exited (${code})`)));
      createInterface({ input: server.stdout! }).on("line", (line) => {
        if (line.startsWith("SUITELEAF_NODE_READY")) done();
      });
    });
    await expect
      .poll(
        async () =>
          (await (await fetch(`${serverUrl}/api/node/info`)).json()).auth
            .enabled,
        {
          timeout: 15000,
        },
      )
      .toBe(true);
    const settings = join(dir, "settings.json");
    await writeFile(
      settings,
      JSON.stringify({ mode: { kind: "cluster", serverUrl } }),
    );
    const library = join(dir, "library");
    const local = createFile("doc");
    local.title = "Kept locally";
    await mkdir(library);
    await writeFile(
      join(library, "library.json"),
      JSON.stringify([{ file: local, recovery: false }]),
    );
    const cachedFromDrive = async () =>
      (
        JSON.parse(
          await readFile(join(library, "library.json"), "utf8"),
        ) as FileRecord[]
      )
        .filter((r) => r.drive)
        .map((r) => r.file.title);
    const app = await electron.launch({
      args: [resolve("apps/desktop/out/main/index.js")],
      env: {
        ...process.env,
        SUITELEAF_TEST_DATA: library,
        SUITELEAF_SETTINGS: settings,
      },
    });
    try {
      const page = await app.firstWindow();
      // Wait for save completion without requiring a successful-save toast.
      const saveStatus = page.locator(".save-status");
      const card = page.getByLabel("Sign in to SuiteLeaf");
      const stored = () =>
        page.evaluate(() => localStorage.getItem("suiteleaf:node-session"));
      const me = async (token: string) =>
        (
          await fetch(`${serverUrl}/api/me`, {
            headers: { authorization: `Bearer ${token}` },
          })
        ).status;
      const reconnect = async () => {
        const settings = page.getByRole("button", { name: "Settings" });
        if (await settings.isVisible()) await settings.click();
        await page.getByRole("button", { name: "Connect to a server" }).click();
        const connect = page.getByRole("dialog", {
          name: "Connect to a SuiteLeaf server",
        });
        await connect.getByLabel("Server address").fill(serverUrl);
        await connect
          .getByRole("button", { name: "Connect", exact: true })
          .click();
        await card
          .getByLabel("Email or username", { exact: true })
          .fill("desk@example.com");
        await card
          .getByLabel("Password", { exact: true })
          .fill("correct-horse-battery");
        await card
          .getByRole("button", { name: "Sign in", exact: true })
          .click();
      };
      await card.getByRole("button", { name: "Create an account" }).click();
      await card.getByLabel("Email", { exact: true }).fill("desk@example.com");
      await card
        .getByLabel("Password", { exact: true })
        .fill("correct-horse-battery");
      await card.getByRole("button", { name: "Create account" }).click();
      await expect(
        page.getByRole("button", { name: "Sign out" }),
      ).toBeVisible();

      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("button", { name: "New spreadsheet" }).click();
      await page.getByLabel("File title").fill("Team budget");
      await expect(saveStatus).toHaveText("Saved to SuiteDrive", {
        timeout: 20000,
      });
      await page.getByRole("button", { name: "Back to files" }).click();
      await expect(
        page.getByRole("button", { name: "Team budget.slsheet", exact: true }),
      ).toBeVisible();

      const first = JSON.parse((await stored())!).token;
      expect(await me(first)).toBe(200);
      await page
        .getByRole("button", { name: "Disconnect from server" })
        .click();
      await expect(
        page.getByText("Your files, on this computer."),
      ).toBeVisible();
      await expect(page.getByRole("link", { name: /Team budget/ })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole("link", { name: /Kept locally/ }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Settings" }).click();
      await expect(
        page.getByRole("button", { name: "Connect to a server" }),
      ).toBeVisible();
      expect(await cachedFromDrive()).toEqual([]);
      // Disconnecting signs out, so the next connection asks for a password.
      expect(await stored()).toBeNull();
      expect(await me(first)).toBe(401);

      // Disconnecting from the Server menu saves the open file first.
      await reconnect();
      const budget = page.getByRole("button", { name: "Team budget.slsheet", exact: true });
      await budget.click({ button: "right" });
      const openingEditor = app.waitForEvent("window");
      await page
        .getByRole("button", { name: "Open Team budget.slsheet", exact: true })
        .click();
      const editor = await openingEditor;
      await expect(editor.locator(".save-status")).toHaveText("Saved to SuiteDrive", { timeout: 20000 });
      const tabStrip = editor.getByRole("tablist", { name: "Open documents" });
      await expect(tabStrip.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "false");
      await expect(tabStrip.getByRole("tab")).toHaveCount(2);
      await expect(budget).toBeVisible();
      await editor.getByRole("button", { name: "Back to files" }).click();
      const filesTabStrip = page.getByRole("tablist", { name: "Open documents" });
      await expect(filesTabStrip.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
      await expect(filesTabStrip.getByRole("tab")).toHaveCount(1);
      const reopeningEditor = app.waitForEvent("window");
      await budget.click();
      const reopened = await reopeningEditor;
      await expect(reopened.locator(".save-status")).toHaveText("Saved to SuiteDrive", { timeout: 20000 });
      const reopenedTabStrip = reopened.getByRole("tablist", { name: "Open documents" });
      await expect(reopenedTabStrip.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "false");
      await expect(reopenedTabStrip.getByRole("tab")).toHaveCount(2);
      await reopened.getByLabel("File title").fill("Team budget 2027");
      const second = JSON.parse((await stored())!).token;
      await app.evaluate(({ Menu }) => {
        const server = Menu.getApplicationMenu()!.items.find(
          (i) => i.label === "Server",
        )!;
        server
          .submenu!.items.find((i) => i.label.startsWith("Disconnect"))!
          .click();
      });
      await expect(
        page.getByText("Your files, on this computer."),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: /Kept locally/ }),
      ).toBeVisible();
      expect(await cachedFromDrive()).toEqual([]);
      expect(await stored()).toBeNull();
      expect(await me(second)).toBe(401);
      await reconnect();
      await expect(
        page.getByRole("button", {
          name: "Team budget 2027.slsheet",
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Team budget.slsheet", exact: true }),
      ).toHaveCount(0);
    } finally {
      await app.close();
    }
  } finally {
    server.kill();
  }
});
