import { readdir, stat, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const buildDir = resolve(process.argv[2] ?? 'build/wechatgame');
const MAIN_LIMIT = 4 * 1024 * 1024;
const SUBPACKAGE_LIMIT = 20 * 1024 * 1024;

async function exists(path) {
  try { await stat(path); return true; } catch { return false; }
}

async function directoryBytes(path) {
  let total = 0;
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = join(path, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(absolute);
    else if (entry.isFile()) total += (await stat(absolute)).size;
  }
  return total;
}

if (!await exists(buildDir)) {
  console.error(`NO_BUILD: ${buildDir} does not exist. Build with Cocos Creator 3.8.8 first; package size was not verified.`);
  process.exit(2);
}

const gameJsonPath = join(buildDir, 'game.json');
if (!await exists(gameJsonPath)) {
  console.error(`INVALID_BUILD: ${gameJsonPath} missing; pass the actual WeChat output directory.`);
  process.exit(2);
}

const gameJson = JSON.parse(await readFile(gameJsonPath, 'utf8'));
const subpackages = Array.isArray(gameJson.subpackages) ? gameJson.subpackages : [];
const subpackageRoots = subpackages.map((entry) => String(entry.root).replace(/^\/+|\/+$/g, ''));
let mainBytes = 0;
const mainEntries = await readdir(buildDir, { withFileTypes: true });
for (const entry of mainEntries) {
  if (entry.name === 'subpackages' || subpackageRoots.includes(entry.name)) continue;
  const absolute = join(buildDir, entry.name);
  if (entry.isDirectory()) mainBytes += await directoryBytes(absolute);
  else if (entry.isFile()) mainBytes += (await stat(absolute)).size;
}

let failed = false;
const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(3)} MiB`;
console.log(`Main package (uncompressed files): ${mib(mainBytes)} / 4 MiB`);
if (mainBytes > MAIN_LIMIT) failed = true;
for (const root of subpackageRoots) {
  const bytes = await directoryBytes(join(buildDir, root));
  console.log(`Subpackage ${root}: ${mib(bytes)} / 20 MiB`);
  if (bytes > SUBPACKAGE_LIMIT) failed = true;
}
if (!subpackageRoots.length) console.log('No subpackages configured; the 20 MiB subpackage budget is not applicable yet.');
console.log(`game.json orientation: ${gameJson.deviceOrientation ?? gameJson.orientation ?? 'not-found'}`);
if ((gameJson.deviceOrientation ?? gameJson.orientation) !== 'landscape') {
  console.error('WARNING: orientation is not landscape in generated game.json.');
}
if (failed) process.exitCode = 1;
