import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const configFile = ts.readConfigFile(new URL('../tsconfig.rules.json', import.meta.url).pathname, ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, process.cwd());
const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: false });
const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length || program.emit().emitSkipped) {
  throw new Error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => process.cwd(),
    getNewLine: () => '\n',
  }));
}
const { normalizeLevelFile } = require('../.tmp/rules/core/LevelLoader.js');
const { GameRules } = require('../.tmp/rules/core/GameRules.js');
const { FIXED_STEP_MS: STEP } = require('../.tmp/rules/core/LevelTypes.js');

const readJson = async (url) => JSON.parse(await readFile(url, 'utf8'));
const raw = await readJson(new URL('../assets/resources/levels/formal.json', import.meta.url));
const fixture = await readJson(new URL('./formal-replay-paths.json', import.meta.url));
const levels = normalizeLevelFile(raw, 'formal.json');
assert.equal(levels.length, 20);
const idle = { left: false, right: false };

function advance(game, ticks, input) {
  for (let i = 0; i < ticks; i++) game.advance(STEP, input);
  return game.drainEvents();
}

function settle(game) {
  // Cover the 95ms gravity step and any landing correction between actions.
  return advance(game, 12, idle);
}

function action(game, name) {
  settle(game);
  const before = game.snapshot();
  const dir = name.includes('left') ? -1 : name.includes('right') ? 1 : 0;
  const input = { left: dir < 0, right: dir > 0 };
  const events = [];
  if (name.startsWith('enter-')) {
    events.push(...advance(game, 1, input));
    events.push(...settle(game));
    return events;
  }
  if (name.startsWith('jump')) {
    game.jump();
    let wasAirborne = false;
    for (let i = 0; i < 60; i++) {
      events.push(...advance(game, 1, input));
      const state = game.snapshot();
      if (state.won) return events;
      if (wasAirborne && !state.player.airborne) break;
      wasAirborne ||= state.player.airborne;
    }
    events.push(...settle(game));
    return events;
  }
  if (dir === 0) return events;
  const contact = before.stones.some((stone) => stone.x === before.player.x + dir && stone.y === before.player.y);
  if (contact) {
    events.push(...advance(game, 10, input)); // ~167ms: one completed push
    events.push(...settle(game));
  } else {
    for (let i = 0; i < 18; i++) {
      events.push(...advance(game, 1, input));
      const state = game.snapshot();
      if (state.won) return events;
      if (state.player.x !== before.player.x || state.player.y !== before.player.y) break;
    }
    events.push(...settle(game));
  }
  return events;
}

// Loading, switching, restart and undo do not mutate authored level data.
for (let i = 0; i < levels.length; i++) {
  const game = new GameRules();
  game.load(levels[i]);
  const state = game.snapshot();
  assert.equal(state.levelId, `L${String(i + 1).padStart(3, '0')}`);
  assert.equal(state.stones.length, levels[i].stones.length);
  assert.equal(game.levelData.parOps, levels[i].parOps);
  assert.equal(game.levelData.targetType, 'T1 到达');
  assert.equal(game.levelData.limitSteps, null);
  if (i > 0) {
    game.load(levels[i - 1]);
    game.load(levels[i]);
    assert.equal(game.snapshot().levelId, state.levelId, 'switch resets current level');
  }
  game.jump();
  advance(game, 1, idle);
  game.undo();
  game.restart();
  assert.deepEqual(game.snapshot().player, state.player, `${state.levelId}: restart player`);
  assert.deepEqual(game.snapshot().stones, state.stones, `${state.levelId}: restart stones`);
}
console.log('PASS 20 levels load, switch, restart and undo');

const summaries = [];
for (const level of levels) {
  if (level.id === 'L014') continue; // Explicit repeated-hit path below.
  const path = fixture.paths[level.id];
  assert.ok(Array.isArray(path), `${level.id}: missing replay path`);
  const game = new GameRules();
  game.load(level);
  let events = [];
  for (const name of path) events.push(...action(game, name));
  const state = game.snapshot();
  if (state.won !== true) {
    console.error('FAILED PATH', level.id, path, `at ${state.player.x},${state.player.y}`, `exit ${level.exit.x},${level.exit.y}`, 'hits', state.hits, 'stones', state.stones.map((s) => [s.id, s.x, s.y, s.material]));
  }
  assert.equal(state.won, true, `${level.id}: fixed path did not reach exit at ${state.player.x},${state.player.y}`);
  const hits = state.hits;
  if (['L011', 'L013', 'L016', 'L017'].includes(level.id)) {
    assert.ok(hits >= 1, `${level.id}: expected at least one head hit`);
  }
  if (level.id === 'L010') {
    assert.equal(state.stones.length, level.stones.length, 'L010 has no magnet entity');
    assert.equal(level.metadata.magneticPreview, true);
  }
  summaries.push({ id: level.id, actions: path.length, parOps: level.parOps, hits, pushes: state.pushes });
}

// L014: enter the well, perform three consecutive material-only head hits,
// then jump right to the air exit. The exit jump may add a fourth hit; the
// requirement is specifically that the first three form the full cycle.
{
  const level = levels.find((item) => item.id === 'L014');
  const game = new GameRules();
  game.load(level);
  let events = [];
  for (let i = 0; i < 8; i++) events.push(...action(game, 'right'));
  events.push(...action(game, 'enter-right'));
  assert.equal(game.snapshot().player.x, 11);
  const materials = [];
  for (let i = 0; i < 3; i++) {
    const beforeHits = game.snapshot().hits;
    events.push(...action(game, 'jump'));
    const state = game.snapshot();
    assert.equal(state.hits, beforeHits + 1);
    materials.push(state.stones[0].material);
  }
  assert.deepEqual(materials, ['ice', 'bounce', 'normal']);
  events.push(...action(game, 'jump-right'));
  assert.equal(game.snapshot().won, true, 'L014 exit after three-state cycle');
  summaries.push({ id: 'L014', actions: 13, parOps: level.parOps, hits: game.snapshot().hits, pushes: 0, materials });
}

console.log('PASS 20 deterministic arrival paths; L011/L013/L016/L017 head-hit coverage and L014 three-state cycle');
console.log('NOTE paths are reachability evidence, not product BFS shortest-op or par-equivalence claims.');
for (const item of summaries) {
  console.log(`${item.id} par=${item.parOps} replayActions=${item.actions} hits=${item.hits} pushes=${item.pushes}${item.materials ? ` cycle=${item.materials.join('→')}` : ''}`);
}
