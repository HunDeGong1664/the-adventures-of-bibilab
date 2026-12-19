import {
  Direction,
  FEEL,
  GameEvent,
  InputState,
  LevelData,
  PlayerState,
  PRODUCT_RULES_PROFILE,
  RulesProfile,
  STONE_BODY_HALF_CELLS,
  PLAYER_BODY_HALF_WIDTH_CELLS,
  StoneState,
  WorldState,
  cellKey,
  nextMaterial,
  tileIndex,
} from './LevelTypes';
import { edgeFallFootY, gravityJumpHeightOffset } from './ViewMotion';

interface PushSession {
  direction: Direction;
  stoneId: string | null;
  heldMs: number;
  rewindMs: number;
  rewindFromMs: number;
  rewinding: boolean;
  releasedSuccessMs: number;
  lastStepMs: number;
  /** Remaining wait for the walk glide to reach a newly contacted stone. */
  contactArmMs: number;
  /** Original wait duration, retained for the committed push diagnostic. */
  contactArmDelayMs: number;
}

interface JumpRequest {
  boosted: boolean;
  remainingMs: number;
}

interface PushDestination {
  x: number;
  y: number;
  continuousX?: number;
  continuousY?: number;
}

export interface ChargeView {
  /** Continuous 0..1 value derived from holdMs/150. */
  value: number;
  phase: 'idle' | 'startup' | 'charging' | 'peak' | 'release' | 'rewind' | 'success-release';
  holdMs: number;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function samePoint(a: { x: number; y: number }, x: number, y: number): boolean {
  return a.x === x && a.y === y;
}

const STONE_POSE_EPSILON = 0.0001;
/** Ignore sub-pixel body intersections caused by float pose rounding. */
const PLAYER_STONE_CONTACT_SLOP_CELLS = 0.01;

/**
 * Deterministic, engine-independent grid rules.
 *
 * One action begins on a direction press. A successful push settles all forced
 * stone movement before the undo checkpoint is committed. Walking/jumping are
 * separate checkpoints. This is intentionally not a full rigid-body physics
 * simulation: levels are authored on a 20×12 grid and must behave identically
 * on 30fps and 60fps devices.
 */
export class GameRules {
  /** Frozen product rules by default; the live game injects WEB_DEMO_RULES_PROFILE. */
  constructor(private readonly profile: RulesProfile = PRODUCT_RULES_PROFILE) {}

  private level!: LevelData;
  private state!: WorldState;
  private events: GameEvent[] = [];
  private eventSeq = 0;
  private history: WorldState[] = [];
  private checkpoint: WorldState | null = null;
  private push: PushSession = this.emptyPush();
  private jumpRequest: JumpRequest | null = null;
  private previousDirection: Direction | 0 = 0;
  /** Re-arms a direction held through a landing so continuation has no cadence gap. */
  private landingResumeDirection: Direction | 0 = 0;
  /** Render-space walk glide still owed by the latest committed walking cell. */
  private walkGlideRemainingMs = 0;
  private coyoteRemainingMs = 0;
  private coyoteArmed = false;
  private gravityAccumulatorMs = 0;
  private fallBounces = new Map<string, number>();
  private lastTime = 0;

  load(level: LevelData): WorldState {
    this.level = clone(level);
    this.eventSeq = 0;
    this.events = [];
    this.history = [];
    this.checkpoint = null;
    this.push = this.emptyPush();
    this.jumpRequest = null;
    this.previousDirection = 0;
    this.landingResumeDirection = 0;
    this.walkGlideRemainingMs = 0;
    this.coyoteRemainingMs = 0;
    this.coyoteArmed = false;
    this.gravityAccumulatorMs = 0;
    this.fallBounces.clear();
    this.state = {
      levelId: level.id,
      tiles: [...level.grid!],
      player: {
        x: level.player!.x,
        y: level.player!.y,
        facing: 1,
        airborne: false,
        jumpHeight: 0,
        jumpElapsedMs: 0,
        jumpDurationMs: FEEL.jumpDurationMs,
        jumpStartX: level.player!.x,
        jumpStartY: level.player!.y,
        landingX: level.player!.x,
        landingY: level.player!.y,
        travelCells: 0,
        falling: false,
        fallElapsedMs: 0,
        fallDurationMs: FEEL.edgeFallMs,
      },
      stones: level.stones.map((stone) => ({
        id: stone.id,
        x: stone.x,
        y: stone.y,
        material: stone.material ?? 'normal',
        awake: stone.awake ?? false,
        slideSteps: 0,
        bounceSquashMs: 0,
        visualBounceMs: 0,
        continuousX: stone.x,
        continuousY: stone.y,
        poseLocked: false,
      })),
      filledPits: [],
      elapsedMs: 0,
      won: false,
      moves: 0,
      pushes: 0,
      hits: 0,
      pushStrainMs: 0,
      lastEventId: 0,
    };
    if (this.state.tiles.length === 0) {
      throw new Error(`[level:${level.id}] normalized level has no tiles`);
    }
    this.emit('reset', level.player!.x, level.player!.y);
    this.lastTime = 0;
    return this.snapshot();
  }

  private emptyPush(): PushSession {
    return {
      direction: 1,
      stoneId: null,
      heldMs: 0,
      rewindMs: 0,
      rewindFromMs: 0,
      rewinding: false,
      releasedSuccessMs: 0,
      lastStepMs: 0,
      contactArmMs: 0,
      contactArmDelayMs: 0,
    };
  }

  snapshot(): WorldState {
    return clone(this.state);
  }

  drainEvents(): GameEvent[] {
    const events = this.events;
    this.events = [];
    return events;
  }

  private emit(type: GameEvent['type'], x?: number, y?: number, extra?: Partial<GameEvent>): void {
    const event: GameEvent = { id: ++this.eventSeq, type, x, y, ...extra };
    this.events.push(event);
    this.state.lastEventId = event.id;
  }

  private tileAt(x: number, y: number) {
    if (x < 0 || x >= 20 || y < 0 || y >= 12) return 'wall' as const;
    return this.state.tiles[tileIndex(x, y)] ?? 'empty';
  }

  stoneAt(x: number, y: number): StoneState | undefined {
    return this.state.stones.find((stone) => samePoint(stone, x, y));
  }

  /**
   * Cell contact query used by gameplay collision. Product replays and
   * actively committed push glides keep exact integer cells. A jump-stopped
   * web-demo stone can be between cells, so its frozen rendered AABB is the
   * authoritative collision shape until the next push takes it over.
   */
  private stoneMatchesCell(stone: StoneState, x: number, y: number): boolean {
    if (this.profile.id !== 'web-demo' || !stone.poseLocked) {
      return samePoint(stone, x, y);
    }
    const centerX = stone.continuousX + 0.5;
    const centerY = stone.continuousY + 0.5;
    const half = STONE_BODY_HALF_CELLS;
    return centerX + half > x + STONE_POSE_EPSILON
      && centerX - half < x + 1 - STONE_POSE_EPSILON
      && centerY + half > y + STONE_POSE_EPSILON
      && centerY - half < y + 1 - STONE_POSE_EPSILON;
  }

  private stoneOccupyingCell(x: number, y: number, ignoreStoneId?: string): StoneState | undefined {
    return this.state.stones.find((stone) =>
      stone.id !== ignoreStoneId && this.stoneMatchesCell(stone, x, y));
  }

  /**
   * Horizontal player-sized collision query. The support/landing query above
   * intentionally treats any AABB overlap as occupancy, but walking must not
   * turn a frozen stone's sub-pixel penetration into the next cell into a
   * phantom push while the player is still one full cell away.
   */
  private stoneBlocksPlayerCell(stone: StoneState, x: number, y: number): boolean {
    if (this.profile.id !== 'web-demo'
      || (!stone.poseLocked && stone.motionToX === undefined && stone.motionToY === undefined)) {
      return samePoint(stone, x, y);
    }
    const stoneCenterX = stone.continuousX + 0.5;
    const stoneCenterY = stone.continuousY + 0.5;
    const playerCenterX = x + 0.5;
    const playerCenterY = y + 0.5;
    const reachX = STONE_BODY_HALF_CELLS + PLAYER_BODY_HALF_WIDTH_CELLS
      - PLAYER_STONE_CONTACT_SLOP_CELLS;
    const reachY = STONE_BODY_HALF_CELLS + PLAYER_BODY_HALF_WIDTH_CELLS
      - PLAYER_STONE_CONTACT_SLOP_CELLS;
    return Math.abs(stoneCenterX - playerCenterX) < reachX
      && Math.abs(stoneCenterY - playerCenterY) < reachY;
  }

  private stoneBlockingPlayerCell(x: number, y: number): StoneState | undefined {
    return this.state.stones.find((stone) => this.stoneBlocksPlayerCell(stone, x, y));
  }

  private canPlayerOccupy(x: number, y: number): boolean {
    if (x < 0 || x >= 20 || y < 0 || y >= 12) return false;
    if (!this.isWalkableTile(x, y)) return false;
    return !this.stoneBlockingPlayerCell(x, y);
  }

  private isSolidTile(x: number, y: number): boolean {
    const tile = this.tileAt(x, y);
    return tile === 'ground' || tile === 'wall';
  }

  private isWalkableTile(x: number, y: number): boolean {
    const tile = this.tileAt(x, y);
    return tile === 'empty' || tile === 'exit' || tile === 'pit';
  }

  private isPit(x: number, y: number): boolean {
    return this.tileAt(x, y) === 'pit';
  }

  /** A filled pit keeps its pit tile and its bottom stone acts as support. */
  private supports(x: number, y: number, ignoreStoneId?: string): boolean {
    if (this.isSolidTile(x, y)) return true;
    return !!this.stoneOccupyingCell(x, y, ignoreStoneId);
  }

  private canOccupy(x: number, y: number, ignoreStoneId?: string): boolean {
    if (x < 0 || x >= 20 || y < 0 || y >= 12) return false;
    if (!this.isWalkableTile(x, y)) return false;
    return !this.stoneOccupyingCell(x, y, ignoreStoneId);
  }

  private beginCheckpoint(): void {
    if (!this.checkpoint) this.checkpoint = clone(this.state);
  }

  private commitCheckpoint(): void {
    if (this.checkpoint) {
      this.history.push(this.checkpoint);
      this.checkpoint = null;
    }
  }

  /** Unlimited snapshots; no localStorage or platform-specific storage. */
  undo(): WorldState {
    this.checkpoint = null;
    this.push = this.emptyPush();
    this.jumpRequest = null;
    this.previousDirection = 0;
    this.landingResumeDirection = 0;
    this.walkGlideRemainingMs = 0;
    this.coyoteRemainingMs = 0;
    this.coyoteArmed = false;
    if (this.history.length > 0) {
      this.state = this.history.pop()!;
      this.state.won = this.checkWin(false);
      this.emit('undo', this.state.player.x, this.state.player.y);
    }
    return this.snapshot();
  }

  get undoDepth(): number {
    return this.history.length;
  }

  restart(): WorldState {
    return this.load(this.level);
  }

  /** Buffer a short early press; a landed player consumes it on a fixed tick. */
  jump(): void {
    this.requestJump(false);
  }

  /** For test replay and platform event adapters. */
  requestBounceJump(): void {
    this.requestJump(true);
  }

  private requestJump(boosted: boolean): void {
    if (this.state.won) return;
    // A bounce request may replace an ordinary buffered request, but repeated
    // touch events must not extend the window indefinitely.
    if (!this.jumpRequest || (boosted && !this.jumpRequest.boosted)) {
      this.jumpRequest = { boosted, remainingMs: FEEL.jumpBufferMs };
    }
  }

  private canStartJump(player: PlayerState): boolean {
    if (player.falling) {
      // An explicit web edge-drop may be converted into a jump (coyote-style)
      // so a buffered press at a stone edge is not eaten by the short fall.
      return true;
    }
    if (!player.airborne) {
      // Product well exits intentionally jump from an air cell. Do not turn
      // that documented action into a grounded-only/coyote restriction.
      if (this.level.source === 'product-data' || this.supports(player.x, player.y - 1)) return true;
      return this.coyoteRemainingMs > 0;
    }
    return false;
  }

  private direction(input: InputState): Direction | 0 {
    if (input.left === input.right) return 0;
    return input.left ? -1 : 1;
  }

  /**
   * Advances one fixed simulation tick. `dtMs` is normally 16.666; tests may use
   * exact millisecond slices. Returned events are also available via drainEvents.
   */
  advance(dtMs: number, input: InputState): WorldState {
    if (!Number.isFinite(dtMs) || dtMs <= 0) return this.snapshot();
    const dt = Math.min(dtMs, 100);
    this.state.elapsedMs += dt;
    this.updateStoneTimers(dt);
    if (this.walkGlideRemainingMs > 0) {
      this.walkGlideRemainingMs = Math.max(0, this.walkGlideRemainingMs - dt);
    }

    if (this.state.won) return this.snapshot();

    const dir = this.direction(input);
    let freshDirection = dir !== 0 && dir !== this.previousDirection;
    if (this.landingResumeDirection !== 0) {
      // A direction held all the way through a jump is semantically still held,
      // but landing starts a fresh movement/push contact. Re-arm its edge once
      // so the next fixed step can walk immediately or restart the 150ms gate.
      if (dir === this.landingResumeDirection) freshDirection = true;
      this.landingResumeDirection = 0;
    }
    this.previousDirection = dir;
    const player = this.state.player;

    if (this.push.releasedSuccessMs > 0) {
      this.push.releasedSuccessMs = Math.max(0, this.push.releasedSuccessMs - dt);
      if (this.push.releasedSuccessMs === 0) {
        this.push.heldMs = 0;
        this.push.stoneId = null;
      }
    }

    if (!player.airborne && !this.supports(player.x, player.y - 1)) {
      if (!this.coyoteArmed) {
        this.coyoteArmed = true;
        this.coyoteRemainingMs = FEEL.coyoteTimeMs;
      } else {
        this.coyoteRemainingMs = Math.max(0, this.coyoteRemainingMs - dt);
      }
    } else if (!player.airborne) {
      this.coyoteArmed = false;
      this.coyoteRemainingMs = 0;
    }

    if (this.jumpRequest) {
      const request = this.jumpRequest;
      if (this.canStartJump(player)) {
        this.jumpRequest = null;
        this.coyoteRemainingMs = 0;
        this.coyoteArmed = false;
        // A jump while a push session is live must freeze that stone at its
        // actual displayed pose before jump landing is solved. A jump after a
        // released macro/input gap preserves the previously committed grid
        // contract; release-freeze rendering is handled by the view layer.
        const livePushInterruption = this.push.stoneId !== null || this.state.pushStrainMs > 0;
        if (livePushInterruption) {
          this.advanceStonePushMotion(dt);
          this.interruptStonePushMotion();
        }
        this.startJump(request.boosted, dir);
      } else {
        request.remainingMs = Math.max(0, request.remainingMs - dt);
        if (request.remainingMs === 0) this.jumpRequest = null;
      }
    }

    if (player.airborne) {
      // Round 7: hands/contact while jumping or falling must never leave a
      // live push session. Landing starts a brand-new grounded 150ms wind-up.
      this.state.pushStrainMs = 0;
      if (this.push.stoneId !== null || this.push.heldMs !== 0 || this.push.lastStepMs !== 0) {
        this.push = this.emptyPush();
      }
      if (player.falling) this.updateEdgeFall(dt, dir);
      else this.updateJump(dt, dir);
    } else if (this.push.releasedSuccessMs > 0) {
      // Successful push release: no extra step is checkpointed during 70ms.
      this.push.lastStepMs = 0;
    } else if (dir !== 0) {
      player.facing = dir;
      this.push.rewinding = false;
      this.updateDirectionalAction(dt, dir, input, freshDirection);
    } else {
      this.releaseDirection(dt);
    }

    this.updateGravity(dt);
    this.checkWin(true);
    return this.snapshot();
  }

  private updateStoneTimers(dt: number): void {
    for (const stone of this.state.stones) {
      stone.bounceSquashMs = Math.max(0, stone.bounceSquashMs - dt);
      stone.visualBounceMs = Math.max(0, stone.visualBounceMs - dt);
    }
  }

  private updateDirectionalAction(
    dt: number,
    dir: Direction,
    input: InputState,
    freshDirection: boolean,
  ): void {
    const player = this.state.player;
    const targetX = player.x + dir;
    const stone = this.stoneBlockingPlayerCell(targetX, player.y) ?? this.stoneAt(targetX, player.y);

    // A viable push/stack wins over the extra side-entry behavior. Otherwise
    // a stone at a well mouth would intercept product push sequences (L013).
    if (stone && this.pushDestination(stone, dir) === null
      && !this.supports(targetX, player.y - 1, stone.id)
      && this.canOccupy(targetX, player.y - 1)
      && this.supports(targetX, player.y - 2)) {
      this.beginCheckpoint();
      this.movePlayer(targetX, player.y - 1);
      this.push.lastStepMs = 0;
      this.state.moves++;
      this.emit('step', player.x, player.y, { text: 'enter-well' });
      this.commitCheckpoint();
      return;
    }

    if (!stone) {
      // Walking or stepping off a ledge means stone-contact strain is over.
      this.state.pushStrainMs = 0;
      const sameWalk = !freshDirection && this.push.direction === dir && this.push.stoneId === null;
      if (!sameWalk) {
        this.push = this.emptyPush();
        this.push.direction = dir;
        // A fresh press is immediate; only subsequent held repeats wait for
        // walkIntervalMs. The input edge also survives same-frame tap/release.
        this.push.lastStepMs = freshDirection || input.pressEdge === dir ? this.profile.stepIntervalMs : 0;
      }
      this.push.lastStepMs += dt;
      const readyToStep = this.push.lastStepMs >= this.profile.stepIntervalMs
        || input.pressEdge === dir;
      if (this.canWalkTo(targetX, player.y)) {
        if (readyToStep) {
          this.beginCheckpoint();
          this.movePlayer(targetX, player.y);
          this.push.lastStepMs = 0;
          this.state.moves++;
          this.emit('step', player.x, player.y);
          this.commitCheckpoint();
        }
      } else if (this.canPlayerOccupy(targetX, player.y - 1) && this.supports(targetX, player.y - 2)
        && readyToStep) {
        if (this.profile.id === 'web-demo' && this.canPlayerOccupy(targetX, player.y)) {
          // Play-test round 4: leaving a stone/ledge edge must not teleport
          // the sprite straight onto the lower cell. Commit the horizontal
          // step into the edge air cell, then play an explicit falling state
          // (see updateEdgeFall) before committing the lower Y.
          this.beginEdgeFall(targetX);
        } else {
          // Product audit profile keeps the frozen instant step-down op so
          // formal/par replays and their timing stay byte-identical.
          this.beginCheckpoint();
          this.movePlayer(targetX, player.y - 1);
          this.push.lastStepMs = 0;
          this.state.moves++;
          this.emit('step', player.x, player.y);
          this.commitCheckpoint();
        }
      } else {
        if (readyToStep) this.push.lastStepMs = 0;
        this.emitBlockedThrottled(targetX, player.y);
      }
      return;
    }

    if (this.push.stoneId !== stone.id || this.push.direction !== dir) {
      this.push = this.emptyPush();
      this.push.direction = dir;
      this.push.stoneId = stone.id;
      if (this.profile.id === 'web-demo') {
        // The repeat timer is preloaded so the first push is governed by the
        // planted-contact gate (150ms), not by an additional 801ms repeat.
        this.push.lastStepMs = this.profile.pushRepeatMs;
        let visualContactArmMs = 0;
        if (!freshDirection && input.pressEdge !== dir) {
          // A held direction has just committed the walk cell adjacent to the
          // stone, but the renderer still has to glide across that cell. Do
          // not start contact strain until that visual walk has arrived; this
          // prevents the stone from beginning to move as soon as, or before,
          // the sprite visibly touches it.
          visualContactArmMs = this.profile.stepIntervalMs;
        } else if (this.walkGlideRemainingMs > 0) {
          // A released/re-pressed edge (or landing re-arm) can create the push
          // session while the previous walk is still on screen. Wait for that
          // same render glide instead of letting the 150ms rule gate start
          // before the sprite has visually reached the stone. Add the current
          // tick because the arm update below consumes this tick once.
          visualContactArmMs = this.walkGlideRemainingMs + dt;
        }
        this.push.contactArmDelayMs = visualContactArmMs;
        this.push.contactArmMs = visualContactArmMs;
      }
    }
    this.push.rewinding = false;

    if (this.push.releasedSuccessMs > 0) {
      this.push.releasedSuccessMs = Math.max(0, this.push.releasedSuccessMs - dt);
      return;
    }

    // Push force can only be applied by a planted, supported character.
    // This blocks coyote/edge pre-fall contact as well as any residual air
    // state; true airborne/falling sessions are cleared in advance().
    if (!this.supports(player.x, player.y - 1)) {
      this.state.pushStrainMs = 0;
      this.push = this.emptyPush();
      return;
    }

    if (this.push.contactArmMs > 0) {
      this.push.contactArmMs = Math.max(0, this.push.contactArmMs - dt);
      this.push.heldMs = 0;
      this.state.pushStrainMs = 0;
      return;
    }

    // Continuous stone contact = visible exertion (drives the sweat feedback).
    this.state.pushStrainMs += dt;

    if (this.profile.id === 'web-demo') {
      this.updateContinuousPush(dt, stone, dir);
      return;
    }

    // A new contact starts at zero. Holding through a blocked push does not
    // repeatedly snapshot or move the player into the stone.
    this.push.heldMs += dt;
    if (this.push.heldMs >= FEEL.pushHoldMs) {
      if (this.tryPush(stone, dir)) {
        this.push.heldMs = FEEL.pushHoldMs;
        this.push.releasedSuccessMs = FEEL.successfulPushReleaseMs;
        this.push.lastStepMs = 0;
      } else {
        this.push.heldMs = FEEL.pushHoldMs;
      }
    }
  }

  private lastBlockedAt = -1000;
  private emitBlockedThrottled(x: number, y: number): void {
    if (this.state.elapsedMs - this.lastBlockedAt > 260) {
      this.emit('blocked', x, y);
      this.lastBlockedAt = this.state.elapsedMs;
    }
  }

  /**
   * Web-demo continuous pushing. A new contact first braces for
   * `pushActivateMs` (150ms), then a held direction keeps pushing on the slow
   * `pushRepeatMs` cadence. Both player and stone glide cell-by-cell at that
   * heavy one-third-walk speed instead of lunging one grid cell.
   */
  private updateContinuousPush(dt: number, stone: StoneState, dir: Direction): void {
    this.advanceStonePushMotion(dt);
    this.push.heldMs += dt;
    this.push.lastStepMs += dt;
    const firstPushReady = this.push.heldMs >= this.profile.pushActivateMs;
    const repeatReady = this.push.lastStepMs >= this.profile.pushRepeatMs;
    if (!firstPushReady || !repeatReady) return;
    if (this.tryPush(stone, dir)) {
      this.push.lastStepMs = 0;
    } else if (this.profile.id === 'web-demo') {
      // WEB_DEMO uses the slower weighted-push cadence; a blocked contact
      // should not reattempt on every 60Hz tick.
      this.push.lastStepMs = 0;
    } else {
      // Preserve the product audit profile's established blocked retry rhythm.
      this.push.lastStepMs = this.profile.pushRepeatMs;
    }
  }

  private canWalkTo(x: number, y: number): boolean {
    if (!this.canPlayerOccupy(x, y)) return false;
    // Walking only crosses flat ground. One-cell rises require jump.
    return this.supports(x, y - 1);
  }

  private movePlayer(x: number, y: number): void {
    this.state.player.x = x;
    this.state.player.y = y;
    if (this.profile.id === 'web-demo') {
      this.walkGlideRemainingMs = this.profile.stepIntervalMs;
    }
  }

  private advanceStonePushMotion(dt: number): void {
    if (this.profile.id !== 'web-demo') return;
    for (const stone of this.state.stones) {
      if (stone.motionToX === undefined || stone.motionFromX === undefined) continue;
      const duration = stone.motionDurationMs && stone.motionDurationMs > 0
        ? stone.motionDurationMs
        : this.profile.pushRepeatMs;
      const elapsed = Math.min(duration, (stone.motionElapsedMs ?? 0) + dt);
      stone.motionElapsedMs = elapsed;
      const t = duration <= 0 ? 1 : elapsed / duration;
      stone.continuousX = stone.motionFromX
        + ((stone.motionToX - stone.motionFromX) * t);
      stone.continuousY = (stone.motionFromY ?? stone.y)
        + ((stone.motionToY ?? stone.y) - (stone.motionFromY ?? stone.y)) * t;
      if (elapsed < duration) continue;

      stone.continuousX = stone.motionToX;
      stone.continuousY = stone.motionToY ?? stone.continuousY;
      stone.motionFromX = undefined;
      stone.motionFromY = undefined;
      stone.motionToX = undefined;
      stone.motionToY = undefined;
      stone.motionElapsedMs = undefined;
      stone.motionDurationMs = undefined;
      stone.poseLocked = Math.abs(stone.continuousX - stone.x) > STONE_POSE_EPSILON
        || Math.abs(stone.continuousY - stone.y) > STONE_POSE_EPSILON;
    }
  }

  /** Jump stops the displayed stone immediately; no catch-up to a grid cell. */
  private interruptStonePushMotion(): void {
    if (this.profile.id !== 'web-demo') return;
    for (const stone of this.state.stones) {
      if (stone.motionToX === undefined) continue;
      stone.motionFromX = undefined;
      stone.motionFromY = undefined;
      stone.motionToX = undefined;
      stone.motionToY = undefined;
      stone.motionElapsedMs = undefined;
      stone.motionDurationMs = undefined;
      stone.poseLocked = Math.abs(stone.continuousX - stone.x) > STONE_POSE_EPSILON
        || Math.abs(stone.continuousY - stone.y) > STONE_POSE_EPSILON;
    }
  }

  /**
   * Destination for a stone already stopped between cells. The physical move
   * is exactly one cell from its fractional rendered pose; x/y remain the
   * nearest deterministic grid anchor used by events and settled systems.
   */
  private continuousPushDestination(
    stone: StoneState,
    dir: Direction,
  ): PushDestination | null {
    const fromX = stone.continuousX;
    const fromY = stone.continuousY;
    const toX = fromX + dir;
    const toY = fromY;
    const anchorX = Math.floor(toX + 0.5 + STONE_POSE_EPSILON);
    const anchorY = Math.floor(toY + 0.5 + STONE_POSE_EPSILON);
    if (!Number.isFinite(anchorX) || !Number.isFinite(anchorY)) return null;
    if (!this.canOccupy(anchorX, anchorY, stone.id)) return null;

    // Sweep the stone AABB across the one-cell move so another stone cannot be
    // skipped merely because the destination anchor is still a fractional cell.
    const half = STONE_BODY_HALF_CELLS;
    const minCenterX = Math.min(fromX, toX) + 0.5;
    const maxCenterX = Math.max(fromX, toX) + 0.5;
    const minCenterY = Math.min(fromY, toY) + 0.5;
    const maxCenterY = Math.max(fromY, toY) + 0.5;
    for (const other of this.state.stones) {
      if (other.id === stone.id) continue;
      const otherCenterX = (other.poseLocked ? other.continuousX : other.x) + 0.5;
      const otherCenterY = (other.poseLocked ? other.continuousY : other.y) + 0.5;
      if (maxCenterX + half <= otherCenterX - half + STONE_POSE_EPSILON) continue;
      if (minCenterX - half >= otherCenterX + half - STONE_POSE_EPSILON) continue;
      if (maxCenterY + half <= otherCenterY - half + STONE_POSE_EPSILON) continue;
      if (minCenterY - half >= otherCenterY + half - STONE_POSE_EPSILON) continue;
      return null;
    }
    return { x: anchorX, y: anchorY, continuousX: toX, continuousY: toY };
  }

  /** Pure destination query for push/stack precedence; does not mutate state. */
  private pushDestination(stone: StoneState, dir: Direction): PushDestination | null {
    if (this.profile.id === 'web-demo' && stone.material === 'normal' && stone.poseLocked) {
      return this.continuousPushDestination(stone, dir);
    }
    const targetX = stone.x + dir;
    const targetY = stone.y;
    const targetOccupant = this.stoneAt(targetX, targetY);

    // A stone pushed toward a one-cell-high stone can mount it. This is the
    // deterministic stacking action used by the two-step/tower samples.
    if (targetOccupant && targetOccupant.id !== stone.id) {
      // Strict Sokoban convention (web-demo profile): a same-row stone is a
      // hard blocker — a stone must never be pushed onto/over another stone.
      // Height comes from repositioning single stones next to a ledge, filling
      // pits, or the ice/bounce variants, not from stacking in the same row.
      if (!this.profile.allowStoneStack) return null;
      const aboveY = targetY + 1;
      if (!this.stoneAt(targetX, aboveY) && this.canOccupy(targetX, aboveY)) {
        return { x: targetX, y: aboveY };
      }
      return null;
    }
    return this.canOccupy(targetX, targetY) ? { x: targetX, y: targetY } : null;
  }

  private tryContinuousPush(stone: StoneState, dir: Direction): boolean {
    const destination = this.continuousPushDestination(stone, dir);
    if (!destination) {
      this.emitBlockedThrottled(stone.continuousX + dir, stone.continuousY);
      return false;
    }

    this.beginCheckpoint();
    const fromX = stone.continuousX;
    const fromY = stone.continuousY;
    stone.x = destination.x;
    stone.y = destination.y;
    stone.awake = true;
    stone.poseLocked = false;
    stone.continuousX = fromX;
    stone.continuousY = fromY;
    stone.motionFromX = fromX;
    stone.motionFromY = fromY;
    stone.motionToX = destination.continuousX ?? destination.x;
    stone.motionToY = destination.continuousY ?? destination.y;
    stone.motionElapsedMs = 0;
    stone.motionDurationMs = this.profile.pushRepeatMs;

    this.state.player.x += dir;
    this.state.pushes++;
    this.emit('push', stone.x, stone.y, {
      stoneId: stone.id,
      contactHeldMs: this.push.heldMs,
      contactArmDelayMs: this.push.contactArmDelayMs,
    });
    this.settleStone(stone, dir);
    // Gravity may change the settled Y after the horizontal destination was
    // chosen; animate the continuous pose to the final settled coordinate.
    stone.motionToY = stone.y;
    this.resolveSupportAfterMovement();
    this.commitCheckpoint();
    return true;
  }

  private tryPush(stone: StoneState, dir: Direction): boolean {
    if (this.profile.id === 'web-demo' && stone.material === 'normal' && stone.poseLocked) {
      return this.tryContinuousPush(stone, dir);
    }
    const oldX = stone.x;
    const oldY = stone.y;
    const animateHeavyStone = this.profile.id === 'web-demo' && stone.material === 'normal';
    const destination = this.pushDestination(stone, dir);
    if (!destination) {
      this.emitBlockedThrottled(stone.x + dir, stone.y);
      return false;
    }
    const { x: targetX, y: targetY } = destination;

    this.beginCheckpoint();
    stone.x = targetX;
    stone.y = targetY;
    stone.awake = true;
    stone.poseLocked = false;
    if (animateHeavyStone) {
      // The integer rule commit remains immediate, while the deterministic
      // continuous pose drives the slow heavy glide and jump interruption.
      stone.continuousX = oldX;
      stone.continuousY = oldY;
      stone.motionFromX = oldX;
      stone.motionFromY = oldY;
      stone.motionToX = targetX;
      stone.motionToY = targetY;
      stone.motionElapsedMs = 0;
      stone.motionDurationMs = this.profile.pushRepeatMs;
    } else {
      stone.continuousX = targetX;
      stone.continuousY = targetY;
      stone.motionFromX = undefined;
      stone.motionFromY = undefined;
      stone.motionToX = undefined;
      stone.motionToY = undefined;
      stone.motionElapsedMs = undefined;
      stone.motionDurationMs = undefined;
    }
    this.state.player.x += dir;
    this.state.pushes++;
    this.emit('push', stone.x, stone.y, {
      stoneId: stone.id,
      contactHeldMs: this.push.heldMs,
      contactArmDelayMs: this.push.contactArmDelayMs,
    });
    if (targetY > 1 && this.stoneAt(targetX, targetY - 1)) {
      this.emit('stack', stone.x, stone.y, { stoneId: stone.id });
    }
    const stackedOnStone = targetY > oldY && !!this.stoneAt(targetX, targetY - 1);
    this.settleStone(stone, dir);
    if (stackedOnStone) stone.y = targetY;
    if (animateHeavyStone) stone.motionToY = stone.y;
    this.resolveSupportAfterMovement();
    this.commitCheckpoint();
    return true;
  }

  /** Advances ice until an obstacle; normal stones fall once, bounce stones hop. */
  private settleStone(stone: StoneState, dir: Direction): void {
    if (stone.material === 'ice') {
      let steps = 0;
      while (steps < 19) {
        const nx = stone.x + dir;
        if (!this.canOccupy(nx, stone.y)) break;
        const below = stone.y - 1;
        if (!this.supports(nx, below) && !this.isPit(nx, below)) break;
        stone.x = nx;
        steps++;
        if (this.isPit(stone.x, stone.y - 1) && !this.stoneAt(stone.x, stone.y - 1)) break;
        if (this.stoneAt(nx + dir, stone.y)) break;
      }
      if (steps > 0) this.emit('step', stone.x, stone.y, { stoneId: stone.id, text: 'ice-slide' });
    }

    this.applyGravityToStone(stone, true);
    if (stone.material === 'bounce') {
      stone.bounceSquashMs = FEEL.bounceLockMs;
      this.emit('bounce', stone.x, stone.y, { stoneId: stone.id });
    }
  }

  private startJump(boosted: boolean, dir: Direction | 0): void {
    const player = this.state.player;
    // Converting an in-progress edge drop into a jump: preserve the exact
    // fractional foot Y already on screen so the arc does not pop back up to
    // the ledge cell. The value is render-only; logical Y stays grid-bound.
    const wasEdgeFall = player.falling;
    const cancelFallBaseline = wasEdgeFall ? edgeFallFootY(player) : null;
    this.beginCheckpoint();
    player.airborne = true;
    player.falling = false;
    player.fallElapsedMs = 0;
    player.jumpElapsedMs = 0;
    player.jumpStartX = player.x;
    player.jumpStartY = cancelFallBaseline ?? player.y;
    player.jumpDurationMs = boosted ? FEEL.bounceJumpDurationMs : FEEL.jumpDurationMs;
    player.jumpHeight = 0;
    if (dir !== 0) player.facing = dir;
    this.emit('jump', player.x, player.y, { text: boosted ? 'bounce-high' : 'normal' });

    if (!boosted) {
      const hit = this.checkHeadHit();
      // The three original mechanism samples use the earlier assisted
      // head-hit bounce. Product v0.5 uses material-only head hits so L014 can
      // perform three consecutive hits; landing on a bounce stone still jumps.
      if (this.level.source !== 'product-data' && hit?.material === 'bounce') {
        boosted = true;
        if (dir === 0) dir = player.facing;
        player.jumpDurationMs = FEEL.bounceJumpDurationMs;
        player.jumpHeight = 0;
        this.emit('bounce', hit.x, hit.y, { stoneId: hit.id, text: 'head-hit-charge' });
      }
    }

    // Horizontal rise is deliberately assisted: ordinary jumps may mount one
    // cell in the held direction, high jumps may mount up to three cells.
    const maxRise = boosted ? 3 : 1;
    const maxDistance = boosted ? 4 : 2;
    let landingX = player.x;
    let landingY = player.y;
    let travelCells = 0;
    if (dir !== 0) {
      // Prefer the nearest raised ledge for normal jumps. High jumps search
      // farther and higher. This keeps a stone step from being skipped in
      // favor of flat ground behind it.
      // Product v0.5 low jump is one forward cell and at most one up. The
      // previous two-cell assisted jump remains available to bounce high jumps.
      const normalDistances = this.level.source === 'product-data' ? [1] : [1, 2];
      const distances = boosted ? [4, 3, 2, 1] : normalDistances;
      // A jump converted from an explicit edge drop starts in the upper air
      // cell. Allow its assisted search to descend one cell to the validated
      // lower ledge/floor; ordinary jumps keep their original rise/flat search.
      const minRise = wasEdgeFall ? -1 : 0;
      for (const distance of distances) {
        const targetX = player.x + dir * distance;
        for (let rise = boosted ? maxRise : 1; rise >= minRise; rise--) {
          const candidateY = player.y + rise;
          const isArrivalExit = this.level.objective?.type === 'exit-only'
            && targetX === this.level.exit?.x && candidateY === this.level.exit?.y;
          const supported = isArrivalExit || this.supports(targetX, candidateY - 1);
          if (this.canOccupy(targetX, candidateY) && supported) {
            landingX = targetX;
            landingY = candidateY;
            travelCells = distance;
            break;
          }
        }
        if (travelCells > 0) break;
      }
    }
    if (travelCells === 0 && wasEdgeFall) {
      // Never let an edge-drop jump fall back to the transient unsupported
      // upper air cell. beginEdgeFall only enters that state after validating
      // the one-cell-lower destination, so use it as the safety landing.
      const lowerY = player.y - 1;
      if (this.canOccupy(player.x, lowerY) && this.supports(player.x, lowerY - 1)) {
        landingX = player.x;
        landingY = lowerY;
      }
    }
    player.landingX = landingX;
    player.landingY = landingY;
    player.travelCells = travelCells;
  }

  private checkHeadHit(): StoneState | undefined {
    const player = this.state.player;
    // A stone immediately overhead is hit by rising from beneath it.
    const stone = this.stoneAt(player.x, player.y + 1);
    if (!stone) return undefined;
    const oldMaterial = stone.material;
    stone.material = nextMaterial(oldMaterial);
    // Head-hit is a material action, not a push/support-change action. Product
    // v0.5 well stones must stay overhead for repeated hits (notably L014).
    this.state.hits++;
    this.emit('hit', stone.x, stone.y, { stoneId: stone.id, material: stone.material });
    this.emit('material', stone.x, stone.y, { stoneId: stone.id, material: stone.material });
    return stone;
  }

  /**
   * Web-demo explicit edge drop. The horizontal step is committed into the
   * air cell at the ledge height and the move is counted immediately (one
   * direction press = one step), but the lower Y is only committed after
   * FEEL.edgeFallMs of falling state, giving the renderer a real transition.
   */
  private beginEdgeFall(targetX: number): void {
    const player = this.state.player;
    const lowerY = player.y - 1;
    this.beginCheckpoint();
    this.movePlayer(targetX, player.y);
    player.airborne = true;
    player.falling = true;
    player.fallElapsedMs = 0;
    player.fallDurationMs = FEEL.edgeFallMs;
    this.push.lastStepMs = 0;
    this.state.moves++;
    this.emit('step', player.x, player.y);
    this.emit('fall', targetX, lowerY, { text: 'edge-drop' });
    this.commitCheckpoint();
  }

  private updateEdgeFall(dt: number, dir: Direction | 0): void {
    const player = this.state.player;
    player.fallElapsedMs += dt;
    if (player.fallElapsedMs < player.fallDurationMs) return;
    // Commit the one-cell drop and settle exactly like a jump landing.
    player.y -= 1;
    player.falling = false;
    player.fallElapsedMs = 0;
    player.airborne = false;
    this.emit('land', player.x, player.y, { text: 'edge-land' });
    this.resolveSupportAfterMovement();
    this.commitCheckpoint();
    // Re-arm a direction that was held through the fall; the next fixed step
    // starts immediately instead of waiting a full movement cadence.
    if (dir !== 0) {
      player.facing = dir;
      this.landingResumeDirection = dir;
    }
  }

  private updateJump(dt: number, dir: Direction | 0): void {
    const player = this.state.player as PlayerState & { landingX?: number; landingY?: number };
    player.jumpElapsedMs += dt;
    const t = Math.min(1, player.jumpElapsedMs / player.jumpDurationMs);
    const height = player.jumpDurationMs === FEEL.bounceJumpDurationMs
      ? FEEL.bounceJumpHeightCells
      : FEEL.normalJumpHeightCells;
    // The endpoint-aware gravity envelope gives a fast launch, slow apex and
    // accelerating fall while the final tick still commits exact grid landing.
    player.jumpHeight = gravityJumpHeightOffset(player, height);
    const startX = player.jumpStartX;
    const targetX = player.landingX;
    player.x = Math.round(startX + (targetX - startX) * t);
    if (t >= 1) {
      player.x = targetX;
      player.y = player.landingY ?? player.jumpStartY;
      player.jumpHeight = 0;
      player.airborne = false;
      player.jumpElapsedMs = 0;
      this.emit('land', player.x, player.y);
      this.resolveSupportAfterMovement();
      this.commitCheckpoint();

      // Landing on a bounce stone converts its stored bounce into a high jump.
      const below = this.stoneAt(player.x, player.y - 1);
      if (below?.material === 'bounce' && below.bounceSquashMs <= 0) {
        below.bounceSquashMs = FEEL.bounceLockMs;
        this.emit('bounce', below.x, below.y, { stoneId: below.id });
        this.startJump(true, dir);
      } else if (dir !== 0) {
        // Ordinary landing: preserve the held direction as a fresh edge for
        // the next fixed step. Do not auto-move inside the landing tick.
        this.landingResumeDirection = dir;
      }
    }
  }

  private releaseDirection(dt: number): void {
    this.state.pushStrainMs = 0;
    if (this.push.releasedSuccessMs > 0) return;
    if (!this.push.rewinding && this.push.heldMs > 0) {
      this.push.rewinding = true;
      this.push.rewindMs = FEEL.earlyReleaseRewindMs;
      this.push.rewindFromMs = this.push.heldMs;
    }
    if (this.push.rewinding) {
      this.push.rewindMs = Math.max(0, this.push.rewindMs - dt);
      const t = this.push.rewindMs / FEEL.earlyReleaseRewindMs;
      this.push.heldMs = this.push.rewindFromMs * t;
      if (this.push.rewindMs === 0) {
        this.push.rewinding = false;
        this.push.heldMs = 0;
        this.push.stoneId = null;
      }
    }
  }

  chargeView(): ChargeView {
    const push = this.push;
    // Continuous web-demo pushing has no charge gesture; hide the ring.
    if (this.profile.id === 'web-demo') {
      return { value: 0, phase: 'idle', holdMs: 0 };
    }
    if (push.releasedSuccessMs > 0) {
      return {
        value: push.releasedSuccessMs / FEEL.successfulPushReleaseMs,
        phase: 'success-release',
        holdMs: FEEL.pushHoldMs + (FEEL.successfulPushReleaseMs - push.releasedSuccessMs),
      };
    }
    if (push.rewinding) {
      return { value: Math.min(1, push.heldMs / FEEL.pushHoldMs), phase: 'rewind', holdMs: push.heldMs };
    }
    const holdMs = push.heldMs;
    let phase: ChargeView['phase'] = 'idle';
    if (holdMs <= 0) phase = 'idle';
    else if (holdMs < FEEL.startupMs) phase = 'startup';
    else if (holdMs < FEEL.chargeEndMs) phase = 'charging';
    else if (holdMs < FEEL.peakEndMs) phase = 'peak';
    else phase = 'release';
    return { value: Math.max(0, Math.min(1, holdMs / FEEL.pushHoldMs)), phase, holdMs };
  }

  private updateGravity(dt: number): void {
    this.gravityAccumulatorMs += dt;
    if (this.gravityAccumulatorMs < FEEL.gravityStepMs) return;
    this.gravityAccumulatorMs %= FEEL.gravityStepMs;
    for (const stone of [...this.state.stones].sort((a, b) => b.y - a.y)) {
      if (!stone.awake) continue;
      if (this.supports(stone.x, stone.y - 1, stone.id)) {
        this.fallBounces.delete(stone.id);
        continue;
      }
      this.applyGravityToStone(stone, false);
    }
    this.resolveSupportAfterMovement();
  }

  private applyGravityToStone(stone: StoneState, fromPush: boolean): void {
    let dropped = 0;
    while (stone.y > 0 && !this.supports(stone.x, stone.y - 1, stone.id)) {
      const belowTile = this.tileAt(stone.x, stone.y - 1);
      const occupant = this.stoneAt(stone.x, stone.y - 1);
      if (occupant) break;
      if (this.state.player.x === stone.x && this.state.player.y === stone.y - 1) break;
      stone.y--;
      dropped++;
      if (belowTile === 'pit') {
        this.fillPit(stone.x, stone.y);
        break;
      }
      if (dropped > 12) break;
    }
    if (dropped > 0) {
      this.emit('fall', stone.x, stone.y, { stoneId: stone.id });
      const key = stone.id;
      const bounces = this.fallBounces.get(key) ?? 0;
      if (dropped >= 2 && bounces < FEEL.maxFallBounces && stone.material !== 'ice') {
        this.fallBounces.set(key, bounces + 1);
        // A visible short rebound, without changing the final grid support.
        stone.bounceSquashMs = FEEL.fallBounceMs;
        stone.visualBounceMs = FEEL.fallBounceMs;
        this.emit('bounce', stone.x, stone.y, { stoneId: stone.id, text: 'fall-rebound' });
      } else if (fromPush) {
        this.fallBounces.delete(key);
      }
    }
  }

  private fillPit(x: number, y: number): void {
    const key = cellKey(x, y);
    if (!this.state.filledPits.includes(key)) {
      this.state.filledPits.push(key);
      this.emit('pit-fill', x, y);
    }
  }

  private resolveSupportAfterMovement(): void {
    const player = this.state.player;
    // Product v0.5 models descending one cell as an explicit directional op
    // (step_down), including remaining at a vacated well cell after push/stack
    // until the next action (L013 steps 9→10). Mechanism samples keep their
    // original passive player gravity behavior.
    if (this.level.source !== 'product-data' && !player.airborne && !this.supports(player.x, player.y - 1)) {
      while (player.y > 0 && !this.supports(player.x, player.y - 1)) player.y--;
      this.emit('fall', player.x, player.y, { text: 'player-fall' });
    }
    for (const stone of this.state.stones) {
      if (stone.awake && !this.supports(stone.x, stone.y - 1, stone.id)) {
        this.applyGravityToStone(stone, false);
      }
    }
  }

  private checkWin(emit: boolean): boolean {
    const objective = this.level.objective?.type ?? 'fill-pits-and-exit';
    const exit = this.level.exit!;
    const arrivalExit = objective === 'exit-only'
      && this.state.player.x === exit.x && this.state.player.y === exit.y;
    const atExit = arrivalExit
      || (this.state.player.x === exit.x && this.state.player.y === exit.y && !this.state.player.airborne);
    const pits = this.level.grid!.reduce((keys, tile, index) => {
      if (tile === 'pit') {
        const x = index % 20;
        const y = Math.floor(index / 20);
        keys.push(cellKey(x, y));
      }
      return keys;
    }, [] as string[]);
    const filled = objective === 'exit-only' || pits.every((key) => this.state.filledPits.includes(key));
    const won = atExit && filled;
    if (won && !this.state.won && emit) this.emit('win', exit.x, exit.y);
    this.state.won = won;
    return won;
  }

  get requiredPitCount(): number {
    return this.level.grid!.filter((tile) => tile === 'pit').length;
  }

  get levelData(): LevelData {
    return this.level;
  }
}
