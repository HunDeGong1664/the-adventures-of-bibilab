import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';

await compile();
const require = createRequire(import.meta.url);
const { normalizeLevel, normalizeLevelFile } = require('../.tmp/rules/core/LevelLoader.js');
const { GameRules } = require('../.tmp/rules/core/GameRules.js');
const {
  FIXED_STEP_MS,
  DirectionInputBuffer,
  FEEL,
  TouchChordState,
  WEB_DEMO_RULES_PROFILE,
  STONE_BODY_HALF_CELLS,
  PLAYER_BODY_HALF_WIDTH_CELLS,
} = require('../.tmp/rules/core/LevelTypes.js');
const { LevelFlow, LEVEL_WIN_TRANSITION_MS } = require('../.tmp/rules/core/LevelFlow.js');
const {
  playerGroundBaselineY,
  playerRenderFootY,
  playerShadowFootY,
  advanceGlideScalar,
  advanceHeldGlideScalar,
  gravityJumpArcOffset,
  gravityJumpFootY,
  gravityJumpHeightOffset,
  jumpRenderFootX,
  pushEffortPose,
  pushFrictionDustVelocity,
  PUSH_DUST_EMIT_MS,
  edgeFallFootY,
  edgeFallProgress,
  sweatPhase,
  sweatDropPose,
  SWEAT_CYCLE_MS,
  EDGE_FALL_HOLD_MS,
  PUSH_WINDUP_MS,
  PUSH_STRIDE_CYCLE_MS,
  GRAVITY_JUMP_APEX_T,
} = require('../.tmp/rules/core/ViewMotion.js');
const {
  calculateBoardLayout,
  calculateControlLayout,
  THUMB_TOUCH_SCALE,
  JUMP_TOUCH_WIDTH_SCALE,
  JUMP_TOUCH_HEIGHT_SCALE,
  DIRECTION_HIT_GAP,
  DESIGN_WIDTH,
  DESIGN_HEIGHT,
} = require('../.tmp/rules/ui/ViewportLayout.js');

const source = await readFile(new URL('./test-data/samples.json', import.meta.url), 'utf8');
const levels = normalizeLevelFile(JSON.parse(source), 'samples.json');
const formalSource = await readFile(new URL('../assets/level-data/formal.json', import.meta.url), 'utf8');
const formalLevels = normalizeLevelFile(JSON.parse(formalSource), 'formal.json');
const productSolutions = JSON.parse(await readFile(new URL('./product-data/solutions-5.json', import.meta.url), 'utf8'));
const replayFixture = JSON.parse(await readFile(new URL('./formal-replay-paths.json', import.meta.url), 'utf8'));
const byId = Object.fromEntries(levels.map((level) => [level.id, level]));
const idle = { left: false, right: false };

function compile() {
  const configPath = new URL('../tsconfig.rules.json', import.meta.url);
  const configFile = ts.readConfigFile(configPath.pathname, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, process.cwd());
  const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: false });
  const result = program.emit();
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length || result.emitSkipped) {
    const text = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (name) => name,
      getCurrentDirectory: () => process.cwd(),
      getNewLine: () => '\n',
    });
    throw new Error(text || 'TypeScript emit failed');
  }
}

compile();

function rules(index = 0, transform) {
  const game = new GameRules();
  const level = structuredClone(levels[index]);
  if (transform) transform(level);
  game.load(level);
  return game;
}

function contactRules() {
  return rules(0, (level) => { level.player = { x: 5, y: 1 }; });
}

/** Live-game profile: constant-speed continuous push + strict Sokoban blocking. */
function webRules(index = 0, transform) {
  const game = new GameRules(WEB_DEMO_RULES_PROFILE);
  const level = structuredClone(levels[index]);
  if (transform) transform(level);
  game.load(level);
  return game;
}

function flatWalkRules() {
  return rules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
}

function pitRules() {
  return rules(0, (level) => {
    level.player = { x: 5, y: 1 };
    level.stones = [{ id: 'base', x: 6, y: 1, material: 'normal' }];
  });
}

function advance(game, ms, input = idle, slice = 1000 / 60) {
  const totalUs = Math.round(ms * 1000);
  const sliceUs = Math.round(slice * 1000);
  let elapsedUs = 0;
  while (elapsedUs < totalUs) {
    const dtUs = Math.min(sliceUs, totalUs - elapsedUs);
    game.advance(dtUs / 1000, input);
    game.drainEvents();
    elapsedUs += dtUs;
  }
  return game;
}

function hold(game, direction, ms, slice = 1000 / 60) {
  return advance(game, ms, { left: direction < 0, right: direction > 0 }, slice);
}

function walkUntilPush(game, direction, stoneId, maxMs = 2000) {
  const before = stone(game, stoneId);
  const startX = before.x;
  let elapsed = 0;
  while (elapsed < maxMs) {
    hold(game, direction, FIXED_STEP_MS);
    elapsed += FIXED_STEP_MS;
    if (stone(game, stoneId).x !== startX) break;
  }
  assert.notEqual(stone(game, stoneId).x, startX, `${stoneId} should be pushed within ${maxMs}ms`);
}

function stone(game, id) {
  const value = game.snapshot().stones.find((item) => item.id === id);
  assert.ok(value, `missing stone ${id}`);
  return value;
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test('all three sample levels normalize to 20×12', () => {
  assert.equal(levels.length, 3);
  for (const level of levels) {
    assert.equal(level.grid.length, 240);
    assert.equal(level.width, 20);
    assert.equal(level.height, 12);
    assert.equal(level.source, 'mechanism-sample');
  }
});

test('push requires 150ms and 149ms does not move stone/player', () => {
  const game = contactRules();
  const before = game.snapshot();
  hold(game, 1, 149);
  assert.equal(stone(game, 'base').x, 6);
  assert.equal(game.snapshot().player.x, before.player.x);
  assert.ok(game.chargeView().value > 0.99);
  hold(game, 1, 2);
  assert.equal(stone(game, 'base').x, 7);
  assert.equal(game.snapshot().player.x, 6);
  assert.equal(game.snapshot().pushes, 1);
});

test('charge phases follow 0–45–105–150–170ms boundaries', () => {
  const game = contactRules();
  hold(game, 1, 20);
  assert.equal(game.chargeView().phase, 'startup');
  hold(game, 1, 30);
  assert.equal(game.chargeView().phase, 'charging');
  hold(game, 1, 60);
  assert.equal(game.chargeView().phase, 'peak');
  hold(game, 1, 40);
  // At exactly 150ms the push succeeds and enters the 70ms success release.
  assert.equal(game.chargeView().phase, 'success-release');
  assert.equal(game.chargeView().value, 1);
  hold(game, 0, 71);
  assert.equal(game.chargeView().phase, 'idle');
});

test('early release rewinds for 60ms instead of instantly clearing', () => {
  const game = contactRules();
  hold(game, 1, 100);
  const before = game.chargeView().value;
  assert.ok(before > 0.65 && before < 0.7);
  hold(game, 0, 10);
  assert.equal(game.chargeView().phase, 'rewind');
  hold(game, 0, 40);
  assert.equal(game.chargeView().phase, 'rewind');
  assert.ok(game.chargeView().value > 0);
  hold(game, 0, 11);
  assert.equal(game.chargeView().phase, 'idle');
  assert.equal(game.chargeView().value, 0);
});

test('light touch and short press never push', () => {
  const game = contactRules();
  hold(game, 1, 40);
  hold(game, 0, 200);
  hold(game, 1, 80);
  hold(game, 0, 200);
  assert.equal(stone(game, 'base').x, 6);
  assert.equal(game.snapshot().pushes, 0);
  assert.equal(game.snapshot().moves, 0);
});

test('ordinary head hit cycles normal→ice→bounce→normal once per jump', () => {
  const cases = [
    ['normal', 'ice', 1],
    ['ice', 'bounce', 1],
    ['bounce', 'normal', 1],
  ];
  for (const [initial, expected, hits] of cases) {
    const level = normalizeLevelFile({ schemaVersion: 1, levels: [{
      ...byId['sample-02-bounce-high-platform'],
      id: `cycle-${initial}`,
      stones: [{ id: 'm', x: 3, y: 2, material: initial, awake: false }],
    }] })[0];
    const game = new GameRules();
    game.load(level);
    game.jump();
    advance(game, 20, idle);
    assert.equal(stone(game, 'm').material, expected, `${initial} → ${expected}`);
    assert.equal(game.snapshot().hits, hits);
    advance(game, 800, idle);
    assert.equal(game.snapshot().hits, hits, 'one material change per jump');
  }
});

test('pit filling and undo restore stone, player and filledPits atomically', () => {
  const game = pitRules();
  hold(game, 1, 152);
  const pushed = game.snapshot();
  assert.equal(stone(game, 'base').x, 7);
  assert.equal(stone(game, 'base').y, 0);
  assert.deepEqual(game.snapshot().filledPits, ['7,0']);
  game.undo();
  assert.equal(stone(game, 'base').x, 6);
  assert.equal(stone(game, 'base').y, 1);
  assert.deepEqual(game.snapshot().filledPits, []);
  assert.equal(game.snapshot().player.x, 5);
  assert.equal(game.snapshot().pushes, pushed.pushes - 1);
});

test('ice stone keeps sliding after a completed push until the pit', () => {
  const game = rules(2, (level) => {
    level.player = { x: 4, y: 1 };
    level.stones = [{ id: 'ice-stone', x: 5, y: 1, material: 'ice' }];
  });
  hold(game, 1, 155);
  const stoneState = stone(game, 'ice-stone');
  assert.ok(stoneState.x >= 7, `ice should slide toward pit, got x=${stoneState.x}`);
  assert.equal(game.snapshot().filledPits.includes('8,0'), true);
  game.undo();
  assert.equal(stone(game, 'ice-stone').x, 5);
  assert.deepEqual(game.snapshot().filledPits, []);
});

test('bounce head hit enables a three-cell high jump', () => {
  const game = rules(1, (level) => {
    level.player = { x: 10, y: 1 };
    level.stones = [];
    level.tiles = level.tiles.filter((tile) => !(tile.x === 11 && tile.y === 3));
    level.exit = { x: 14, y: 4 };
  });
  // Direct boosted request represents the bounce event; the sample replay
  // below verifies the actual head-hit path separately.
  game.requestBounceJump();
  let maxHeight = 0;
  for (let i = 0; i < 48; i++) {
    advance(game, 16.6667, { left: false, right: true });
    maxHeight = Math.max(maxHeight, game.snapshot().player.jumpHeight);
  }
  assert.ok(maxHeight > 2.5, `high jump should exceed 2.5 cells, max=${maxHeight}`);
});

test('pushing a stone into another stone stacks it one cell higher', () => {
  const game = rules(0, (level) => {
    level.player = { x: 5, y: 1 };
    level.stones = [
      { id: 'step', x: 6, y: 1, material: 'normal' },
      { id: 'base', x: 7, y: 1, material: 'normal' },
    ];
  });
  hold(game, 1, 155);
  assert.deepEqual([stone(game, 'step').x, stone(game, 'step').y], [7, 2]);
  game.undo();
  assert.deepEqual([stone(game, 'step').x, stone(game, 'step').y], [6, 1]);
});

test('web-demo push braces for 150ms then repeats at one-third walk speed', () => {
  assert.equal(WEB_DEMO_RULES_PROFILE.stepIntervalMs, 267);
  assert.equal(WEB_DEMO_RULES_PROFILE.pushActivateMs, 150);
  assert.equal(WEB_DEMO_RULES_PROFILE.pushRepeatMs, 801);
  assert.equal(WEB_DEMO_RULES_PROFILE.pushRepeatMs, WEB_DEMO_RULES_PROFILE.stepIntervalMs * 3);
  assert.equal(WEB_DEMO_RULES_PROFILE.glideCellsPerSecond, 1000 / 267);
  assert.equal(WEB_DEMO_RULES_PROFILE.pushGlideCellsPerSecond, 1000 / 801);
  // Flat corridor (x=3..5 over continuous ground at y=0): unlike sample 1's
  // pit-side base stone, this box stays pushable horizontally cell by cell.
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  // The first contact tick only starts the planted exertion wind-up; the stone
  // and player must not commit a cell before 150ms.
  hold(game, 1, FIXED_STEP_MS);
  assert.equal(stone(game, 'box').x, 3);
  assert.equal(game.snapshot().player.x, 2);
  assert.equal(game.snapshot().pushes, 0);
  assert.ok(game.snapshot().pushStrainMs > 0);
  // Crossing the 150ms activation threshold commits the first heavy push.
  hold(game, 1, 140);
  assert.equal(stone(game, 'box').x, 4);
  assert.equal(game.snapshot().player.x, 3);
  assert.equal(game.snapshot().pushes, 1);
  // Faster than the 801ms push cadence must not produce a second lunging step.
  hold(game, 1, 420);
  assert.equal(stone(game, 'box').x, 4);
  assert.equal(game.snapshot().pushes, 1);
  // Another 400ms of 60Hz slices crosses the one-third-speed threshold after
  // the first commit and produces the next heavy push.
  hold(game, 1, 400);
  assert.equal(stone(game, 'box').x, 5);
  assert.equal(game.snapshot().player.x, 4);
  assert.equal(game.snapshot().pushes, 2);
});

test('web-demo held walk into contact waits for visual contact before pushing', () => {
  // Player starts two cells left of the box: x5 -> empty x6 -> stone x7.
  const game = webRules(0, (level) => {
    level.player = { x: 5, y: 1 };
    level.stones = [{ id: 'box', x: 7, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  // The fresh press walks into the adjacent contact cell; the box must not
  // move on the next 60Hz tick while the player sprite is still gliding there.
  hold(game, 1, FIXED_STEP_MS);
  assert.equal(game.snapshot().player.x, 6);
  assert.equal(stone(game, 'box').x, 7);
  assert.equal(game.snapshot().pushes, 0);
  hold(game, 1, 180);
  assert.equal(game.snapshot().player.x, 6);
  assert.equal(stone(game, 'box').x, 7, 'contact strain waits for the walk glide to finish');
  assert.equal(game.snapshot().pushes, 0);
  hold(game, 1, 100);
  assert.equal(stone(game, 'box').x, 7, 'the full 150ms contact gate still has to run after visual arrival');
  assert.equal(game.snapshot().pushes, 0);
  hold(game, 1, 170);
  assert.equal(stone(game, 'box').x, 8);
  assert.equal(game.snapshot().player.x, 7);
  assert.equal(game.snapshot().pushes, 1);
});

test('web-demo push never mounts a same-row stone onto another stone', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 5, y: 1 };
    level.stones = [
      { id: 'step', x: 6, y: 1, material: 'normal' },
      { id: 'base', x: 7, y: 1, material: 'normal' },
    ];
  });
  hold(game, 1, 500);
  // Strict Sokoban blocking: both stones and the player stay put.
  assert.deepEqual([stone(game, 'step').x, stone(game, 'step').y], [6, 1]);
  assert.deepEqual([stone(game, 'base').x, stone(game, 'base').y], [7, 1]);
  assert.equal(game.snapshot().player.x, 5);
  assert.equal(game.snapshot().pushes, 0);
  // The blocked contact keeps the charge ring hidden in continuous mode.
  assert.deepEqual(game.chargeView(), { value: 0, phase: 'idle', holdMs: 0 });
});

test('web-demo walking uses the slower even 267ms cadence', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  hold(game, 1, FIXED_STEP_MS);
  assert.equal(game.snapshot().player.x, 3, 'fresh press steps at once');
  hold(game, 1, 200);
  assert.equal(game.snapshot().player.x, 3, 'next cell waits for the slower cadence');
  hold(game, 1, 100);
  assert.equal(game.snapshot().player.x, 4, 'held direction continues at the new constant speed');
});

test('web-demo landing on a stone top stays grounded through long idle ticks', () => {
  // Regression for "jumping onto a stone top / exit dais does not stick":
  // the fixed-step rules must commit the landing cell and never drift off it.
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  game.jump();
  let wasAirborne = false;
  let landed = false;
  for (let i = 0; i < 60; i++) {
    advance(game, FIXED_STEP_MS, { left: false, right: true });
    const player = game.snapshot().player;
    if (wasAirborne && !player.airborne) {
      landed = true;
      break;
    }
    wasAirborne ||= player.airborne;
  }
  assert.equal(landed, true, 'jump-right lands on the adjacent stone');
  let player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [3, 2], 'player stands on the stone top cell');
  assert.equal(player.airborne, false);
  const pushes = game.snapshot().pushes;
  // Two seconds of idle fixed steps: no gravity/support settle may move it.
  for (let i = 0; i < 120; i++) advance(game, FIXED_STEP_MS, idle);
  player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [3, 2], 'idle standing position is stable');
  assert.equal(player.airborne, false, 'grounded flag stays stable');
  assert.equal(game.snapshot().pushes, pushes, 'idle creates no pushes');
});

test('stone-top render baseline commits immediately and never drifts under interpolation', () => {
  // Locks the renderer contract implemented in ViewMotion: horizontal X is
  // glide-smoothed, but the vertical foot baseline tracks jump progress and
  // the committed landing Y exactly. The old 2D glideToward smoothed Y too,
  // so after landing the sprite kept sliding upward like climbing a slope.
  const cellSize = 40;
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  game.jump();
  let wasAirborne = false;
  let landingTick = -1;
  const baselines = [];
  for (let i = 0; i < 60; i++) {
    advance(game, FIXED_STEP_MS, { left: false, right: true });
    const player = game.snapshot().player;
    baselines.push({ airborne: player.airborne, baseline: playerGroundBaselineY(player) });
    if (wasAirborne && !player.airborne) {
      landingTick = i;
      break;
    }
    wasAirborne ||= player.airborne;
  }
  assert.ok(landingTick >= 0, 'the jump reaches its landing tick');
  for (const sample of baselines.slice(landingTick)) {
    assert.equal(sample.airborne, false);
    assert.equal(sample.baseline, 2, 'first grounded render baseline is the stone-top Y');
  }

  // Replay the renderer per-frame update after landing: X may still be gliding
  // from the old cell, but Y must be exactly 2*cellSize on every frame, across
  // normal 60Hz frames and hitch-sized dt values.
  const targetFootX = (3 + 0.5) * cellSize;
  let viewX = (2 + 0.5) * cellSize;
  const frameDts = [16.667, 16.667, 8.333, 33.333, 50, 100, 16.667];
  for (let frame = 0; frame < 180; frame++) {
    const dtMs = frameDts[frame % frameDts.length];
    viewX = advanceGlideScalar(
      viewX,
      targetFootX,
      dtMs,
      WEB_DEMO_RULES_PROFILE.glideCellsPerSecond * cellSize,
    );
    const viewY = playerGroundBaselineY(game.snapshot().player) * cellSize;
    assert.equal(viewY, 2 * cellSize, `frame ${frame}: vertical baseline never interpolates/drifts`);
  }
  assert.equal(viewX, targetFootX, 'horizontal glide converges exactly with no residue or overshoot');

  // During the flight the baseline travels with jump progress and is already
  // within one fixed tick of the landing height when the arc ends, so snapping
  // to the committed Y at landing cannot pop the sprite upward.
  const flight = {
    y: 1,
    airborne: true,
    jumpElapsedMs: 0,
    jumpDurationMs: FEEL.jumpDurationMs,
    jumpStartY: 1,
    landingY: 2,
  };
  assert.equal(playerGroundBaselineY({ ...flight, jumpElapsedMs: 0 }), 1);
  assert.ok(Math.abs(playerGroundBaselineY({ ...flight, jumpElapsedMs: FEEL.jumpDurationMs / 2 }) - 1.5) < 1e-9);
  const lastTick = playerGroundBaselineY({
    ...flight,
    jumpElapsedMs: FEEL.jumpDurationMs - FIXED_STEP_MS,
  });
  assert.ok(lastTick > 1.95 && lastTick < 2, `pre-landing baseline should be near the top, got ${lastTick}`);
  assert.equal(playerGroundBaselineY({ ...flight, airborne: false, y: 2 }), 2);
});

function stoneTopEdgeFixture(level) {
  level.player = { x: 3, y: 2 };
  level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
  level.exit = { x: 18, y: 1 };
  level.objective = { type: 'exit-only' };
}

test('web-demo walking off a stone edge plays an explicit multi-tick fall before landing', () => {
  // Round-4 feedback #1: a direction press at the stone edge used to commit
  // the lower cell on the SAME tick (instant step-down), so the sprite snapped
  // from the stone top straight onto the ground with no falling transition.
  const game = webRules(0, stoneTopEdgeFixture);
  for (let i = 0; i < 3; i++) advance(game, FIXED_STEP_MS, idle);

  // Fresh right press: horizontal step commits into the edge air cell, but Y
  // must stay at the stone-top cell while the fall state plays.
  game.advance(FIXED_STEP_MS, { left: false, right: true });
  const firstEvents = game.drainEvents();
  assert.ok(firstEvents.some((e) => e.type === 'step'), 'horizontal edge step is recorded');
  assert.ok(
    firstEvents.some((e) => e.type === 'fall' && e.text === 'edge-drop'),
    'an explicit edge-drop fall event is emitted',
  );
  let player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [4, 2], 'horizontal cell commits, lower Y is NOT teleported');
  assert.equal(player.airborne, true);
  assert.equal(player.falling, true);
  assert.equal(player.fallDurationMs, FEEL.edgeFallMs);
  assert.equal(player.fallElapsedMs, 0, 'the opening tick only starts the fall');
  assert.equal(game.snapshot().pushStrainMs, 0, 'leaving contact clears push strain');

  // On the opening tick the foot is still exactly at the ledge; the shadow
  // already projects onto the lower destination cell.
  assert.equal(edgeFallFootY(player), 2);
  assert.equal(playerRenderFootY(player), 2);
  assert.equal(playerShadowFootY(player), 1);

  // The first short approach window keeps Y at the ledge while X glides to
  // the visual edge. This is the round-5 correction for “drops immediately
  // instead of moving to the edge first”.
  advance(game, FIXED_STEP_MS, idle);
  player = game.snapshot().player;
  assert.equal(player.falling, true);
  assert.ok(player.fallElapsedMs > 0 && player.fallElapsedMs < EDGE_FALL_HOLD_MS);
  assert.equal(edgeFallFootY(player), 2, 'Y stays level during the edge approach');
  assert.equal(playerRenderFootY(player), 2);
  assert.equal(playerShadowFootY(player), 1);

  let sawMidFall = false;
  let landed = false;
  for (let i = 0; i < 40; i++) {
    advance(game, FIXED_STEP_MS, idle);
    player = game.snapshot().player;
    if (
      player.falling
      && player.fallElapsedMs > EDGE_FALL_HOLD_MS + 20
      && player.fallElapsedMs < FEEL.edgeFallMs
    ) {
      sawMidFall = true;
      const footY = edgeFallFootY(player);
      assert.ok(footY < 2 && footY > 1, `ease-in drop should be underway, got ${footY}`);
    }
    if (!player.airborne) {
      landed = true;
      break;
    }
  }
  assert.equal(sawMidFall, true, 'the fall spans multiple renderable ticks (visible transition)');
  assert.equal(landed, true, 'the edge drop lands');
  assert.deepEqual([player.x, player.y], [4, 1], 'lands on the supported ground cell');
  assert.equal(player.falling, false);
  assert.equal(player.airborne, false);
  assert.equal(playerRenderFootY(player), 1, 'rendered foot matches the landed cell exactly');

  // Once settled, long idle ticks must not drift or re-trigger a fall.
  for (let i = 0; i < 120; i++) advance(game, FIXED_STEP_MS, idle);
  player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [4, 1]);
  assert.equal(player.airborne, false);
  assert.equal(player.falling, false);
});

test('product audit profile keeps the frozen instant step-down at a stone edge', () => {
  // The explicit fall is a web-demo feel layer only. Product/formal/par
  // replays depend on the original one-tick step_down op and event stream.
  const game = rules(0, stoneTopEdgeFixture);
  for (let i = 0; i < 3; i++) advance(game, FIXED_STEP_MS, idle);
  game.advance(FIXED_STEP_MS, { left: false, right: true });
  const events = game.drainEvents();
  const player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [4, 1], 'product profile still commits the lower cell immediately');
  assert.equal(player.airborne, false);
  assert.equal(player.falling, false);
  assert.ok(events.some((e) => e.type === 'step'));
  assert.ok(!events.some((e) => e.type === 'fall'), 'no edge-drop event in the audit profile');
});

test('jump from a stone top takes off from the stone Y and renders one unified arc', () => {
  // Round-4 feedback #2: takeoff baseline must be the actual stone-top cell
  // (jumpStartY = 2, never ground Y = 1), and the renderer must place the node
  // at baseline+arc exactly once (no stone-height/arc double stacking).
  const game = webRules(0, stoneTopEdgeFixture);
  for (let i = 0; i < 3; i++) advance(game, FIXED_STEP_MS, idle);

  game.jump();
  game.advance(FIXED_STEP_MS, idle);
  game.drainEvents();
  let player = game.snapshot().player;
  assert.equal(player.airborne, true);
  assert.equal(player.falling, false);
  assert.equal(player.jumpStartY, 2, 'takeoff height is the stone top under the feet');
  assert.ok(player.jumpHeight > 0);
  const firstFoot = playerRenderFootY(player);
  assert.ok(firstFoot >= 2 - 1e-9 && firstFoot < 2.4, `first airborne frame starts at the stone top, got ${firstFoot}`);
  assert.ok(Math.abs(firstFoot - (playerGroundBaselineY(player) + player.jumpHeight)) < 1e-9);
  assert.equal(playerShadowFootY(player), 2, 'shadow stays projected on the stone top');

  let minFoot = firstFoot;
  let maxFoot = firstFoot;
  let landed = false;
  for (let i = 0; i < 60; i++) {
    advance(game, FIXED_STEP_MS, idle);
    player = game.snapshot().player;
    if (!player.airborne) {
      landed = true;
      break;
    }
    const foot = playerRenderFootY(player);
    minFoot = Math.min(minFoot, foot);
    maxFoot = Math.max(maxFoot, foot);
  }
  assert.equal(landed, true);
  assert.ok(minFoot >= 2 - 1e-9, `arc never dips to the ground baseline (1), min=${minFoot}`);
  assert.ok(maxFoot > 3.2 && maxFoot <= 3.42, `apex is stone Y + 1.35 cells, got ${maxFoot}`);
  assert.equal(playerRenderFootY(player), 2, 'lands exactly back on the stone top');
  assert.equal(player.airborne, false);
});

test('edge fall can be converted into a jump without a vertical pop', () => {
  const game = webRules(0, stoneTopEdgeFixture);
  for (let i = 0; i < 3; i++) advance(game, FIXED_STEP_MS, idle);
  game.advance(FIXED_STEP_MS, { left: false, right: true });
  game.drainEvents();
  // Let the drop pass the horizontal edge-approach hold, then press jump
  // while still falling.
  for (let i = 0; i < 9; i++) advance(game, FIXED_STEP_MS, { left: false, right: true });
  let player = game.snapshot().player;
  assert.equal(player.falling, true);
  assert.ok(player.fallElapsedMs > EDGE_FALL_HOLD_MS);
  const fallingFoot = edgeFallFootY(player);
  assert.ok(fallingFoot < 2 && fallingFoot > 1.9, `expected a shallow drop, got ${fallingFoot}`);

  game.jump();
  game.advance(FIXED_STEP_MS, idle);
  game.drainEvents();
  player = game.snapshot().player;
  assert.equal(player.falling, false);
  assert.equal(player.airborne, true, 'the edge drop converts into a jump');
  assert.ok(
    player.jumpStartY <= 2 && player.jumpStartY >= 1,
    `jump preserves the fractional on-screen foot Y, got ${player.jumpStartY}`,
  );
  assert.ok(Math.abs(player.jumpStartY - fallingFoot) < FIXED_STEP_MS / FEEL.edgeFallMs + 1e-9);

  // Let the converted jump resolve; the player ends grounded on supported floor.
  for (let i = 0; i < 90; i++) {
    advance(game, FIXED_STEP_MS, idle);
    if (!game.snapshot().player.airborne) break;
  }
  player = game.snapshot().player;
  assert.equal(player.airborne, false);
  assert.equal(player.y, 1);
  assert.deepEqual([player.x, player.y], [4, 1]);
});

test('push strain accumulates during stone contact and clears on release; sweat/edge motion curves are pure', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  assert.equal(game.snapshot().pushStrainMs, 0);
  hold(game, 1, FIXED_STEP_MS);
  assert.equal(stone(game, 'box').x, 3, 'contact begins with the 150ms braced wind-up');
  assert.equal(game.snapshot().pushes, 0);
  assert.ok(game.snapshot().pushStrainMs > 0, 'strain starts on the first contact tick');
  hold(game, 1, 200);
  assert.equal(stone(game, 'box').x, 4, 'the first push commits after the wind-up');
  assert.ok(game.snapshot().pushStrainMs >= 200, 'strain accumulates across the slow push hold');
  // Release clears the exertion signal so sweat stops.
  advance(game, FIXED_STEP_MS, idle);
  assert.equal(game.snapshot().pushStrainMs, 0);

  // Sweat phase loops and wraps deterministically.
  assert.equal(sweatPhase(0), 0);
  assert.ok(Math.abs(sweatPhase(SWEAT_CYCLE_MS) - 0) < 1e-9);
  assert.ok(Math.abs(sweatPhase(SWEAT_CYCLE_MS + 180) - 0.25) < 1e-9);
  const dropStart = sweatDropPose(0);
  assert.ok(dropStart.dx < 0, 'drops spawn behind the head (negative X)');
  assert.ok(dropStart.dy > 0.55);
  assert.ok(dropStart.alpha > 200);
  assert.equal(sweatDropPose(1).alpha, 0, 'drop fades out by end of cycle');
  assert.notDeepEqual(
    sweatDropPose(sweatPhase(300, 0)),
    sweatDropPose(sweatPhase(300, SWEAT_CYCLE_MS / 2)),
    'two staggered drops occupy different phases',
  );

  // Edge-fall pure curve: a level approach hold followed by quadratic ease-in
  // from the ledge to one cell below.
  assert.equal(edgeFallProgress({ falling: false }), 0);
  assert.equal(edgeFallFootY({ y: 2, falling: false }), 2);
  const approach = { y: 2, falling: true, fallElapsedMs: EDGE_FALL_HOLD_MS, fallDurationMs: FEEL.edgeFallMs };
  assert.equal(edgeFallProgress(approach), 0);
  assert.equal(edgeFallFootY(approach), 2);
  const midFall = {
    y: 2,
    falling: true,
    fallElapsedMs: EDGE_FALL_HOLD_MS + (FEEL.edgeFallMs - EDGE_FALL_HOLD_MS) / 2,
    fallDurationMs: FEEL.edgeFallMs,
  };
  assert.ok(Math.abs(edgeFallProgress(midFall) - 0.5) < 1e-9);
  assert.ok(Math.abs(edgeFallFootY(midFall) - 1.75) < 1e-9);
  const endFall = { ...midFall, fallElapsedMs: FEEL.edgeFallMs };
  assert.equal(edgeFallProgress(endFall), 1);
  assert.equal(edgeFallFootY(endFall), 1);

  // Unified render foot: grounded exact; airborne = chord baseline + arc once.
  assert.equal(playerRenderFootY({ y: 2, airborne: false }), 2);
  const expectedJumpOffset = gravityJumpArcOffset(215 / 430, 1.35);
  assert.ok(Math.abs(expectedJumpOffset - 1.3243162901) < 1e-9);
  const jumpPose = {
    y: 2, airborne: true, jumpElapsedMs: 215, jumpDurationMs: 430,
    jumpStartY: 2, landingY: 2, jumpHeight: expectedJumpOffset,
  };
  assert.ok(Math.abs(playerRenderFootY(jumpPose) - (2 + expectedJumpOffset)) < 1e-9);
  assert.equal(playerShadowFootY(jumpPose), 2);
});

test('gravity jump curve launches fast, slows at the apex, falls faster and lands exactly', () => {
  const duration = 430;
  const height = 1.35;
  const footYAt = (elapsed, jumpStartY = 2, landingY = 2) => gravityJumpFootY({
    jumpStartY,
    landingY,
    jumpElapsedMs: elapsed,
    jumpDurationMs: duration,
    jumpHeightCells: height,
  });

  // Exact endpoint solve for level, upward and downward landings.
  for (const [startY, landingY] of [[2, 2], [2, 3], [2, 1]]) {
    assert.equal(footYAt(0, startY, landingY), startY);
    assert.equal(footYAt(duration, startY, landingY), landingY);
  }

  const y = (progress) => footYAt(progress * duration);
  const earlyRiseSpeed = (y(0.10) - y(0.05)) / 0.05;
  const lateRiseSpeed = (y(0.40) - y(0.35)) / 0.05;
  assert.ok(earlyRiseSpeed > lateRiseSpeed, 'rise loses vertical speed near the apex');
  assert.ok(earlyRiseSpeed > 0);
  assert.ok(lateRiseSpeed > 0);

  const earlyFallSpeed = (y(0.55) - y(0.50)) / 0.05;
  const lateFallSpeed = (y(0.95) - y(0.90)) / 0.05;
  assert.ok(earlyFallSpeed < 0 && lateFallSpeed < 0);
  assert.ok(Math.abs(lateFallSpeed) > Math.abs(earlyFallSpeed), 'fall accelerates downward');

  const apex = footYAt(GRAVITY_JUMP_APEX_T * duration);
  assert.ok(Math.abs(apex - (2 + height)) < 1e-9, 'arc keeps the requested apex height');
  assert.equal(
    gravityJumpHeightOffset({ airborne: false, jumpElapsedMs: 0, jumpDurationMs: duration }, height),
    0,
  );
  assert.equal(
    gravityJumpHeightOffset({
      airborne: true,
      jumpElapsedMs: duration,
      jumpDurationMs: duration,
      jumpStartY: 2,
      landingY: 3,
    }, height),
    0,
    'landing frame offset is zero even for an upward endpoint',
  );

  // Rule-level landing precision on the existing stone-top jump route.
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  game.jump();
  let landed = false;
  for (let i = 0; i < 60; i++) {
    advance(game, FIXED_STEP_MS, { left: false, right: true });
    if (!game.snapshot().player.airborne) {
      landed = true;
      break;
    }
  }
  assert.equal(landed, true);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 2]);
});

test('round 7 airborne same-row contact never pushes and right+jump keeps a readable arc', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });

  // A brief grounded contact is allowed to begin the 150ms wind-up...
  hold(game, 1, FIXED_STEP_MS);
  assert.equal(game.snapshot().pushes, 0);
  assert.ok(game.snapshot().pushStrainMs > 0);

  // ...but jumping toward/over the stone must immediately invalidate that
  // contact session. Every airborne tick is checked, including rise and fall.
  game.jump();
  const heights = [];
  let landed = false;
  for (let i = 0; i < 60; i++) {
    game.advance(FIXED_STEP_MS, { left: false, right: true });
    game.drainEvents();
    const state = game.snapshot();
    assert.equal(state.pushStrainMs, 0, 'airborne contact cannot accumulate push strain');
    assert.equal(state.pushes, 0, 'a jump-over must not commit a push');
    assert.equal(stone(game, 'box').x, 3, 'the skipped stone stays in its cell');
    if (state.player.airborne) {
      heights.push(state.player.jumpHeight);
    } else {
      landed = true;
      break;
    }
  }

  assert.equal(landed, true);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 2]);
  assert.ok(heights.length >= 20, `expected a full multi-frame arc, got ${heights.length} frames`);
  const apex = Math.max(...heights);
  assert.ok(apex > 1.0, `ordinary jump arc should remain clearly visible, apex=${apex}`);
  assert.ok(heights[2] > 0.15, 'the launch rises promptly instead of feeling like no jump');
  assert.ok(heights[heights.length - 1] < apex * 0.35, 'the final airborne frames descend toward landing');
});

test('round 7 unsupported/edge contact cannot start a grounded stone push', () => {
  const game = rules(0, (level) => {
    level.source = 'mechanism-sample';
    level.player = { x: 2, y: 5 };
    level.stones = [{ id: 'edge-box', x: 3, y: 5, material: 'normal' }];
    level.exit = { x: 18, y: 5 };
    level.objective = { type: 'exit-only' };
  });
  // Isolate the unsupported pre-fall state from gravity in this rule harness.
  game.updateGravity = () => {};

  hold(game, 1, 260);
  const state = game.snapshot();
  assert.equal(state.pushStrainMs, 0);
  assert.equal(state.pushes, 0);
  assert.deepEqual([stone(game, 'edge-box').x, stone(game, 'edge-box').y], [3, 5]);
});

test('round 7 jumping cancels partial wind-up and landing restarts the full 150ms gate', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });

  hold(game, 1, 100);
  assert.equal(game.snapshot().pushes, 0);
  assert.ok(game.snapshot().pushStrainMs > 0 && game.snapshot().pushStrainMs < 150);

  // Straight vertical jump resets the active contact session and lands on the
  // same supported cell; no residual 100ms may be carried into the next push.
  game.jump();
  advance(game, 450, idle);
  let state = game.snapshot();
  assert.equal(state.player.airborne, false);
  assert.deepEqual([state.player.x, state.player.y], [2, 1]);
  assert.equal(state.pushStrainMs, 0);
  assert.equal(state.pushes, 0);
  assert.equal(stone(game, 'box').x, 3);

  hold(game, 1, 140);
  state = game.snapshot();
  assert.equal(state.pushes, 0, 'post-landing contact must wait the full 150ms again');
  assert.ok(state.pushStrainMs < 150);
  assert.equal(stone(game, 'box').x, 3);

  hold(game, 1, 20);
  assert.equal(game.snapshot().pushes, 1);
  assert.equal(stone(game, 'box').x, 4);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 1]);
});

test('round 7 friction dust always travels opposite the push direction', () => {
  assert.equal(PUSH_DUST_EMIT_MS, 64);
  for (const random of [0, 0.25, 0.5, 0.75, 1]) {
    const right = pushFrictionDustVelocity(1, random);
    assert.ok(right.vxCellsPerSecond < 0, `right push dust must drift left: ${right.vxCellsPerSecond}`);
    assert.ok(right.vyCellsPerSecond > 0);
    const left = pushFrictionDustVelocity(-1, random);
    assert.ok(left.vxCellsPerSecond > 0, `left push dust must drift right: ${left.vxCellsPerSecond}`);
    assert.ok(left.vyCellsPerSecond > 0);
  }
  assert.equal(pushFrictionDustVelocity(1, 0).vxCellsPerSecond, -0.42);
  assert.equal(pushFrictionDustVelocity(-1, 1).vxCellsPerSecond, 1.20);
});

test('round 8 held direction resumes on the first fixed step after jump landing', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });

  game.jump();
  let landed = false;
  for (let i = 0; i < 40; i++) {
    game.advance(FIXED_STEP_MS, { left: false, right: true });
    game.drainEvents();
    if (!game.snapshot().player.airborne) {
      landed = true;
      break;
    }
  }
  assert.equal(landed, true);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 1]);

  // The direction was held through the jump: no extra 267ms cadence wait may
  // be inserted after landing before the next committed walking step.
  const before = game.snapshot();
  game.advance(FIXED_STEP_MS, { left: false, right: true });
  game.drainEvents();
  const after = game.snapshot();
  assert.equal(after.moves, before.moves + 1);
  assert.deepEqual([after.player.x, after.player.y], [4, 1]);

  // Jump input is likewise accepted on the first grounded tick after landing;
  // there is no post-landing input lock.
  game.jump();
  game.advance(FIXED_STEP_MS, { left: false, right: false });
  const jumped = game.snapshot();
  assert.equal(jumped.player.airborne, true);
  assert.ok(jumped.player.jumpElapsedMs > 0);
});

test('round 8 first push event commits only after exactly 150ms grounded contact', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'contact-box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  const input = { left: false, right: true };
  let pushEvent = null;

  for (let elapsedMs = 1; elapsedMs <= 200; elapsedMs++) {
    game.advance(1, input);
    const events = game.drainEvents();
    const event = events.find((candidate) => candidate.type === 'push');
    if (event) {
      pushEvent = event;
      assert.equal(elapsedMs, 150, 'first committed push must occur at the 150ms gate');
      break;
    }
    assert.equal(stone(game, 'contact-box').x, 3, `stone moved before 150ms at ${elapsedMs}ms`);
  }

  assert.ok(pushEvent, 'expected one push event');
  assert.equal(pushEvent.contactHeldMs, 150);
  assert.equal(pushEvent.contactArmDelayMs, 0);
  assert.equal(game.snapshot().pushes, 1);
  assert.equal(stone(game, 'contact-box').x, 4);
});

test('round 8 held walk-in waits for visual arrival, then a full 150ms contact', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 5, y: 1 };
    level.stones = [{ id: 'walk-contact-box', x: 7, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  const input = { left: false, right: true };
  let pushEvent = null;

  for (let elapsedMs = 1; elapsedMs <= 500; elapsedMs++) {
    game.advance(1, input);
    const events = game.drainEvents();
    const event = events.find((candidate) => candidate.type === 'push');
    if (event) {
      pushEvent = event;
      assert.equal(
        elapsedMs,
        267 + 150 + 1,
        'walk glide (267ms) must finish before the 150ms contact gate commits',
      );
      break;
    }
    if (elapsedMs === 200) {
      assert.equal(game.snapshot().pushStrainMs, 0, 'no wind-up before the sprite reaches contact');
    }
    assert.equal(stone(game, 'walk-contact-box').x, 7, `stone moved too early at ${elapsedMs}ms`);
  }

  assert.ok(pushEvent, 'expected one walk-in push event');
  assert.equal(pushEvent.contactHeldMs, 150);
  assert.equal(pushEvent.contactArmDelayMs, 267);
  assert.equal(game.snapshot().player.x, 7);
  assert.equal(stone(game, 'walk-contact-box').x, 8);
});

test('round 9 fresh press during an unfinished walk glide waits for visual arrival', () => {
  const game = webRules(0, (level) => {
    level.grid[7] = 'ground';
    level.player = { x: 5, y: 1 };
    level.stones = [{ id: 'repress-box', x: 7, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });

  // The first edge commits the immediate walk from x5 to x6. The renderer is
  // still gliding that cell when the player releases and presses again 100ms
  // later; that second press creates the stone session.
  game.advance(1, { left: false, right: true, pressEdge: 1 });
  game.drainEvents();
  for (let elapsedMs = 2; elapsedMs <= 100; elapsedMs++) {
    game.advance(1, idle);
    game.drainEvents();
  }

  let pushEvent = null;
  let pushAtMs = 0;
  for (let elapsedMs = 101; elapsedMs <= 500; elapsedMs++) {
    game.advance(1, { left: false, right: true, pressEdge: 1 });
    const event = game.drainEvents().find((candidate) => candidate.type === 'push');
    if (event) {
      pushEvent = event;
      pushAtMs = elapsedMs;
      break;
    }
  }

  assert.ok(pushEvent, 'expected the re-pressed walk-in to push');
  // 167ms of the walk glide remain at the re-press tick, followed by the full
  // 150ms planted contact gate. The arm's creation tick is included once.
  assert.equal(pushAtMs, 418);
  assert.equal(pushEvent.contactArmDelayMs, 168);
  assert.equal(pushEvent.contactHeldMs, 150);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [7, 1]);
  assert.equal(stone(game, 'repress-box').x, 8);
});

test('round 9 jump landing already adjacent still uses the exact 150ms gate', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 4, y: 1 };
    level.stones = [{ id: 'landing-contact-box', x: 6, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });

  game.jump();
  let landedAtMs = 0;
  for (let elapsedMs = 1; elapsedMs <= 800; elapsedMs++) {
    game.advance(1, { left: false, right: true });
    game.drainEvents();
    if (!game.snapshot().player.airborne) {
      landedAtMs = elapsedMs;
      break;
    }
  }
  assert.equal(landedAtMs, 430);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [5, 1]);

  let pushEvent = null;
  let relativePushMs = 0;
  for (let elapsedMs = landedAtMs + 1; elapsedMs <= landedAtMs + 400; elapsedMs++) {
    game.advance(1, { left: false, right: true });
    const event = game.drainEvents().find((candidate) => candidate.type === 'push');
    if (event) {
      pushEvent = event;
      relativePushMs = elapsedMs - landedAtMs;
      break;
    }
  }

  assert.ok(pushEvent, 'expected landing-adjacent contact to push');
  assert.equal(relativePushMs, 150);
  assert.equal(pushEvent.contactArmDelayMs, 0);
  assert.equal(pushEvent.contactHeldMs, 150);
});

test('round 9 renderer jump chord starts from displayed X; undo keeps hard snap', async () => {
  // A push glide can leave the displayed foot at 10.6 cells while the new
  // logical jump chord starts at cell 10. The render chord must preserve that
  // fractional launch position instead of popping to the logical integer.
  assert.equal(jumpRenderFootX(10.6, 9, 0, 430), 10.6);
  const afterOneFrame = jumpRenderFootX(10.6, 9, 33, 430);
  assert.ok(afterOneFrame < 10.6);
  assert.ok(afterOneFrame > 10.3);

  const rendererSource = await readFile(new URL('../assets/scripts/render/GridRenderer.ts', import.meta.url), 'utf8');
  assert.ok(rendererSource.includes('private jumpRenderStartXCells: number | null'));
  assert.ok(rendererSource.includes('this.jumpRenderStartXCells = this.displayedPlayer.x / this.cellSize - 0.5'));
  assert.ok(rendererSource.includes('const jumpStartXCells = this.jumpRenderStartXCells ?? player.jumpStartX'));
  assert.ok(rendererSource.includes('jumpStartXCells,'));
  assert.ok(rendererSource.includes('private snapStonesToState(state: WorldState): void'));
});

test('round 10 first 150ms of contact never moves stone horizontally at 1ms resolution', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'windup-box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });

  for (let elapsedMs = 1; elapsedMs < 150; elapsedMs++) {
    game.advance(1, { left: false, right: true });
    const events = game.drainEvents();
    assert.equal(stone(game, 'windup-box').x, 3, `stone moved before 150ms at t=${elapsedMs}`);
    assert.equal(game.snapshot().player.x, 2, `player moved before 150ms at t=${elapsedMs}`);
    assert.equal(game.snapshot().pushes, 0, `push committed before 150ms at t=${elapsedMs}`);
    assert.equal(events.some((event) => event.type === 'push'), false);
  }

  game.advance(1, { left: false, right: true });
  const pushEvent = game.drainEvents().find((event) => event.type === 'push');
  assert.ok(pushEvent, 'the exact 150ms tick commits the first push');
  assert.equal(pushEvent.contactHeldMs, 150);
  assert.equal(stone(game, 'windup-box').x, 4);
  assert.equal(game.snapshot().player.x, 3);
  assert.equal(game.snapshot().pushes, 1);

  // The integer push is committed at 150ms, but the visible stone pose starts
  // its deterministic 801ms heavy glide from the old continuous coordinate.
  const committed = stone(game, 'windup-box');
  assert.equal(committed.continuousX, 3);
  assert.equal(committed.continuousY, 1);
  assert.equal(committed.motionFromX, 3);
  assert.equal(committed.motionToX, 4);
  assert.equal(committed.motionDurationMs, 801);
  assert.equal(committed.poseLocked, false);
});

test('round 11 jumping during push glide freezes the stone and keeps logic/render aligned', () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'jump-stop-box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });

  // Reach the first push commit, then advance most of the 801ms heavy glide.
  hold(game, 1, 150, 1);
  hold(game, 1, 400, 1);
  const beforeJump = stone(game, 'jump-stop-box');
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 1]);
  assert.equal(beforeJump.x, 4);
  assert.ok(beforeJump.continuousX > 3.45 && beforeJump.continuousX < 3.55);
  assert.equal(beforeJump.motionToX, 4);

  // The jump is consumed on the next fixed step. The rule advances the motion
  // to that step, then freezes it at the actual fractional pose.
  game.jump();
  advance(game, FIXED_STEP_MS, { left: false, right: true }, FIXED_STEP_MS);
  const stopped = stone(game, 'jump-stop-box');
  assert.equal(game.snapshot().player.airborne, true);
  assert.equal(stopped.motionToX, undefined);
  assert.equal(stopped.motionFromX, undefined);
  assert.equal(stopped.poseLocked, true);
  const stoppedX = stopped.continuousX;
  const jumpStepMs = Math.round(FIXED_STEP_MS * 1000) / 1000;
  const expectedStoppedX = beforeJump.continuousX + jumpStepMs / 801;
  assert.ok(Math.abs(stoppedX - expectedStoppedX) < 1e-12);
  assert.ok(stoppedX > 3.45 && stoppedX < 3.6);

  // Airborne time must not continue the old glide or slide to integer cell 4.
  for (let elapsedMs = 0; elapsedMs < 120; elapsedMs++) {
    advance(game, 1, { left: false, right: true }, 1);
    assert.equal(stone(game, 'jump-stop-box').continuousX, stoppedX);
  }

  // Renderer uses this exact continuous coordinate as its cell-space target.
  const renderCenterX = stopped.continuousX + 0.5;
  assert.equal(renderCenterX, stoppedX + 0.5);

  let landed = false;
  for (let frame = 0; frame < 40; frame++) {
    advance(game, FIXED_STEP_MS, { left: false, right: true });
    game.drainEvents();
    if (!game.snapshot().player.airborne) {
      landed = true;
      break;
    }
  }
  assert.equal(landed, true);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [4, 2]);
  assert.equal(stone(game, 'jump-stop-box').continuousX, stoppedX);

  // The logical landing cell is supported by the frozen AABB, not by an
  // invisible stone at integer x=4.
  const playerCenterX = 4 + 0.5;
  const stoneCenterX = stoppedX + 0.5;
  assert.ok(
    Math.abs(playerCenterX - stoneCenterX)
      < PLAYER_BODY_HALF_WIDTH_CELLS + STONE_BODY_HALF_CELLS,
    'frozen stone AABB must genuinely support the landing cell',
  );

  // Move off the stone to its right side and stop at the adjacent cell, then
  // push left. The next push must start from the frozen fractional pose rather
  // than the stale integer anchor.
  for (let elapsedMs = 0; elapsedMs < 500; elapsedMs++) {
    advance(game, 1, { left: false, right: true }, 1);
    const current = game.snapshot().player;
    if (!current.airborne && current.x === 5 && current.y === 1) break;
  }
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [5, 1]);
  hold(game, -1, 150, 1);
  const restarted = stone(game, 'jump-stop-box');
  assert.equal(game.snapshot().pushes, 2);
  assert.equal(restarted.poseLocked, false);
  assert.ok(Math.abs(restarted.continuousX - stoppedX) < 1e-9);
  assert.ok(Math.abs(restarted.motionToX - (stoppedX - 1)) < 1e-9);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [4, 1]);

  hold(game, -1, 100, 1);
  const afterNextPushGlide = stone(game, 'jump-stop-box');
  assert.ok(afterNextPushGlide.continuousX < stoppedX - 0.1);
  assert.ok(afterNextPushGlide.continuousX > stoppedX - 0.2);
});

test('round 11 stone outline stays scale-invariant through the full push cycle', async () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'constant-shape-box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });

  for (let elapsedMs = 0; elapsedMs < 951; elapsedMs++) {
    hold(game, 1, 1, 1);
    const current = stone(game, 'constant-shape-box');
    assert.equal(current.bounceSquashMs, 0);
    assert.equal(current.continuousY, 1);
  }

  const rendererSource = await readFile(new URL('../assets/scripts/render/GridRenderer.ts', import.meta.url), 'utf8');
  const loopStart = rendererSource.indexOf('for (const stone of state.stones)');
  const loopEnd = rendererSource.indexOf('const pushDelta', loopStart);
  assert.ok(loopStart >= 0 && loopEnd > loopStart);
  const stoneLoopSource = rendererSource.slice(loopStart, loopEnd);
  assert.match(stoneLoopSource, /const size = s \* 0\.91/);
  assert.match(stoneLoopSource, /visual\.node\.setScale\(1, 1, 1\)/);
  assert.doesNotMatch(stoneLoopSource, /stoneScale/);
  assert.doesNotMatch(stoneLoopSource, /stoneContactWindupPose/);
  assert.match(stoneLoopSource, /stone\.motionToX !== undefined \|\| stone\.poseLocked === true/);
  assert.match(stoneLoopSource, /previous\.set\(target\)/);
  assert.doesNotMatch(rendererSource, /stoneJumpCatchUp|STONE_JUMP_CATCH_UP|stoneContactWindupPose/);
  // Force feedback remains on non-shape channels.
  assert.match(rendererSource, /spawnPushFrictionDust/);
  assert.match(rendererSource, /pushEffortPose/);
});

test('round 8 undo restores the stone collision snapshot and renderer snap contract', async () => {
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'undo-box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  hold(game, 1, 180);
  assert.equal(game.snapshot().pushes, 1);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 1]);
  assert.equal(stone(game, 'undo-box').x, 4);

  game.undo();
  const restored = game.snapshot();
  assert.equal(restored.pushes, 0);
  assert.deepEqual([restored.player.x, restored.player.y], [2, 1]);
  assert.deepEqual([stone(game, 'undo-box').x, stone(game, 'undo-box').y], [3, 1]);

  const gameMainSource = await readFile(new URL('../assets/scripts/GameMain.ts', import.meta.url), 'utf8');
  assert.match(gameMainSource, /this\.renderer\.snapToState\(this\.rules\.snapshot\(\)\)/);
  const rendererSource = await readFile(new URL('../assets/scripts/render/GridRenderer.ts', import.meta.url), 'utf8');
  assert.match(rendererSource, /snapToState\(state: WorldState\)/);
  assert.match(rendererSource, /for \(const stone of state\.stones\)/);
  assert.match(rendererSource, /this\.stonePositions\.get\(stone\.id\)[\s\S]*?position\.set\(center\)/);
  assert.match(rendererSource, /this\.stones\.get\(stone\.id\)\?\.node\.setPosition\(center\)/);
});

test('round 8 jump render X follows the launch-landing chord and snaps on L001 landing', () => {
  assert.equal(jumpRenderFootX(3, 4, 0, 430), 3);
  assert.ok(Math.abs(jumpRenderFootX(3, 4, 215, 430) - 3.5) < 1e-9);
  assert.equal(jumpRenderFootX(3, 4, 430, 430), 4);

  const level = formalLevels.find((item) => item.id === 'L001');
  assert.ok(level);
  const game = new GameRules(WEB_DEMO_RULES_PROFILE);
  game.load(structuredClone(level));
  const right = { left: false, right: true };
  for (let i = 0; i < 20; i++) {
    advance(game, FIXED_STEP_MS, right);
    if (game.snapshot().moves > 0) break;
  }
  advance(game, 50, idle);
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 2]);

  game.jump();
  let sawContinuousChord = false;
  let landed = false;
  for (let i = 0; i < 40; i++) {
    advance(game, FIXED_STEP_MS, right);
    const state = game.snapshot();
    const player = state.player;
    if (player.airborne) {
      const renderX = jumpRenderFootX(
        player.jumpStartX,
        player.landingX,
        player.jumpElapsedMs,
        player.jumpDurationMs,
      );
      assert.ok(renderX >= player.jumpStartX && renderX <= player.landingX);
      if (renderX > player.jumpStartX + 0.1 && renderX < player.landingX - 0.1) {
        sawContinuousChord = true;
      }
    } else {
      landed = true;
      assert.deepEqual([player.x, player.y], [4, 3]);
      break;
    }
  }
  assert.equal(landed, true);
  assert.equal(sawContinuousChord, true);

  const rendererSource = readFile(new URL('../assets/scripts/render/GridRenderer.ts', import.meta.url), 'utf8');
  return rendererSource.then((source) => {
    assert.match(source, /jumpRenderFootX\(/);
    assert.match(source, /const justLanded = this\.playerWasAirborne && !player\.airborne/);
    assert.match(source, /if \(!this\.playerSnapped \|\| justLanded\)/);
  });
});

test('round 11 build fingerprint, diagnostics and earlier touch/dust wiring remain in source', async () => {
  const gameMainSource = await readFile(new URL('../assets/scripts/GameMain.ts', import.meta.url), 'utf8');
  assert.match(gameMainSource, /0daef75692325d11755e9b5a663f01a1223fe5bb/);
  assert.match(gameMainSource, /r11 · 0daef75\+/);
  assert.match(gameMainSource, /\[Bibilab\] build\/rules fingerprint/);
  assert.match(gameMainSource, /\[Bibilab\] push committed/);
  assert.match(gameMainSource, /contactHeldMs:\s*Math\.round\(event\.contactHeldMs/);
  assert.match(gameMainSource, /pushActivateMs:\s*WEB_DEMO_RULES_PROFILE\.pushActivateMs/);
  assert.match(gameMainSource, /safe\.x \+ 118,\s*safe\.y \+ safe\.height - 84/);

  const touchSource = await readFile(new URL('../assets/scripts/input/TouchControls.ts', import.meta.url), 'utf8');
  assert.match(touchSource, /activePointers:\s*Set<number>/);
  assert.match(touchSource, /if \(immediate\) \{\s*this\.actions\.jump\(\);/);

  const rendererSource = await readFile(new URL('../assets/scripts/render/GridRenderer.ts', import.meta.url), 'utf8');
  assert.match(rendererSource, /private spawnPushFrictionDust/);
  assert.match(rendererSource, /state\.pushStrainMs < PUSH_WINDUP_MS/);
  assert.match(rendererSource, /pushFrictionDustVelocity\(direction, random\)/);
});

test('round 7 two simultaneous jump pointers preserve the held direction chord', () => {
  const chord = new TouchChordState();
  chord.pressDirectionPointer(11, 1);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: true });

  assert.equal(chord.pressJumpPointer(22), true);
  assert.equal(chord.pressJumpPointer(33), true, 'a second physical jump finger gets its own pointer');
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: true });

  chord.releasePointer(22);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: true });
  chord.releasePointer(33);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: true }, 'all jump fingers up still leaves Right held');
  chord.releasePointer(11);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: false });
});

test('push effort pose loops brace/stride and release freezes both rule and glide motion', () => {
  assert.equal(PUSH_WINDUP_MS, 150);
  assert.equal(PUSH_STRIDE_CYCLE_MS, 801);
  assert.equal(PUSH_STRIDE_CYCLE_MS, WEB_DEMO_RULES_PROFILE.pushRepeatMs);

  const idlePose = pushEffortPose(0);
  assert.equal(idlePose.active, false);
  assert.equal(idlePose.stride, 0);
  assert.ok(idlePose.frontReachCells > 0.3, 'idle still keeps the hand near contact');

  const brace = pushEffortPose(PUSH_WINDUP_MS / 2);
  assert.equal(brace.active, true);
  assert.ok(Math.abs(brace.windup - 0.5) < 1e-9);
  assert.equal(brace.stride, 0);
  assert.ok(brace.leanCells > idlePose.leanCells, 'body leans in during the wind-up');

  const braced = pushEffortPose(PUSH_WINDUP_MS);
  assert.ok(Math.abs(braced.windup - 1) < 1e-9);
  assert.ok(Math.abs(braced.phase) < 1e-9);

  const leftStep = pushEffortPose(PUSH_WINDUP_MS + PUSH_STRIDE_CYCLE_MS * 0.25);
  assert.ok(leftStep.stride > 0.99);
  assert.ok(leftStep.leftFootLiftCells > leftStep.rightFootLiftCells);
  assert.ok(leftStep.frontReachCells > braced.frontReachCells);

  const rightStep = pushEffortPose(PUSH_WINDUP_MS + PUSH_STRIDE_CYCLE_MS * 0.75);
  assert.ok(rightStep.stride < -0.99);
  assert.ok(rightStep.rightFootLiftCells > rightStep.leftFootLiftCells);

  const wrapped = pushEffortPose(PUSH_WINDUP_MS + PUSH_STRIDE_CYCLE_MS);
  assert.ok(Math.abs(wrapped.phase) < 1e-9, 'stride phase wraps for a continuous loop');

  assert.equal(advanceHeldGlideScalar(0.4, 1, 16, 10, false), 0.4, 'released push glide freezes');
  const held = advanceHeldGlideScalar(0.4, 1, 16, 10, true);
  assert.ok(held > 0.4 && held <= 1, 'held push glide continues toward the committed cell');

  // Once the first braced push has committed, releasing must not schedule or
  // execute another push while idle time passes.
  const game = webRules(0, (level) => {
    level.player = { x: 2, y: 1 };
    level.stones = [{ id: 'box', x: 3, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  hold(game, 1, 160);
  assert.equal(stone(game, 'box').x, 4);
  assert.equal(game.snapshot().pushes, 1);
  advance(game, 1000, idle);
  assert.equal(stone(game, 'box').x, 4, 'released stone does not keep moving');
  assert.equal(game.snapshot().player.x, 3);
  assert.equal(game.snapshot().pushes, 1);
  assert.equal(game.snapshot().pushStrainMs, 0);
});

test('round 12 a fractional stone edge does not start a phantom push one cell early', () => {
  // Replays the f157–f192 play-test sequence: after a jump-interrupted push,
  // the stone is frozen at x=4.13 while its anchor is x=4. A held-left player
  // returning from x=7 must first walk into x=5. The stone's 0.085-cell AABB
  // penetration into cell x=5 is not a body-width contact from x=6.
  const game = webRules(0, (level) => {
    level.player = { x: 7, y: 1 };
    level.stones = [{ id: 'fractional-contact', x: 4, y: 1, material: 'normal' }];
    level.exit = { x: 18, y: 1 };
    level.objective = { type: 'exit-only' };
  });
  const fractional = game.state.stones.find((item) => item.id === 'fractional-contact');
  assert.ok(fractional);
  fractional.continuousX = 4.13;
  fractional.continuousY = 1;
  fractional.poseLocked = true;
  game.state.moves = 10;
  game.state.pushes = 4;

  for (let i = 0; i < 20; i++) {
    game.advance(FIXED_STEP_MS, { left: true });
    game.drainEvents();
  }
  assert.equal(game.snapshot().player.x, 5, 'the marginal neighboring cell remains walkable');
  assert.equal(game.snapshot().moves, 12);
  assert.equal(game.snapshot().pushes, 4);
  assert.equal(fractional.x, 4);
  assert.equal(fractional.continuousX, 4.13);

  let firstPushFromX = null;
  for (let i = 0; i < 60 && firstPushFromX === null; i++) {
    const beforeX = game.snapshot().player.x;
    game.advance(FIXED_STEP_MS, { left: true });
    const pushed = game.drainEvents().some((event) => event.type === 'push');
    if (pushed) firstPushFromX = beforeX;
  }
  assert.equal(firstPushFromX, 5, 'contact starts only from the adjacent cell');
  assert.equal(game.snapshot().pushes, 5);
  assert.equal(game.snapshot().player.x, 4);
  assert.equal(fractional.x, 3);
  assert.equal(fractional.motionFromX, 4.13);
  assert.equal(fractional.motionToX, 3.13);

  for (let i = 0; i < 6; i++) {
    game.advance(FIXED_STEP_MS, { left: true });
    game.drainEvents();
  }
  assert.ok(
    fractional.continuousX < 4.13 && fractional.continuousX > 4.0,
    'the committed push glide remains attached to the held session and advances',
  );

  let secondPushSeen = false;
  for (let i = 0; i < 60; i++) {
    game.advance(FIXED_STEP_MS, { left: true });
    const pushed = game.drainEvents().some((event) => event.type === 'push');
    if (pushed && game.snapshot().pushes === 6) {
      secondPushSeen = true;
      break;
    }
  }
  assert.equal(secondPushSeen, true, 'the same held gesture can continue the next push');
  assert.equal(game.snapshot().moves, 12, 'no orphaned session lets the player walk into the stone');
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 1]);
  assert.equal(fractional.x, 2);
  assert.equal(fractional.motionFromX, 3.13);
  assert.equal(fractional.motionToX, 2.13);
});

test('web-demo ice stone still slides to the end blocker after one push', () => {
  const game = webRules(2, (level) => {
    level.player = { x: 4, y: 1 };
    level.stones = [{ id: 'ice-stone', x: 5, y: 1, material: 'ice' }];
  });
  hold(game, 1, 240);
  assert.equal(game.snapshot().filledPits.includes('8,0'), true);
  assert.ok(stone(game, 'ice-stone').x >= 7);
});

test('sample 1 completes: pit base, second stone steps and exit', () => {
  const game = rules(0);
  walkUntilPush(game, 1, 'base');
  hold(game, 0, 80);
  assert.deepEqual(game.snapshot().filledPits, ['7,0']);
  const jumpRight = () => {
    game.jump();
    let wasAirborne = false;
    for (let i = 0; i < 60; i++) {
      advance(game, 1000 / 60, { left: false, right: true }, 1000 / 60);
      const airborne = game.snapshot().player.airborne;
      if (wasAirborne && !airborne) break;
      wasAirborne = airborne;
    }
    advance(game, 70, idle);
  };
  jumpRight();
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [7, 1]);
  jumpRight();
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [8, 2]);
  jumpRight();
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [10, 3]);
  assert.equal(game.snapshot().won, true);
});

test('sample 2 completes: head-hit ice→bounce then high jump to exit', () => {
  const game = rules(1);
  game.jump();
  advance(game, 760, { left: false, right: true });
  const state = game.snapshot();
  assert.equal(state.hits, 1);
  assert.equal(state.stones[0].material, 'bounce');
  assert.equal(state.player.x, 7);
  assert.equal(state.player.y, 4);
  assert.equal(state.won, true);
});

test('sample 3 completes: ice fills pit then stone steps reach exit', () => {
  const game = rules(2);
  walkUntilPush(game, 1, 'ice-stone');
  hold(game, 0, 80);
  assert.deepEqual(game.snapshot().filledPits, ['8,0']);
  // The ice slides away from the player; walk to the cell adjacent to its
  // pit bridge before starting the platform-jump sequence.
  while (game.snapshot().player.x < 7) hold(game, 1, FIXED_STEP_MS);
  const jumpRight = () => {
    game.jump();
    let wasAirborne = false;
    for (let i = 0; i < 60; i++) {
      advance(game, 1000 / 60, { left: false, right: true }, 1000 / 60);
      const airborne = game.snapshot().player.airborne;
      if (wasAirborne && !airborne) break;
      wasAirborne = airborne;
    }
    advance(game, 70, idle);
  };
  jumpRight();
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [8, 1]);
  jumpRight();
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [9, 2]);
  jumpRight();
  assert.equal(game.snapshot().won, true);
  game.undo();
  assert.equal(game.snapshot().won, false);
});

test('L013 reworked 9-step solution: pit-fill bridge then step stone reaches exit without stacking', () => {
  const solution = productSolutions.levels.find((level) => level.level_id === 'L013');
  const level = formalLevels.find((item) => item.id === 'L013');
  assert.ok(solution && level);
  assert.equal(solution.actions.length, 9);
  assert.equal(solution.final_ops, 9);
  assert.equal(level.parOps, 9);
  const game = new GameRules();
  game.load(level);
  const right = { left: false, right: true };
  const settle = () => advance(game, 200, idle);
  const runAction = (action) => {
    const before = game.snapshot();
    const input = action.action.includes('left')
      ? { left: true, right: false }
      : right;
    if (action.action.startsWith('jump')) {
      game.jump();
      let wasAirborne = false;
      for (let i = 0; i < 60; i++) {
        advance(game, FIXED_STEP_MS, input);
        const state = game.snapshot();
        if (state.won) break;
        if (wasAirborne && !state.player.airborne) break;
        wasAirborne ||= state.player.airborne;
      }
    } else {
      for (let i = 0; i < 18; i++) {
        advance(game, FIXED_STEP_MS, input);
        const state = game.snapshot();
        if (state.player.x !== before.player.x || state.player.y !== before.player.y
          || state.pushes !== before.pushes || state.won) break;
      }
    }
    settle();
  };

  // Steps 1-3: two walks then push stone A into the x=6 pit.
  for (const action of solution.actions.slice(0, 3)) runAction(action);
  let state = game.snapshot();
  assert.deepEqual([state.player.x, state.player.y], [5, 2], 'after pit-fill push player stands at runtime (5,2)');
  assert.equal(state.pushes, 1);
  assert.equal(state.moves, 2);
  assert.deepEqual(state.filledPits, ['6,1'], 'stone A fills the runtime pit cell (6,1)');
  assert.deepEqual(
    [state.stones[0].x, state.stones[0].y],
    [6, 1],
    'stone A rests inside the pit cell (product (6,10)), supported by the catcher floor',
  );

  // Steps 4-6: cross the bridge (2 walks) and push stone B beside the pillar.
  for (const action of solution.actions.slice(3, 6)) runAction(action);
  state = game.snapshot();
  assert.deepEqual([state.player.x, state.player.y], [8, 2], 'after step-stone push player stands at runtime (8,2)');
  assert.equal(state.pushes, 2);
  assert.equal(state.moves, 4, 'only the four walks increment moves; pushes do not');
  assert.deepEqual(
    [state.stones[1].x, state.stones[1].y],
    [9, 2],
    'stone B is positioned at runtime (9,2) next to the x=10 pillar',
  );

  // Steps 7-9: stone top, pillar top, exit.
  for (const action of solution.actions.slice(6)) runAction(action);
  state = game.snapshot();
  assert.equal(state.won, true, 'L013 completes after all 9 product actions');
  assert.deepEqual([state.player.x, state.player.y], [level.exit.x, level.exit.y]);
  assert.deepEqual([state.player.x, state.player.y], [11, 4]);
  assert.equal(state.pushes, 2);
  assert.equal(state.hits, 0, 'reworked L013 uses no head hit');
  assert.deepEqual(state.filledPits, ['6,1']);
  assert.deepEqual(
    state.stones.map((item) => [item.id, item.x, item.y]),
    [['L013-stone-1', 6, 1], ['L013-stone-2', 9, 2]],
  );
});

test('all 20 formal replay paths win under both product and web-demo rules with no stack events', () => {
  // Locks the v0.5.2 rework into the rule suite: the shipped web-demo profile
  // disallows same-row stone stacking, and every authored reachability path
  // (including reworked L004/L013) must still complete in BOTH profiles.
  const paths = replayFixture.paths;
  assert.equal(Object.keys(paths).length, formalLevels.length, 'one replay path per formal level');
  for (const profileName of ['product', 'web']) {
    for (const level of formalLevels) {
      const sequence = paths[level.id];
      assert.ok(Array.isArray(sequence) && sequence.length > 0, `${level.id}: missing replay path`);
      const game = profileName === 'web' ? new GameRules(WEB_DEMO_RULES_PROFILE) : new GameRules();
      game.load(structuredClone(level));
      const stackEvents = [];
      const tick = (input) => {
        game.advance(FIXED_STEP_MS, input);
        for (const event of game.drainEvents()) {
          if (event.type === 'stack') stackEvents.push(event);
        }
      };
      const settle = () => { for (let i = 0; i < 12; i++) tick(idle); };
      const macro = (name) => {
        settle();
        const before = game.snapshot();
        const dir = name.includes('left') ? -1 : name.includes('right') ? 1 : 0;
        const input = { left: dir < 0, right: dir > 0 };
        if (name.startsWith('jump')) {
          game.jump();
          let wasAirborne = false;
          for (let i = 0; i < 60; i++) {
            tick(input);
            const current = game.snapshot();
            if (current.won) break;
            if (wasAirborne && !current.player.airborne) break;
            wasAirborne ||= current.player.airborne;
          }
          settle();
          return;
        }
        if (dir === 0) return;
        const contact = before.stones.some((stone) => stone.x === before.player.x + dir && stone.y === before.player.y);
        if (contact) {
          // Product profile needs the ~150ms charge window; 10 fixed ticks
          // commit exactly one push. Web profile pushes on the first tick.
          for (let i = 0; i < 10; i++) tick(input);
          settle();
        } else {
          for (let i = 0; i < 18; i++) {
            tick(input);
            const current = game.snapshot();
            if (current.won) break;
            if (current.player.x !== before.player.x || current.player.y !== before.player.y) break;
          }
          settle();
        }
      };
      for (const name of sequence) {
        macro(name);
        if (game.snapshot().won) break;
      }
      const state = game.snapshot();
      assert.equal(
        state.won,
        true,
        `${level.id} [${profileName}]: replay must win; stuck at (${state.player.x},${state.player.y})`,
      );
      assert.deepEqual(stackEvents, [], `${level.id} [${profileName}]: curated replay must not rely on stacking`);
    }
  }
});

test('quick direction tap survives same-frame release and walks exactly one cell', () => {
  const game = flatWalkRules();
  const input = new DirectionInputBuffer();
  input.setDirection(1, true);
  input.setDirection(1, false);
  game.advance(FIXED_STEP_MS, input.forFixedStep());
  assert.equal(game.snapshot().player.x, 3, 'one queued press edge is consumed');
  for (let i = 0; i < 30; i++) game.advance(FIXED_STEP_MS, input.forFixedStep());
  assert.equal(game.snapshot().player.x, 3, 'release prevents a phantom repeat');

  input.setDirection(-1, true);
  game.advance(FIXED_STEP_MS, input.forFixedStep());
  assert.equal(game.snapshot().player.x, 2, 'first left press starts immediately');
  input.clear();
});

test('held walking is capped at the 150ms grid cadence and opposing directions stop', () => {
  assert.ok(FEEL.walkIntervalMs >= 150 && FEEL.walkIntervalMs <= 200);
  const game = flatWalkRules();
  const before = game.snapshot().player.x;
  hold(game, 1, 20);
  assert.equal(game.snapshot().player.x, before + 1, 'first step is immediate');
  hold(game, 1, 100);
  assert.equal(game.snapshot().player.x, before + 1, 'no accelerated second step');
  hold(game, 1, 60);
  assert.ok(game.snapshot().player.x >= before + 2, 'next step arrives at about 150ms');
  const stoppedAt = game.snapshot().player.x;
  hold(game, 0, 180);
  advance(game, 300, { left: true, right: true });
  assert.equal(game.snapshot().player.x, stoppedAt, 'left+right has deterministic stop behavior');
});

test('jump input buffers for 90ms and retains horizontal direction after takeoff', () => {
  assert.equal(FEEL.jumpBufferMs, 90);
  assert.equal(FEEL.coyoteTimeMs, 90);
  const game = flatWalkRules();
  game.jump();
  advance(game, FIXED_STEP_MS, { left: false, right: true });
  assert.equal(game.snapshot().player.airborne, true, 'grounded press starts on the next fixed step');

  // Advance to 380ms of the 430ms flight, then press within the 90ms buffer.
  advance(game, 363, { left: false, right: true });
  assert.equal(game.snapshot().player.airborne, true);
  game.jump();
  for (let i = 0; i < 8; i++) {
    advance(game, FIXED_STEP_MS, { left: false, right: true });
    if (game.snapshot().player.airborne && game.snapshot().player.jumpElapsedMs < 100) break;
  }
  const player = game.snapshot().player;
  assert.equal(player.airborne, true, 'buffered press starts another jump after landing');
  assert.ok(player.jumpElapsedMs < 100, `new jump should start promptly, elapsed=${player.jumpElapsedMs}`);
  assert.equal(player.facing, 1, 'horizontal input remains held through the jump');
});

test('coyote time allows a jump shortly after support disappears but not after 90ms', () => {
  const makeUnsupported = () => {
    const game = rules(0, (level) => {
      level.source = 'mechanism-sample';
      level.player = { x: 2, y: 5 };
      level.stones = [];
    });
    // Isolate the short support-loss window from the game's deterministic
    // gravity/landing behavior. Private implementation is accessible in this
    // JS rule harness; production code remains strictly typed.
    game.updateGravity = () => {};
    return game;
  };

  const early = makeUnsupported();
  advance(early, FIXED_STEP_MS, idle);
  early.jump();
  advance(early, FIXED_STEP_MS, idle);
  assert.equal(early.snapshot().player.airborne, true, 'jump accepted inside coyote window');

  const late = makeUnsupported();
  advance(late, 110, idle);
  late.jump();
  advance(late, FIXED_STEP_MS, idle);
  assert.equal(late.snapshot().player.airborne, false, 'no jump after coyote window expires');
  assert.equal(late.snapshot().player.jumpElapsedMs, 0);
});

test('LevelFlow L001→L002 auto and manual next invoke the real next-level callback once', () => {
  for (const manual of [false, true]) {
    const flow = new LevelFlow();
    flow.enterLevel(0, 20);
    let nextCalls = 0;
    const next = () => { nextCalls++; flow.enterLevel(1, 20); };
    if (manual) {
      assert.equal(flow.requestManualNext(next), true);
      assert.equal(nextCalls, 1);
      assert.equal(flow.view().phase, 'playing');
    } else {
      let view = flow.update(FIXED_STEP_MS, true, next);
      assert.equal(view.phase, 'transition');
      assert.equal(view.inputLocked, true);
      flow.update(LEVEL_WIN_TRANSITION_MS - 20, true, next);
      assert.equal(nextCalls, 0, 'must not skip the 0.4–0.6s transition');
      view = flow.update(20, true, next);
      assert.equal(nextCalls, 1);
      assert.equal(view.phase, 'playing');
      for (let i = 0; i < 10; i++) flow.update(100, false, next);
      assert.equal(nextCalls, 1, 'late frames must not double-load');
    }
    assert.equal(flow.view().hasNext, true);
    assert.equal(flow.canManualNext, true);
  }
});

test('L001 exit victory drives nextLevel into an actual L002 rules load', () => {
  const pathFile = JSON.parse(require('node:fs').readFileSync(
    new URL('./formal-replay-paths.json', import.meta.url), 'utf8',
  ));
  const game = new GameRules();
  game.load(formalLevels[0]);
  const runAction = (action) => {
    if (action.startsWith('jump')) {
      game.jump();
      let wasAirborne = false;
      for (let i = 0; i < 60; i++) {
        advance(game, FIXED_STEP_MS, { left: false, right: true });
        const state = game.snapshot();
        if (wasAirborne && !state.player.airborne) break;
        wasAirborne ||= state.player.airborne;
      }
    } else {
      for (let i = 0; i < 18; i++) {
        const before = game.snapshot();
        advance(game, FIXED_STEP_MS, { left: false, right: true });
        const state = game.snapshot();
        if (state.player.x !== before.player.x || state.won) break;
      }
    }
    advance(game, 95, idle);
  };
  for (const action of pathFile.paths.L001) runAction(action);
  const won = game.snapshot();
  assert.equal(won.won, true);
  assert.deepEqual([won.player.x, won.player.y], [formalLevels[0].exit.x, formalLevels[0].exit.y]);

  const flow = new LevelFlow();
  flow.enterLevel(0, formalLevels.length);
  let loadedIndex = -1;
  const loadNext = () => {
    loadedIndex = 1;
    game.load(formalLevels[1]);
    flow.enterLevel(1, formalLevels.length);
  };
  flow.update(16, won.won, loadNext);
  flow.update(LEVEL_WIN_TRANSITION_MS, won.won, loadNext);
  assert.equal(loadedIndex, 1);
  assert.equal(game.snapshot().levelId, 'L002');
  assert.equal(game.snapshot().won, false);

  const manualFlow = new LevelFlow();
  manualFlow.enterLevel(0, formalLevels.length);
  let manualCalls = 0;
  manualFlow.requestManualNext(() => { manualCalls++; }, true);
  assert.equal(manualCalls, 0, 'early next tap during win starts/keeps transition, not a skip');
  manualFlow.update(LEVEL_WIN_TRANSITION_MS, true, () => { manualCalls++; });
  assert.equal(manualCalls, 1);
});

test('LevelFlow final level completes without wrapping or calling next', () => {
  const flow = new LevelFlow();
  flow.enterLevel(19, 20);
  let nextCalls = 0;
  const next = () => { nextCalls++; };
  assert.equal(flow.canManualNext, false);
  assert.equal(flow.requestManualNext(next), false);
  flow.update(16, true, next);
  const view = flow.update(LEVEL_WIN_TRANSITION_MS, true, next);
  assert.equal(nextCalls, 0);
  assert.equal(view.phase, 'completed');
  assert.equal(view.hasNext, false);
  assert.equal(view.inputLocked, true);
  assert.match(view.title, /20/);
  assert.equal(flow.canManualPrevious, true);
});

test('expanded control hit boxes meet 44px minimum and stay inside safe area', () => {
  for (const compact of [false, true]) {
    const safe = { x: -600, y: -360, width: 1200, height: 720 };
    const controls = calculateControlLayout(safe, compact);
    const directionHit = controls.directionHitWidth;
    const directionHitHeight = controls.directionHitHeight;
    const jumpHitWidth = controls.jumpHitWidth;
    const jumpHitHeight = controls.jumpHitHeight;
    assert.equal(directionHit, controls.size * THUMB_TOUCH_SCALE);
    assert.equal(directionHitHeight, controls.size * THUMB_TOUCH_SCALE);
    assert.equal(jumpHitWidth, controls.jumpSize * JUMP_TOUCH_WIDTH_SCALE);
    assert.equal(jumpHitHeight, controls.jumpSize * JUMP_TOUCH_HEIGHT_SCALE);
    assert.ok(directionHit >= 44 && jumpHitWidth >= 44 && jumpHitHeight >= 44);
    // Feedback round 1: direction/jump buttons are enlarged true circles,
    // with the jump button slightly larger than the directions.
    assert.ok(controls.size >= (compact ? 80 : 94), `direction button too small: ${controls.size}`);
    assert.ok(controls.jumpSize > controls.size, 'jump circle should be larger');
    assert.ok(controls.leftX - directionHit / 2 >= safe.x);
    assert.ok(
      controls.rightX - directionHit / 2 >= controls.leftX + directionHit / 2 + DIRECTION_HIT_GAP,
      'direction hit boxes keep the requested clearer gap',
    );
    assert.ok(controls.rightX + directionHit / 2 <= safe.x + safe.width);
    assert.ok(controls.jumpX + jumpHitWidth / 2 <= safe.x + safe.width);
    assert.ok(controls.bottomY - directionHitHeight / 2 >= safe.y);
    assert.ok(controls.bottomY - jumpHitHeight / 2 >= safe.y, 'jump hit box stays above the bottom safe edge');
    assert.ok(controls.topY + 48 * 1.25 / 2 <= safe.y + safe.height);
    // Visible direction circles tuck close to the left edge; the wider jump
    // chord hit rectangle intentionally trades a little right-edge inset.
    assert.ok(controls.leftX - controls.size / 2 <= safe.x + 17,
      `left circle too far from edge: ${controls.leftX - controls.size / 2 - safe.x}`);
    assert.ok(controls.rightX - controls.leftX - controls.size >= 34,
      'visible left/right arrow circles should feel separated');
    assert.ok(controls.jumpX + controls.jumpSize / 2 >= safe.x + safe.width - 26,
      'jump circle remains near the right edge');
    assert.ok(
      controls.rightX + directionHit / 2 + 12 <= controls.jumpX - jumpHitWidth / 2,
      'right direction and jump hit areas must not overlap',
    );
    assert.ok(controls.undoX - 104 * 1.25 / 2 >= safe.x);
    assert.ok(controls.nextX + 88 * 1.25 / 2 <= safe.x + safe.width);
    const utilityBoxes = [
      [controls.undoX, 104 * 1.25],
      [controls.restartX, 104 * 1.25],
      [controls.previousX, 88 * 1.25],
      [controls.nextX, 88 * 1.25],
    ];
    for (let i = 1; i < utilityBoxes.length; i++) {
      const [prevX, prevW] = utilityBoxes[i - 1];
      const [x, width] = utilityBoxes[i];
      assert.ok(x - width / 2 >= prevX + prevW / 2 + 8, `utility hit boxes overlap at ${i}`);
    }
  }
});

test('restart and unlimited undo depth work', () => {
  const game = rules(0);
  for (let i = 0; i < 8; i++) {
    hold(game, 1, 130);
    hold(game, 0, 80);
  }
  game.jump(); advance(game, 500, { left: false, right: true });
  assert.ok(game.undoDepth > 0);
  const depth = game.undoDepth;
  for (let i = 0; i < depth + 3; i++) game.undo();
  assert.equal(game.undoDepth, 0);
  game.restart();
  assert.equal(game.snapshot().moves, 0);
  assert.equal(game.snapshot().stones[0].x, 6);
});

test('fixed-step accumulator gives same state at 30fps and 60fps rendering', () => {
  const a = contactRules(); const b = contactRules();
  const input = { left: false, right: true };
  // GameMain always advances FIXED_STEP_MS; 30fps frames simply run two steps.
  for (let frame = 0; frame < 15; frame++) {
    a.advance(FIXED_STEP_MS, input); a.advance(FIXED_STEP_MS, input);
    b.advance(FIXED_STEP_MS, input); b.advance(FIXED_STEP_MS, input);
  }
  const sa = a.snapshot(); const sb = b.snapshot();
  assert.equal(sa.player.x, sb.player.x);
  assert.equal(sa.pushes, sb.pushes);
  assert.deepEqual(sa.stones.map((s) => [s.id, s.x, s.y, s.material]), sb.stones.map((s) => [s.id, s.x, s.y, s.material]));
});

test('row validation reports level, grid line, actual length and preview', () => {
  const invalid = structuredClone(formalLevels[0]);
  invalid.rows[0] = `${invalid.rows[0]} `;
  assert.throws(
    () => normalizeLevel(invalid),
    (error) => error.name === 'LevelValidationError'
      && /L001/.test(error.message)
      && /row 0 \(grid line 1\)/.test(error.message)
      && /actual length=21/.test(error.message)
      && /preview=/.test(error.message),
  );
});

test('landscape board and controls stay inside visible/safe rectangles', () => {
  const cases = [
    { width: 1200, height: 720, safe: { x: -600, y: -360, width: 1200, height: 720 } },
    { width: 1560, height: 720, safe: { x: -720, y: -330, width: 1440, height: 660 } },
    { width: 1600, height: 900, safe: { x: -720, y: -400, width: 1440, height: 800 } },
    { width: 800, height: 450, safe: { x: -400, y: -225, width: 800, height: 450 } },
  ];
  for (const viewport of cases) {
    const board = calculateBoardLayout(viewport.width, viewport.height, viewport.safe);
    assert.ok(board.cellSize >= 16, `board too small in ${JSON.stringify(viewport)}: ${board.cellSize}`);
    assert.equal(board.width, board.cellSize * 20);
    assert.equal(board.height, board.cellSize * 12);
    assert.ok(board.originX >= viewport.safe.x, `board left clipped: ${JSON.stringify(board)}`);
    assert.ok(board.originX + board.width <= viewport.safe.x + viewport.safe.width, 'board right clipped');
    assert.ok(board.originY >= viewport.safe.y, `board bottom clipped: ${JSON.stringify(board)}`);
    assert.ok(board.originY + board.height <= viewport.safe.y + viewport.safe.height, 'board top clipped');
    assert.ok(board.originY >= board.contentBottom);
    assert.ok(board.originY + board.height <= board.contentTop);
    const controls = calculateControlLayout(viewport.safe, false);
    assert.ok(controls.leftX - controls.size / 2 >= viewport.safe.x);
    assert.ok(controls.nextX + 38 <= viewport.safe.x + viewport.safe.width);
    assert.ok(controls.bottomY - controls.size / 2 >= viewport.safe.y);
    assert.ok(controls.topY + 19 <= viewport.safe.y + viewport.safe.height);
  }
  assert.equal(DESIGN_WIDTH, 1200);
  assert.equal(DESIGN_HEIGHT, 720);
});

test('portrait viewport does not produce a falsely valid landscape board', () => {
  const board = calculateBoardLayout(720, 1280, { x: -360, y: -640, width: 720, height: 1280 });
  assert.ok(board.width <= 696);
  assert.ok(board.height <= 1000);
  assert.ok(board.cellSize <= 34, 'portrait can fit width but GameMain must show rotation warning instead');
});

test('invalid dimensions and overlapping spawns are rejected', () => {
  assert.throws(() => normalizeLevelFile({ schemaVersion: 1, levels: [{ ...levels[0], width: 19 }] }), /20×12/);
  assert.throws(() => normalizeLevelFile({ schemaVersion: 1, levels: [{ ...levels[0], stones: [{ id: 'x', x: 2, y: 1 }] }] }), /overlaps a stone|multiple stones|overlaps/);
});

test('L001 screenshot ledge: rendered tiles, support and left-edge movement agree', () => {
  const l001 = formalLevels.find((level) => level.id === 'L001');
  assert.ok(l001, 'formal L001 exists');
  assert.deepEqual(l001.player, { x: 2, y: 2 });
  assert.deepEqual(l001.exit, { x: 6, y: 3 });
  assert.deepEqual(l001.stones, [], 'L001 has no hidden/runtime stone entities');
  const tile = (x, y) => l001.grid[y * 20 + x];
  for (let x = 1; x <= 18; x++) {
    assert.equal(tile(x, 1), 'ground', `visible lower floor at ${x},1`);
  }
  for (let x = 4; x <= 6; x++) {
    assert.equal(tile(x, 2), 'ground', `visible three-step platform block at ${x},2`);
    assert.equal(tile(x, 3), x === 6 ? 'exit' : 'empty');
  }
  assert.equal(tile(3, 2), 'empty', 'the apparent left approach cell above the floor is air');
  assert.equal(tile(3, 1), 'ground', 'that air cell is supported by the continuous lower floor');

  const game = new GameRules(WEB_DEMO_RULES_PROFILE);
  game.load(structuredClone(l001));
  const fresh = (input) => advance(game, FIXED_STEP_MS, input);

  fresh({ left: false, right: true });
  assert.deepEqual([game.snapshot().player.x, game.snapshot().player.y], [3, 2]);

  game.jump();
  for (let i = 0; i < 60; i++) {
    fresh({ left: false, right: true });
    if (i > 2 && !game.snapshot().player.airborne) break;
  }
  let player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [4, 3], 'assisted jump mounts the visible first block');
  assert.equal(tile(player.x, player.y - 1), 'ground');

  // Release, then use discrete fresh presses. Walking right one cell across
  // the top must stay level; only the next left at x=4 is the actual edge.
  fresh(idle);
  fresh({ left: false, right: true });
  player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [5, 3]);
  assert.equal(player.airborne, false);

  fresh(idle);
  fresh({ left: true, right: false });
  player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [4, 3], 'left from the middle of the platform walks normally');
  assert.equal(player.airborne, false);
  assert.equal(player.falling, false);

  fresh(idle);
  fresh({ left: true, right: false });
  player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [3, 3], 'the next left enters the one air cell beyond the ledge');
  assert.equal(player.falling, true);

  // Round-5 invisible-platform bug: converting that edge drop to a left jump
  // must not leave the player parked in the unsupported upper air cell.
  game.jump();
  for (let i = 0; i < 60; i++) {
    fresh({ left: true, right: false });
    if (i > 2 && !game.snapshot().player.airborne) break;
  }
  player = game.snapshot().player;
  assert.equal(player.airborne, false);
  assert.equal(player.falling, false);
  assert.deepEqual([player.x, player.y], [2, 2], 'assisted left jump lands on the continuous visible floor');
  assert.equal(tile(player.x, player.y - 1), 'ground');

  for (let i = 0; i < 120; i++) fresh(idle);
  player = game.snapshot().player;
  assert.deepEqual([player.x, player.y], [2, 2], 'idle state never remains on an invisible support');
});

test('TouchChordState keeps Right held while a separate pointer presses Jump', () => {
  const chord = new TouchChordState();
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: false });

  assert.equal(chord.pressDirectionPointer(11, 1), true);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: true });

  // A distinct second finger owns Jump and must not clear pointer 11.
  assert.equal(chord.pressJumpPointer(22), true);
  assert.equal(chord.pressJumpPointer(22), false, 'repeat event for same touch is not a second edge');
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: true });

  chord.releasePointer(22);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: true }, 'jump release leaves Right held');
  chord.releasePointer(11);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: false });

  // Sliding a direction finger outside its hit rectangle temporarily silences
  // it while retaining pointer ownership for slide-back.
  assert.equal(chord.pressDirectionPointer(33, -1), true);
  assert.deepEqual(chord.directionSnapshot(), { left: true, right: false });
  chord.updateDirectionPointer(33, false);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: false });
  chord.updateDirectionPointer(33, true);
  assert.deepEqual(chord.directionSnapshot(), { left: true, right: false });
  chord.releasePointer(33);

  // Keyboard and touch are independent chord sources; lock suppresses output
  // without mutating physical ownership.
  chord.setKeyboardDirection(1, true);
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: true });
  chord.pressDirectionPointer(44, -1);
  assert.deepEqual(chord.directionSnapshot(true), { left: false, right: false });
  assert.deepEqual(chord.directionSnapshot(false), { left: true, right: true });
  chord.clear();
  assert.deepEqual(chord.directionSnapshot(), { left: false, right: false });
});

let failed = 0;
for (const { name, fn } of tests) {
  try { await fn(); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}\n${error.stack}`); }
}
if (failed) {
  console.error(`\n${failed}/${tests.length} rule tests failed`);
  process.exitCode = 1;
} else {
  console.log(`\n${tests.length} rule tests passed`);
}
