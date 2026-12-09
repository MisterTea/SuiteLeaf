import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

/** The running preview server connects with DATABASE_URL. Prefer that over
 * an unpooled URL, which can carry query options this Postgres client rejects. */
const ORDER = [
  "DATABASE_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
];

export function isPostgresUrl(value) {
  return typeof value === "string" && /^postgres(ql)?:\/\//.test(value);
}

export function chooseDatabaseUrl(env) {
  const key = ORDER.find((name) => isPostgresUrl(env[name]));
  return key ? { key, url: env[key] } : null;
}

function describe(env) {
  const names = Object.keys(env).filter((key) => /DATABASE|POSTGRES/i.test(key));
  if (!names.length) return "no DATABASE_* or POSTGRES_* variables were in the pulled Preview environment";
  return names
    .map((key) => `${key}: length ${String(env[key] ?? "").length}, postgres URL ${isPostgresUrl(env[key])}`)
    .join("\n");
}

function migrate(envFile) {
  const env = parseEnv(readFileSync(envFile, "utf8"));
  const chosen = chooseDatabaseUrl(env);
  if (!chosen) {
    console.error("No Postgres URL was readable from the Vercel Preview environment.");
    console.error(describe(env));
    console.error(
      "vercel pull must return DATABASE_URL as a postgres:// or postgresql:// URL. If that variable is sensitive and the CLI cannot read it, add the Neon URL as the GitHub environment secret PREVIEW_DATABASE_URL on vercel-preview.",
    );
    return 1;
  }
  const childEnv = { ...process.env, DATABASE_URL: chosen.url };
  delete childEnv.DATABASE_URL_UNPOOLED;
  const result = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "-e",
      "DATABASE_URL",
      "--entrypoint",
      "suiteleaf-node",
      "suiteleaf-vercel:preview",
      "migrate-cloud",
    ],
    { env: childEnv, stdio: "inherit" },
  );
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const source = process.argv[2];
  if (!source) {
    console.error("usage: preview-migrate-env.mjs <vercel-env-file>");
    process.exit(1);
  }
  process.exit(migrate(source));
}
