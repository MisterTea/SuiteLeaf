import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const androidAppDir = resolve(scriptDir, "..");
const repoRoot = resolve(androidAppDir, "..", "..");
const gradleDir = join(androidAppDir, "android");

export function loadRepoEnv(rootDir = repoRoot, env = process.env) {
  const envFile = join(rootDir, ".env");
  if (!existsSync(envFile)) return false;

  if (env === process.env && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envFile);
    return true;
  }

  for (const rawLine of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (key in env) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }
  return true;
}

export function resolveAndroidBuildEnv(mode, { rootDir = repoRoot, env = { ...process.env } } = {}) {
  loadRepoEnv(rootDir, env);

  if (env.ANDROID_KEYSTORE_PATH && !isAbsolute(env.ANDROID_KEYSTORE_PATH)) {
    env.ANDROID_KEYSTORE_PATH = resolve(rootDir, env.ANDROID_KEYSTORE_PATH);
  }

  if (!env.JAVA_HOME && process.platform === "darwin") {
    const studioJbr = "/Applications/Android Studio.app/Contents/jbr/Contents/Home";
    if (existsSync(studioJbr)) env.JAVA_HOME = studioJbr;
  }

  if (!env.ANDROID_HOME && !env.ANDROID_SDK_ROOT && process.platform === "darwin") {
    const defaultSdk = join(homedir(), "Library", "Android", "sdk");
    if (existsSync(defaultSdk)) env.ANDROID_HOME = defaultSdk;
  }

  if (mode === "release") {
    const required = [
      "ANDROID_KEYSTORE_PATH",
      "ANDROID_KEYSTORE_PASSWORD",
      "ANDROID_KEY_ALIAS",
      "ANDROID_KEY_PASSWORD",
    ];
    const missing = required.filter((key) => !env[key]?.trim());
    if (missing.length > 0) {
      throw new Error(
        `Missing Android release signing variable(s): ${missing.join(", ")}. Set them in ${join(rootDir, ".env")} or the shell environment.`,
      );
    }
    if (!existsSync(env.ANDROID_KEYSTORE_PATH)) {
      throw new Error(`Android release keystore not found at ${env.ANDROID_KEYSTORE_PATH}`);
    }
  }

  return env;
}

function main() {
  const [rawMode = "debug", ...extraArgs] = process.argv.slice(2);
  const mode = rawMode.replace(/^--/, "").toLowerCase();
  if (mode !== "debug" && mode !== "release") {
    console.error(`Usage: node scripts/build-apk.mjs <debug|release> [gradle args...]`);
    process.exit(1);
  }

  const env = resolveAndroidBuildEnv(mode);
  const rootPkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  const version = env.SUITELEAF_RELEASE_VERSION || rootPkg.version || "0.1.0";
  const hasVersionProp = extraArgs.some((arg) => arg.startsWith("-PsuiteleafVersion="));
  const task = mode === "release" ? "assembleRelease" : "assembleDebug";
  const gradleArgs = [task, ...(hasVersionProp ? [] : [`-PsuiteleafVersion=${version}`]), ...extraArgs];

  const isWindows = process.platform === "win32";
  const command = isWindows ? join(gradleDir, "gradlew.bat") : "sh";
  const args = isWindows ? gradleArgs : [join(gradleDir, "gradlew"), ...gradleArgs];
  const result = spawnSync(command, args, {
    cwd: gradleDir,
    env,
    stdio: "inherit",
    shell: isWindows,
  });

  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
