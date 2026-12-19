/**
 * Pure view-space motion helpers shared by the Cocos GridRenderer and the
 * deterministic rule test-suite. This module must stay free of `cc` imports so
 * the Node tests can execute the exact same math the renderer uses.
 */

/**
 * Advance one scalar toward `target` at a constant speed.
 *
 * `dtMs` is clamped to a safe frame window so a background-tab hitch can never
 * teleport a sprite; when the remaining distance is within this frame's step
 * the value snaps exactly to `target` (no residual drift or overshoot).
 */
export function advanceGlideScalar(
  current: number,
  target: number,
  dtMs: number,
  unitsPerSecond: number,
): number {
  if (!Number.isFinite(current) || !Number.isFinite(target)) return target;
  const frameMs = Math.min(Math.max(dtMs, 1), 50);
  const maxStep = Math.max(0, unitsPerSecond) * frameMs / 1000;
  const delta = target - current;
  if (delta === 0 || Math.abs(delta) <= maxStep) return target;
  return current + Math.sign(delta) * maxStep;
}

/** Minimal player pose slice required to derive the rendered ground baseline. */
export interface GroundBaselinePlayer {
  y: number;
  airborne: boolean;
  jumpElapsedMs: number;
  jumpDurationMs: number;
  jumpStartY: number;
  landingY: number;
  /** Explicit web-demo edge-drop state (optional for older literal fixtures). */
  falling?: boolean;
  fallElapsedMs?: number;
  fallDurationMs?: number;
  /** Parabolic arc height in cells, added on top of the jump chord baseline. */
  jumpHeight?: number;
}

const FALLBACK_EDGE_FALL_MS = 300;
/**
 * The first part of an edge step keeps the feet at the ledge height while the
 * pivot glides horizontally into the adjacent air cell. The vertical drop
 * starts only after the sprite has had time to reach the visual edge.
 */
export const EDGE_FALL_HOLD_MS = 140;

/** Normalized 0..1 vertical-drop progress of an explicit edge drop. */
export function edgeFallProgress(player: GroundBaselinePlayer): number {
  if (!player.falling) return 0;
  const duration = player.fallDurationMs && player.fallDurationMs > 0
    ? player.fallDurationMs
    : FALLBACK_EDGE_FALL_MS;
  const dropDuration = Math.max(1, duration - EDGE_FALL_HOLD_MS);
  const elapsed = Math.max(0, (player.fallElapsedMs ?? 0) - EDGE_FALL_HOLD_MS);
  return Math.min(1, Math.max(0, elapsed / dropDuration));
}

/**
 * Rendered foot Y (grid cells) during an edge drop. The logical occupied cell
 * stays at the upper ledge Y until the final tick. The view first holds that
 * height during the horizontal edge approach, then plays an accelerating
 * (ease-in quadratic) one-cell drop so leaving a stone edge reads as “walk to
 * the edge, then fall” instead of dropping immediately at the old center.
 */
export function edgeFallFootY(player: GroundBaselinePlayer): number {
  if (!player.falling) return player.y;
  const t = edgeFallProgress(player);
  return player.y - t * t;
}

/**
 * Rendered foot baseline in grid-cell units (the caller multiplies by cellSize).
 *
 * Logical `player.y` only commits to the landing cell on the final jump tick,
 * while `jumpHeight` is a parabola that returns to 0 at landing. Glide-smoothing
 * the committed Y after landing made the sprite look like it was slowly
 * climbing an invisible slope onto a stone top or exit dais. Instead:
 *
 * - While a jump is airborne, advance the baseline from `jumpStartY` to
 *   `landingY` with jump progress, so the arc already arrives at the
 *   destination height.
 * - While an edge drop is playing, hold the upper Y until the final commit and
 *   expose the ease-in drop through {@link playerRenderFootY}.
 * - On the ground, track the committed cell Y exactly — never smooth it.
 *
 * Horizontal motion is intentionally handled separately by
 * {@link advanceGlideScalar}; the discrete grid Y must not drift with the
 * render interpolation.
 */
export function playerGroundBaselineY(player: GroundBaselinePlayer): number {
  if (player.falling) {
    // The shadow/contact baseline waits on the lower destination cell.
    return player.y - 1;
  }
  if (player.airborne && player.jumpDurationMs > 0) {
    const t = Math.min(1, Math.max(0, player.jumpElapsedMs / player.jumpDurationMs));
    return player.jumpStartY + (player.landingY - player.jumpStartY) * t;
  }
  return player.y;
}

/**
 * Full rendered foot Y in grid-cell units, including the jump parabola.
 *
 * The renderer must place the player pivot at exactly this value (times
 * cellSize) and must NOT add `jumpHeight` again afterwards: the old
 * `baseline + jumpHeight` node formula is folded in here so stone-top jumps
 * cannot stack the arc height on top of a stale ground/stone baseline.
 */
export function playerRenderFootY(player: GroundBaselinePlayer): number {
  if (player.falling) return edgeFallFootY(player);
  if (player.airborne && player.jumpDurationMs > 0) {
    return playerGroundBaselineY(player) + (player.jumpHeight ?? 0);
  }
  return player.y;
}

/**
 * Y (grid cells) of the ground projection the shadow rests on: the jump chord
 * while rising/falling through an arc, the lower cell during an edge drop, and
 * the committed cell while grounded.
 */
export function playerShadowFootY(player: GroundBaselinePlayer): number {
  return playerGroundBaselineY(player);
}

export interface GravityJumpArc {
  jumpStartY: number;
  landingY: number;
  jumpElapsedMs: number;
  jumpDurationMs: number;
  /** Requested arc height above the endpoint chord, in grid cells. */
  jumpHeightCells: number;
}

/** Normalized apex time: slightly before 0.5 gives a fast, forceful launch. */
export const GRAVITY_JUMP_APEX_T = 0.42;

/**
 * Gravity-feel vertical offset (in cells) above the linear takeoff→landing
 * chord. The rise is an ease-out quadratic (fast launch, slowing into the
 * apex); the fall is an ease-in quadratic (slow at the apex, accelerating
 * downward). The envelope is exactly zero at both endpoints so grid landing
 * precision is preserved.
 */
export function gravityJumpArcOffset(progress: number, jumpHeightCells: number): number {
  const t = Math.min(1, Math.max(0, progress));
  const height = Number.isFinite(jumpHeightCells) && jumpHeightCells > 0
    ? jumpHeightCells
    : 0.2;
  const apexT = Math.min(0.48, Math.max(0.3, GRAVITY_JUMP_APEX_T));
  if (t <= 0 || t >= 1) return 0;
  if (t < apexT) {
    const rise = t / apexT;
    return height * (1 - (1 - rise) * (1 - rise));
  }
  const fall = (t - apexT) / (1 - apexT);
  return height * (1 - fall * fall);
}

/**
 * Foot Y for a jump whose endpoints may differ in height. The endpoint chord
 * carries the character from `jumpStartY` to `landingY`; the gravity-feel
 * envelope supplies the visible arc above that chord and returns to zero on
 * the exact landing cell.
 */
export function gravityJumpFootY(arc: GravityJumpArc): number {
  const duration = arc.jumpDurationMs > 0 ? arc.jumpDurationMs : 1;
  const t = Math.min(1, Math.max(0, arc.jumpElapsedMs / duration));
  if (t <= 0) return arc.jumpStartY;
  if (t >= 1) return arc.landingY;
  const chordY = arc.jumpStartY + (arc.landingY - arc.jumpStartY) * t;
  return chordY + gravityJumpArcOffset(t, arc.jumpHeightCells);
}

/**
 * Continuous horizontal foot position during a jump. Rule X is quantized to
 * cells for collision, while the rendered foot must follow the same launch→
 * landing chord as the vertical arc instead of chasing discrete X commits.
 */
export function jumpRenderFootX(
  jumpStartX: number,
  landingX: number,
  jumpElapsedMs: number,
  jumpDurationMs: number,
): number {
  const duration = jumpDurationMs > 0 ? jumpDurationMs : 1;
  const t = Math.min(1, Math.max(0, jumpElapsedMs / duration));
  return jumpStartX + (landingX - jumpStartX) * t;
}

/**
 * Height offset that keeps the existing renderer contract
 * `baseline + jumpHeight`, while replacing the old symmetric parabola with the
 * fast-rise/accelerating-fall gravity envelope.
 */
export function gravityJumpHeightOffset(player: GroundBaselinePlayer, jumpHeightCells: number): number {
  if (!player.airborne || !(player.jumpDurationMs > 0)) return 0;
  const progress = Math.min(1, Math.max(0, player.jumpElapsedMs / player.jumpDurationMs));
  return gravityJumpArcOffset(progress, jumpHeightCells);
}

/** Advance a render scalar only while the corresponding push input is held. */
export function advanceHeldGlideScalar(
  current: number,
  target: number,
  dtMs: number,
  unitsPerSecond: number,
  held: boolean,
): number {
  if (!held) return current;
  return advanceGlideScalar(current, target, dtMs, unitsPerSecond);
}

/** Contact wind-up before a heavy web-demo push starts moving the stone. */
export const PUSH_WINDUP_MS = 150;
/** One slow push cell cycle, matching WEB_DEMO_RULES_PROFILE.pushRepeatMs. */
export const PUSH_STRIDE_CYCLE_MS = 801;

export interface PushEffortPose {
  active: boolean;
  /** 0..1 brace/effort amount during the initial 150ms contact pause. */
  windup: number;
  /** 0..1 phase of the slow pushing stride cycle after wind-up. */
  phase: number;
  /** -1..1 alternating gait signal. */
  stride: number;
  leftFootLiftCells: number;
  rightFootLiftCells: number;
  /** Forward upper-body displacement in grid cells (local +X faces the stone). */
  leanCells: number;
  bodyBobCells: number;
  frontReachCells: number;
  effort: number;
}

/**
 * Pure procedural frame pose for pushing. The first 150ms is a planted
 * lean-in; afterwards an 801ms stride/effort loop alternates the feet and
 * keeps both hands reaching into the stone contact.
 */
export function pushEffortPose(elapsedMs: number): PushEffortPose {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return {
      active: false,
      windup: 0,
      phase: 0,
      stride: 0,
      leftFootLiftCells: 0,
      rightFootLiftCells: 0,
      leanCells: 0,
      bodyBobCells: 0,
      frontReachCells: 0.342,
      effort: 0,
    };
  }
  const windup = Math.min(1, Math.max(0, elapsedMs / PUSH_WINDUP_MS));
  const cycleElapsed = Math.max(0, elapsedMs - PUSH_WINDUP_MS);
  const phase = cycleElapsed <= 0
    ? 0
    : (cycleElapsed % PUSH_STRIDE_CYCLE_MS) / PUSH_STRIDE_CYCLE_MS;
  const stride = Math.sin(phase * Math.PI * 2);
  const press = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);
  return {
    active: true,
    windup,
    phase,
    stride,
    leftFootLiftCells: Math.max(0, stride) * 0.072,
    rightFootLiftCells: Math.max(0, -stride) * 0.072,
    leanCells: 0.060 + 0.170 * windup + 0.035 * press,
    bodyBobCells: -0.034 * press,
    frontReachCells: 0.39 + 0.100 * windup + 0.030 * press,
    effort: Math.max(windup, 0.55 + 0.45 * press),
  };
}

/**
 * Short render-only catch-up window when a jump cancels a push session while
 * the stone is still in its slow 801ms glide. This is intentionally faster
 * than the heavy push cadence, but never a one-frame grid snap.
 */
export const STONE_JUMP_CATCH_UP_MS = 190;
export const STONE_JUMP_CATCH_UP_CELLS_PER_SECOND = 1000 / STONE_JUMP_CATCH_UP_MS;

/** Advance a stone's fractional X toward its committed cell during jump catch-up. */
export function stoneJumpCatchUpStep(
  currentXCells: number,
  targetXCells: number,
  dtMs: number,
): number {
  return advanceGlideScalar(
    currentXCells,
    targetXCells,
    dtMs,
    STONE_JUMP_CATCH_UP_CELLS_PER_SECOND,
  );
}

export interface StoneContactWindupPose {
  active: boolean;
  /** 0..1 progress through the first 150ms planted contact. */
  windup: number;
  /** 0..1 compression amount used by scale feedback. */
  compression: number;
  scaleX: number;
  scaleY: number;
  /** 0..1 early dust-gather intensity. */
  dustAmount: number;
}

/**
 * Readable stone strain for the contact wind-up. The center position is never
 * moved by this pose: it only supplies compression/tremor scales, so the
 * rule contract "no stone X movement inside 150ms" remains intact.
 */
export function stoneContactWindupPose(
  elapsedMs: number,
  timeMs: number = elapsedMs,
): StoneContactWindupPose {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return {
      active: false,
      windup: 0,
      compression: 0,
      scaleX: 1,
      scaleY: 1,
      dustAmount: 0,
    };
  }
  const windup = Math.min(1, Math.max(0, elapsedMs / PUSH_WINDUP_MS));
  // Start from a clearly visible brace on the first rendered contact frame,
  // then tighten to maximum compression exactly as the gate reaches 150ms.
  const compression = elapsedMs <= PUSH_WINDUP_MS
    ? 0.55 + 0.45 * windup
    : 0.62;
  const tremble = elapsedMs <= PUSH_WINDUP_MS
    ? Math.abs(Math.sin((Number.isFinite(timeMs) ? timeMs : elapsedMs) * 0.19))
      * 0.012 * (0.35 + 0.65 * windup)
    : 0;
  return {
    active: true,
    windup,
    compression,
    scaleX: 1 + 0.052 * compression + tremble,
    scaleY: 1 - 0.082 * compression - tremble * 0.7,
    dustAmount: windup,
  };
}

/** Dust emission interval for the stone-bottom friction loop. */
export const PUSH_DUST_EMIT_MS = 64;

export interface PushFrictionDustVelocity {
  /** Grid cells / second; always points opposite the push direction. */
  vxCellsPerSecond: number;
  vyCellsPerSecond: number;
}

/**
 * Deterministic direction contract for stone friction dust. `randomUnit`
 * adds spread while preserving the sign: pushing right kicks dust left,
 * pushing left kicks dust right.
 */
export function pushFrictionDustVelocity(
  pushDirection: number,
  randomUnit: number,
): PushFrictionDustVelocity {
  const direction = pushDirection < 0 ? -1 : 1;
  const random = Math.min(1, Math.max(0, Number.isFinite(randomUnit) ? randomUnit : 0));
  return {
    vxCellsPerSecond: -direction * (0.42 + random * 0.78),
    vyCellsPerSecond: 0.10 + random * 0.34,
  };
}

/** Sweating cadence while the player strains against a pushed stone. */
export const SWEAT_CYCLE_MS = 720;

/** Looping 0..1 phase of one sweat drop, optionally staggered by `offsetMs`. */
export function sweatPhase(elapsedMs: number, offsetMs = 0, periodMs: number = SWEAT_CYCLE_MS): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || periodMs <= 0) return 0;
  const wrapped = ((elapsedMs + offsetMs) % periodMs + periodMs) % periodMs;
  return wrapped / periodMs;
}

export interface SweatDropPose {
  /** Cell-unit offset from the foot pivot; negative X is behind the head. */
  dx: number;
  dy: number;
  radius: number;
  alpha: number;
}

/**
 * Position/alpha of one sweat drop for a loop phase. The player visual node is
 * horizontally flipped to face movement direction, so negative X always means
 * the back of the head regardless of facing. Drops well up at the upper-back
 * of the head and slide down/out while fading.
 */
export function sweatDropPose(phase: number): SweatDropPose {
  const p = Math.min(1, Math.max(0, phase));
  const fadeStart = 0.62;
  const alpha = p < fadeStart
    ? 235
    : Math.round(235 * Math.max(0, 1 - (p - fadeStart) / (1 - fadeStart)));
  return {
    dx: -0.15 - 0.11 * p,
    dy: 0.68 - 0.37 * p,
    radius: 0.052 * (1 - 0.18 * p),
    alpha,
  };
}
