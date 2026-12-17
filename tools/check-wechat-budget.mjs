import { readdir, stat, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const buildDir = resolve(process.argv[2] ?? 'build/wechatgame');
const MAIN_LIMIT = 4 * 1024 * 1024;
const MAIN_TARGET = 3.6 * 1024 * 1024;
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
const groups = new Map();
const fileRecords = [];
const addGroup = (name, bytes) => groups.set(name, (groups.get(name) ?? 0) + bytes);
const classify = (relativePath) => {
  const normalized = relativePath.replaceAll('\\', '/');
  if (/\.map$/i.test(normalized)) return 'source maps';
  if (/(^|\/)cocos-js\//.test(normalized) || /(^|\/)engine[^/]*\.js$/i.test(normalized)) return 'engine JS';
  if (/(^|\/)src\//.test(normalized) || /(^|\/)assets\/main\//.test(normalized)) return 'project JS/main assets';
  if (/(^|\/)assets\//.test(normalized)) return 'other main assets/bundles';
  if (/\.(png|jpe?g|webp|pvr|ktx|astc)$/i.test(normalized)) return 'images/textures';
  if (/\.(mp3|ogg|wav|m4a|aac)$/i.test(normalized)) return 'audio';
  return 'runtime config/other';
};
const scanMain = async (directory, prefix = '') => {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.name === 'subpackages' || subpackageRoots.includes(relativePath)) continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) await scanMain(absolute, relativePath);
    else if (entry.isFile()) {
      const bytes = (await stat(absolute)).size;
      mainBytes += bytes;
      addGroup(classify(relativePath), bytes);
      fileRecords.push({ path: relativePath, bytes });
    }
  }
};
await scanMain(buildDir);

let failed = false;
const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;
const mib = (bytes) => `${(bytes / 1024 / 1024).toFixed(3)} MiB`;
console.log(`Main package (uncompressed files): ${mib(mainBytes)} / 4 MiB; target <= ${mib(MAIN_TARGET)}`);
console.log('Main-package composition (uncompressed bytes; WeChat may report packed/source size differently):');
for (const [name, bytes] of [...groups.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${name}: ${kib(bytes)}`);
}
console.log('Largest main-package files:');
for (const file of fileRecords.sort((a, b) => b.bytes - a.bytes).slice(0, 15)) {
  console.log(`  ${kib(file.bytes).padStart(12)}  ${file.path}`);
}
if (mainBytes > MAIN_LIMIT) failed = true;
let targetMet = mainBytes <= MAIN_TARGET;
if (mainBytes > MAIN_TARGET) {
  console.log(`TARGET_GAP: need at least ${kib(mainBytes - MAIN_TARGET)} less uncompressed main-package data to reach 3.6 MiB.`);
}
for (const root of subpackageRoots) {
  const bytes = await directoryBytes(join(buildDir, root));
  console.log(`Subpackage ${root}: ${mib(bytes)} / 20 MiB`);
  if (bytes > SUBPACKAGE_LIMIT) failed = true;
}
if (!subpackageRoots.length) console.log('No subpackages configured; the 20 MiB subpackage budget is not applicable yet.');
const sourceMaps = fileRecords.filter((file) => /\.map$/i.test(file.path));
const sampleFiles = fileRecords.filter((file) => /samples\.json$/i.test(file.path));
if (sourceMaps.length) {
  console.log(`WARNING: ${sourceMaps.length} source map(s) remain in the main package; disable Source Maps for release.`);
}
if (sampleFiles.length) {
  console.log(`WARNING: mechanism samples are still in the main package: ${sampleFiles.map((file) => file.path).join(', ')}`);
}
// Validate the actual packaged level payload when its source JSON/TextAsset
// files are present. Cocos may merge/minify other assets, so absence is not a
// failure here; check-package validates the authoritative source in that case.
const packagedLevelFiles = fileRecords
  .map((file) => file.path)
  .filter((path) => /(^|\/)(formal\.json|formal\.txt)$/i.test(path));
for (const root of subpackageRoots) {
  const collect = async (directory, prefix) => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await collect(absolute, relative);
      else if (/(^|\/)(formal\.json|formal\.txt)$/i.test(entry.name)) packagedLevelFiles.push(relative);
    }
  };
  await collect(join(buildDir, root), root);
}
let packagedRowsChecked = 0;
for (const relativePath of packagedLevelFiles) {
  const absolute = join(buildDir, relativePath);
  const text = await readFile(absolute, 'utf8');
  let data;
  try { data = JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text); }
  catch (error) {
    console.log(`PACKAGE_LEVEL_ERROR ${relativePath}: invalid JSON: ${error.message}`);
    failed = true;
    continue;
  }
  if (!Array.isArray(data.levels) || data.levels.length !== 20) {
    console.log(`PACKAGE_LEVEL_ERROR ${relativePath}: expected 20 levels`);
    failed = true;
    continue;
  }
  for (const level of data.levels) {
    if (!Array.isArray(level.rows) || level.rows.length !== 12) {
      console.log(`PACKAGE_LEVEL_ERROR ${relativePath} ${level.id}: rows count ${level.rows?.length}`);
      failed = true;
      continue;
    }
    level.rows.forEach((row, rowIndex) => {
      if (typeof row !== 'string' || row.length !== 20) {
        console.log(`PACKAGE_LEVEL_ERROR ${relativePath} ${level.id} row ${rowIndex}: type=${typeof row}, length=${row?.length}, preview=${JSON.stringify(String(row).slice(0, 40))}`);
        failed = true;
      } else packagedRowsChecked++;
    });
  }
}
if (packagedLevelFiles.length) {
  console.log(`Packaged level data: ${packagedLevelFiles.length} formal file(s), ${packagedRowsChecked} rows passed 12×20 validation.`);
} else {
  console.log('Packaged level data: raw formal.json/txt not found under that exact name (Cocos may have serialized/merged it); source-package validation still runs in npm run verify.');
}

if (targetMet && !sourceMaps.length && !sampleFiles.length && !failed) {
  console.log('PASS: uncompressed main package is at or below 3.6 MiB with no main-package samples/source maps.');
}
console.log(`game.json orientation: ${gameJson.deviceOrientation ?? gameJson.orientation ?? 'not-found'}`);
if ((gameJson.deviceOrientation ?? gameJson.orientation) !== 'landscape') {
  console.error('PACKAGE_CONFIG_ERROR: orientation is not landscape in generated game.json.');
  failed = true;
} else {
  console.log('PASS generated game.json deviceOrientation=landscape');
}
const projectConfigPath = join(buildDir, 'project.config.json');
try {
  const projectConfig = JSON.parse(await readFile(projectConfigPath, 'utf8'));
  console.log(`project.config.json: appid=${projectConfig.appid ?? 'not-set'}; orientation overrides are not a standard project.config.json field; verify simulator orientation separately.`);
} catch {
  console.log('project.config.json not found or unreadable; no orientation override detected by this script.');
}
if (failed) process.exitCode = 1;
