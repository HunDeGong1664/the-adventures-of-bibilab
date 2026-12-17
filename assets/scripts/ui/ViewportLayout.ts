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
  size: number;
  leftX: number;
  rightX: number;
  jumpX: number;
  bottomY: number;
  topY: number;
  undoX: number;
  restartX: number;
  previousX: number;
  nextX: number;
}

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
  const bottomReserve = Math.min(96, safe.height * 0.2);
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
  const size = compact ? 64 : 72;
  const leftEdge = safe.x + 8;
  const rightEdge = safe.x + safe.width - 8;
  // Visible controls are size×size (jump 1.18×); nodes/UITransforms add 25%
  // for touch slop. Keep those expanded bounds inside the safe rectangle.
  const directionHitHalf = size * 0.625;
  const jumpHitHalf = size * 1.18 * 0.625;
  const leftX = leftEdge + directionHitHalf;
  const undoHalf = 104 * 1.25 / 2;
  const utilityHalf = 88 * 1.25 / 2;
  const undoX = leftEdge + undoHalf;
  const restartX = undoX + undoHalf * 2 + 10;
  const nextX = rightEdge - utilityHalf;
  const previousX = nextX - utilityHalf * 2 - 10;
  return {
    size,
    leftX,
    rightX: leftX + directionHitHalf * 2 + 10,
    jumpX: rightEdge - jumpHitHalf,
    bottomY: safe.y + 12 + directionHitHalf,
    topY: safe.y + safe.height - 40,
    undoX,
    restartX,
    previousX,
    nextX,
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
