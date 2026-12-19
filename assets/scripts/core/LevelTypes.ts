/** Grid coordinates: x increases rightward, y increases upward. */
export type Direction = -1 | 1;
export type StoneMaterial = 'normal' | 'ice' | 'bounce';
export type TileType = 'empty' | 'ground' | 'pit' | 'wall' | 'exit';
export type LevelSource = 'original-port' | 'mechanism-sample' | 'product-data';

/** The rendered stone body is 0.91 cell wide/tall, giving a 0.455 half-size. */
export const STONE_BODY_HALF_CELLS = 0.455;
/** Player body half-width used by jump landing overlap checks. */
export const PLAYER_BODY_HALF_WIDTH_CELLS = 0.42;

export interface StoneSpawn {
  id: string;
  x: number;
  y: number;
  material?: StoneMaterial;
  /** Designer-placed stones sleep until pushed, hit, unsupported, or loaded awake. */
  awake?: boolean;
}

export type ObjectiveType = 'fill-pits-and-exit' | 'exit-only';

export interface LevelObjective {
  /** Defaults to fill every pit with a stone, then reach the exit. */
  type?: ObjectiveType;
}

export interface LevelData {
  schemaVersion: 1;
  id: string;
  name: string;
  source: LevelSource;
  /** Must be 20 × 12. Strings and the tile-map dictionary are both accepted. */
  width: 20;
  height: 12;
  rows?: string[];
  /** Authoring input: sparse non-empty cells. */
  tiles?: Array<{ x: number; y: number; type: TileType }>;
  /** Normalized runtime grid of width × height, row-major from bottom y=0. */
  grid?: TileType[];
  /** Optional when P/E are present in rows; required for tile-list levels. */
  player?: { x: number; y: number };
  exit?: { x: number; y: number };
  stones: StoneSpawn[];
  objective?: LevelObjective;
  /** Product par_ops; never recomputed by the engine. */
  parOps?: number;
  /** Product limit_steps; null/undefined means unlimited. */
  limitSteps?: number | null;
  /** Original product target_type, retained for audits. */
  targetType?: string;
  hints?: string[];
  metadata?: {
    world?: 'S1' | 'S2';
    order?: number;
    magneticPreview?: boolean;
    originalLevelId?: string;
    [key: string]: unknown;
  };
}

export interface LevelFile {
  schemaVersion: 1;
  levels: LevelData[];
}

export interface LevelManifestEntry {
  id: string;
  world: 'S1' | 'S2' | 'preview';
  order: number;
  status: 'waiting-for-level-data' | 'sample-ready' | 'ready';
  sourceFile?: string;
  levelId?: string;
  parOps?: number;
  magneticPreview?: boolean;
  backgroundOnly?: boolean;
}

export interface LevelManifest {
  schemaVersion: 1;
  grid: { width: 20; height: 12 };
  formalSlots: LevelManifestEntry[];
  sampleFile: string;
  formalFile: 'formal';
  notes: string;
}

export interface Cell {
  x: number;
  y: number;
}

export interface StoneState extends Cell {
  id: string;
  material: StoneMaterial;
  awake: boolean;
  /** Remaining grid steps for deterministic ice sliding. */
  slideSteps: number;
  bounceSquashMs: number;
  visualBounceMs: number;
  /**
   * Authoritative rendered/collision pose in cell coordinates. Ordinary grid
   * stones keep this equal to x/y; an interrupted heavy push can stop between
   * cells, in which case this fractional pose is used for collision.
   */
  continuousX: number;
  continuousY: number;
  motionFromX?: number;
  motionFromY?: number;
  motionToX?: number;
  motionToY?: number;
  motionElapsedMs?: number;
  motionDurationMs?: number;
  /** True after a jump interrupts a push glide and leaves a fractional pose. */
  poseLocked?: boolean;
}

export interface PlayerState extends Cell {
  facing: Direction;
  airborne: boolean;
  jumpHeight: number;
  jumpElapsedMs: number;
  jumpDurationMs: number;
  jumpStartX: number;
  jumpStartY: number;
  landingX: number;
  landingY: number;
  travelCells: number;
  /**
   * Web-demo only: the player walked off a ledge into an air cell and is in
   * an explicit short edge-drop before committing the lower grid cell. The
   * renderer plays an accelerating fall instead of snapping Y one cell down.
   */
  falling: boolean;
  fallElapsedMs: number;
  fallDurationMs: number;
}

export interface WorldState {
  levelId: string;
  tiles: TileType[];
  player: PlayerState;
  stones: StoneState[];
  filledPits: string[];
  elapsedMs: number;
  won: boolean;
  moves: number;
  pushes: number;
  hits: number;
  /**
   * Accumulated milliseconds of continuous stone-contact pushing in the
   * active hold. Drives the renderer's sweat/strain feedback; resets to 0 on
   * release, walking without contact, jumping and level load/undo restore.
   */
  pushStrainMs: number;
  /** Monotonic event sequence, useful for rendering feedback without another RNG. */
  lastEventId: number;
}

export type GameEventType =
  | 'step'
  | 'blocked'
  | 'push-start'
  | 'push'
  | 'hit'
  | 'material'
  | 'jump'
  | 'land'
  | 'fall'
  | 'bounce'
  | 'pit-fill'
  | 'stack'
  | 'win'
  | 'undo'
  | 'reset';

export interface GameEvent {
  id: number;
  type: GameEventType;
  x?: number;
  y?: number;
  stoneId?: string;
  material?: StoneMaterial;
  text?: string;
  /** Actual accumulated grounded contact time when a push event commits. */
  contactHeldMs?: number;
  /** Extra walk-glide arming delay before contact timing starts. */
  contactArmDelayMs?: number;
}

export interface InputState {
  left: boolean;
  right: boolean;
  /** Internal fixed-step edge from DirectionInputBuffer; never held state. */
  pressEdge?: Direction;
}

/**
 * Preserves one press edge even when touch down/up arrive between render
 * frames. Each fixed step consumes at most one queued edge, so a quick tap
 * cannot turn into multiple walking steps.
 */
export class DirectionInputBuffer {
  private held: InputState = { left: false, right: false };
  private presses: Direction[] = [];

  setDirection(direction: Direction, pressed: boolean): void {
    const key = direction < 0 ? 'left' : 'right';
    if (pressed && !this.held[key]) this.presses.push(direction);
    this.held[key] = pressed;
  }

  forFixedStep(): InputState {
    const pressEdge = this.presses.shift();
    return {
      left: this.held.left || pressEdge === -1,
      right: this.held.right || pressEdge === 1,
      pressEdge,
    };
  }

  clear(): void {
    this.held = { left: false, right: false };
    this.presses = [];
  }
}

interface DirectionPointerState {
  direction: Direction;
  inside: boolean;
}

/**
 * Per-touch-id chord state for the Cocos touch buttons.
 *
 * The important invariant is that a second finger on Jump must never overwrite
 * or clear the first finger's Right hold. Pointer ownership is tracked by id
 * instead of one global “current touch”, while keyboard state remains a
 * separate chord source.
 */
export class TouchChordState {
  private directionPointers = new Map<number, DirectionPointerState>();
  private jumpPointers = new Set<number>();
  private keyboard = { left: false, right: false };

  pressDirectionPointer(pointerId: number, direction: Direction): boolean {
    if (this.directionPointers.has(pointerId)) return false;
    this.directionPointers.set(pointerId, { direction, inside: true });
    return true;
  }

  updateDirectionPointer(pointerId: number, inside: boolean): boolean {
    const pointer = this.directionPointers.get(pointerId);
    if (!pointer || pointer.inside === inside) return false;
    pointer.inside = inside;
    return true;
  }

  pressJumpPointer(pointerId: number): boolean {
    if (this.jumpPointers.has(pointerId)) return false;
    this.jumpPointers.add(pointerId);
    return true;
  }

  releasePointer(pointerId: number): void {
    this.directionPointers.delete(pointerId);
    this.jumpPointers.delete(pointerId);
  }

  setKeyboardDirection(direction: Direction, pressed: boolean): void {
    this.keyboard[direction < 0 ? 'left' : 'right'] = pressed;
  }

  directionSnapshot(inputLocked = false): { left: boolean; right: boolean } {
    if (inputLocked) return { left: false, right: false };
    let left = this.keyboard.left;
    let right = this.keyboard.right;
    for (const pointer of this.directionPointers.values()) {
      if (!pointer.inside) continue;
      if (pointer.direction < 0) left = true;
      else right = true;
    }
    return { left, right };
  }

  clear(): void {
    this.directionPointers.clear();
    this.jumpPointers.clear();
    this.keyboard.left = false;
    this.keyboard.right = false;
  }
}

export const GRID_WIDTH = 20;
export const GRID_HEIGHT = 12;
export const FIXED_STEP_MS = 1000 / 60;

export const FEEL = {
  pushHoldMs: 150,
  pushReleaseMs: 170,
  startupMs: 45,
  chargeEndMs: 105,
  peakEndMs: 150,
  releaseEndMs: 170,
  earlyReleaseRewindMs: 60,
  successfulPushReleaseMs: 70,
  walkIntervalMs: 150,
  jumpBufferMs: 90,
  coyoteTimeMs: 90,
  jumpDurationMs: 430,
  jumpCells: 1,
  normalJumpHeightCells: 1.35,
  bounceJumpHeightCells: 3.2,
  bounceJumpDurationMs: 720,
  gravityStepMs: 95,
  /**
   * Web-demo explicit ledge/edge step length. The first 140ms holds Y while
   * the sprite glides just past the visual edge (0.5 cell at 267ms/cell); the
   * remaining 160ms play the ease-in drop. 300ms is eighteen 60Hz fixed steps,
   * so the final commit has no residual Y snap.
   */
  edgeFallMs: 300,
  fallBounceMs: 180,
  maxFallBounces: 1,
  iceSlideIntervalMs: 105,
  bounceLockMs: 180,
} as const;

/**
 * Tunable rules profile.
 *
 * `product-v0.5` is the frozen grid ruleset used by the 20 formal levels and
 * the deterministic par/solution audits (150ms grid cadence, 150ms push
 * charge, side-push stacking).
 *
 * `web-demo` follows the play-test feedback and the gdemo web reference:
 * slower constant-speed motion, immediate continuous pushing (no charge),
 * strict Sokoban blocking (a same-row stone can never be pushed onto another
 * stone), while ice still slides to the end blocker and bounce still grants
 * the high jump. The live Cocos component runs this profile; the audit tools
 * keep running the frozen product profile.
 */
export interface RulesProfile {
  id: 'product-v0.5' | 'web-demo';
  /** Sustained walk/push rhythm in milliseconds per grid cell. */
  stepIntervalMs: number;
  /** Contact hold before the first push; 0 means pushing starts immediately. */
  pushActivateMs: number;
  /** Minimum interval between two consecutive sustained pushes. */
  pushRepeatMs: number;
  /** Post-success lock before the next push may start. */
  pushSuccessLockMs: number;
  /** Whether a side push may mount a stone on top of another stone. */
  allowStoneStack: boolean;
  /** Renderer glide speed for ordinary walking in cells per second. */
  glideCellsPerSecond: number;
  /** Renderer glide speed while a committed push moves the player/stone. */
  pushGlideCellsPerSecond: number;
}

export const PRODUCT_RULES_PROFILE: RulesProfile = {
  id: 'product-v0.5',
  stepIntervalMs: FEEL.walkIntervalMs,
  pushActivateMs: FEEL.pushHoldMs,
  pushRepeatMs: FEEL.pushHoldMs,
  pushSuccessLockMs: FEEL.successfulPushReleaseMs,
  allowStoneStack: true,
  glideCellsPerSecond: 1000 / FEEL.walkIntervalMs,
  pushGlideCellsPerSecond: 1000 / FEEL.pushHoldMs,
};

export const WEB_DEMO_RULES_PROFILE: RulesProfile = {
  id: 'web-demo',
  // Play-test round 3: 240ms → 267ms lowers walking speed from 4.17 to
  // 3.75 cells/s (speed x0.9, another -10%).
  stepIntervalMs: 267,
  // Play-test round 6: contact first gets a planted 150ms exertion wind-up.
  // The slower 801ms repeat cadence below still preserves the heavy push feel.
  pushActivateMs: FEEL.pushHoldMs,
  // A pushed cell takes 801ms: exactly one third of the 267ms walking cadence
  // (267 * 3), so sustained stone movement reads as visibly heavy straining.
  pushRepeatMs: 801,
  pushSuccessLockMs: 0,
  allowStoneStack: false,
  glideCellsPerSecond: 1000 / 267,
  pushGlideCellsPerSecond: 1000 / 801,
};

export function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && x < GRID_WIDTH && y >= 0 && y < GRID_HEIGHT;
}

export function tileIndex(x: number, y: number): number {
  return y * GRID_WIDTH + x;
}

export function defaultMaterial(value: StoneMaterial | undefined): StoneMaterial {
  return value ?? 'normal';
}

export function nextMaterial(value: StoneMaterial): StoneMaterial {
  return value === 'normal' ? 'ice' : value === 'ice' ? 'bounce' : 'normal';
}
