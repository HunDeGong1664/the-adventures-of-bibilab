import {
  Color,
  Graphics,
  Label,
  Layers,
  Node,
  UITransform,
  Vec3,
} from 'cc';
import { Cell, FEEL, LevelData, WorldState } from '../core/LevelTypes';
import {
  advanceGlideScalar,
  advanceHeldGlideScalar,
  jumpRenderFootX,
  playerRenderFootY,
  playerShadowFootY,
  pushEffortPose,
  pushFrictionDustVelocity,
  stoneContactWindupPose,
  STONE_JUMP_CATCH_UP_CELLS_PER_SECOND,
  PUSH_DUST_EMIT_MS,
  PUSH_WINDUP_MS,
  SWEAT_CYCLE_MS,
  sweatDropPose,
  sweatPhase,
} from '../core/ViewMotion';
import { calculateBoardLayout, CenterRect } from '../ui/ViewportLayout';

interface StoneVisual {
  id: string;
  node: Node;
  body: Graphics;
  label: Label;
}

interface CellVisual {
  x: number;
  y: number;
  node: Node;
  graphics: Graphics;
}

type FeedbackKind = 'dust' | 'spark' | 'confetti';

interface FeedbackParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: Color;
  kind: FeedbackKind;
}

/** Authoring baselines: 64px high-quality sprites, 32px low-quality sprites. */
export const SPRITE_BASE_SIZE = { high: 64, low: 32 } as const;

const COLORS = {
  caveTop: new Color(20, 45, 58, 255),
  caveMid: new Color(36, 68, 76, 255),
  caveBottom: new Color(23, 43, 48, 255),
  panel: new Color(20, 40, 50, 255),
  panelBorder: new Color(174, 220, 218, 56),
  groundShadow: new Color(5, 17, 21, 90),
  ground: new Color(43, 60, 64, 255),
  groundTop: new Color(82, 116, 106, 255),
  groundLight: new Color(139, 202, 155, 115),
  wall: new Color(40, 57, 61, 255),
  wallTop: new Color(82, 116, 106, 255),
  outline: new Color(10, 26, 31, 255),
  pit: new Color(4, 13, 17, 220),
  pitRim: new Color(8, 25, 31, 180),
  exit: new Color(120, 244, 200, 255),
  exitDark: new Color(18, 54, 52, 255),
  normal: new Color(127, 147, 138, 255),
  normalLight: new Color(181, 194, 183, 255),
  normalDark: new Color(83, 107, 101, 255),
  ice: new Color(88, 169, 197, 255),
  iceLight: new Color(183, 240, 255, 255),
  iceDark: new Color(44, 110, 141, 255),
  bounce: new Color(240, 160, 84, 255),
  bounceLight: new Color(255, 224, 168, 255),
  bounceDark: new Color(169, 83, 62, 255),
  player: new Color(169, 187, 177, 255),
  playerTop: new Color(213, 223, 211, 255),
  playerDark: new Color(109, 136, 128, 255),
  playerFeet: new Color(82, 109, 104, 255),
  playerHands: new Color(120, 147, 139, 255),
  playerOutline: new Color(231, 250, 237, 107),
  moss: new Color(91, 143, 105, 140),
  text: new Color(237, 247, 242, 255),
};

function makeNode(name: string, parent: Node, layer = Layers.Enum.UI_2D): Node {
  const node = new Node(name);
  node.layer = layer;
  parent.addChild(node);
  node.addComponent(UITransform);
  return node;
}

export class GridRenderer {
  readonly root: Node;
  private readonly backdrop: Node;
  private readonly backdropGraphics: Graphics;
  private readonly sceneryLayer: Node;
  private readonly sceneryGraphics: Graphics;
  private readonly tileLayer: Node;
  private readonly stoneLayer: Node;
  private readonly fxLayer: Node;
  private readonly fxGraphics: Graphics;
  private effects: FeedbackParticle[] = [];
  private fxSeed = 1;
  private readonly playerNode: Node;
  private readonly playerShadow: Graphics;
  private readonly playerVisual: Node;
  private readonly playerBody: Graphics;
  private readonly chargeRing: Graphics;
  private cells: CellVisual[] = [];
  private stones = new Map<string, StoneVisual>();
  private exitNode: Node;
  private exitGraphics: Graphics;
  private exitLabel: Label | null = null;
  private cellSize = 40;
  private boardWidth = 800;
  private boardHeight = 480;
  private boardOriginX = 0;
  private boardOriginY = 0;
  private level!: LevelData;
  private highQuality = true;
  private displayedPlayer = new Vec3();
  private stonePositions = new Map<string, Vec3>();
  /** Stones whose interrupted push glide must smoothly catch up after a jump. */
  private stoneJumpCatchUpIds = new Set<string>();
  private lastEventId = 0;
  private bumpMs = 0;
  /**
   * Ordinary walking glide speed in cells/second. The web-demo profile matches
   * it to the 267ms grid cadence (3.75 cells/s), so one committed cell is
   * covered in one walk cadence instead of lunging and waiting.
   */
  private glideCellsPerSecond = 1000 / 267;
  /** Pushed stones/players use the slower 801ms (one-third walk speed) push cadence. */
  private pushGlideCellsPerSecond = 1000 / 801;
  private playerGlideCellsPerSecond = this.glideCellsPerSecond;
  /** Ice resolves a full slide in one logic tick; its visual catches up fast. */
  private iceGlideCellsPerSecond = 1000 / FEEL.iceSlideIntervalMs;
  private playerSnapped = false;
  private renderedPushes = 0;
  private renderedMoves = 0;
  private renderedHits = 0;
  private renderedWon = false;
  private walkAnimMs = 0;
  private playerSquashMs = 0;
  private playerWasAirborne = false;
  /** Render-space X captured at launch, so a lagging walk/push glide cannot snap the chord. */
  private jumpRenderStartXCells: number | null = null;
  private lastJumpElapsedMs = 0;
  /** Distinguishes slow push-cell glide from ordinary walking glide. */
  private playerGlideIsPush = false;
  /** Accumulates render time while push strain is active, driving sweat drops. */
  private sweatAnimMs = 0;
  /** Emission accumulator for the looping stone-bottom friction dust. */
  private pushDustEmitMs = 0;
  /** Continuous contact strain (ms) required before sweat starts showing. */
  private readonly sweatStartMs = 150;

  setGlideSpeed(cellsPerSecond: number): void {
    if (Number.isFinite(cellsPerSecond) && cellsPerSecond > 0) {
      this.glideCellsPerSecond = cellsPerSecond;
    }
  }

  setPushGlideSpeed(cellsPerSecond: number): void {
    if (Number.isFinite(cellsPerSecond) && cellsPerSecond > 0) {
      this.pushGlideCellsPerSecond = cellsPerSecond;
    }
  }

  /** Moves `current` toward `target` at a fixed world speed (frame-rate independent). */
  private glideToward(current: Vec3, target: Vec3, dtMs: number, cellsPerSecond = this.glideCellsPerSecond): void {
    const dx = target.x - current.x;
    const dy = target.y - current.y;
    const distance = Math.hypot(dx, dy);
    const frameMs = Math.min(Math.max(dtMs, 1), 50);
    const maxStep = cellsPerSecond * this.cellSize * frameMs / 1000;
    if (distance === 0 || distance <= maxStep) {
      current.set(target);
      return;
    }
    current.x += (dx / distance) * maxStep;
    current.y += (dy / distance) * maxStep;
  }

  constructor(parent: Node) {
    this.root = makeNode('grid-root', parent);
    this.backdrop = makeNode('cave-backdrop', this.root);
    this.backdropGraphics = this.backdrop.addComponent(Graphics);
    this.sceneryLayer = makeNode('painted-scenery', this.root);
    this.sceneryGraphics = this.sceneryLayer.addComponent(Graphics);
    this.tileLayer = makeNode('tiles', this.root);
    this.stoneLayer = makeNode('stones', this.root);
    this.fxLayer = makeNode('feedback-fx', this.root);
    this.fxGraphics = this.fxLayer.addComponent(Graphics);
    this.exitNode = makeNode('exit', this.tileLayer);
    this.exitGraphics = this.exitNode.addComponent(Graphics);
    this.playerNode = makeNode('player-foot-pivot', this.root);
    const shadowNode = makeNode('player-shadow', this.playerNode);
    this.playerShadow = shadowNode.addComponent(Graphics);
    this.playerShadow.fillColor = new Color(3, 12, 15, 72);
    this.playerShadow.ellipse(0, 0, 0.34 * 40, 0.075 * 40);
    this.playerShadow.fill();
    this.playerVisual = makeNode('player-visual', this.playerNode);
    this.playerBody = this.playerVisual.addComponent(Graphics);
    this.chargeRing = this.playerVisual.addComponent(Graphics);
    this.drawPlayer(0);
  }

  setQuality(high: boolean): void {
    this.highQuality = high;
  }

  layout(visibleWidth: number, visibleHeight: number, safe: CenterRect): void {
    const board = calculateBoardLayout(visibleWidth, visibleHeight, safe);
    this.cellSize = board.cellSize;
    this.boardWidth = board.width;
    this.boardHeight = board.height;
    this.boardOriginX = board.originX;
    this.boardOriginY = board.originY;
    this.root.setPosition(this.boardOriginX, this.boardOriginY, 0);
    this.root.getComponent(UITransform)!.setContentSize(board.width, board.height);
    this.backdrop.setPosition(board.width / 2, board.height / 2, 0);
    this.backdrop.getComponent(UITransform)!.setContentSize(board.width + 28, board.height + 28);
    this.sceneryLayer.setPosition(board.width / 2, board.height / 2, 0);
    this.sceneryLayer.getComponent(UITransform)!.setContentSize(board.width, board.height);
    this.drawBackdrop();
    this.drawScenery(0);
    console.log(`[Bibilab] board layout: cell=${board.cellSize}, origin=${board.originX.toFixed(1)},${board.originY.toFixed(1)}, size=${board.width}×${board.height}, visible=${visibleWidth.toFixed(1)}×${visibleHeight.toFixed(1)}, safe=${safe.x.toFixed(1)},${safe.y.toFixed(1)},${safe.width.toFixed(1)}×${safe.height.toFixed(1)}`);
    this.rebuildTiles();
  }

  private drawBackdrop(): void {
    const g = this.backdropGraphics;
    const w = this.boardWidth + 20;
    const h = this.boardHeight + 20;
    g.clear();

    // Soft drop shadow and the rounded teal cabinet used by the web prototype.
    g.fillColor = new Color(3, 13, 16, 82);
    g.roundRect(-w / 2 + 2, -h / 2 - 8, w, h, 22);
    g.fill();
    g.fillColor = COLORS.panel;
    g.roundRect(-w / 2, -h / 2, w, h, 20);
    g.fill();

    // Horizontal gradient approximation inside the cabinet. It is repainted
    // only on layout; animated stars and spores live in sceneryGraphics.
    const strips = 28;
    const innerH = h - 20;
    for (let i = 0; i < strips; i++) {
      const t = i / (strips - 1);
      const top = t < 0.55 ? COLORS.caveTop : COLORS.caveMid;
      const bottom = t < 0.55 ? COLORS.caveMid : COLORS.caveBottom;
      const localT = t < 0.55 ? t / 0.55 : (t - 0.55) / 0.45;
      const color = new Color(
        Math.round(top.r + (bottom.r - top.r) * localT),
        Math.round(top.g + (bottom.g - top.g) * localT),
        Math.round(top.b + (bottom.b - top.b) * localT),
        255,
      );
      g.fillColor = color;
      g.rect(-w / 2 + 10, -h / 2 + 10 + i * innerH / strips, w - 20, Math.ceil(innerH / strips) + 1);
      g.fill();
    }

    g.strokeColor = COLORS.panelBorder;
    g.lineWidth = 1.5;
    g.roundRect(-w / 2 + 1, -h / 2 + 1, w - 2, h - 2, 19);
    g.stroke();
    g.strokeColor = new Color(214, 255, 239, 24);
    g.lineWidth = 1;
    g.roundRect(-w / 2 + 6, -h / 2 + 6, w - 12, h - 12, 15);
    g.stroke();
  }

  /** Painted moon, mesas, stars and spores adapted from the web demo canvas. */
  private drawScenery(time: number): void {
    const g = this.sceneryGraphics;
    g.clear();
    const c = this.cellSize;
    const wx = (x: number): number => -this.boardWidth / 2 + x * c;
    const wy = (yDown: number): number => this.boardHeight / 2 - yDown * c;

    // Stars are deterministic so layout/redraw does not flicker.
    for (let i = 0; i < 46; i++) {
      const sx = (i * 83 + 17) % 2000 / 100;
      const sy = ((i * 47 + 11) % 520) / 100;
      const phase = (i * 0.73) % (Math.PI * 2);
      const alpha = Math.round((48 + 72 * (0.5 + 0.5 * Math.sin(time * 0.0014 + phase))) * (this.highQuality ? 1 : 0.65));
      const radius = (i % 7 === 0 ? 1.45 : 0.85) * Math.max(0.72, c / 34);
      g.fillColor = new Color(217, 244, 233, alpha);
      g.circle(wx(sx), wy(sy), radius);
      g.fill();
    }

    // Hazy moon.
    g.fillColor = new Color(183, 226, 207, 26);
    g.circle(wx(13.6), wy(1.15), 0.72 * c);
    g.fill();

    // Distant mesa silhouette.
    g.fillColor = new Color(10, 26, 31, 59);
    g.moveTo(wx(0), wy(6.4));
    g.lineTo(wx(0), wy(4.7));
    g.lineTo(wx(1.4), wy(3.9));
    g.lineTo(wx(2.7), wy(4.8));
    g.lineTo(wx(4.1), wy(5.7));
    g.lineTo(wx(5.6), wy(4.2));
    g.lineTo(wx(7.0), wy(3.5));
    g.lineTo(wx(8.3), wy(4.8));
    g.lineTo(wx(10.4), wy(6.1));
    g.lineTo(wx(12.2), wy(4.5));
    g.lineTo(wx(15.2), wy(3.7));
    g.lineTo(wx(18), wy(4.9));
    g.lineTo(wx(20), wy(5.8));
    g.lineTo(wx(20), wy(12));
    g.lineTo(wx(0), wy(12));
    g.close();
    g.fill();

    // Blocky ruin on the left horizon.
    g.fillColor = new Color(12, 31, 36, 107);
    g.moveTo(wx(0), wy(7.2));
    g.lineTo(wx(0), wy(5.8));
    g.lineTo(wx(1.1), wy(5.8));
    g.lineTo(wx(1.1), wy(5.2));
    g.lineTo(wx(2.2), wy(5.2));
    g.lineTo(wx(2.2), wy(6.5));
    g.lineTo(wx(3.5), wy(6.5));
    g.lineTo(wx(3.5), wy(7.2));
    g.close();
    g.fill();

    // Soft floating spores.
    for (let i = 0; i < 24; i++) {
      const baseX = ((i * 61 + 23) % 1900) / 100 + 0.5;
      const baseY = ((i * 37 + 19) % 850) / 100 + 1.2;
      const phase = i * 0.91;
      const x = baseX + Math.sin(time * 0.00035 + phase) * 0.16;
      const y = baseY + Math.cos(time * 0.00027 + phase) * 0.12;
      const alpha = Math.round((28 + 22 * Math.sin(time * 0.001 + phase)) * (this.highQuality ? 1 : 0.55));
      g.fillColor = new Color(184, 240, 213, Math.max(8, alpha));
      g.circle(wx(x), wy(y), (i % 5 === 0 ? 0.055 : 0.035) * c);
      g.fill();
    }

    // Faint arch behind high routes.
    g.strokeColor = new Color(151, 194, 185, 23);
    g.lineWidth = 0.16 * c;
    g.arc(wx(9.8), wy(5.2), 1.55 * c, Math.PI, 0, false);
    g.stroke();
  }

  private rebuildTiles(): void {
    this.tileLayer.removeAllChildren();
    this.cells = [];
    this.exitNode = makeNode('exit', this.tileLayer);
    this.exitGraphics = this.exitNode.addComponent(Graphics);
    const exitLabelNode = makeNode('exit-label', this.exitNode);
    this.exitLabel = exitLabelNode.addComponent(Label);
    this.exitLabel.string = '出口';
    this.exitLabel.fontSize = Math.max(13, Math.round(this.cellSize * 0.22));
    this.exitLabel.lineHeight = Math.round(this.cellSize * 0.26);
    this.exitLabel.color = new Color(201, 248, 227, 255);
    exitLabelNode.setPosition(0, this.cellSize * 0.78, 0);
    if (!this.level?.grid) return;
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 20; x++) {
        const type = this.level.grid[y * 20 + x];
        if (type === 'empty' || type === 'exit') continue;
        const node = makeNode(`tile-${x}-${y}`, this.tileLayer);
        const graphics = node.addComponent(Graphics);
        const position = this.cellCenter(x, y);
        node.setPosition(position);
        this.drawTile(graphics, type, x, y);
        this.cells.push({ x, y, node, graphics });
      }
    }
    this.exitNode.setSiblingIndex(this.tileLayer.children.length - 1);
  }

  load(level: LevelData): void {
    this.level = level;
    this.lastEventId = 0;
    this.bumpMs = 0;
    this.renderedPushes = 0;
    this.renderedMoves = 0;
    this.renderedHits = 0;
    this.renderedWon = false;
    this.effects = [];
    this.fxGraphics.clear();
    this.walkAnimMs = 0;
    this.playerSquashMs = 0;
    this.playerWasAirborne = false;
    this.jumpRenderStartXCells = null;
    this.lastJumpElapsedMs = 0;
    this.playerGlideIsPush = false;
    this.pushDustEmitMs = 0;
    this.sweatAnimMs = 0;
    this.playerGlideCellsPerSecond = this.glideCellsPerSecond;
    // Snap directly to the new spawn. A stale pre-transition state must never
    // glide this position from the previous level's exit into the new level.
    const spawn = level.player ?? { x: 0, y: 0 };
    const spawnFoot = this.cellFoot(spawn.x, spawn.y);
    this.displayedPlayer.set(spawnFoot);
    this.playerSnapped = true;
    this.playerNode.setPosition(spawnFoot);
    this.stonePositions.clear();
    this.stoneJumpCatchUpIds.clear();
    this.stones.clear();
    this.stoneLayer.removeAllChildren();
    for (const stoneSpawn of level.stones) {
      const node = makeNode(`stone-${stoneSpawn.id}`, this.stoneLayer);
      const body = node.addComponent(Graphics);
      const labelNode = makeNode('material-label', node);
      const text = labelNode.addComponent(Label);
      text.fontSize = 15;
      text.lineHeight = 18;
      text.color = new Color(24, 35, 40, 235);
      text.node.active = false;
      const spawnCenter = this.cellCenter(stoneSpawn.x, stoneSpawn.y);
      node.setPosition(spawnCenter);
      this.stonePositions.set(stoneSpawn.id, spawnCenter.clone());
      const visual: StoneVisual = { id: stoneSpawn.id, node, body, label: text };
      this.stones.set(stoneSpawn.id, visual);
    }
    this.rebuildTiles();
  }

  /**
   * Hard-snap every interpolated node to a restored rule snapshot. Undo and
   * restart replace logical coordinates without producing movement events;
   * the normal glide path would otherwise leave a visible stone/player at the
   * pre-undo position while collision already uses the restored cells.
   */
  snapToState(state: WorldState): void {
    this.playerSnapped = true;
    this.playerGlideIsPush = false;
    this.playerWasAirborne = state.player.airborne;
    this.jumpRenderStartXCells = null;
    this.lastJumpElapsedMs = state.player.jumpElapsedMs;
    this.walkAnimMs = 0;
    this.playerSquashMs = 0;
    this.sweatAnimMs = 0;
    this.pushDustEmitMs = 0;
    this.bumpMs = 0;
    this.stoneJumpCatchUpIds.clear();

    const foot = this.cellFoot(state.player.x, state.player.y);
    this.displayedPlayer.set(foot);
    this.playerNode.setPosition(foot);

    this.snapStonesToState(state);

    this.effects = [];
    this.fxGraphics.clear();
  }

  /** Snap interpolated stone nodes to their authoritative grid cells. */
  private snapStonesToState(state: WorldState): void {
    for (const stone of state.stones) {
      const center = this.cellCenter(stone.x, stone.y);
      const position = this.stonePositions.get(stone.id);
      if (position) position.set(center);
      else this.stonePositions.set(stone.id, center.clone());
      this.stones.get(stone.id)?.node.setPosition(center);
    }
  }

  private drawTile(g: Graphics, type: string, x: number, y: number): void {
    const s = this.cellSize;
    const half = s / 2;
    const inset = s * 0.018;
    const w = s - inset * 2;
    const r = Math.max(2, s * 0.055);
    g.clear();

    if (type === 'ground' || type === 'wall') {
      // Web demo solids: muted blue-green block, mossy top cap and a faint rim.
      const shade = 35 + ((x * 13 + y * 7) % 12);
      g.fillColor = new Color(shade + 8, shade + 25, shade + 29, 255);
      g.roundRect(-half + inset, -half + inset, w, w, r);
      g.fill();
      g.strokeColor = new Color(160, 202, 193, 23);
      g.lineWidth = Math.max(1, s * 0.018);
      g.roundRect(-half + inset, -half + inset, w, w, r);
      g.stroke();

      // Top cap (local +Y is the top edge after y-up conversion).
      g.fillColor = COLORS.groundTop;
      g.roundRect(-half + s * 0.025, half - s * 0.185, s * 0.95, s * 0.16, r * 0.7);
      g.fill();
      g.fillColor = COLORS.groundLight;
      g.roundRect(-half + s * 0.08, half - s * 0.085, s * 0.48, s * 0.055, s * 0.025);
      g.fill();

      // Underside shadow gives floating platforms visual weight.
      g.fillColor = COLORS.groundShadow;
      g.rect(-half + s * 0.04, -half + s * 0.02, s * 0.92, s * 0.07);
      g.fill();

      // Deterministic chisel mark.
      if (this.highQuality && ((x * 31 + y * 17) % 100) > 58) {
        g.strokeColor = new Color(173, 207, 198, 31);
        g.lineWidth = Math.max(1, s * 0.022);
        g.lineCap = Graphics.LineCap.ROUND;
        g.moveTo(-s * 0.22, -s * 0.02);
        g.lineTo(-s * 0.07, -s * 0.15);
        g.lineTo(-s * 0.12, -s * 0.30);
        g.stroke();
      }
    } else if (type === 'pit') {
      g.fillColor = new Color(4, 13, 17, 89);
      g.rect(-half + s * 0.02, -half + s * 0.02, s * 0.96, s * 0.18);
      g.fill();
      g.fillColor = COLORS.pit;
      g.roundRect(-half + s * 0.08, -half + s * 0.10, s * 0.84, s * 0.78, r);
      g.fill();
      g.strokeColor = new Color(120, 180, 170, 34);
      g.lineWidth = Math.max(1.5, s * 0.025);
      g.roundRect(-half + s * 0.08, -half + s * 0.10, s * 0.84, s * 0.78, r);
      g.stroke();
    }
  }

  private drawExit(exit: Cell, won: boolean, time: number): void {
    if (!this.level) return;
    const p = this.cellCenter(exit.x, exit.y);
    this.exitNode.setPosition(p);
    const g = this.exitGraphics;
    const s = this.cellSize;
    g.clear();
    const pulse = 0.5 + Math.sin(time * 0.004) * 0.5;

    // Mint radial glow.
    g.fillColor = new Color(121, 244, 200, won ? 74 + Math.round(pulse * 34) : 42 + Math.round(pulse * 18));
    g.circle(0, -s * 0.02, s * 1.05);
    g.fill();

    // Portal body: translucent mint gradient is approximated with two layers.
    g.fillColor = new Color(111, 238, 193, won ? 92 : 46);
    g.roundRect(-s * 0.42, -s * 0.46, s * 0.84, s * 0.88, s * 0.30);
    g.fill();
    g.fillColor = new Color(190, 255, 226, won ? 64 : 28);
    g.roundRect(-s * 0.34, -s * 0.38, s * 0.68, s * 0.72, s * 0.26);
    g.fill();

    // Stone arch frame.
    g.strokeColor = new Color(120, 152, 142, 255);
    g.lineWidth = Math.max(3, s * 0.14);
    g.lineCap = Graphics.LineCap.ROUND;
    g.lineJoin = Graphics.LineJoin.ROUND;
    g.moveTo(-s * 0.56, -s * 0.50);
    g.lineTo(-s * 0.56, s * 0.12);
    g.quadraticCurveTo(-s * 0.56, s * 0.48, 0, s * 0.48);
    g.quadraticCurveTo(s * 0.56, s * 0.48, s * 0.56, s * 0.12);
    g.lineTo(s * 0.56, -s * 0.50);
    g.stroke();

    // Moving inner ellipses from the web prototype.
    g.strokeColor = new Color(213, 255, 235, 190);
    g.lineWidth = Math.max(1.2, s * 0.025);
    for (let i = 0; i < 3; i++) {
      const phase = time * 0.0013 + i * 2.1;
      g.ellipse(0, -s * 0.02, s * (0.22 + i * 0.07), s * (0.30 + Math.sin(phase) * 0.035));
      g.stroke();
    }
    g.lineCap = Graphics.LineCap.BUTT;
    g.lineJoin = Graphics.LineJoin.MITER;

    if (this.exitLabel) {
      this.exitLabel.fontSize = Math.max(13, Math.round(s * 0.22));
      this.exitLabel.lineHeight = Math.round(s * 0.26);
      this.exitLabel.node.setPosition(0, s * 0.78, 0);
      this.exitLabel.color = new Color(201, 248, 227, 255);
    }
  }

  private drawPlayer(charge: number, boost = false, pushElapsedMs = 0, sweatMs = 0): void {
    const g = this.playerBody;
    const s = this.cellSize;
    const push = pushElapsedMs > 0 ? pushEffortPose(pushElapsedMs) : null;
    g.clear();

    // The web protagonist is a round stone spirit with heavy feet and hands.
    const walkStep = Math.sin(this.walkAnimMs / 1000 * 15);
    const step = push ? push.stride : walkStep;
    const bodyCY = s * 0.405;
    const bodyRX = s * 0.36;
    const bodyRY = s * 0.355;
    // During a push the feet stay wide/planted while the upper body leans and
    // bobs into the contact. Local +X is the stone-facing side (the node is
    // horizontally flipped for left facing).
    const bodyOX = push ? push.leanCells * s : 0;
    const bodyOY = push ? push.bodyBobCells * s : 0;
    const leftFootX = push
      ? -s * 0.205 + push.stride * s * 0.052
      : -s * 0.18 + step * s * 0.022;
    const rightFootX = push
      ? s * 0.205 - push.stride * s * 0.052
      : s * 0.18 - step * s * 0.022;
    const leftFootY = s * 0.055 + (push?.leftFootLiftCells ?? 0) * s;
    const rightFootY = s * 0.055 + (push?.rightFootLiftCells ?? 0) * s;

    // Feet swing slightly while walking and alternate a heavy brace stride
    // while pushing.
    g.fillColor = COLORS.playerFeet;
    g.ellipse(leftFootX, leftFootY, s * 0.112, s * 0.062);
    g.ellipse(rightFootX, rightFootY, s * 0.112, s * 0.062);
    g.fill();

    // Body base, top radial-light approximation and lower cool shade.
    g.fillColor = boost ? new Color(177, 235, 190, 255) : COLORS.player;
    g.ellipse(bodyOX, bodyCY + bodyOY, bodyRX, bodyRY);
    g.fill();
    g.fillColor = new Color(213, 223, 211, 118);
    g.ellipse(bodyOX - s * 0.105, bodyCY + bodyOY + s * 0.125, s * 0.225, s * 0.155);
    g.fill();
    g.fillColor = new Color(109, 136, 128, 62);
    g.ellipse(bodyOX + s * 0.055, bodyCY + bodyOY - s * 0.125, s * 0.29, s * 0.19);
    g.fill();
    g.strokeColor = boost ? new Color(240, 198, 116, 190) : COLORS.playerOutline;
    g.lineWidth = Math.max(1.8, s * 0.024);
    g.ellipse(bodyOX, bodyCY + bodyOY, bodyRX, bodyRY);
    g.stroke();
    if (push) {
      const effortPulse = 0.62 + Math.abs(push.stride) * 0.38;
      g.strokeColor = new Color(240, 198, 116, Math.round(165 * effortPulse));
      g.lineWidth = Math.max(2, s * 0.034);
      g.arc(bodyOX, bodyCY + bodyOY, bodyRX * 0.99, -1.04, 1.04, false);
      g.stroke();
    }

    // Mossy crown patch.
    g.fillColor = COLORS.moss;
    g.ellipse(bodyOX - s * 0.09, bodyCY + bodyOY + s * 0.255, s * 0.16, s * 0.058);
    g.fill();

    // Eyes look toward facing because the whole visual node is flipped.
    const eyeY = bodyCY + bodyOY + s * 0.012;
    for (const side of [-1, 1]) {
      const ex = bodyOX + side * s * 0.122;
      g.fillColor = new Color(244, 255, 248, 255);
      g.ellipse(ex, eyeY, s * 0.084, s * 0.104);
      g.fill();
      g.fillColor = new Color(23, 49, 57, 255);
      g.circle(ex + s * 0.026, eyeY + s * 0.010, s * 0.040);
      g.fill();
      g.fillColor = new Color(255, 255, 255, 235);
      g.circle(ex + s * 0.014, eyeY + s * 0.023, s * 0.012);
      g.fill();
    }

    // Smile relaxes into a compact exertion mouth for the whole push loop.
    if (push) {
      g.fillColor = new Color(38, 66, 65, 215);
      g.ellipse(bodyOX, bodyCY + bodyOY - s * 0.052, s * 0.034, s * 0.026);
      g.fill();
    } else {
      g.strokeColor = new Color(38, 66, 65, 205);
      g.lineWidth = Math.max(1.6, s * 0.020);
      g.lineCap = Graphics.LineCap.ROUND;
      g.arc(bodyOX, bodyCY + bodyOY - s * 0.045, s * 0.078, 0.18, Math.PI - 0.18, false);
      g.stroke();
    }

    if (push) {
      // Two thick arms stay extended into the stone instead of playing a
      // one-shot "slap and recover" pose. Small alternating offsets sell the
      // slow weighted stepping/effort cycle.
      const shoulderX = bodyOX + s * 0.105;
      const shoulderY = bodyCY + bodyOY + s * 0.018;
      const farHandX = bodyOX + push.frontReachCells * s - s * 0.020;
      const farHandY = bodyCY + bodyOY - s * 0.080 + push.stride * s * 0.010;
      const nearHandX = bodyOX + push.frontReachCells * s + s * 0.026;
      const nearHandY = bodyCY + bodyOY - s * 0.034 - push.stride * s * 0.008;
      g.strokeColor = COLORS.playerHands;
      g.lineWidth = s * 0.078;
      g.lineCap = Graphics.LineCap.ROUND;
      g.moveTo(shoulderX, shoulderY + s * 0.035);
      g.lineTo(farHandX, farHandY);
      g.stroke();
      g.moveTo(shoulderX + s * 0.018, shoulderY - s * 0.018);
      g.lineTo(nearHandX, nearHandY);
      g.stroke();
      g.fillColor = COLORS.playerHands;
      g.ellipse(farHandX, farHandY, s * 0.070, s * 0.092);
      g.fill();
      g.ellipse(nearHandX, nearHandY, s * 0.074, s * 0.096);
      g.fill();
    } else {
      // The far hand swings; the near hand reaches into the stone contact point.
      g.fillColor = COLORS.playerHands;
      g.ellipse(-s * 0.342, bodyCY - s * 0.055 + step * s * 0.014, s * 0.066, s * 0.094);
      g.fill();
      g.ellipse(
        s * 0.342,
        bodyCY - s * 0.055,
        s * 0.068,
        s * 0.090,
      );
      g.fill();
    }
    g.lineCap = Graphics.LineCap.BUTT;

    // Straining sweat: two staggered drops well up behind the head (negative X
    // is the back because the whole visual is flipped by facing scale).
    if (sweatMs > 0) {
      const drops = [
        sweatDropPose(sweatPhase(sweatMs, 0)),
        sweatDropPose(sweatPhase(sweatMs, SWEAT_CYCLE_MS / 2)),
      ];
      for (const drop of drops) {
        if (drop.alpha <= 2) continue;
        g.fillColor = new Color(126, 205, 255, drop.alpha);
        g.ellipse(
          bodyOX + drop.dx * s,
          bodyOY + drop.dy * s,
          drop.radius * s * 0.78,
          drop.radius * s * 1.22,
        );
        g.fill();
        g.fillColor = new Color(226, 246, 255, Math.round(drop.alpha * 0.85));
        g.circle(
          bodyOX + drop.dx * s - drop.radius * s * 0.18,
          bodyOY + drop.dy * s + drop.radius * s * 0.34,
          drop.radius * s * 0.22,
        );
        g.fill();
      }
    }

    this.chargeRing.clear();
    if (charge > 0.005) {
      this.chargeRing.strokeColor = charge >= 0.99 ? new Color(255, 227, 166, 255) : new Color(240, 198, 116, 230);
      this.chargeRing.lineWidth = Math.max(2, s * 0.055);
      this.chargeRing.arc(0, s * 0.40, s * 0.49, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * charge, false);
      this.chargeRing.stroke();
    }
  }

  private randomUnit(): number {
    this.fxSeed = (this.fxSeed * 1664525 + 1013904223) >>> 0;
    return this.fxSeed / 4294967296;
  }

  private addEffect(particle: FeedbackParticle): void {
    if (this.effects.length < 150) this.effects.push(particle);
  }

  /** Warm contact sparks and tan dust approximate the web demo's push feedback. */
  private spawnPushFx(facing: number): void {
    const s = this.cellSize;
    const px = this.displayedPlayer.x;
    const py = this.displayedPlayer.y;
    for (let i = 0; i < 7; i++) {
      const life = 320 + this.randomUnit() * 240;
      this.addEffect({
        x: px + facing * s * (0.08 + this.randomUnit() * 0.18),
        y: py + s * (0.035 + this.randomUnit() * 0.075),
        vx: facing * (0.18 + this.randomUnit() * 0.52) + (this.randomUnit() - 0.5) * 0.22,
        vy: 0.20 + this.randomUnit() * 0.46,
        life,
        maxLife: life,
        size: s * (0.032 + this.randomUnit() * 0.035),
        color: new Color(i % 2 ? 201 : 140, i % 2 ? 177 : 122, i % 2 ? 138 : 100, 165),
        kind: 'dust',
      });
    }
    for (let i = 0; i < 5; i++) {
      const life = 190 + this.randomUnit() * 190;
      this.addEffect({
        x: px + facing * s * 0.34,
        y: py + s * (0.34 + this.randomUnit() * 0.18),
        vx: facing * (0.8 + this.randomUnit() * 1.45),
        vy: 0.45 + this.randomUnit() * 1.15,
        life,
        maxLife: life,
        size: Math.max(1.4, s * (0.014 + this.randomUnit() * 0.016)),
        color: new Color(255, 227, 166, 220),
        kind: 'spark',
      });
    }
  }

  /**
   * Dust at the stone's bottom contact edge. During the 150ms wind-up small
   * motes gather at both lower corners; once the heavy glide starts, friction
   * dust streams opposite the push direction. Emission stops on the first
   * frame grounded push strain returns to zero.
   */
  private spawnPushFrictionDust(state: WorldState, dtMs: number): void {
    if (state.pushStrainMs <= 0) {
      this.pushDustEmitMs = 0;
      return;
    }
    const direction = state.player.facing < 0 ? -1 : 1;
    const stone = state.stones.find((candidate) =>
      candidate.x === state.player.x + direction && candidate.y === state.player.y);
    if (!stone) {
      this.pushDustEmitMs = 0;
      return;
    }

    const windup = state.pushStrainMs < PUSH_WINDUP_MS;
    const emitInterval = windup ? 42 : PUSH_DUST_EMIT_MS;
    this.pushDustEmitMs += Math.min(Math.max(dtMs, 1), 50);
    if (this.pushDustEmitMs < emitInterval) return;
    this.pushDustEmitMs %= emitInterval;

    const s = this.cellSize;
    const stonePosition = this.stonePositions.get(stone.id) ?? this.cellCenter(stone.x, stone.y);
    if (windup) {
      // Three small puffs alternate between both lower corners and drift
      // slightly inward/upward, making the pre-move strain visible early.
      for (let i = 0; i < 3; i++) {
        const side = i === 0 ? -1 : i === 1 ? 1 : (this.randomUnit() < 0.5 ? -1 : 1);
        const life = 190 + this.randomUnit() * 150;
        this.addEffect({
          x: stonePosition.x + side * s * (0.28 + this.randomUnit() * 0.08),
          y: stonePosition.y - s * (0.39 + this.randomUnit() * 0.045),
          vx: -side * (0.06 + this.randomUnit() * 0.16),
          vy: 0.08 + this.randomUnit() * 0.20,
          life,
          maxLife: life,
          size: s * (0.024 + this.randomUnit() * 0.026),
          color: new Color(216, 198, 164, 142),
          kind: 'dust',
        });
      }
      return;
    }

    for (let i = 0; i < 2; i++) {
      const random = this.randomUnit();
      const velocity = pushFrictionDustVelocity(direction, random);
      const life = 210 + this.randomUnit() * 190;
      this.addEffect({
        x: stonePosition.x - direction * s * (0.25 + this.randomUnit() * 0.09),
        y: stonePosition.y - s * (0.39 + this.randomUnit() * 0.05),
        vx: velocity.vxCellsPerSecond,
        vy: velocity.vyCellsPerSecond,
        life,
        maxLife: life,
        size: s * (0.030 + this.randomUnit() * 0.032),
        color: new Color(214, 194, 157, 158),
        kind: 'dust',
      });
    }
  }

  private spawnLandFx(): void {
    const s = this.cellSize;
    const px = this.displayedPlayer.x;
    const py = this.displayedPlayer.y;
    for (let i = 0; i < 9; i++) {
      const life = 260 + this.randomUnit() * 220;
      this.addEffect({
        x: px + (this.randomUnit() - 0.5) * s * 0.48,
        y: py + s * 0.035,
        vx: (this.randomUnit() - 0.5) * 0.85,
        vy: 0.16 + this.randomUnit() * 0.34,
        life,
        maxLife: life,
        size: s * (0.028 + this.randomUnit() * 0.032),
        color: new Color(185, 170, 142, 145),
        kind: 'dust',
      });
    }
  }

  private spawnHitFx(state: WorldState): void {
    const s = this.cellSize;
    const overhead = state.stones.find((stone) => stone.x === state.player.x && stone.y === state.player.y + 1);
    const center = overhead
      ? this.cellCenter(overhead.x, overhead.y)
      : new Vec3(this.displayedPlayer.x, this.displayedPlayer.y + s * 0.55, 0);
    const light = overhead?.material === 'ice'
      ? COLORS.iceLight
      : overhead?.material === 'bounce'
        ? COLORS.bounceLight
        : COLORS.normalLight;
    const count = this.highQuality ? 16 : 8;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + this.randomUnit() * 0.35;
      const speed = 0.75 + this.randomUnit() * 1.35;
      const life = 300 + this.randomUnit() * 260;
      this.addEffect({
        x: center.x,
        y: center.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed * 0.72 + 0.35,
        life,
        maxLife: life,
        size: Math.max(1.5, s * (0.016 + this.randomUnit() * 0.018)),
        color: new Color(light.r, light.g, light.b, 220),
        kind: 'spark',
      });
    }
  }

  private spawnWinFx(): void {
    const count = this.highQuality ? 42 : 20;
    const palette = [
      new Color(131, 226, 192, 235),
      new Color(213, 255, 235, 235),
      new Color(255, 224, 168, 230),
      new Color(183, 240, 255, 220),
    ];
    for (let i = 0; i < count; i++) {
      const life = 1200 + this.randomUnit() * 1300;
      this.addEffect({
        x: this.randomUnit() * this.boardWidth,
        y: this.boardHeight * (0.52 + this.randomUnit() * 0.52),
        vx: (this.randomUnit() - 0.5) * 0.72,
        vy: -(0.12 + this.randomUnit() * 0.52),
        life,
        maxLife: life,
        size: this.cellSize * (0.035 + this.randomUnit() * 0.045),
        color: palette[i % palette.length],
        kind: 'confetti',
      });
    }
  }

  private updateEffects(dtMs: number): void {
    const g = this.fxGraphics;
    if (this.effects.length === 0) {
      g.clear();
      return;
    }
    const dtSeconds = Math.min(Math.max(dtMs, 1), 50) / 1000;
    for (const particle of this.effects) {
      particle.life -= dtMs;
      particle.x += particle.vx * this.cellSize * dtSeconds;
      particle.y += particle.vy * this.cellSize * dtSeconds;
      if (particle.kind === 'dust') {
        particle.vy -= 0.85 * dtSeconds;
        particle.vx *= Math.max(0, 1 - 2.6 * dtSeconds);
      } else if (particle.kind === 'spark') {
        particle.vy -= 2.9 * dtSeconds;
      } else {
        particle.vy -= 0.42 * dtSeconds;
        particle.vx *= Math.max(0, 1 - 0.35 * dtSeconds);
      }
    }
    this.effects = this.effects.filter((particle) => particle.life > 0);
    g.clear();
    g.lineCap = Graphics.LineCap.ROUND;
    for (const particle of this.effects) {
      const fade = Math.max(0, Math.min(1, particle.life / particle.maxLife));
      const alpha = Math.round(particle.color.a * fade);
      if (alpha <= 2) continue;
      g.fillColor = new Color(particle.color.r, particle.color.g, particle.color.b, alpha);
      if (particle.kind === 'spark') {
        g.strokeColor = new Color(particle.color.r, particle.color.g, particle.color.b, alpha);
        g.lineWidth = particle.size;
        g.moveTo(particle.x, particle.y);
        g.lineTo(
          particle.x - particle.vx * this.cellSize * 0.035,
          particle.y - particle.vy * this.cellSize * 0.035,
        );
        g.stroke();
      } else if (particle.kind === 'confetti') {
        g.roundRect(
          particle.x - particle.size / 2,
          particle.y - particle.size * 0.32,
          particle.size,
          particle.size * 0.64,
          Math.max(1, particle.size * 0.18),
        );
        g.fill();
      } else {
        g.circle(particle.x, particle.y, particle.size * (0.75 + fade * 0.25));
        g.fill();
      }
    }
    g.lineCap = Graphics.LineCap.BUTT;
  }

  render(state: WorldState, charge: number, dtMs: number, time: number): void {
    if (!this.level) return;
    this.drawScenery(time);

    const player = state.player;
    const jumpBoundary = !player.falling && player.airborne && (
      !this.playerWasAirborne
      || player.jumpElapsedMs + 0.001 < this.lastJumpElapsedMs
    );
    if (jumpBoundary) {
      // Capture the actual on-screen foot before the chord can use the newer
      // logical jumpStartX. A push/walk glide can still be behind its grid
      // cell at this frame; resetting to the logical endpoint caused the
      // one-frame horizontal pop into the stone.
      this.jumpRenderStartXCells = this.displayedPlayer.x / this.cellSize - 0.5;
      this.playerGlideIsPush = false;
      // A jump cancels the push session, but a committed stone may still be in
      // its slow 801ms glide. Never hard-snap that fractional position one full
      // cell; mark it for a short smooth catch-up instead. The moving stone
      // opens the contact gap while the jump arc rises over its top.
      this.stoneJumpCatchUpIds.clear();
      for (const stone of state.stones) {
        const position = this.stonePositions.get(stone.id);
        const center = this.cellCenter(stone.x, stone.y);
        if (position && Math.abs(position.x - center.x) > 0.001) {
          this.stoneJumpCatchUpIds.add(stone.id);
        }
      }
    }

    const pushContactDirection = player.facing < 0 ? -1 : 1;
    const pushedContactStoneId = state.pushStrainMs > 0
      ? state.stones.find((candidate) =>
        candidate.x === player.x + pushContactDirection && candidate.y === player.y)?.id ?? null
      : null;

    for (const stone of state.stones) {
      const visual = this.stones.get(stone.id);
      if (!visual) continue;
      const target = this.cellCenter(stone.x, stone.y);
      if (stone.visualBounceMs > 0) {
        const t = 1 - stone.visualBounceMs / 180;
        target.y += Math.sin(Math.PI * Math.max(0, Math.min(1, t))) * this.cellSize * 0.35;
      }
      const previous = this.stonePositions.get(stone.id);
      const jumpCatchUp = this.stoneJumpCatchUpIds.has(stone.id);
      let horizontalPush = false;
      if (!previous) {
        this.stonePositions.set(stone.id, target.clone());
        visual.node.setPosition(target);
      } else {
        // Horizontal committed pushes use the slower push glide so the stone
        // and player stay visually attached for the full 801ms push cadence.
        // Releasing the direction freezes the interpolated stone immediately:
        // a committed grid target must not keep gliding as if still pushed.
        // A jump boundary is the explicit exception: its stone keeps moving
        // through the short catch-up set instead of freezing or snapping.
        // Vertical settling and ice slides retain their own faster motion.
        horizontalPush = Math.abs(target.x - previous.x) > 0.001;
        const freezeReleasedPushX = horizontalPush
          && !jumpCatchUp
          && stone.material !== 'ice'
          && state.pushStrainMs <= 0;
        if (freezeReleasedPushX) {
          // Stop the heavy horizontal push immediately, but still allow a
          // committed pit fall / vertical settle to catch up on Y.
          previous.y = advanceGlideScalar(
            previous.y,
            target.y,
            dtMs,
            this.glideCellsPerSecond * this.cellSize,
          );
        } else {
          const stoneSpeed = jumpCatchUp
            ? STONE_JUMP_CATCH_UP_CELLS_PER_SECOND
            : stone.material === 'ice'
              ? this.iceGlideCellsPerSecond
              : horizontalPush
                ? this.pushGlideCellsPerSecond
                : this.glideCellsPerSecond;
          this.glideToward(previous, target, dtMs, stoneSpeed);
          if (
            jumpCatchUp
            && Math.abs(previous.x - target.x) <= 0.001
            && Math.abs(previous.y - target.y) <= 0.001
          ) {
            this.stoneJumpCatchUpIds.delete(stone.id);
          }
        }
        visual.node.setPosition(previous);
      }
      const s = this.cellSize;
      const size = s * 0.91;
      const half = size / 2;
      const radius = s * 0.13;
      const g = visual.body;
      g.clear();

      // Grounded drop shadow.
      g.fillColor = new Color(3, 13, 16, 71);
      g.roundRect(-half + s * 0.03, -half - s * 0.08, size, size, radius);
      g.fill();

      const palette = stone.material === 'ice'
        ? { base: COLORS.ice, light: COLORS.iceLight, dark: COLORS.iceDark }
        : stone.material === 'bounce'
          ? { base: COLORS.bounce, light: COLORS.bounceLight, dark: COLORS.bounceDark }
          : { base: COLORS.normal, light: COLORS.normalLight, dark: COLORS.normalDark };

      // Rounded stone body with a lightweight top-light gradient approximation.
      g.fillColor = palette.base;
      g.roundRect(-half, -half, size, size, radius);
      g.fill();
      g.fillColor = new Color(palette.light.r, palette.light.g, palette.light.b, 82);
      g.roundRect(-half + s * 0.015, -s * 0.02, size - s * 0.03, half - s * 0.015, radius * 0.82);
      g.fill();
      g.fillColor = new Color(palette.dark.r, palette.dark.g, palette.dark.b, 48);
      g.roundRect(-half + s * 0.02, -half + s * 0.02, size - s * 0.04, s * 0.26, radius * 0.7);
      g.fill();

      // Chipped lower-right corner.
      g.fillColor = new Color(30, 54, 54, 51);
      g.moveTo(s * 0.22, -half);
      g.lineTo(half, -s * 0.21);
      g.lineTo(half, -half);
      g.close();
      g.fill();

      g.strokeColor = stone.material === 'ice' ? new Color(224, 252, 255, 204) : new Color(235, 255, 241, 71);
      g.lineWidth = Math.max(1.5, s * 0.025);
      g.roundRect(-half, -half, size, size, radius);
      g.stroke();

      // Material glyphs replace the old Chinese-character badges.
      g.lineCap = Graphics.LineCap.ROUND;
      g.lineJoin = Graphics.LineJoin.ROUND;
      if (stone.material === 'normal') {
        g.strokeColor = new Color(38, 65, 61, 122);
        g.lineWidth = Math.max(2, s * 0.045);
        g.arc(0, 0, s * 0.18, 0.35, Math.PI * 1.72, false);
        g.stroke();
        g.fillColor = new Color(218, 239, 218, 107);
        g.circle(-s * 0.23, s * 0.24, s * 0.055);
        g.fill();
        g.fillColor = new Color(91, 143, 108, 128);
        g.roundRect(-s * 0.34, s * 0.30, s * 0.25, s * 0.08, s * 0.04);
        g.fill();
      } else if (stone.material === 'ice') {
        g.strokeColor = new Color(238, 254, 255, 224);
        g.lineWidth = Math.max(1.5, s * 0.027);
        for (let i = 0; i < 3; i++) {
          const a = i * Math.PI / 3;
          g.moveTo(-Math.cos(a) * s * 0.23, -Math.sin(a) * s * 0.23);
          g.lineTo(Math.cos(a) * s * 0.23, Math.sin(a) * s * 0.23);
        }
        g.stroke();
        g.fillColor = new Color(255, 255, 255, 140);
        g.roundRect(-s * 0.31, s * 0.14, s * 0.28, s * 0.07, s * 0.035);
        g.fill();
      } else {
        g.strokeColor = new Color(92, 48, 39, 158);
        g.lineWidth = Math.max(2, s * 0.045);
        for (let i = 0; i < 2; i++) {
          const yy = -s * 0.14 + i * s * 0.18;
          g.moveTo(-s * 0.22, yy);
          g.quadraticCurveTo(0, yy + s * 0.13, s * 0.22, yy);
        }
        g.stroke();
        g.fillColor = new Color(104, 52, 39, 173);
        g.moveTo(0, s * 0.28);
        g.lineTo(-s * 0.11, s * 0.12);
        g.lineTo(s * 0.11, s * 0.12);
        g.close();
        g.fill();
        const glyphAlpha = Math.round(115 + 64 * Math.sin(time * 0.004 + stone.x));
        g.strokeColor = new Color(255, 241, 199, glyphAlpha);
        g.lineWidth = Math.max(1.2, s * 0.022);
        g.roundRect(-s * 0.32, -s * 0.32, s * 0.64, s * 0.64, s * 0.08);
        g.stroke();
      }
      g.lineCap = Graphics.LineCap.BUTT;
      g.lineJoin = Graphics.LineJoin.MITER;

      const squash = stone.bounceSquashMs > 0 ? Math.sin(Math.PI * (1 - stone.bounceSquashMs / 180)) : 0;
      const contactPose = stone.id === pushedContactStoneId
        ? stoneContactWindupPose(state.pushStrainMs, time)
        : null;
      let stoneScaleX = 1 + squash * 0.07;
      let stoneScaleY = 1 - squash * 0.09;
      if (contactPose) {
        stoneScaleX *= contactPose.scaleX;
        stoneScaleY *= contactPose.scaleY;
      }
      if (horizontalPush && stone.material !== 'ice') {
        // Edge stretch keeps the first slow glide frames readable even when
        // the center has moved less than one device pixel. It does not alter
        // the center path or the deterministic push timing.
        stoneScaleX *= 1.045;
        stoneScaleY *= 0.972;
      }
      if (contactPose) {
        // Compression should bear down onto the same bottom contact edge rather
        // than shrinking symmetrically and visibly lifting the stone.
        const anchoredY = visual.node.position.y + half * (stoneScaleY - 1);
        visual.node.setPosition(visual.node.position.x, anchoredY, visual.node.position.z);
      }
      visual.node.setScale(stoneScaleX, stoneScaleY, 1);
    }

    const pushDelta = state.pushes - this.renderedPushes;
    if (pushDelta !== 0) {
      this.playerGlideIsPush = true;
      this.playerGlideCellsPerSecond = this.pushGlideCellsPerSecond;
      if (pushDelta > 0) this.spawnPushFx(player.facing);
    } else if (state.moves !== this.renderedMoves) {
      this.playerGlideIsPush = false;
      this.playerGlideCellsPerSecond = this.glideCellsPerSecond;
    }
    // Horizontal motion glides between discrete logical cells. The vertical
    // foot Y is derived as ONE unified curve by ViewMotion: committed cell on
    // the ground, the jump chord + parabola while jumping, or the ease-in
    // edge-drop while falling. The node must receive that full foot Y directly
    // and must not add jumpHeight again (the old chord + parabola + stale
    // baseline stack made stone-top jumps look like ground-then-stone-height).
    const justLanded = this.playerWasAirborne && !player.airborne;
    const jumpStartXCells = this.jumpRenderStartXCells ?? player.jumpStartX;
    const continuousJumpXCells = player.airborne && !player.falling && player.jumpDurationMs > 0
      ? jumpRenderFootX(
        jumpStartXCells,
        player.landingX,
        player.jumpElapsedMs,
        player.jumpDurationMs,
      )
      : null;
    const targetFootX = continuousJumpXCells === null
      ? this.cellFoot(player.x, player.y).x
      : (continuousJumpXCells + 0.5) * this.cellSize;
    const footYCells = playerRenderFootY(player);
    const shadowYCells = playerShadowFootY(player);
    const footY = footYCells * this.cellSize;
    const pushGlideFrozen = this.playerGlideIsPush && state.pushStrainMs <= 0;
    const visualMoving = this.playerSnapped
      && !pushGlideFrozen
      && Math.abs(targetFootX - this.displayedPlayer.x) > 0.001;
    if (!this.playerSnapped || justLanded) {
      // Landing commits an exact cell. Snap X and Y together so a jump arc
      // cannot leave the sprite short of the destination and overlap a stone.
      this.displayedPlayer.set(targetFootX, footY, 0);
      this.playerSnapped = true;
      this.playerGlideIsPush = false;
      this.jumpRenderStartXCells = null;
    } else if (continuousJumpXCells !== null) {
      // The jump owns both axes; do not feed its continuous X through the
      // slower walk/push glide or the sprite will lag behind collision.
      this.displayedPlayer.x = targetFootX;
      this.displayedPlayer.y = footY;
    } else if (this.playerGlideIsPush) {
      // Push interpolation is input-held. On release, keep the current visual
      // X instead of completing the committed cell glide without the player.
      this.displayedPlayer.x = advanceHeldGlideScalar(
        this.displayedPlayer.x,
        targetFootX,
        dtMs,
        this.playerGlideCellsPerSecond * this.cellSize,
        state.pushStrainMs > 0,
      );
      this.displayedPlayer.y = footY;
    } else {
      this.displayedPlayer.x = advanceGlideScalar(
        this.displayedPlayer.x,
        targetFootX,
        dtMs,
        this.playerGlideCellsPerSecond * this.cellSize,
      );
      this.displayedPlayer.y = footY;
    }
    if (visualMoving) this.walkAnimMs += Math.min(dtMs, 50);
    else this.walkAnimMs = 0;

    if (this.playerWasAirborne && !player.airborne) {
      this.playerSquashMs = 130;
      this.spawnLandFx();
    }
    this.playerWasAirborne = player.airborne;
    if (!player.airborne) this.jumpRenderStartXCells = null;
    this.lastJumpElapsedMs = player.jumpElapsedMs;
    if (this.playerSquashMs > 0) this.playerSquashMs = Math.max(0, this.playerSquashMs - dtMs);

    // Sweat only flows after sustained stone-contact strain; a quick tap that
    // pushes once and releases does not sweat.
    if (state.pushStrainMs >= this.sweatStartMs) {
      this.sweatAnimMs += Math.min(dtMs, 50);
    } else {
      this.sweatAnimMs = 0;
    }

    this.playerNode.setPosition(
      this.displayedPlayer.x,
      this.displayedPlayer.y,
      0,
    );

    // Ground shadow projects onto the chord/destination surface while the
    // player follows the jump arc or an edge drop.
    const arcCells = Math.max(0, footYCells - shadowYCells);
    const shadowScale = Math.max(0.55, 1 - arcCells * 0.42);
    this.playerShadow.node.setPosition(0, (shadowYCells - footYCells) * this.cellSize, 0);
    this.playerShadow.clear();
    this.playerShadow.fillColor = new Color(3, 12, 15, Math.round(72 * shadowScale));
    this.playerShadow.ellipse(0, 0, this.cellSize * 0.34 * shadowScale, this.cellSize * 0.075 * shadowScale);
    this.playerShadow.fill();

    let scaleX = 1 + charge * 0.06;
    let scaleY = 1 - charge * 0.14;
    if (player.airborne) {
      scaleX *= 0.965;
      scaleY *= 1.04;
    }
    if (this.playerSquashMs > 0) {
      const landing = Math.sin(Math.PI * (1 - this.playerSquashMs / 130));
      scaleX *= 1 + landing * 0.08;
      scaleY *= 1 - landing * 0.10;
    }
    this.playerVisual.setScale(player.facing * scaleX, scaleY, 1);
    this.drawPlayer(
      charge,
      player.jumpDurationMs === 720 && player.airborne && !player.falling,
      state.pushStrainMs,
      this.sweatAnimMs,
    );

    if (state.lastEventId !== this.lastEventId) {
      this.lastEventId = state.lastEventId;
      this.bumpMs = 120;
    }
    if (this.bumpMs > 0) this.bumpMs = Math.max(0, this.bumpMs - dtMs);
    if (state.hits > this.renderedHits) this.spawnHitFx(state);
    if (state.won && !this.renderedWon) this.spawnWinFx();
    this.renderedPushes = state.pushes;
    this.renderedMoves = state.moves;
    this.renderedHits = state.hits;
    this.renderedWon = state.won;
    this.drawExit(this.level.exit!, state.won, time);
    this.spawnPushFrictionDust(state, dtMs);
    this.updateEffects(dtMs);
  }

  private cellCenter(x: number, y: number): Vec3 {
    return new Vec3((x + 0.5) * this.cellSize, (y + 0.5) * this.cellSize, 0);
  }

  private cellFoot(x: number, y: number): Vec3 {
    // Logical (x,y) is the occupied cell; feet rest on its bottom edge.
    return new Vec3((x + 0.5) * this.cellSize, y * this.cellSize, 0);
  }

  worldToCell(worldX: number, worldY: number): Cell | null {
    const x = Math.floor((worldX - this.boardOriginX) / this.cellSize);
    const y = Math.floor((worldY - this.boardOriginY) / this.cellSize);
    return x >= 0 && x < 20 && y >= 0 && y < 12 ? { x, y } : null;
  }
}
