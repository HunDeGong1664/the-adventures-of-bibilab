export interface CenterRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BoardLayout {
  cellSize: number;
  originX: number;
  originY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  contentLeft: number;
  contentRight: number;
  contentBottom: number;
  contentTop: number;
}

export interface ControlLayout {
  /** Visible diameter of the round direction buttons. */
  size: number;
  /** Visible diameter of the round jump button (slightly larger). */
  jumpSize: number;
  leftX: number;
  rightX: number;
  jumpX: number;
  bottomY: number;
  topY: number;
  undoX: number;
  restartX: number;
  previousX: number;
  nextX: number;
  /** Logical UITransform hit dimensions; jump gains extra horizontal slop. */
  directionHitWidth: number;
  directionHitHeight: number;
  jumpHitWidth: number;
  jumpHitHeight: number;
}

/** Touch nodes expand 18% beyond the visible round thumb controls. */
export const THUMB_TOUCH_SCALE = 1.18;
/** Jump is the second finger in the common Right+Jump chord: widen X slop. */
export const JUMP_TOUCH_WIDTH_SCALE = 1.32;
export const JUMP_TOUCH_HEIGHT_SCALE = 1.18;
/** Empty gap between the left and right direction hit rectangles. */
export const DIRECTION_HIT_GAP = 22;

export interface HudLayout {
  centerX: number;
  titleY: number;
  statusY: number;
  hintY: number;
}

export const DESIGN_WIDTH = 1200;
export const DESIGN_HEIGHT = 720;
export const GRID_COLUMNS = 20;
export const GRID_ROWS = 12;

export function clampSafeRect(visibleWidth: number, visibleHeight: number, safeInput: CenterRect): CenterRect {
  const safe = safeInput;
  const left = Math.max(-visibleWidth / 2, Math.min(safe.x, visibleWidth / 2));
  const bottom = Math.max(-visibleHeight / 2, Math.min(safe.y, visibleHeight / 2));
  const right = Math.min(visibleWidth / 2, Math.max(safe.x + safe.width, left));
  const top = Math.min(visibleHeight / 2, Math.max(safe.y + safe.height, bottom));
  if (right - left <= 1 || top - bottom <= 1) {
    return { x: -visibleWidth / 2, y: -visibleHeight / 2, width: visibleWidth, height: visibleHeight };
  }
  return { x: left, y: bottom, width: right - left, height: top - bottom };
}

/** All input/output coordinates use Canvas center origin, not bottom-left. */
export function calculateBoardLayout(
  visibleWidth: number,
  visibleHeight: number,
  safeInput: CenterRect,
): BoardLayout {
  const safe = clampSafeRect(visibleWidth, visibleHeight, safeInput);
  const topReserve = Math.min(88, safe.height * 0.18);
  // Bigger round thumb controls need a deeper bottom reserve so they never
  // cover the board's bottom rows (compact landscape phones use less).
  const bottomReserve = safe.height < 500 ? 116 : 134;
  const contentLeft = safe.x + 12;
  const contentRight = safe.x + safe.width - 12;
  const contentBottom = safe.y + bottomReserve;
  const contentTop = safe.y + safe.height - topReserve;
  const availableWidth = Math.max(0, contentRight - contentLeft);
  const availableHeight = Math.max(0, contentTop - contentBottom);
  const cellSize = Math.max(1, Math.floor(Math.min(
    availableWidth / GRID_COLUMNS,
    availableHeight / GRID_ROWS,
  )));
  const width = cellSize * GRID_COLUMNS;
  const height = cellSize * GRID_ROWS;
  const centerX = (contentLeft + contentRight) / 2;
  const centerY = (contentBottom + contentTop) / 2;
  return {
    cellSize,
    originX: centerX - width / 2,
    originY: centerY - height / 2,
    width,
    height,
    centerX,
    centerY,
    contentLeft,
    contentRight,
    contentBottom,
    contentTop,
  };
}

export function calculateControlLayout(safeInput: CenterRect, compact: boolean): ControlLayout {
  // The full visible rect is not available here; callers pass the already
  // clamped safe rect from calculateHudLayout's helper when needed.
  const safe = safeInput;
  // Play-test feedback: enlarge the direction/jump buttons, make them true
  // circles and tuck them closer to the left/right screen edges.
  const size = compact ? 82 : 96;
  const jumpSize = compact ? 94 : 110;
  const edgeInset = 6;
  const leftEdge = safe.x + edgeInset;
  const rightEdge = safe.x + safe.width - edgeInset;
  // UITransform hit nodes add touch slop; keep them in the safe area. Jump
  // gets a wider horizontal rectangle for the common Right+Jump two-finger
  // chord without increasing its vertical footprint over the board.
  const directionHitWidth = size * THUMB_TOUCH_SCALE;
  const directionHitHeight = size * THUMB_TOUCH_SCALE;
  const jumpHitWidth = jumpSize * JUMP_TOUCH_WIDTH_SCALE;
  const jumpHitHeight = jumpSize * JUMP_TOUCH_HEIGHT_SCALE;
  const directionHitHalf = directionHitWidth / 2;
  const jumpHitHalfWidth = jumpHitWidth / 2;
  const jumpHitHalfHeight = jumpHitHeight / 2;
  const leftX = leftEdge + directionHitHalf;
  const undoHalf = 104 * 1.25 / 2;
  const utilityHalf = 88 * 1.25 / 2;
  const undoX = leftEdge + undoHalf;
  const restartX = undoX + undoHalf * 2 + 10;
  const nextX = rightEdge - utilityHalf;
  const previousX = nextX - utilityHalf * 2 - 10;
  return {
    size,
    jumpSize,
    leftX,
    rightX: leftX + directionHitWidth + DIRECTION_HIT_GAP,
    jumpX: rightEdge - jumpHitHalfWidth,
    bottomY: safe.y + 10 + Math.max(directionHitHeight / 2, jumpHitHalfHeight),
    topY: safe.y + safe.height - 40,
    undoX,
    restartX,
    previousX,
    nextX,
    directionHitWidth,
    directionHitHeight,
    jumpHitWidth,
    jumpHitHeight,
  };
}

export function calculateHudLayout(safe: CenterRect): HudLayout {
  return {
    centerX: safe.x + safe.width / 2,
    titleY: safe.y + safe.height - 25,
    statusY: safe.y + safe.height - 51,
    hintY: safe.y + 74,
  };
}
