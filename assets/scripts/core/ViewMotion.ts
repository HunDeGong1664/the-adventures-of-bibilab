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
}

/**
 * Rendered foot baseline in grid-cell units (the caller multiplies by cellSize).
 *
 * Logical `player.y` only commits to the landing cell on the final jump tick,
 * while `jumpHeight` is a parabola that returns to 0 at landing. Glide-smoothing
 * the committed Y after landing made the sprite look like it was slowly
 * climbing an invisible slope onto a stone top or exit dais. Instead:
 *
 * - While airborne, advance the baseline from `jumpStartY` to `landingY` with
 *   jump progress, so the arc already arrives at the destination height.
 * - On the ground, track the committed cell Y exactly — never smooth it.
 *
 * Horizontal motion is intentionally handled separately by
 * {@link advanceGlideScalar}; the discrete grid Y must not drift with the
 * render interpolation.
 */
export function playerGroundBaselineY(player: GroundBaselinePlayer): number {
  if (player.airborne && player.jumpDurationMs > 0) {
    const t = Math.min(1, Math.max(0, player.jumpElapsedMs / player.jumpDurationMs));
    return player.jumpStartY + (player.landingY - player.jumpStartY) * t;
  }
  return player.y;
}
