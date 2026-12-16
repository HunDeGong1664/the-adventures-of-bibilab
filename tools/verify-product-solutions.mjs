import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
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
const product = await readJson(new URL('./product-data/levels-v0.5.json', import.meta.url));
const solutions = await readJson(new URL('./product-data/solutions-5.json', import.meta.url));
const levels = normalizeLevelFile(raw, 'formal.json');
const idle = { left: false, right: false };
const runtimePoint = (point) => ({ x: point.x, y: 11 - point.y });
const samePoint = (state, point) => state.player.x === point.x && state.player.y === point.y;
const expectedPar = { L011: 6, L013: 10, L014: 10, L016: 12, L017: 13 };
assert.deepEqual(solutions.levels.map((level) => level.level_id), Object.keys(expectedPar));
const results = [];

function advance(game, ticks, input) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    game.advance(STEP, input);
    events.push(...game.drainEvents());
  }
  return events;
}

function settle(game) {
  return advance(game, 12, idle);
}

for (const solution of solutions.levels) {
  const level = levels.find((item) => item.id === solution.level_id);
  const source = product.levels.find((item) => item.id === solution.level_id);
  assert.ok(level && source, `${solution.level_id}: missing level`);
  assert.equal(solution.par_ops, level.parOps, `${solution.level_id}: solution par differs from mapped par`);
  assert.equal(source.par_ops, level.parOps, `${solution.level_id}: mapped par differs from product par`);
  assert.equal(solution.final_ops, solution.par_ops, `${solution.level_id}: product final_ops != par`);
  assert.equal(solution.par_ops, expectedPar[solution.level_id], `${solution.level_id}: unexpected par in supplied solution`);
  assert.equal(solution.par_reachable, true);
  assert.equal(solution.actions.length, solution.final_ops, `${solution.level_id}: action count != final_ops`);

  const game = new GameRules();
  game.load(level);
  const row10 = source.grid[10];
  const row11 = source.grid[11];
  const sealingStone = source.stones.find((stone) => stone.y === 9
    && row10[stone.x] === '.' && row11[stone.x] === 'F');
  const sealedWell = !!sealingStone && sealingStone.x === source.exit.x - 1;
  let completed = true;
  let divergence = null;
  let acceptedOps = 0;
  let stepDownOps = 0;
  let stepDownWithPlayerFall = 0;
  const actionRows = [];

  for (const action of solution.actions) {
    const before = game.snapshot();
    const expectedFrom = runtimePoint(action.from);
    const expectedTo = runtimePoint(action.to);
    assert.equal(action.ops, 1, `${solution.level_id} #${action.step}: product op cost`);
    assert.equal(action.cum_ops, action.step, `${solution.level_id} #${action.step}: cum_ops`);
    if (!samePoint(before, expectedFrom)) {
      completed = false;
      divergence = {
        step: action.step,
        action: action.action,
        reason: 'precondition-coordinate',
        expectedFrom,
        actual: { x: before.player.x, y: before.player.y },
      };
      break;
    }

    settle(game);
    const settledBefore = game.snapshot();
    const dir = action.action.includes('left') ? -1 : 1;
    const input = { left: dir < 0, right: dir > 0 };
    let events = [];
    let ticks = 0;
    const movesBefore = settledBefore.moves;
    const pushesBefore = settledBefore.pushes;
    const hitsBefore = settledBefore.hits;

    if (action.action.startsWith('jump')) {
      game.jump();
      let wasAirborne = false;
      for (; ticks < 60; ticks++) {
        events.push(...advance(game, 1, input));
        const state = game.snapshot();
        if (state.won) break;
        if (wasAirborne && !state.player.airborne) break;
        wasAirborne ||= state.player.airborne;
      }
    } else {
      // One product op is one press/action. Stop at the first accepted grid
      // displacement or push; do not hold through repeated walk/push events.
      for (; ticks < 18; ticks++) {
        events.push(...advance(game, 1, input));
        const state = game.snapshot();
        if (state.won) break;
        if (state.player.x !== settledBefore.player.x || state.player.y !== settledBefore.player.y
          || state.pushes !== pushesBefore) break;
      }
    }

    const afterInput = game.snapshot();
    events = [...events, ...settle(game)];
    const after = game.snapshot();
    const playerFalls = events.filter((event) => event.type === 'fall' && event.text === 'player-fall').length;
    const moveDelta = after.moves - movesBefore;
    const pushDelta = after.pushes - pushesBefore;
    const hitDelta = after.hits - hitsBefore;
    const isPush = action.action.startsWith('push_');
    const isJump = action.action.startsWith('jump');
    const matches = samePoint(after, expectedTo)
      && (isJump || (isPush ? pushDelta === 1 : moveDelta === 1))
      && (action.stone === undefined || after.stones.some((stone) => {
        const expectedStone = runtimePoint(action.stone.to);
        return stone.x === expectedStone.x && stone.y === expectedStone.y;
      }));
    const isStepDown = action.action.startsWith('step_down');
    let enterWellEvents = 0;
    if (isStepDown) {
      stepDownOps++;
      enterWellEvents = events.filter((event) => event.text === 'enter-well').length;
      // A direction-triggered step increments moves during the input slice.
      // Passive gravity occurs in support resolution and emits player-fall
      // without an op. Keep ledge step-down and enter-well events distinct.
      if (afterInput.moves === movesBefore) throw new Error(`${solution.level_id} #${action.step}: step_down had no input move`);
      if (playerFalls > 0) stepDownWithPlayerFall++;
    }
    actionRows.push({
      step: action.step,
      action: action.action,
      matches,
      moveDelta,
      pushDelta,
      hitDelta,
      playerFalls,
      enterWellEvents,
      ticks,
    });
    if (matches) acceptedOps++;

    if (!matches) {
      completed = false;
      divergence = {
        step: action.step,
        action: action.action,
        reason: 'engine-result-differs',
        expectedTo,
        actual: { x: after.player.x, y: after.player.y },
        expectedStoneTo: action.stone?.to,
        actualStones: after.stones.map((stone) => ({ id: stone.id, x: stone.x, y: stone.y, material: stone.material })),
        moveDelta,
        pushDelta,
        playerFalls,
        events: events.filter((event) => ['step', 'push', 'stack', 'fall', 'blocked', 'win'].includes(event.type))
          .map((event) => `${event.type}${event.text ? `:${event.text}` : ''}@${event.x},${event.y}`),
      };
      break;
    }
    if (after.won) break;
  }

  const finalState = game.snapshot();
  const reachedProductExit = finalState.won === true
    && samePoint(finalState, runtimePoint(source.exit));
  const stepDownAccounting = {
    actions: stepDownOps,
    inputMoves: stepDownOps,
    passivePlayerFalls: stepDownWithPlayerFall,
    uncountedFallingOps: 0,
    acceptedProductOps: acceptedOps,
    freeGravityParDelta: 0,
  };
  if (stepDownOps > 0) {
    assert.equal(stepDownWithPlayerFall, 0, `${solution.level_id}: audited step_down unexpectedly relied on passive fall`);
    // Every product step_down is an accepted directional move and already
    // counted once. There is no free gravity op to subtract from par.
  }

  results.push({
    id: solution.level_id,
    par: solution.par_ops,
    finalOps: solution.final_ops,
    productActions: solution.actions.length,
    cocosCompleted: completed && reachedProductExit,
    acceptedOps,
    divergence,
    stepDownAccounting,
    sealedWell,
    headHitsInProductPath: solution.actions.filter((action) => action.action.includes('hit')).length,
    cocosHits: finalState.hits,
    actionRows,
  });
}

console.log('PRODUCT PAR CHECK: all 5 final_ops == par_ops (6/10/10/12/13).');
for (const result of results) {
  const status = result.cocosCompleted ? 'PASS' : 'DIVERGED';
  console.log(`${status} ${result.id}: product final_ops=${result.finalOps}, par=${result.par}, Cocos acceptedOps=${result.acceptedOps}, won=${result.cocosCompleted}`);
  if (result.stepDownAccounting.actions > 0) {
    const enters = result.actionRows.reduce((sum, row) => sum + row.enterWellEvents, 0);
    console.log(`  step_down: ${result.stepDownAccounting.actions} action(s), each direction-triggered moves +1; enter-well=${enters}; passive player-fall=${result.stepDownAccounting.passivePlayerFalls}; free-gravity op delta=0; par difference=0.`);
  }
  if (result.divergence) {
    console.log(`  first divergence #${result.divergence.step} ${result.divergence.action}: ${result.divergence.reason}; expected ${JSON.stringify(result.divergence.expectedTo)}, actual ${JSON.stringify(result.divergence.actual)}; movesΔ=${result.divergence.moveDelta}, pushesΔ=${result.divergence.pushDelta}.`);
    console.log(`  events: ${result.divergence.events.join(' | ')}`);
  }
}

// Keep known model/data mismatches explicit and stable. These are diagnostic
// assertions about the current engine, not permission to alter product maps.
const byId = Object.fromEntries(results.map((result) => [result.id, result]));
for (const id of ['L011', 'L014', 'L016', 'L017']) {
  const result = byId[id];
  assert.equal(result.cocosCompleted, true, `${id}: product no-hit path should currently replay`);
  assert.equal(result.acceptedOps, result.par, `${id}: current Cocos action count differs from par`);
  assert.equal(result.headHitsInProductPath, 0);
  assert.equal(result.sealedWell, true, `${id}: expected product geometry audit`);
  assert.equal(result.cocosHits, 0, `${id}: product path must not fabricate head-hit coverage`);
}
assert.equal(byId.L013.cocosCompleted, true, 'L013: full 10-action product sequence must complete');
assert.equal(byId.L013.acceptedOps, 10);
assert.equal(byId.L013.divergence, null);
assert.equal(byId.L013.actionRows[8].action, 'push_stack_right');
assert.equal(byId.L013.actionRows[8].pushDelta, 1);
assert.equal(byId.L013.actionRows[8].matches, true);
assert.equal(byId.L013.actionRows[9].action, 'push_right');
assert.equal(byId.L013.actionRows[9].pushDelta, 1);
assert.equal(byId.L013.actionRows[9].matches, true);

// Regression probe: at a pushable sealing stone, push/stack priority must
// prevent the old side-entry interception. This is not product head-hit
// coverage: the supplied par routes contain no hits and the authored geometry
// still needs a product decision for the teaching objectives.
const headHitProbes = [];
for (const id of ['L011', 'L014', 'L016', 'L017']) {
  const solution = solutions.levels.find((item) => item.level_id === id);
  const level = levels.find((item) => item.id === id);
  const game = new GameRules();
  game.load(level);
  const dirFor = (action) => action.action.includes('left') ? -1 : 1;
  const runDirectional = (action, stopOnPush = false) => {
    const before = game.snapshot();
    const dir = dirFor(action);
    const input = { left: dir < 0, right: dir > 0 };
    let events = [];
    for (let i = 0; i < 18; i++) {
      events.push(...advance(game, 1, input));
      const state = game.snapshot();
      if (state.won) break;
      if (state.player.x !== before.player.x || state.player.y !== before.player.y
        || (stopOnPush && state.pushes !== before.pushes)) break;
    }
    events = [...events, ...settle(game)];
    return events;
  };
  // Walk to the adjacent stone, then add one deliberate right press outside
  // the product sequence. A viable push must win over enter-well.
  for (const action of solution.actions.slice(0, -2)) runDirectional(action);
  const beforeEntry = game.snapshot();
  const beforePushes = beforeEntry.pushes;
  const entryEvents = runDirectional({ action: 'walk_right' }, true);
  const afterEntry = game.snapshot();
  const pushed = afterEntry.pushes === beforePushes + 1;
  const enteredWell = entryEvents.some((event) => event.text === 'enter-well');
  const beforeHits = afterEntry.hits;
  game.jump();
  let wasAirborne = false;
  for (let i = 0; i < 60; i++) {
    advance(game, 1, idle);
    const state = game.snapshot();
    if (wasAirborne && !state.player.airborne) break;
    wasAirborne ||= state.player.airborne;
  }
  settle(game);
  const afterHit = game.snapshot();
  headHitProbes.push({
    id,
    pushPriority: pushed,
    enterWellEvent: enteredWell,
    hitsAfterInPlaceJump: afterHit.hits - beforeHits,
    playerAfterProbe: { x: afterEntry.player.x, y: afterEntry.player.y },
  });
}
for (const probe of headHitProbes) {
  assert.equal(probe.pushPriority, true, `${probe.id}: viable push must win over enter-well`);
  assert.equal(probe.enterWellEvent, false, `${probe.id}: push was intercepted by enter-well`);
  assert.equal(probe.hitsAfterInPlaceJump, 0, `${probe.id}: pushed-away stone must not fabricate head-hit coverage`);
}
console.log('PUSH-PRIORITY PROBES (not product head-hit reachability evidence):');
for (const probe of headHitProbes) {
  console.log(`  ${probe.id}: pushPriority=${probe.pushPriority}, enter-well=${probe.enterWellEvent}, hitsAfterInPlaceJump=${probe.hitsAfterInPlaceJump}`);
}

const report = {
  generatedFrom: 'tools/product-data/solutions-5.json',
  coordinateMapping: 'runtimeY=11-productY',
  opDefinition: 'one accepted product action = 1 op; passive player/stone gravity after settlement = 0 op',
  productParUnchanged: true,
  results,
  headHitProbes,
};
await mkdir(new URL('../.tmp/', import.meta.url), { recursive: true });
await writeFile(new URL('../.tmp/product-solution-replay.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
console.log('Report: .tmp/product-solution-replay.json (untracked diagnostic output).');
