import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Vercel writes quoted values. Docker's --env-file keeps those quotes, and
 * Postgres then rejects the connection string. Keep only the two URLs. */
export function migrateEnv(text) {
  const wanted = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq);
    if (key !== "DATABASE_URL" && key !== "DATABASE_URL_UNPOOLED") continue;
    let value = trimmed.slice(eq + 1);
    if (
      value.length >= 2 &&
      (value[0] === '"' || value[0] === "'") &&
      value.at(-1) === value[0]
    )
      value = value.slice(1, -1);
    if (value) wanted.set(key, value);
  }
  if (!wanted.size)
    throw new Error(
      "The Vercel Preview environment has no DATABASE_URL or DATABASE_URL_UNPOOLED.",
    );
  return [...wanted].map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const source = process.argv[2];
  const dest = process.argv[3];
  if (!source || !dest) {
    console.error("usage: preview-migrate-env.mjs <vercel-env> <docker-env>");
    process.exit(1);
  }
  writeFileSync(dest, migrateEnv(readFileSync(source, "utf8")), { mode: 0o600 });
}
