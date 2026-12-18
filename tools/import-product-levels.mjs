import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'tools/product-data/levels-v0.5.json');
const source = JSON.parse(await readFile(sourcePath, 'utf8'));

assert.equal(source.meta.version, 'v0.5');
assert.equal(source.levels.length, source.meta.level_count);
assert.equal(source.levels.length, 20);

// Product coordinates are left-top/y-down. Runtime coordinates are bottom-left/
// y-up. Only geometry/field names are mapped; no gameplay values are changed.
const toRuntimeY = (y) => 11 - y;
const rows = source.levels.map((level) => {
  assert.equal(level.grid.length, 12, `${level.id}: row count`);
  assert.ok(level.grid.every((row) => [...row].length === 20), `${level.id}: row width`);
  // Keep product top-to-bottom row order. LevelLoader performs the single
  // rowIndex→runtimeY flip (y=11-rowIndex); explicit points use 11-y below.
  return level.grid.map((row) => row
    .replaceAll('F', '#')
    .replaceAll('W', 'X')
    // P is the product-source pit char (used by reworked L013); P→V preserves
    // its documented pit meaning in the formal schema.
    .replaceAll('P', 'V'));
});

const formalLevels = source.levels.map((level, index) => {
  assert.match(level.id, /^L\d{3}$/);
  assert.ok(['S1', 'S2'].includes(level.stage));
  assert.equal(level.target_type, 'T1 到达', `${level.id}: unexpected target`);
  assert.equal(level.limit_steps, null, `${level.id}: v0.5 is unlimited steps`);
  assert.equal(level.solver.matches_par, true);
  assert.equal(level.solver.min_ops, level.par_ops);
  // v0.5.2: L004 stays 8 (single stone, same macro length); L013 10→9 after
  // the no-stacking rework (pit-fill bridge + step stone to the pillar).
  assert.equal(level.par_ops, [4, 6, 7, 8, 9, 10, 11, 6, 12, 10, 6, 8, 9, 10, 11, 12, 13, 7, 14, 16][index]);
  assert.equal(level.magnet_preview, level.id === 'L010');

  return {
    schemaVersion: 1,
    id: level.id,
    name: level.name,
    source: 'product-data',
    width: 20,
    height: 12,
    rows: rows[index],
    player: { x: level.start.x, y: toRuntimeY(level.start.y) },
    exit: { x: level.exit.x, y: toRuntimeY(level.exit.y) },
    stones: level.stones.map((stone, stoneIndex) => ({
      // IDs are engineering-only stable identifiers; product order/material,
      // x and y are preserved. L010 has no extra magnet entity.
      id: `${level.id}-stone-${stoneIndex + 1}`,
      x: stone.x,
      y: toRuntimeY(stone.y),
      material: stone.material,
      // Preserve designer positions. In particular, S2 well stones must not
      // drop into the shaft before the player enters and hits them.
      awake: false,
    })),
    objective: { type: 'exit-only' },
    parOps: level.par_ops,
    limitSteps: level.limit_steps,
    targetType: level.target_type,
    hints: [level.goal],
    metadata: {
      world: level.stage,
      order: index + 1,
      chapter: level.chapter,
      magneticPreview: level.magnet_preview,
      originalLevelId: level.id,
      mechanisms: level.mechanisms,
      teaching: level.teaching,
      goal: level.goal,
      solver: level.solver,
      revision: level.revision,
      productGridOrigin: 'left-top',
      productCoordinate: source.meta.coordinate,
      productRuleset: level.solver.ruleset,
      mapping: 'y=11-productY; F→#; W→X; P→V; start→player; par_ops→parOps; target_type→targetType; limit_steps→limitSteps',
    },
  };
});

const formal = {
  schemaVersion: 1,
  productMeta: source.meta,
  levels: formalLevels,
};
const formalText = `${JSON.stringify(formal, null, 2)}\n`;
await writeFile(path.join(root, 'assets/level-data/formal.json'), formalText);
// TextAsset avoids JsonAsset deserialization changing large nested string
// arrays in some Creator/WeChat build caches. Bytes are identical by check.
await writeFile(path.join(root, 'assets/level-data/formal.txt'), formalText);

const manifest = {
  schemaVersion: 1,
  grid: { width: 20, height: 12 },
  sampleFile: 'test-data/samples (outside assets; Node verification only)',
  formalFile: 'formal',
  productSource: 'tools/product-data/levels-v0.5.json',
  productRuleset: source.meta.ruleset,
  notes: 'L001–L020 已接入。坐标由产品 left-top/y-down 映射为运行时 bottom-left/y-up。v0.5.2 重做 L004/L013 地形与石块：L004 移除同排第二块石（par 8 不变），L013 改为填坑+垫脚（par 10→9），20 关 par 总和 189；其余关卡 par、目标、limit_steps、石块与地形未改动。L010 magnet_preview 仅为背景标记，不创建磁石实体或交互。',
  formalSlots: formalLevels.map((level, index) => ({
    id: level.id,
    levelId: level.id,
    world: level.metadata.world,
    order: index + 1,
    status: 'ready',
    sourceFile: 'formal',
    parOps: level.parOps,
    magneticPreview: level.metadata.magneticPreview,
  })),
};
manifest.formalSlots.push({
  id: 'magnet-preview',
  levelId: 'L010',
  world: 'preview',
  order: 21,
  status: 'ready',
  sourceFile: 'formal',
  backgroundOnly: true,
});
await writeFile(path.join(root, 'assets/level-data/manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`Imported ${formalLevels.length} product levels; par=${formalLevels.reduce((sum, l) => sum + l.parOps, 0)} total.`);
console.log('Manifest: 20 ready formal slots + L010 background-only preview.');
