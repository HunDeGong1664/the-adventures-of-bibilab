import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';
import Ajv2020 from 'ajv/dist/2020.js';

const require = createRequire(import.meta.url);

// Compile the engine-independent loader for the current Node runtime.
const configFile = ts.readConfigFile(new URL('../tsconfig.rules.json', import.meta.url).pathname, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, process.cwd());
const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: false });
const emit = program.emit();
const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length || emit.emitSkipped) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => process.cwd(),
    getNewLine: () => '\n',
  }));
  process.exit(1);
}

const { normalizeLevelFile, parseLevelFileJson } = require('../.tmp/rules/core/LevelLoader.js');
const { validateManifest } = require('../.tmp/rules/core/LevelManifest.js');
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

const samplesJson = await readJson('./test-data/samples.json');
const formalJson = await readJson('../assets/level-data/formal.json');
const formalText = await readFile(new URL('../assets/level-data/formal.txt', import.meta.url), 'utf8');
const formalJsonText = await readFile(new URL('../assets/level-data/formal.json', import.meta.url), 'utf8');
const manifestJson = await readJson('../assets/level-data/manifest.json');
assert.equal(formalText, formalJsonText, 'formal.txt and formal.json must be byte-identical runtime/source representations');
const product = await readJson('./product-data/levels-v0.5.json');
const schema = await readJson('./level.schema.json');
assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
const ajv = new Ajv2020({ allErrors: true, strict: true });
const validateSchema = ajv.compile(schema);
for (const [name, json] of [['samples.json', samplesJson], ['formal.json', formalJson]]) {
  if (!validateSchema(json)) {
    throw new Error(`${name} does not match JSON Schema:\n${JSON.stringify(validateSchema.errors, null, 2)}`);
  }
}

const samples = normalizeLevelFile(samplesJson, 'samples.json');
const formal = normalizeLevelFile(formalJson, 'formal.json');
const formalFromText = parseLevelFileJson(formalText, 'formal.txt');
assert.deepEqual(formalFromText.map((level) => level.rows), formal.map((level) => level.rows));
const manifest = validateManifest(manifestJson);
assert.equal(samples.length, 3, 'three mechanism samples remain for rule regression');
assert.equal(formal.length, 20, 'all 20 product levels must be imported');
assert.equal(manifest.formalSlots.filter((slot) => slot.world !== 'preview').length, 20);
assert.equal(manifest.formalSlots.filter((slot) => slot.world === 'preview').length, 1);
assert.ok(manifest.formalSlots.filter((slot) => slot.world !== 'preview').every((slot) => slot.status === 'ready'));
assert.deepEqual(formal.map((level) => level.id), product.levels.map((level) => level.id));
assert.equal(formalJson.productMeta.version, product.meta.version);
assert.equal(formalJson.productMeta.level_count, 20);

const tileFromProduct = { F: 'ground', W: 'wall', P: 'pit', '.': 'empty' };
for (let index = 0; index < product.levels.length; index++) {
  const source = product.levels[index];
  const level = formal[index];
  const label = `${source.id}/${source.name}`;
  assert.equal(level.source, 'product-data', label);
  assert.equal(level.name, source.name, label);
  assert.equal(level.parOps, source.par_ops, `${label}: par changed`);
  assert.equal(level.limitSteps, source.limit_steps, `${label}: limit changed`);
  assert.equal(level.targetType, source.target_type, `${label}: target changed`);
  assert.equal(level.objective.type, 'exit-only', `${label}: T1 arrival`);
  assert.equal(level.metadata.world, source.stage, label);
  assert.equal(level.metadata.order, index + 1, label);
  assert.equal(level.metadata.magneticPreview, source.magnet_preview, label);
  assert.deepEqual(level.metadata.solver, source.solver, `${label}: solver metadata changed`);
  assert.deepEqual(level.metadata.revision, source.revision, `${label}: revision metadata changed`);
  assert.equal(level.player.x, source.start.x, `${label}: start x`);
  assert.equal(level.player.y, 11 - source.start.y, `${label}: start y mapping`);
  assert.equal(level.exit.x, source.exit.x, `${label}: exit x`);
  assert.equal(level.exit.y, 11 - source.exit.y, `${label}: exit y mapping`);
  assert.equal(level.stones.length, source.stones.length, `${label}: stone count`);
  source.grid.forEach((row, productY) => {
    [...row].forEach((char, x) => {
      const runtimeY = 11 - productY;
      const actual = level.grid[runtimeY * 20 + x];
      const expected = x === source.exit.x && runtimeY === 11 - source.exit.y
        ? 'exit'
        : tileFromProduct[char];
      assert.equal(actual, expected, `${label}: tile (${x},${productY})`);
    });
  });
  assert.equal(level.rows.length, 12, `${label}: runtime rows count`);
  assert.deepEqual(level.rows, formalJson.levels[index].rows, `${label}: rows changed during normalization`);
  source.grid.forEach((productRow, rowIndex) => {
    assert.equal(productRow.length, 20, `${label}: product source row ${rowIndex}`);
    assert.equal(level.rows[rowIndex].length, 20, `${label}: packaged row ${rowIndex} length`);
    assert.equal(level.rows[rowIndex], productRow.replaceAll('F', '#').replaceAll('W', 'X').replaceAll('P', 'V'), `${label}: packaged row ${rowIndex} differs from product mapping`);
    assert.doesNotMatch(level.rows[rowIndex], /[\r\t\uFEFF\u3000]/, `${label}: invisible/full-width character in row ${rowIndex}`);
  });
  source.stones.forEach((stone, stoneIndex) => {
    const actual = level.stones[stoneIndex];
    assert.equal(actual.x, stone.x, `${label}: stone ${stoneIndex + 1} x`);
    assert.equal(actual.y, 11 - stone.y, `${label}: stone ${stoneIndex + 1} y`);
    assert.equal(actual.material, stone.material, `${label}: stone ${stoneIndex + 1} material`);
  });
  const slot = manifest.formalSlots.find((entry) => entry.id === source.id);
  assert.ok(slot, `${label}: missing manifest slot`);
  assert.equal(slot.levelId, source.id, label);
  assert.equal(slot.world, source.stage, label);
  assert.equal(slot.order, index + 1, label);
  assert.equal(slot.parOps, source.par_ops, label);
  assert.equal(slot.status, 'ready', label);
  if (source.id === 'L010') {
    assert.equal(level.stones.some((stone) => /magnet/i.test(stone.id)), false, 'L010 has no magnet entity');
    assert.equal(level.stones.length, source.stones.length, 'L010 only retains its authored normal stone');
    const preview = manifest.formalSlots.find((entry) => entry.world === 'preview');
    assert.equal(preview.levelId, 'L010');
    assert.equal(preview.backgroundOnly, true);
  }
}

for (const level of [...samples, ...formal]) {
  assert.equal(level.grid.length, 240);
  assert.ok(level.exit);
  assert.ok(level.player);
  const solidAt = (x, y) => ['ground', 'wall'].includes(level.grid[y * 20 + x]);
  assert.equal(solidAt(level.player.x, level.player.y), false);
  assert.equal(solidAt(level.exit.x, level.exit.y), false);
}

console.log(`Level JSON OK: ${samples.length} mechanism samples, ${formal.length}/20 product levels, 1 L010 background preview slot.`);
console.log('Product fidelity OK: coordinates, tiles, start/exit, stones/materials, par, target, limit and solver metadata match.');
console.log('Schema JSON OK; runtime validation accepts both rows and sparse tiles.');
