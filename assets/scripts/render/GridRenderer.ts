import {
  Color,
  Graphics,
  Label,
  Layers,
  Node,
  UITransform,
  Vec3,
} from 'cc';
import { Cell, FEEL, LevelData, StoneMaterial, WorldState } from '../core/LevelTypes';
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

/** Authoring baselines: 64px high-quality sprites, 32px low-quality sprites. */
export const SPRITE_BASE_SIZE = { high: 64, low: 32 } as const;

const COLORS = {
  caveTop: new Color(16, 37, 55, 255),
  caveBottom: new Color(10, 23, 37, 255),
  panel: new Color(19, 39, 56, 235),
  panelBorder: new Color(54, 83, 103, 170),
  groundShadow: new Color(17, 29, 40, 230),
  ground: new Color(70, 96, 112, 255),
  groundTop: new Color(126, 157, 166, 255),
  groundLight: new Color(164, 187, 184, 150),
  wall: new Color(40, 58, 76, 255),
  wallTop: new Color(65, 88, 105, 255),
  outline: new Color(16, 28, 39, 255),
  pit: new Color(5, 11, 19, 255),
  pitRim: new Color(32, 48, 61, 255),
  exit: new Color(83, 211, 143, 255),
  exitDark: new Color(17, 71, 61, 255),
  normal: new Color(151, 137, 116, 255),
  normalTop: new Color(190, 174, 145, 255),
  ice: new Color(91, 190, 221, 255),
  iceTop: new Color(165, 231, 244, 255),
  bounce: new Color(101, 202, 133, 255),
  bounceTop: new Color(168, 235, 169, 255),
  player: new Color(235, 195, 126, 255),
  playerTop: new Color(255, 226, 166, 255),
  playerFeet: new Color(190, 137, 83, 255),
  playerOutline: new Color(74, 56, 48, 255),
  moss: new Color(102, 166, 111, 255),
  text: new Color(235, 241, 245, 255),
};

function makeNode(name: string, parent: Node, layer = Layers.Enum.UI_2D): Node {
  const node = new Node(name);
  node.layer = layer;
  parent.addChild(node);
  node.addComponent(UITransform);
  return node;
}

function materialColor(material: StoneMaterial): Color {
  return material === 'ice' ? COLORS.ice : material === 'bounce' ? COLORS.bounce : COLORS.normal;
}

function materialTopColor(material: StoneMaterial): Color {
  return material === 'ice' ? COLORS.iceTop : material === 'bounce' ? COLORS.bounceTop : COLORS.normalTop;
}

export class GridRenderer {
  readonly root: Node;
  private readonly backdrop: Node;
  private readonly backdropGraphics: Graphics;
  private readonly tileLayer: Node;
  private readonly stoneLayer: Node;
  private readonly playerNode: Node;
  private readonly playerVisual: Node;
  private readonly playerBody: Graphics;
  private readonly chargeRing: Graphics;
  private cells: CellVisual[] = [];
  private stones = new Map<string, StoneVisual>();
  private exitNode: Node;
  private exitGraphics: Graphics;
  private cellSize = 40;
  private boardWidth = 800;
  private boardHeight = 480;
  private boardOriginX = 0;
  private boardOriginY = 0;
  private level!: LevelData;
  private highQuality = true;
  private displayedPlayer = new Vec3();
  private stonePositions = new Map<string, Vec3>();
  private lastEventId = 0;
  private bumpMs = 0;
  /**
   * Ordinary walking glide speed in cells/second. The web-demo profile matches
   * it to the 240ms grid cadence, so one committed cell is covered in one walk
   * cadence instead of lunging and waiting.
   */
  private glideCellsPerSecond = 1000 / 240;
  /** Pushed stones/players use the slower push cadence to convey weight. */
  private pushGlideCellsPerSecond = 1000 / 480;
  private playerGlideCellsPerSecond = this.glideCellsPerSecond;
  /** Ice resolves a full slide in one logic tick; its visual catches up fast. */
  private iceGlideCellsPerSecond = 1000 / FEEL.iceSlideIntervalMs;
  private playerSnapped = false;
  private renderedPushes = 0;
  private renderedMoves = 0;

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
    this.tileLayer = makeNode('tiles', this.root);
    this.stoneLayer = makeNode('stones', this.root);
    this.exitNode = makeNode('exit', this.tileLayer);
    this.exitGraphics = this.exitNode.addComponent(Graphics);
    this.playerNode = makeNode('player-foot-pivot', this.root);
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
    this.drawBackdrop();
    console.log(`[Bibilab] board layout: cell=${board.cellSize}, origin=${board.originX.toFixed(1)},${board.originY.toFixed(1)}, size=${board.width}×${board.height}, visible=${visibleWidth.toFixed(1)}×${visibleHeight.toFixed(1)}, safe=${safe.x.toFixed(1)},${safe.y.toFixed(1)},${safe.width.toFixed(1)}×${safe.height.toFixed(1)}`);
    this.rebuildTiles();
  }

  private drawBackdrop(): void {
    const g = this.backdropGraphics;
    const w = this.boardWidth + 22;
    const h = this.boardHeight + 22;
    g.clear();
    g.fillColor = new Color(3, 10, 18, 110);
    g.roundRect(-w / 2, -h / 2 - 7, w, h, 22);
    g.fill();
    g.fillColor = COLORS.panel;
    g.roundRect(-w / 2, -h / 2, w, h, 20);
    g.fill();
    g.strokeColor = COLORS.panelBorder;
    g.lineWidth = 2;
    g.roundRect(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4, 18);
    g.stroke();

    if (!this.highQuality) return;
    // Deterministic cave flecks: decorative only, never used by gameplay.
    for (let i = 0; i < 34; i++) {
      const x = -w / 2 + 18 + ((i * 137) % Math.max(20, w - 36));
      const y = -h / 2 + 16 + ((i * 83) % Math.max(20, h - 32));
      const r = i % 5 === 0 ? 2 : 1;
      g.fillColor = i % 4 === 0 ? new Color(84, 125, 133, 45) : new Color(104, 139, 153, 24);
      g.circle(x, y, r);
      g.fill();
    }
    for (let i = 0; i < 9; i++) {
      const x = -w / 2 + 24 + i * (w - 48) / 8;
      g.strokeColor = new Color(62, 103, 105, 55);
      g.lineWidth = 2;
      g.moveTo(x, h / 2 - 4);
      g.lineTo(x + (i % 2 === 0 ? 5 : -4), h / 2 - 13 - (i % 3) * 4);
      g.stroke();
    }
  }

  private rebuildTiles(): void {
    this.tileLayer.removeAllChildren();
    this.cells = [];
    this.exitNode = makeNode('exit', this.tileLayer);
    this.exitGraphics = this.exitNode.addComponent(Graphics);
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
    this.playerGlideCellsPerSecond = this.glideCellsPerSecond;
    // Snap directly to the new spawn. A stale pre-transition state must never
    // glide this position from the previous level's exit into the new level.
    const spawn = level.player ?? { x: 0, y: 0 };
    const spawnFoot = this.cellFoot(spawn.x, spawn.y);
    this.displayedPlayer.set(spawnFoot);
    this.playerSnapped = true;
    this.playerNode.setPosition(spawnFoot);
    this.stonePositions.clear();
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
      const spawnCenter = this.cellCenter(stoneSpawn.x, stoneSpawn.y);
      node.setPosition(spawnCenter);
      this.stonePositions.set(stoneSpawn.id, spawnCenter.clone());
      const visual: StoneVisual = { id: stoneSpawn.id, node, body, label: text };
      this.stones.set(stoneSpawn.id, visual);
    }
    this.rebuildTiles();
  }

  private drawTile(g: Graphics, type: string, x: number, y: number): void {
    const s = this.cellSize;
    const half = s / 2;
    const inset = Math.max(1.5, s * 0.045);
    const w = s - inset * 2;
    const h = s - inset * 2;
    const r = Math.max(3, s * 0.1);
    g.clear();
    if (type === 'ground') {
      g.fillColor = COLORS.groundShadow;
      g.roundRect(-half + inset, -half + inset - 2, w, w, r);
      g.fill();
      g.fillColor = COLORS.ground;
      g.roundRect(-half + inset, -half + inset, w, w - 2, r);
      g.fill();
      g.fillColor = COLORS.groundTop;
      g.roundRect(-half + inset + 2, half - s * 0.25, w - 4, s * 0.18, r * 0.65);
      g.fill();
      g.strokeColor = new Color(25, 43, 56, 220);
      g.lineWidth = Math.max(1.5, s * 0.045);
      g.roundRect(-half + inset, -half + inset, w, w - 2, r);
      g.stroke();
      if (this.highQuality) {
        g.strokeColor = COLORS.groundLight;
        g.lineWidth = Math.max(1, s * 0.025);
        g.moveTo(-w * 0.28, half - s * 0.15);
        g.lineTo(w * 0.18, half - s * 0.15);
        g.stroke();
        if ((x * 7 + y * 3) % 5 === 0) {
          g.strokeColor = new Color(34, 55, 65, 170);
          g.lineWidth = 1.5;
          g.moveTo(w * 0.12, -s * 0.06);
          g.lineTo(w * 0.02, -s * 0.18);
          g.lineTo(w * 0.1, -s * 0.28);
          g.stroke();
        }
      }
    } else if (type === 'wall') {
      g.fillColor = new Color(13, 25, 36, 210);
      g.roundRect(-half + 1, -half + 1, s - 2, s - 2, r);
      g.fill();
      g.fillColor = COLORS.wall;
      g.roundRect(-half + inset, -half + inset, w, w - 2, r);
      g.fill();
      g.fillColor = COLORS.wallTop;
      g.roundRect(-half + inset + 3, half - s * 0.18, w - 6, s * 0.09, 2);
      g.fill();
      g.strokeColor = new Color(76, 105, 121, 90);
      g.lineWidth = 1.5;
      g.roundRect(-half + inset + 1, -half + inset + 1, w - 2, w - 4, r * 0.75);
      g.stroke();
      if (this.highQuality && (x + y * 3) % 4 === 0) {
        g.fillColor = new Color(91, 143, 111, 90);
        g.circle(-w * 0.25, half - s * 0.17, Math.max(1.5, s * 0.045));
        g.fill();
      }
    } else if (type === 'pit') {
      g.fillColor = COLORS.pitRim;
      g.roundRect(-half + inset, -half + inset, w, w, r);
      g.fill();
      g.fillColor = COLORS.pit;
      g.ellipse(0, -s * 0.04, w * 0.4, h * 0.34);
      g.fill();
      g.strokeColor = new Color(11, 20, 29, 255);
      g.lineWidth = Math.max(2, s * 0.07);
      g.ellipse(0, -s * 0.04, w * 0.38, h * 0.32);
      g.stroke();
      if (this.highQuality) {
        g.strokeColor = new Color(83, 111, 119, 80);
        g.lineWidth = 2;
        g.arc(0, -s * 0.02, w * 0.34, Math.PI * 1.08, Math.PI * 1.85, false);
        g.stroke();
      }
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
    const w = s * 0.62;
    const h = s * 0.78;

    g.fillColor = new Color(70, 220, 142, won ? 48 + pulse * 24 : 22 + pulse * 12);
    g.circle(0, s * 0.03, s * (0.48 + pulse * 0.035));
    g.fill();
    g.fillColor = COLORS.exitDark;
    g.roundRect(-w / 2, -h / 2 + s * 0.04, w, h, s * 0.16);
    g.fill();
    g.strokeColor = won ? new Color(183, 255, 199, 255) : COLORS.exit;
    g.lineWidth = Math.max(3, s * 0.075);
    g.roundRect(-w / 2, -h / 2 + s * 0.04, w, h, s * 0.16);
    g.stroke();

    // An upward doorway arrow reads as "goal/exit" without a texture.
    g.strokeColor = new Color(198, 255, 207, 245);
    g.lineWidth = Math.max(2.5, s * 0.065);
    g.lineCap = Graphics.LineCap.ROUND;
    g.lineJoin = Graphics.LineJoin.ROUND;
    g.moveTo(0, -s * 0.18);
    g.lineTo(0, s * 0.19);
    g.moveTo(-s * 0.14, s * 0.06);
    g.lineTo(0, s * 0.21);
    g.lineTo(s * 0.14, s * 0.06);
    g.stroke();
    g.lineCap = Graphics.LineCap.BUTT;
    g.lineJoin = Graphics.LineJoin.MITER;

    if (won && this.highQuality) {
      for (let i = 0; i < 3; i++) {
        const angle = time * 0.0015 + i * Math.PI * 2 / 3;
        const px = Math.cos(angle) * s * 0.43;
        const py = s * 0.1 + Math.sin(angle) * s * 0.35;
        g.fillColor = new Color(226, 255, 177, 210);
        g.circle(px, py, Math.max(1.5, s * 0.035));
        g.fill();
      }
    }
  }

  private drawPlayer(charge: number, boost = false): void {
    const g = this.playerBody;
    const s = this.cellSize;
    g.clear();
    // Node origin is exactly the feet. All dimensions below are visual only.
    const bodyW = s * 0.66;
    const bodyH = s * 0.7;
    const bottom = s * 0.055;
    const top = bottom + bodyH;
    const left = -bodyW / 2;
    const right = bodyW / 2;
    const r = s * 0.14;
    const notch = s * 0.17;

    g.fillColor = new Color(8, 17, 24, 120);
    g.ellipse(0, -s * 0.015, s * 0.3, s * 0.09);
    g.fill();
    g.fillColor = COLORS.playerFeet;
    g.ellipse(-s * 0.15, s * 0.045, s * 0.115, s * 0.065);
    g.ellipse(s * 0.15, s * 0.045, s * 0.115, s * 0.065);
    g.fill();

    const bodyColor = boost ? new Color(177, 235, 164, 255) : COLORS.player;
    g.fillColor = bodyColor;
    g.moveTo(left + r, bottom);
    g.lineTo(right - r, bottom);
    g.quadraticCurveTo(right, bottom, right, bottom + r);
    g.lineTo(right, top - notch * 1.45);
    g.quadraticCurveTo(right, top - notch * 0.65, right - notch * 0.68, top - notch * 0.72);
    g.lineTo(right - notch * 1.22, top - notch * 0.96);
    g.quadraticCurveTo(right - notch * 0.88, top - notch * 0.42, right - notch * 1.48, top);
    g.lineTo(left + r, top);
    g.quadraticCurveTo(left, top, left, top - r);
    g.lineTo(left, bottom + r);
    g.quadraticCurveTo(left, bottom, left + r, bottom);
    g.close();
    g.fill();
    g.strokeColor = COLORS.playerOutline;
    g.lineWidth = Math.max(2, s * 0.055);
    g.stroke();

    g.fillColor = boost ? new Color(229, 255, 202, 180) : COLORS.playerTop;
    g.roundRect(left + s * 0.1, top - s * 0.12, bodyW * 0.43, s * 0.055, s * 0.025);
    g.fill();

    // Two moss flecks sit beside the signature upper-right bite.
    g.fillColor = COLORS.moss;
    g.circle(right - notch * 1.75, top - s * 0.12, Math.max(1.5, s * 0.035));
    g.circle(right - notch * 2.15, top - s * 0.19, Math.max(1.2, s * 0.025));
    g.fill();

    const eyeY = bottom + bodyH * 0.59;
    const eyeDX = s * 0.12;
    const eyeR = s * 0.092;
    g.fillColor = new Color(255, 252, 235, 255);
    g.circle(-eyeDX, eyeY, eyeR);
    g.circle(eyeDX, eyeY, eyeR);
    g.fill();
    g.fillColor = new Color(39, 45, 43, 255);
    g.circle(-eyeDX + s * 0.018, eyeY - s * 0.008, eyeR * 0.52);
    g.circle(eyeDX + s * 0.018, eyeY - s * 0.008, eyeR * 0.52);
    g.fill();
    g.fillColor = new Color(255, 255, 255, 230);
    g.circle(-eyeDX + s * 0.002, eyeY + s * 0.018, eyeR * 0.17);
    g.circle(eyeDX + s * 0.002, eyeY + s * 0.018, eyeR * 0.17);
    g.fill();

    g.strokeColor = new Color(104, 72, 53, 220);
    g.lineWidth = Math.max(1.6, s * 0.035);
    g.arc(0, bottom + bodyH * 0.35, s * 0.1, 0.18, Math.PI - 0.18, false);
    g.stroke();

    this.chargeRing.clear();
    if (charge > 0.005) {
      this.chargeRing.strokeColor = charge >= 0.99 ? new Color(255, 239, 143, 255) : new Color(255, 185, 92, 230);
      this.chargeRing.lineWidth = Math.max(2, s * 0.07);
      this.chargeRing.arc(0, s * 0.36, s * 0.49, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * charge, false);
      this.chargeRing.stroke();
    }
  }

  render(state: WorldState, charge: number, dtMs: number, time: number): void {
    if (!this.level) return;
    for (const stone of state.stones) {
      const visual = this.stones.get(stone.id);
      if (!visual) continue;
      const target = this.cellCenter(stone.x, stone.y);
      if (stone.visualBounceMs > 0) {
        const t = 1 - stone.visualBounceMs / 180;
        target.y += Math.sin(Math.PI * Math.max(0, Math.min(1, t))) * this.cellSize * 0.35;
      }
      const previous = this.stonePositions.get(stone.id);
      if (!previous) {
        this.stonePositions.set(stone.id, target.clone());
        visual.node.setPosition(target);
      } else {
        // Horizontal committed pushes use the slower push glide so the stone
        // and player stay visually attached for the full 480ms push cadence.
        // Vertical settling and ice slides retain their own faster motion.
        const horizontalPush = Math.abs(target.x - previous.x) > 0.001;
        const stoneSpeed = stone.material === 'ice'
          ? this.iceGlideCellsPerSecond
          : horizontalPush
            ? this.pushGlideCellsPerSecond
            : this.glideCellsPerSecond;
        this.glideToward(previous, target, dtMs, stoneSpeed);
        visual.node.setPosition(previous);
      }
      const s = this.cellSize;
      const half = s * 0.38;
      const g = visual.body;
      g.clear();
      g.fillColor = new Color(7, 15, 22, 130);
      g.roundRect(-half, -half - s * 0.07, half * 2, half * 2, s * 0.12);
      g.fill();
      g.fillColor = materialColor(stone.material);
      g.roundRect(-half, -half, half * 2, half * 2, s * 0.12);
      g.fill();
      g.fillColor = materialTopColor(stone.material);
      g.roundRect(-half + s * 0.05, half - s * 0.17, half * 2 - s * 0.1, s * 0.1, s * 0.045);
      g.fill();
      g.strokeColor = new Color(28, 43, 48, 230);
      g.lineWidth = Math.max(2, s * 0.045);
      g.roundRect(-half, -half, half * 2, half * 2, s * 0.12);
      g.stroke();
      g.strokeColor = new Color(255, 255, 255, stone.material === 'ice' ? 120 : 55);
      g.lineWidth = 1.5;
      g.roundRect(-half + 3, -half + 3, half * 2 - 6, half * 2 - 6, s * 0.09);
      g.stroke();

      // Small eyes above the material badge give every stone a friendly face.
      g.fillColor = new Color(35, 47, 48, 220);
      g.circle(-s * 0.1, s * 0.09, Math.max(1.5, s * 0.027));
      g.circle(s * 0.1, s * 0.09, Math.max(1.5, s * 0.027));
      g.fill();
      visual.label.string = stone.material === 'ice' ? '冰' : stone.material === 'bounce' ? '弹' : '石';
      visual.label.fontSize = Math.max(11, Math.round(s * 0.23));
      visual.label.node.setPosition(0, -s * 0.15, 0);
      const squash = stone.bounceSquashMs > 0 ? 1 + Math.sin(time * 0.03) * 0.06 : 1;
      visual.node.setScale(1 / squash, squash, 1);
    }

    const player = state.player;
    if (state.pushes !== this.renderedPushes) {
      this.playerGlideCellsPerSecond = this.pushGlideCellsPerSecond;
    } else if (state.moves !== this.renderedMoves) {
      this.playerGlideCellsPerSecond = this.glideCellsPerSecond;
    }
    // Ground-space glide stays horizontal/uniform; the jump arc is added on
    // top directly because jumpHeight is already a smooth parabola in state.
    const groundTarget = this.cellFoot(player.x, player.y);
    if (!this.playerSnapped) {
      this.displayedPlayer.set(groundTarget);
      this.playerSnapped = true;
    } else {
      this.glideToward(this.displayedPlayer, groundTarget, dtMs, this.playerGlideCellsPerSecond);
    }
    this.playerNode.setPosition(
      this.displayedPlayer.x,
      this.displayedPlayer.y + player.jumpHeight * this.cellSize,
      0,
    );
    const chargeSquash = 1 - charge * 0.14;
    this.playerVisual.setScale(player.facing * (1 + charge * 0.06), chargeSquash, 1);
    this.drawPlayer(charge, player.jumpDurationMs === 720 && player.airborne);

    if (state.lastEventId !== this.lastEventId) {
      this.lastEventId = state.lastEventId;
      this.bumpMs = 120;
    }
    if (this.bumpMs > 0) this.bumpMs = Math.max(0, this.bumpMs - dtMs);
    this.renderedPushes = state.pushes;
    this.renderedMoves = state.moves;
    this.drawExit(this.level.exit!, state.won, time);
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
