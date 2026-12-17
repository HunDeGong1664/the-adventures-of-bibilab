import { mkdir, writeFile, access } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const assets = join(root, 'assets');
const force = process.argv.includes('--force');

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

async function writeOnce(path, value) {
  if (!force && await exists(path)) return false;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
  return true;
}

const folderMeta = (uuid) => ({ ver: '1.2.0', importer: 'directory', imported: true, uuid, files: [], subMetas: {} });
const scriptMeta = (uuid, moduleId) => ({
  ver: '4.0.23', importer: 'typescript', imported: true, uuid, files: [], subMetas: {},
  userData: { moduleId: `project:///${moduleId}`, simulateGlobals: [] },
});
const jsonMeta = (uuid) => ({
  ver: '2.0.2', importer: 'json', imported: true, uuid, files: ['.json'], subMetas: {}, userData: {},
});
const sceneMeta = (uuid) => ({
  ver: '1.1.43', importer: 'scene', imported: true, uuid, files: ['.json'], subMetas: {}, userData: {},
});

const ids = {
  'assets': 'b1c0de01-0000-4000-8000-000000000001',
  'assets/level-data': 'b1c0de01-0000-4000-8000-000000000003',
  'assets/scripts': 'b1c0de01-0000-4000-8000-000000000004',
  'assets/scripts/core': 'b1c0de01-0000-4000-8000-000000000005',
  'assets/scripts/input': 'b1c0de01-0000-4000-8000-000000000006',
  'assets/scripts/platform': 'b1c0de01-0000-4000-8000-000000000007',
  'assets/scripts/render': 'b1c0de01-0000-4000-8000-000000000008',
  'assets/scripts/ui': 'b1c0de01-0000-4000-8000-000000000010',
  'assets/scenes': 'b1c0de01-0000-4000-8000-000000000009',
  'assets/scripts/GameMain.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000001',
  'assets/scripts/core/GameRules.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000002',
  'assets/scripts/core/LevelLoader.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000003',
  'assets/scripts/core/LevelManifest.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000004',
  'assets/scripts/core/LevelTypes.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000005',
  'assets/scripts/input/TouchControls.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000006',
  'assets/scripts/platform/PlatformConfig.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000007',
  'assets/scripts/render/GridRenderer.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000008',
  'assets/scripts/ui/ViewportLayout.ts': 'f05c1a10-7c42-4f4a-9a5e-0c50a5000010',
  'assets/level-data/formal.json': 'a05c1a10-7c42-4f4a-9a5e-0c50a5000002',
  'assets/level-data/manifest.json': 'a05c1a10-7c42-4f4a-9a5e-0c50a5000003',
  'assets/level-data/formal.txt': 'a05c1a10-7c42-4f4a-9a5e-0c50a5000005',
  'assets/scenes/main.scene': 'c05c1a10-7c42-4f4a-9a5e-0c50a5000001',
};

for (const [path, uuid] of Object.entries(ids)) {
  if (path.endsWith('.scene')) continue;
  const absolute = join(root, path);
  if (!await exists(absolute)) throw new Error(`Missing asset ${path}`);
  const stat = await import('node:fs/promises').then((fs) => fs.stat(absolute));
  const metaPath = `${absolute}.meta`;
  const value = stat.isDirectory()
    ? path === 'assets/level-data'
      ? {
          ...folderMeta(uuid),
          userData: {
            isBundle: true,
            bundleName: 'level-data',
            priority: 1,
            compressionType: 'subpackage',
            isRemoteBundle: false,
          },
        }
      : folderMeta(uuid)
    : path.endsWith('.ts')
      ? scriptMeta(uuid, path)
      : jsonMeta(uuid);
  await writeOnce(metaPath, value);
}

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

const gameMainUuid = ids['assets/scripts/GameMain.ts'];
const gameMainClass = compressUuid(gameMainUuid);
const sceneUuid = ids['assets/scenes/main.scene'];
const v3 = (x = 0, y = 0, z = 0) => ({ __type__: 'cc.Vec3', x, y, z });
const quat = () => ({ __type__: 'cc.Quat', x: 0, y: 0, z: 0, w: 1 });
const node = (name, parent, layer, children, components, x, y) => ({
  __type__: 'cc.Node', _name: name, _objFlags: 0,
  _parent: parent === null ? null : { __id__: parent },
  _children: children.map((id) => ({ __id__: id })), _active: true,
  _components: components.map((id) => ({ __id__: id })), _prefab: null,
  _lpos: v3(x, y, 0), _lrot: quat(), _lscale: v3(1, 1, 1),
  _layer: layer, _euler: v3(), _id: randomUUID().replaceAll('-', '').slice(0, 22),
});
const ui = (nodeId, w, h, x = 0.5, y = 0.5) => ({
  __type__: 'cc.UITransform', _name: '', _objFlags: 0, node: { __id__: nodeId },
  _enabled: true, __prefab: null, _priority: 0,
  _contentSize: { __type__: 'cc.Size', width: w, height: h },
  _anchorPoint: { __type__: 'cc.Vec2', x, y }, _id: randomUUID().toString().slice(0, 22),
});

// Index layout is fixed and asserted by tools/check-scene.mjs.
const objects = [];
objects.push({ __type__: 'cc.SceneAsset', _name: 'main', _objFlags: 0, _native: '', scene: { __id__: 1 }, asyncLoadAssets: false });
objects.push({
  __type__: 'cc.Scene', _name: 'main', _objFlags: 0, _parent: null,
  _children: [{ __id__: 2 }], _active: true, _components: [], _prefab: null,
  autoReleaseAssets: false, _globals: { __id__: 11 }, _id: sceneUuid,
});
objects.push(node('Canvas', 1, 33554432, [3], [7, 8, 9, 10], 480, 270));
objects.push(node('UICamera', 2, 33554432, [], [4], 0, 0));
objects.push({
  __type__: 'cc.Camera', _name: 'UICamera', _objFlags: 0, node: { __id__: 3 },
  _enabled: true, __prefab: null, _projection: 0, _priority: 1073741824,
  _fov: 45, _fovAxis: 0, _orthoHeight: 270, _near: 1, _far: 2000,
  _color: { __type__: 'cc.Color', r: 18, g: 25, b: 38, a: 255 },
  _depth: 1, _stencil: 0, _clearFlags: 7,
  _rect: { __type__: 'cc.Rect', x: 0, y: 0, width: 1, height: 1 },
  _aperture: 19, _shutter: 7, _iso: 0, _screenScale: 1,
  _visibility: 33554432, _targetTexture: null, _id: 'ui-camera-main',
});
objects.push(ui(2, 960, 540)); // 5 Canvas UITransform
objects.push({
  __type__: 'cc.Canvas', _name: '', _objFlags: 0, node: { __id__: 2 },
  _enabled: true, __prefab: null, _priority: 0, _targetTexture: null,
  _clearFlag: 0, _color: { __type__: 'cc.Color', r: 18, g: 25, b: 38, a: 255 },
  _renderMode: 0, _cameraComponent: { __id__: 4 }, _alignCanvasWithScreen: true,
  _id: 'canvas-main',
});
objects.push({
  __type__: 'cc.Widget', _name: '', _objFlags: 0, node: { __id__: 2 },
  _enabled: true, __prefab: null, _alignFlags: 45, _left: 0, _right: 0, _top: 0, _bottom: 0,
  _verticalCenter: 0, _horizontalCenter: 0, _isAbsLeft: true, _isAbsRight: true,
  _isAbsTop: true, _isAbsBottom: true, _isAbsHorizontalCenter: true, _isAbsVerticalCenter: true,
  _originalWidth: 0, _originalHeight: 0, _alignMode: 2, _lockFlags: 0, _id: 'canvas-widget',
});
objects.push({
  __type__: gameMainClass, _name: '', _objFlags: 0, node: { __id__: 2 },
  _enabled: true, __prefab: null, _id: 'game-main-component',
});
objects.push({
  __type__: 'cc.SceneGlobals', ambient: { __id__: 10 }, shadows: { __id__: 11 },
  _skybox: { __id__: 12 }, fog: { __id__: 13 }, octree: { __id__: 14 },
  lightProbeInfo: { __id__: 15 },
  bakedWithStationaryMainLight: false,
});
objects.push({ __type__: 'cc.AmbientInfo', _skyColorHDR: { __type__: 'cc.Vec4', x: 0.2, y: 0.5, z: 0.8, w: 0.520833 }, _skyIllumHDR: 20000, _groundAlbedoHDR: { __type__: 'cc.Vec4', x: 0.2, y: 0.2, z: 0.2, w: 1 }, _skyColorLDR: { __type__: 'cc.Vec4', x: 0.45, y: 0.6, z: 0.7, w: 0 }, _skyIllumLDR: 20000, _groundAlbedoLDR: { __type__: 'cc.Vec4', x: 0.2, y: 0.2, z: 0.2, w: 1 } });
objects.push({ __type__: 'cc.ShadowsInfo', _enabled: false, _type: 0, _normal: v3(0, 1, 0), _distance: 0, _planeBias: 1, _shadowColor: { __type__: 'cc.Color', r: 0, g: 0, b: 0, a: 76 }, _maxReceived: 4, _size: { __type__: 'cc.Vec2', x: 512, y: 512 } });
objects.push({ __type__: 'cc.SkyboxInfo', _envMapHDR: null, _envMapLDR: null, _diffuseMapHDR: null, _enabled: false, _useHDR: true, _editableMaterial: null, _reflectionHDR: null, _rotationAngle: 0 });
objects.push({ __type__: 'cc.FogInfo', _type: 0, _fogColor: { __type__: 'cc.Color', r: 200, g: 200, b: 200, a: 255 }, _enabled: false, _density: 0.3, _start: 0.5, _end: 300, _attens: 5, _fogTop: 1.5, _fogRange: 1.2, _accurate: false });
objects.push({ __type__: 'cc.OctreeInfo', _enabled: false, _minPos: v3(-1024, -1024, -1024), _maxPos: v3(1024, 1024, 1024), _depth: 8 });
objects.push({ __type__: 'cc.LightProbeInfo', _giScale: 1, _giSamples: 1024, _bounces: 2, _reduceRinging: 0, _showProbe: true, _showWireframe: true, _showConvex: false, _data: null, _lightProbeSphereVolume: 1 });

// Component indexes on Canvas must point at 5 (UITransform), 6 (Canvas), 7 (Widget), 8 (GameMain).
objects[2]._components = [5, 6, 7, 8].map((id) => ({ __id__: id }));
objects[2]._children = [{ __id__: 3 }];
objects[2]._prefab = null;
objects[1]._globals = { __id__: 9 };
// Rebuild globals indices cleanly: 9 SceneGlobals, 10 ambient, 11 shadows, ...
objects[9].ambient = { __id__: 10 };
objects[9].shadows = { __id__: 11 };
objects[9]._skybox = { __id__: 12 };
objects[9].fog = { __id__: 13 };
objects[9].octree = { __id__: 14 };
objects[9].lightProbeInfo = { __id__: 15 };

await writeOnce(join(root, 'assets/scenes/main.scene'), objects);
await writeOnce(`${join(root, 'assets/scenes/main.scene')}.meta`, sceneMeta(sceneUuid));
console.log(`GameMain compressed class: ${gameMainClass}`);
console.log('Project metadata generated (existing files preserved unless --force).');
