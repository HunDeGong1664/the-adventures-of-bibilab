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

const { normalizeLevelFile } = require('../.tmp/rules/core/LevelLoader.js');
const { validateManifest } = require('../.tmp/rules/core/LevelManifest.js');
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

const samplesJson = await readJson('../assets/resources/levels/samples.json');
const formalJson = await readJson('../assets/resources/levels/formal.json');
const manifestJson = await readJson('../assets/resources/levels/manifest.json');
const schema = await readJson('../assets/resources/levels/level.schema.json');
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
const manifest = validateManifest(manifestJson);
assert.equal(samples.length, 3, 'three mechanism samples are expected until original maps arrive');
assert.equal(formal.length, 0, 'formal 20 levels must remain empty until product provides them');
assert.equal(manifest.formalSlots.filter((slot) => slot.world !== 'preview').length, 20);
assert.equal(manifest.formalSlots.filter((slot) => slot.world === 'preview').length, 1);
assert.ok(manifest.formalSlots.every((slot) => slot.status === 'waiting-for-level-data'));

for (const level of [...samples, ...formal]) {
  assert.equal(level.grid.length, 240);
  assert.ok(level.exit);
  assert.ok(level.player);
  const solidAt = (x, y) => ['ground', 'wall'].includes(level.grid[y * 20 + x]);
  assert.equal(solidAt(level.player.x, level.player.y), false);
  assert.equal(solidAt(level.exit.x, level.exit.y), false);
}

console.log(`Level JSON OK: ${samples.length} mechanism samples, ${formal.length}/20 formal levels, 1 magnet preview slot.`);
console.log('Schema JSON OK; runtime validation accepts both rows and sparse tiles.');
