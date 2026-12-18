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
