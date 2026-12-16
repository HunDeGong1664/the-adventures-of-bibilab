import {
  Color,
  Graphics,
  Label,
  Layers,
  Node,
  UITransform,
  Vec3,
} from 'cc';
import { Cell, LevelData, StoneMaterial, WorldState } from '../core/LevelTypes';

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
  background: new Color(18, 25, 38, 255),
  emptyA: new Color(28, 39, 56, 255),
  emptyB: new Color(31, 43, 61, 255),
  ground: new Color(71, 88, 105, 255),
  groundTop: new Color(111, 133, 143, 255),
  wall: new Color(43, 53, 70, 255),
  pit: new Color(8, 12, 20, 255),
  exit: new Color(245, 190, 89, 255),
  normal: new Color(157, 137, 111, 255),
  ice: new Color(105, 205, 231, 255),
  bounce: new Color(111, 211, 139, 255),
  player: new Color(244, 205, 102, 255),
  playerFeet: new Color(222, 151, 70, 255),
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

export class GridRenderer {
  readonly root: Node;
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
  private boardOriginX = 0;
  private boardOriginY = 0;
  private level!: LevelData;
  private highQuality = true;
  private displayedPlayer = new Vec3();
  private stonePositions = new Map<string, Vec3>();
  private lastEventId = 0;
  private bumpMs = 0;

  constructor(parent: Node) {
    this.root = makeNode('grid-root', parent);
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

  layout(visibleWidth: number, visibleHeight: number, safe: { x: number; y: number; width: number; height: number }): void {
    // Top HUD and bottom touch area are reserved in design pixels. The board
    // is centered in the remaining safe rectangle and always fully visible.
    const topReserve = 88;
    const bottomReserve = 82;
    const availableWidth = Math.min(safe.width, visibleWidth - 24) - 24;
    const availableHeight = Math.min(safe.height, visibleHeight - 16) - topReserve - bottomReserve;
    this.cellSize = Math.max(16, Math.floor(Math.min(availableWidth / 20, availableHeight / 12)));
    const boardWidth = this.cellSize * 20;
    const boardHeight = this.cellSize * 12;
    const boardBottom = safe.y + bottomReserve;
    const boardTop = boardBottom + availableHeight;
    const centerY = (boardBottom + boardTop) / 2 - 270;
    this.boardOriginX = -boardWidth / 2;
    this.boardOriginY = centerY - boardHeight / 2;
    this.root.setPosition(this.boardOriginX, this.boardOriginY, 0);
    this.root.getComponent(UITransform)!.setContentSize(boardWidth, boardHeight);
    this.rebuildTiles();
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
        if (type === 'empty') continue;
        const node = makeNode(`tile-${x}-${y}`, this.tileLayer);
        const graphics = node.addComponent(Graphics);
        const position = this.cellCenter(x, y);
        node.setPosition(position);
        this.drawTile(graphics, type);
        this.cells.push({ x, y, node, graphics });
      }
    }
    this.exitNode.setSiblingIndex(this.tileLayer.children.length - 1);
  }

  load(level: LevelData): void {
    this.level = level;
    this.lastEventId = 0;
    this.stonePositions.clear();
    this.stones.clear();
    this.stoneLayer.removeAllChildren();
    for (const spawn of level.stones) {
      const node = makeNode(`stone-${spawn.id}`, this.stoneLayer);
      const body = node.addComponent(Graphics);
      const label = makeNode('material-label', node);
      const text = label.addComponent(Label);
      text.fontSize = 15;
      text.lineHeight = 18;
      text.color = new Color(18, 28, 38, 230);
      const visual: StoneVisual = { id: spawn.id, node, body, label: text };
      this.stones.set(spawn.id, visual);
    }
    this.rebuildTiles();
  }

  private drawTile(g: Graphics, type: string): void {
    const s = this.cellSize;
    const half = s / 2;
    g.clear();
    if (type === 'ground') {
      g.fillColor = COLORS.ground;
      g.rect(-half, -half, s, s);
      g.fill();
      g.fillColor = COLORS.groundTop;
      g.rect(-half, half - Math.max(3, s * 0.12), s, Math.max(3, s * 0.12));
      g.fill();
      if (this.highQuality) {
        g.strokeColor = new Color(24, 34, 48, 90);
        g.lineWidth = 1;
        g.rect(-half + 0.5, -half + 0.5, s - 1, s - 1);
        g.stroke();
      }
    } else if (type === 'wall') {
      g.fillColor = COLORS.wall;
      g.rect(-half, -half, s, s);
      g.fill();
      g.strokeColor = new Color(91, 105, 122, 90);
      g.lineWidth = 2;
      g.rect(-half + 2, -half + 2, s - 4, s - 4);
      g.stroke();
    } else if (type === 'pit') {
      g.fillColor = COLORS.pit;
      g.rect(-half, -half, s, s);
      g.fill();
      g.strokeColor = new Color(18, 23, 31, 255);
      g.lineWidth = 4;
      g.rect(-half + 2, -half + 2, s - 4, s - 4);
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
    const pulse = 0.82 + Math.sin(time * 0.004) * 0.08;
    g.strokeColor = won ? new Color(133, 238, 169, 255) : COLORS.exit;
    g.lineWidth = Math.max(3, s * 0.09);
    const w = s * 0.58 * pulse;
    const h = s * 0.76 * pulse;
    g.roundRect(-w / 2, -s * 0.36, w, h, s * 0.12);
    g.stroke();
    g.fillColor = new Color(245, 190, 89, 38);
    g.roundRect(-w / 2, -s * 0.36, w, h, s * 0.12);
    g.fill();
  }

  private drawPlayer(charge: number, boost = false): void {
    const g = this.playerBody;
    const s = this.cellSize;
    g.clear();
    // The node origin is exactly the feet. No collider/anchor is scaled.
    const bodyW = s * 0.56;
    const bodyH = s * 0.66;
    g.fillColor = COLORS.playerFeet;
    g.ellipse(0, s * 0.06, s * 0.28, s * 0.1);
    g.fill();
    g.fillColor = boost ? new Color(137, 238, 174, 255) : COLORS.player;
    g.roundRect(-bodyW / 2, s * 0.08, bodyW, bodyH, s * 0.17);
    g.fill();
    if (this.highQuality) {
      g.fillColor = new Color(38, 48, 57, 255);
      g.circle(-s * 0.11, s * 0.46, Math.max(1.6, s * 0.045));
      g.circle(s * 0.11, s * 0.46, Math.max(1.6, s * 0.045));
      g.fill();
      g.strokeColor = new Color(112, 76, 45, 180);
      g.lineWidth = 2;
      g.arc(0, s * 0.32, s * 0.11, 0.15, Math.PI - 0.15, false);
      g.stroke();
    }

    this.chargeRing.clear();
    if (charge > 0.005) {
      this.chargeRing.strokeColor = charge >= 0.99 ? new Color(255, 239, 143, 255) : new Color(255, 185, 92, 230);
      this.chargeRing.lineWidth = Math.max(2, s * 0.07);
      this.chargeRing.arc(0, s * 0.34, s * 0.48, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * charge, false);
      this.chargeRing.stroke();
    }
  }

  render(state: WorldState, charge: number, dtMs: number, time: number): void {
    if (!this.level) return;
    const alpha = Math.min(1, dtMs / (1000 / 60));
    for (const stone of state.stones) {
      const visual = this.stones.get(stone.id);
      if (!visual) continue;
      const target = this.cellCenter(stone.x, stone.y);
      if (stone.visualBounceMs > 0) {
        const t = 1 - stone.visualBounceMs / 180;
        target.y += Math.sin(Math.PI * Math.max(0, Math.min(1, t))) * this.cellSize * 0.35;
      }
      let previous = this.stonePositions.get(stone.id);
      if (!previous) {
        previous = target.clone();
        this.stonePositions.set(stone.id, previous.clone());
        visual.node.setPosition(target);
      } else {
        previous.lerp(target, Math.min(1, alpha * 0.35));
        visual.node.setPosition(previous);
      }
      const s = this.cellSize;
      const half = s * 0.39;
      visual.body.clear();
      visual.body.fillColor = materialColor(stone.material);
      visual.body.roundRect(-half, -half, half * 2, half * 2, s * 0.12);
      visual.body.fill();
      visual.body.strokeColor = new Color(255, 255, 255, stone.material === 'ice' ? 130 : 55);
      visual.body.lineWidth = 2;
      visual.body.roundRect(-half + 2, -half + 2, half * 2 - 4, half * 2 - 4, s * 0.1);
      visual.body.stroke();
      visual.label.string = stone.material === 'ice' ? '冰' : stone.material === 'bounce' ? '弹' : '石';
      visual.label.fontSize = Math.max(12, Math.round(s * 0.3));
      const squash = stone.bounceSquashMs > 0 ? 1 + Math.sin(time * 0.03) * 0.06 : 1;
      visual.node.setScale(1 / squash, squash, 1);
    }

    const player = state.player;
    const target = this.cellFoot(player.x, player.y);
    target.y += player.jumpHeight * this.cellSize;
    if (this.displayedPlayer.lengthSqr() === 0) this.displayedPlayer.set(target);
    else this.displayedPlayer.lerp(target, Math.min(1, alpha * 0.5));
    this.playerNode.setPosition(this.displayedPlayer);
    const chargeSquash = 1 - charge * 0.18;
    this.playerVisual.setScale(player.facing * (1 + charge * 0.08), chargeSquash, 1);
    this.drawPlayer(charge, player.jumpDurationMs === 720 && player.airborne);

    if (state.lastEventId !== this.lastEventId) {
      this.lastEventId = state.lastEventId;
      this.bumpMs = 120;
    }
    if (this.bumpMs > 0) this.bumpMs = Math.max(0, this.bumpMs - dtMs);
    this.drawExit(this.level.exit!, state.won, time);
  }

  private cellCenter(x: number, y: number): Vec3 {
    return new Vec3((x + 0.5) * this.cellSize, (y + 0.5) * this.cellSize, 0);
  }

  private cellFoot(x: number, y: number): Vec3 {
    // Logical (x,y) is the cell occupied by the character; its feet rest on
    // the cell's bottom edge, where the supporting tile/stone begins.
    return new Vec3((x + 0.5) * this.cellSize, y * this.cellSize, 0);
  }

  worldToCell(worldX: number, worldY: number): Cell | null {
    const x = Math.floor((worldX - this.boardOriginX) / this.cellSize);
    const y = Math.floor((worldY - this.boardOriginY) / this.cellSize);
    return x >= 0 && x < 20 && y >= 0 && y < 12 ? { x, y } : null;
  }
}
