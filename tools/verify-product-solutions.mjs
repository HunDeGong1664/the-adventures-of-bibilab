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
const raw = await readJson(new URL('../assets/level-data/formal.json', import.meta.url));
const product = await readJson(new URL('./product-data/levels-v0.5.json', import.meta.url));
const solutions = await readJson(new URL('./product-data/solutions-5.json', import.meta.url));
const levels = normalizeLevelFile(raw, 'formal.json');
const idle = { left: false, right: false };
const runtimePoint = (point) => ({ x: point.x, y: 11 - point.y });
const samePoint = (state, point) => state.player.x === point.x && state.player.y === point.y;
// v0.5.2: L013 reworked from a 10-op stack sequence to a 9-op pit-fill +
// step-stone sequence; the other four audited levels keep their pars.
const expectedPar = { L011: 6, L013: 9, L014: 10, L016: 12, L017: 13 };
const expectedHitPoints = {
  L011: { x: 6, y: 9 },
  L014: { x: 10, y: 9 },
  L016: { x: 12, y: 9 },
  L017: { x: 13, y: 9 },
};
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
  const row9 = source.grid[9];
  const row10 = source.grid[10];
  const row11 = source.grid[11];
  const wellX = source.exit.x - 1;
  const wellOpen = row9[wellX] === '.' && row10[wellX] === '.' && row11[wellX] === 'F';
  const productHitPoint = solution.hit_reachable
    ? { x: source.stones[0].x, y: 9 }
    : null;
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
    wellOpen,
    productHitPoint,
    hitReachableByMetadata: solution.hit_reachable,
    hitInParPath: solution.hit_in_par_path,
    headHitsInProductPath: solution.actions.filter((action) => action.action.includes('hit')).length,
    cocosHits: finalState.hits,
    finalStones: finalState.stones.map((stone) => ({ id: stone.id, x: stone.x, y: stone.y, material: stone.material })),
    filledPits: [...finalState.filledPits],
    actionRows,
  });
}

console.log('PRODUCT PAR CHECK: all 5 final_ops == par_ops (6/9/10/12/13; L013 changed 10→9 in v0.5.2).');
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
  assert.equal(result.hitReachableByMetadata, true);
  assert.equal(result.hitInParPath, false);
  assert.equal(result.wellOpen, true, `${id}: revised v0.5.1 well must be open`);
  assert.deepEqual(result.productHitPoint, expectedHitPoints[id]);
  assert.equal(result.cocosHits, 0, `${id}: product par path contains no head hit`);
}
// v0.5.2 L013: no-same-row-stacking rework. The 9-op product sequence is a
// pit-fill bridge (stone A into the x=6 pit) followed by a step-stone push
// (stone B beside the x=10 pillar) and three jumps. It must contain neither
// a stack action nor a head hit, and it must win at the new exit (11,7).
assert.equal(byId.L013.cocosCompleted, true, 'L013: full 9-action pit-fill + step sequence must complete');
assert.equal(byId.L013.acceptedOps, 9);
assert.equal(byId.L013.divergence, null);
assert.equal(byId.L013.actionRows.length, 9);
assert.deepEqual(
  byId.L013.actionRows.map((row) => row.action),
  ['walk_right', 'walk_right', 'push_right', 'walk_right', 'walk_right', 'push_right', 'jump_right', 'jump_right', 'jump_right'],
  'L013: curated action shape',
);
assert.equal(byId.L013.actionRows[2].action, 'push_right');
assert.equal(byId.L013.actionRows[2].pushDelta, 1, 'L013 step 3 fills the pit with one push');
assert.equal(byId.L013.actionRows[2].matches, true);
assert.equal(byId.L013.actionRows[5].action, 'push_right');
assert.equal(byId.L013.actionRows[5].pushDelta, 1, 'L013 step 6 positions the step stone');
assert.equal(byId.L013.actionRows[5].matches, true);
assert.equal(byId.L013.actionRows[8].action, 'jump_right');
assert.equal(byId.L013.actionRows[8].matches, true);
assert.equal(byId.L013.headHitsInProductPath, 0, 'L013 no longer uses a head hit');
assert.equal(byId.L013.cocosHits, 0);
assert.equal(byId.L013.hitReachableByMetadata, false);
assert.equal(byId.L013.hitInParPath, false);
assert.equal(byId.L013.wellOpen, false, 'reworked L013 has no open head-hit well at exit.x-1');
assert.deepEqual(byId.L013.filledPits, ['6,1'], 'L013: exactly the runtime pit cell (6,1) is filled');
assert.deepEqual(
  byId.L013.finalStones.map((stone) => [stone.x, stone.y]),
  [[6, 1], [9, 2]],
  'L013: stone A rests inside the pit cell, stone B beside the pillar',
);

// v0.5.1 optional head-hit probes, deliberately outside the par sequence.
// Walk to the authored hit tile, jump in place once, and verify material-only
// hit behavior. L016 remains optional; no mandatory-hit rule is introduced.
const headHitProbes = [];
for (const id of ['L011', 'L014', 'L016', 'L017']) {
  const solution = solutions.levels.find((item) => item.level_id === id);
  const level = levels.find((item) => item.id === id);
  const game = new GameRules();
  game.load(level);
  const hitPoint = runtimePoint(expectedHitPoints[id]);
  const walkPrefix = solution.actions.slice(0, expectedHitPoints[id].x - 2);
  for (const action of walkPrefix) {
    const before = game.snapshot();
    assert.equal(before.player.x + 1, action.to.x, `${id}: probe prefix`);
    for (let i = 0; i < 18; i++) {
      advance(game, 1, { left: false, right: true });
      if (game.snapshot().player.x !== before.player.x) break;
    }
    settle(game);
  }
  const beforeHit = game.snapshot();
  assert.deepEqual([beforeHit.player.x, beforeHit.player.y], [hitPoint.x, hitPoint.y], `${id}: hit stance`);
  const stoneBefore = { x: beforeHit.stones[0].x, y: beforeHit.stones[0].y, material: beforeHit.stones[0].material };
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
    stance: expectedHitPoints[id],
    hits: afterHit.hits - beforeHit.hits,
    materialBefore: stoneBefore.material,
    materialAfter: afterHit.stones[0].material,
    stoneMoved: afterHit.stones[0].x !== stoneBefore.x || afterHit.stones[0].y !== stoneBefore.y,
    inParPath: false,
    mandatory: false,
  });
}
for (const probe of headHitProbes) {
  assert.equal(probe.hits, 1, `${probe.id}: optional head hit should be reachable`);
  assert.equal(probe.materialBefore, 'normal');
  assert.equal(probe.materialAfter, 'ice', `${probe.id}: first hit changes normal→ice`);
  assert.equal(probe.stoneMoved, false, `${probe.id}: hit is material-only`);
}
console.log('OPTIONAL HEAD-HIT PROBES (outside par; L016 is not mandatory):');
for (const probe of headHitProbes) {
  console.log(`  ${probe.id}: stance=${probe.stance.x},${probe.stance.y}, hits=${probe.hits}, ${probe.materialBefore}→${probe.materialAfter}, stoneMoved=${probe.stoneMoved}`);
}

const report = {
  generatedFrom: 'tools/product-data/solutions-5.json',
  coordinateMapping: 'runtimeY=11-productY',
  opDefinition: 'one accepted product action = 1 op; passive player/stone gravity after settlement = 0 op',
  productParUnchanged: false,
  parChangesInV052: { L013: { from: 10, to: 9, reason: 'reworked for no-same-row-stacking web-demo profile' } },
  results,
  headHitProbes,
};
await mkdir(new URL('../.tmp/', import.meta.url), { recursive: true });
await writeFile(new URL('../.tmp/product-solution-replay.json', import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
console.log('Report: .tmp/product-solution-replay.json (untracked diagnostic output).');
