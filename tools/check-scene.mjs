import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const scene = await readJson('../assets/scenes/main.scene');
const scriptMeta = await readJson('../assets/scripts/GameMain.ts.meta');
const sceneMeta = await readJson('../assets/scenes/main.scene.meta');
const builder = await readJson('../settings/v2/packages/builder.json');

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function compressUuid(uuid) {
  const hex = uuid.replaceAll('-', '');
  let result = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const value = parseInt(hex.slice(i, i + 3), 16);
    result += BASE64[(value >> 6) & 63] + BASE64[value & 63];
  }
  return result;
}

function walk(value, path) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, `${path}[${index}]`));
  } else if (value && typeof value === 'object') {
    if (Object.hasOwn(value, '__id__')) {
      assert.equal(typeof value.__id__, 'number', `${path}.__id__ must be numeric`);
      assert.ok(value.__id__ >= 0 && value.__id__ < scene.length, `${path}.__id__ out of range: ${value.__id__}`);
    }
    for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
  }
}
walk(scene, 'scene');

assert.equal(scene[0].__type__, 'cc.SceneAsset');
assert.equal(scene[0].scene.__id__, 1);
assert.equal(scene[1].__type__, 'cc.Scene');
assert.equal(scene[1]._globals.__id__, 9);
assert.equal(scene[2].__type__, 'cc.Node');
assert.equal(scene[2]._name, 'Canvas');
assert.deepEqual(scene[2]._components.map((ref) => scene[ref.__id__].__type__), [
  'cc.UITransform', 'cc.Canvas', 'cc.Widget', compressUuid(scriptMeta.uuid),
]);
const canvas = scene[6];
assert.equal(canvas.__type__, 'cc.Canvas');
assert.equal(scene[canvas._cameraComponent.__id__].__type__, 'cc.Camera');
assert.equal(scene[canvas._cameraComponent.__id__]._projection, 0);
assert.equal(builder.common.startScene, sceneMeta.uuid);
assert.equal(builder.wechatgame.orientation, 'landscape');
assert.equal(builder.common.designResolution.width, 1200);
assert.equal(builder.common.designResolution.height, 720);
assert.deepEqual(scene[2]._lpos, { __type__: 'cc.Vec3', x: 600, y: 360, z: 0 });
assert.equal(scene[5]._contentSize.width, 1200);
assert.equal(scene[5]._contentSize.height, 720);
assert.equal(scene[4]._orthoHeight, 360);
assert.equal(scene[4]._visibility, 33554432);
assert.equal(scene[4]._clearFlags, 7);
assert.deepEqual(
  { r: scene[4]._color.r, g: scene[4]._color.g, b: scene[4]._color.b },
  { r: 13, g: 27, b: 43 },
  'deep-blue cave clear color',
);
assert.equal(scene[2]._active, true);
assert.equal(scene[8]._enabled, true);
const projectSettings = await readJson('../settings/v2/packages/project.json');
assert.equal(projectSettings.general.designResolution.width, 1200);
assert.equal(projectSettings.general.designResolution.height, 720);
assert.equal(projectSettings.general.designResolution.fitWidth, false);
assert.equal(projectSettings.general.designResolution.fitHeight, true);
const orientationTemplate = await readJson('../build-templates/wechatgame/game.json');
assert.equal(orientationTemplate.deviceOrientation, 'landscape');

for (const componentIndex of [5, 6, 7, 8]) {
  assert.equal(scene[componentIndex].node.__id__, 2, `object ${componentIndex} must belong to Canvas`);
}
assert.equal(scene[4].node.__id__, 3, 'UICamera component must belong to UICamera node');
assert.equal(scene[3]._parent.__id__, 2);
assert.ok(scene[2]._children.some((ref) => ref.__id__ === 3));
console.log(`Scene JSON OK: ${scene.length} objects, GameMain class ${compressUuid(scriptMeta.uuid)}, all __id__ references in range.`);
console.log('This does not replace importing/opening the scene in Cocos Creator 3.8.8.');
