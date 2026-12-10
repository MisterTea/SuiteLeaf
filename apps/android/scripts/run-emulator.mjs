import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { resolveAndroidBuildEnv } from "./build-apk.mjs";

const run = promisify(execFile);
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const apk = fileURLToPath(
  new URL(
    "../android/app/build/outputs/apk/debug/app-debug.apk",
    import.meta.url,
  ),
);
const env = resolveAndroidBuildEnv("debug");
const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
const windows = process.platform === "win32";
const adb = sdk
  ? join(sdk, "platform-tools", windows ? "adb.exe" : "adb")
  : "adb";
const emulator = sdk
  ? join(sdk, "emulator", windows ? "emulator.exe" : "emulator")
  : "emulator";

async function output(command, args, timeout = 10_000) {
  const { stdout } = await run(command, args, { env, timeout });
  return stdout.trim();
}

async function runningEmulators() {
  const devices = await output(adb, ["devices"]);
  return devices.split(/\r?\n/).flatMap((line) => {
    const match = /^(emulator-\d+)\s+device$/.exec(line.trim());
    return match ? [match[1]] : [];
  });
}

async function findEmulator(avd) {
  for (const serial of await runningEmulators()) {
    const name = await output(adb, ["-s", serial, "emu", "avd", "name"]).catch(
      () => "",
    );
    if (name.split(/\r?\n/)[0] === avd) return serial;
  }
}

async function waitForBoot(avd, serial, started) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (started && (started.exitCode !== null || started.signalCode !== null)) {
      throw new Error(
        `The emulator exited while starting ${avd}. Check the AVD in Android Studio.`,
      );
    }
    serial ??= await findEmulator(avd);
    if (serial) {
      const booted = await output(adb, [
        "-s",
        serial,
        "shell",
        "getprop",
        "sys.boot_completed",
      ]).catch(() => "");
      if (booted === "1") return serial;
    }
    await delay(1_000);
  }
  throw new Error(`Timed out waiting for ${avd || serial} to boot.`);
}

async function main() {
  const { values } = parseArgs({
    options: { avd: { type: "string" }, list: { type: "boolean" } },
  });
  const avds = (await output(emulator, ["-list-avds"]))
    .split(/\r?\n/)
    .filter(Boolean);
  if (values.list) {
    console.log(avds.join("\n") || "No Android Virtual Devices configured.");
    return;
  }

  let avd = values.avd;
  let serial;
  if (avd !== undefined) {
    if (!avds.includes(avd))
      throw new Error(
        `Unknown AVD "${avd}". Run npm run run:android -- --list for available names.`,
      );
    serial = await findEmulator(avd);
  } else {
    const running = await runningEmulators();
    if (running.length === 1) [serial] = running;
    else if (running.length === 0 && avds.length === 1) [avd] = avds;
    else if (avds.length === 0)
      throw new Error(
        "Create an Android Virtual Device in Android Studio first.",
      );
    else
      throw new Error(
        `Select an emulator with npm run run:android -- --avd <name>. Available AVDs: ${avds.join(", ")}`,
      );
  }

  const build = spawn(
    process.execPath,
    [process.env.npm_execpath, "run", "build:android"],
    {
      cwd: repoRoot,
      env,
      stdio: "inherit",
    },
  );
  const [status] = await once(build, "exit");
  if (status !== 0) throw new Error("The Android debug build failed.");

  let started;
  if (!serial) {
    serial = await findEmulator(avd);
    if (!serial) {
      console.log(`Starting Android emulator ${avd}...`);
      started = spawn(emulator, ["-avd", avd], {
        detached: true,
        env,
        stdio: "ignore",
      });
      await once(started, "spawn");
      started.unref();
    }
  }

  serial = await waitForBoot(avd, serial, started);
  console.log(`Installing SuiteLeaf on ${serial}...`);
  console.log(
    await output(adb, ["-s", serial, "install", "-r", "-t", apk], 120_000),
  );
  console.log(
    await output(
      adb,
      [
        "-s",
        serial,
        "shell",
        "am",
        "start",
        "-S",
        "-W",
        "-n",
        "app.suiteleaf.android/.MainActivity",
      ],
      60_000,
    ),
  );
}

main().catch((error) => {
  console.error(error.message);
  if (error.code === "ENOENT")
    console.error(
      "Set ANDROID_HOME to an Android SDK with Emulator and Platform-Tools installed.",
    );
  process.exitCode = 1;
});
