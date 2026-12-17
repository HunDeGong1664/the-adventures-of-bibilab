import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const exists = async (path) => {
  try { await stat(new URL(path, import.meta.url)); return true; } catch { return false; }
};

const engine = await readJson('../settings/v2/packages/engine.json');
const builder = await readJson('../profiles/v2/packages/builder.json');
const sharedBuilder = await readJson('../settings/v2/packages/builder.json');
const release = await readJson('./build-wechatgame.release.json');
const bundleMeta = await readJson('../assets/level-data.meta');
const manifest = await readJson('../assets/level-data/manifest.json');

const selected = new Set(engine.modules.includeModules);
for (const required of ['base', 'gfx-webgl', 'gfx-webgl2', '2d', 'ui', 'graphics', 'audio', 'tween']) {
  assert.ok(selected.has(required), `engine module ${required} must remain enabled`);
}
for (const removed of ['3d', 'animation', 'skeletal-animation', 'particle', 'particle-2d', 'physics-cannon', 'physics-physx', 'physics-ammo', 'physics-2d-box2d', 'video', 'webview', 'spine-3.8', 'dragon-bones', 'tiled-map', 'profiler']) {
  assert.equal(selected.has(removed), false, `unused engine module ${removed} must not be included`);
}
assert.equal(builder.common.debug, false);
assert.equal(builder.common.sourceMaps, false);
assert.equal(builder.common.md5Cache, true);
assert.equal(builder.wechatgame.appid, 'wx0974c1e1c2d81033');
assert.equal(sharedBuilder.wechatgame.appid, builder.wechatgame.appid);
assert.equal(release.debug, false);
assert.equal(release.sourceMaps, false);
assert.equal(release.packages.wechatgame.appid, builder.wechatgame.appid);
assert.equal(builder.wechatgame.separateEngine, false, 'engine plugin does not reduce WeChat source-size accounting');

assert.equal(bundleMeta.userData.isBundle, true);
assert.equal(bundleMeta.userData.bundleName, 'level-data');
assert.equal(bundleMeta.userData.compressionType, 'subpackage');
assert.equal(bundleMeta.userData.isRemoteBundle, false);
assert.equal(manifest.formalSlots.length, 21);
assert.equal(await exists('../assets/resources'), false, 'empty resources directory and built-in resources bundle should be removed');
assert.equal(await exists('../assets/resources.meta'), false);
assert.equal(await exists('../assets/resources/levels/samples.json'), false);
assert.equal(await exists('../assets/level-data/samples.json'), false, 'samples must not be in a buildable bundle');
assert.equal(await exists('../assets/level-data/level.schema.json'), false);
assert.equal(await exists('../assets/level-data/formal.txt'), true, 'runtime must load raw TextAsset source');
assert.equal(await exists('../assets/level-data/formal.txt.meta'), true);

const bytes = async (path) => (await stat(new URL(path, import.meta.url))).size;
const formalBytes = await bytes('../assets/level-data/formal.json');
const manifestBytes = await bytes('../assets/level-data/manifest.json');
const sampleBytes = await bytes('./test-data/samples.json');
const schemaBytes = await bytes('./level.schema.json');
const movedToSubpackage = formalBytes + manifestBytes;
const excludedFromBuild = sampleBytes + schemaBytes;
console.log('PASS package config: trimmed engine modules, release flags, AppID and local level-data subpackage.');
console.log(`Exact source-byte relocation (not compressed build output): ${movedToSubpackage} bytes main → level-data subpackage.`);
console.log(`Exact source-byte exclusion from assets: ${excludedFromBuild} bytes (samples ${sampleBytes}, schema ${schemaBytes}).`);
console.log(`Combined JSON no longer eligible for main package: ${movedToSubpackage + excludedFromBuild} bytes (${((movedToSubpackage + excludedFromBuild) / 1024).toFixed(1)} KiB).`);
console.log('This is a source-asset calculation, NOT a measured 4549KB build breakdown or a guaranteed engine saving.');
console.log('Engine savings require a Cocos Creator release build and tools/check-wechat-budget.mjs on the actual output.');
