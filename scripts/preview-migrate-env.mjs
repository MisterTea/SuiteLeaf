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

export function chooseDatabaseUrl(pulled, overrides = {}) {
  const candidates = [
    ["PREVIEW_DATABASE_URL_UNPOOLED", overrides.PREVIEW_DATABASE_URL_UNPOOLED],
    ["PREVIEW_DATABASE_URL", overrides.PREVIEW_DATABASE_URL],
    ...ORDER.map((name) => [name, pulled[name]]),
  ];
  const found = candidates.find(([, value]) => isPostgresUrl(value));
  return found ? { key: found[0], url: found[1] } : null;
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
  const chosen = chooseDatabaseUrl(env, process.env);
  if (!chosen) {
    const sensitive = ["DATABASE_URL", "DATABASE_URL_UNPOOLED"].filter(
      (key) => env[key] === "[SENSITIVE]",
    );
    console.error("No Postgres URL was readable from the Vercel Preview environment.");
    console.error(describe(env));
    if (sensitive.length) {
      console.error(
        `${sensitive.join(" and ")} ${sensitive.length > 1 ? "are" : "is"} Sensitive, so vercel pull writes [SENSITIVE] and cannot migrate.`,
      );
    }
    console.error(
      "In the Vercel project, change Preview DATABASE_URL and DATABASE_URL_UNPOOLED from Sensitive to Encrypted so this token can read them. Or add GitHub environment secret PREVIEW_DATABASE_URL_UNPOOLED on vercel-preview, set to the testing database's direct Neon URL. Then re-run this workflow.",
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
