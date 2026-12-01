import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { buildBlockMap } from "app-builder-lib/out/targets/blockmap/blockmap.js";
import { dump, load } from "js-yaml";

// Stapling changes the DMG bytes after electron-builder has generated its updater files.
const dmg = process.argv[2];
if (!dmg?.endsWith(".dmg"))
  throw new Error("Expected the path to a stapled DMG");

const manifestPath = join(dirname(dmg), "latest-mac.yml");
const manifest = load(await readFile(manifestPath, "utf8"));
const fileName = basename(dmg);
const dmgEntry = manifest?.files?.find((file) => file.url === fileName);
if (!dmgEntry)
  throw new Error(`The macOS update manifest has no entry for ${fileName}`);

const { size, sha512 } = await buildBlockMap(dmg, "gzip", `${dmg}.blockmap`);
dmgEntry.size = size;
dmgEntry.sha512 = sha512;
if (manifest.path === fileName) manifest.sha512 = sha512;

await writeFile(manifestPath, dump(manifest));
