import {
  _decorator,
  AssetManager,
  assetManager,
  Color,
  Component,
  EventKeyboard,
  Game,
  game,
  Input,
  input,
  JsonAsset,
  KeyCode,
  Label,
  Layers,
  Node,
  ResolutionPolicy,
  UITransform,
  view,
} from 'cc';
import { GameRules } from './core/GameRules';
import { normalizeLevelFile } from './core/LevelLoader';
import { validateManifest } from './core/LevelManifest';
import { FIXED_STEP_MS, InputState, LevelData, LevelManifest, WorldState } from './core/LevelTypes';
import { TouchControls } from './input/TouchControls';
import { applyPerformanceBudget, detectQuality, getSafeDesignRect, PlatformInfo } from './platform/PlatformConfig';
import { GridRenderer } from './render/GridRenderer';

const { ccclass } = _decorator;

function makeLabel(parent: Node, name: string, x: number, y: number, width: number, fontSize: number): Label {
  const node = new Node(name);
  node.layer = Layers.Enum.UI_2D;
  parent.addChild(node);
  node.setPosition(x, y, 0);
  const transform = node.addComponent(UITransform);
  transform.setContentSize(width, fontSize * 1.5);
  const label = node.addComponent(Label);
  label.fontSize = fontSize;
  label.lineHeight = Math.round(fontSize * 1.3);
  label.color = new Color(235, 241, 245, 255);
  label.horizontalAlign = Label.HorizontalAlign.CENTER;
  label.verticalAlign = Label.VerticalAlign.CENTER;
  label.overflow = Label.Overflow.SHRINK;
  return label;
}

@ccclass('GameMain')
export class GameMain extends Component {
  private rules = new GameRules();
  private controls!: TouchControls;
  private renderer!: GridRenderer;
  private titleLabel!: Label;
  private statusLabel!: Label;
  private hintLabel!: Label;
  private input: InputState = { left: false, right: false };
  private levels: LevelData[] = [];
  private levelIndex = 0;
  private manifest: LevelManifest | null = null;
  private accumulatorMs = 0;
  private previousTimeMs = 0;
  private platform!: PlatformInfo;
  private compactControls = false;
  private loading = true;
  private errorText = '';

  onLoad(): void {
    view.setDesignResolutionSize(960, 540, ResolutionPolicy.SHOW_ALL);
    const quality = detectQuality();
    this.compactControls = quality === 'low';
    applyPerformanceBudget(quality);
    this.platform = {
      isWeChat: false,
      isMobile: !!(globalThis as { wx?: unknown }).wx,
      quality,
      safeArea: getSafeDesignRect(),
    };

    this.renderer = new GridRenderer(this.node);
    this.renderer.setQuality(quality === 'high');

    this.titleLabel = makeLabel(this.node, 'hud-title', 0, 239, 430, 22);
    this.statusLabel = makeLabel(this.node, 'hud-status', 0, 211, 700, 16);
    this.hintLabel = makeLabel(this.node, 'hud-hint', 0, -198, 700, 15);
    this.hintLabel.color = new Color(181, 198, 211, 255);

    const controlsNode = new Node('controls');
    controlsNode.layer = Layers.Enum.UI_2D;
    this.node.addChild(controlsNode);
    this.controls = controlsNode.addComponent(TouchControls);
    this.controls.build(controlsNode, {
      setDirection: (direction, pressed) => {
        if (direction < 0) this.input.left = pressed;
        else this.input.right = pressed;
      },
      jump: () => this.rules.jump(),
      undo: () => this.undo(),
      restart: () => this.restart(),
      previousLevel: () => this.switchLevel(-1),
      nextLevel: () => this.switchLevel(1),
    }, this.compactControls);

    input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.on(Input.EventType.KEY_UP, this.onKeyUp, this);
    game.on(Game.EVENT_HIDE, this.onHide, this);
    view.setResizeCallback(this.onResize);
    this.layout();
    void this.loadLevels();
  }

  onDestroy(): void {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    input.off(Input.EventType.KEY_UP, this.onKeyUp, this);
    game.off(Game.EVENT_HIDE, this.onHide, this);
    view.setResizeCallback(null);
  }

  private onHide(): void {
    this.input.left = false;
    this.input.right = false;
    this.controls.clearInput();
    this.accumulatorMs = 0;
  }

  private onResize = (): void => {
    this.layout();
  };

  private layout(): void {
    const visible = view.getVisibleSize();
    this.platform.safeArea = getSafeDesignRect();
    this.renderer.layout(visible.width, visible.height, this.platform.safeArea);
    this.controls.layout(this.platform.safeArea, this.compactControls);
    const safe = this.platform.safeArea;
    const top = safe.y + safe.height;
    const bottom = safe.y;
    this.titleLabel.node.setPosition(0, top - 25, 0);
    this.statusLabel.node.setPosition(0, top - 51, 0);
    this.hintLabel.node.setPosition(0, Math.max(-198, bottom + 74), 0);
  }

  private async loadLevels(): Promise<void> {
    try {
      const bundle = await this.loadLevelBundle();
      const [manifestAsset, formalAsset] = await Promise.all([
        this.loadJson(bundle, 'manifest'),
        this.loadJson(bundle, 'formal'),
      ]);
      this.manifest = validateManifest(manifestAsset.json);
      this.levels = normalizeLevelFile(formalAsset.json, 'formal.json');
      this.loading = false;
      this.loadLevel(0);
    } catch (error) {
      this.loading = false;
      this.errorText = `关卡加载失败: ${(error as Error).message}`;
      this.titleLabel.string = '小石灵 v0.5';
      this.statusLabel.string = this.errorText;
      this.hintLabel.string = '请检查 level-data 微信分包是否已构建并正确加载。';
      console.error(this.errorText, error);
    }
  }

  private loadLevelBundle(): Promise<AssetManager.Bundle> {
    return new Promise((resolve, reject) => {
      assetManager.loadBundle('level-data', (error, bundle) => {
        if (error || !bundle) reject(error ?? new Error('level-data bundle missing'));
        else resolve(bundle);
      });
    });
  }

  private loadJson(bundle: AssetManager.Bundle, path: string): Promise<JsonAsset> {
    return new Promise((resolve, reject) => {
      bundle.load(path, JsonAsset, (error, asset) => {
        if (error || !asset) reject(error ?? new Error(`${path} missing`));
        else resolve(asset);
      });
    });
  }

  private loadLevel(index: number): void {
    if (this.levels.length === 0) {
      this.errorText = '正式关卡为空。';
      return;
    }
    this.levelIndex = (index + this.levels.length) % this.levels.length;
    const level = this.levels[this.levelIndex];
    this.controls.clearInput();
    this.input = { left: false, right: false };
    this.rules.load(level);
    this.renderer.load(level);
    this.accumulatorMs = 0;
    this.previousTimeMs = 0;
    this.updateHud(this.rules.snapshot());
  }

  private switchLevel(delta: number): void {
    if (this.loading || this.levels.length === 0) return;
    this.loadLevel(this.levelIndex + delta);
  }

  private undo(): void {
    if (this.loading) return;
    this.rules.undo();
    this.updateHud(this.rules.snapshot());
  }

  private restart(): void {
    if (this.loading) return;
    this.rules.restart();
    this.accumulatorMs = 0;
    this.updateHud(this.rules.snapshot());
  }

  update(dtSeconds: number): void {
    if (this.loading || this.levels.length === 0) return;
    const now = game.totalTime;
    if (this.previousTimeMs === 0) this.previousTimeMs = now;
    const frameMs = Math.min(100, Math.max(0, now - this.previousTimeMs));
    this.previousTimeMs = now;
    this.accumulatorMs += frameMs;
    let steps = 0;
    while (this.accumulatorMs >= FIXED_STEP_MS && steps < 6) {
      this.rules.advance(FIXED_STEP_MS, this.input);
      this.accumulatorMs -= FIXED_STEP_MS;
      steps++;
    }
    if (steps === 6) this.accumulatorMs = 0;
    const state = this.rules.snapshot();
    this.renderer.render(state, this.rules.chargeView().value, frameMs, now);
    this.updateHud(state);
    this.rules.drainEvents();
  }

  private updateHud(state: WorldState): void {
    if (this.errorText) {
      this.statusLabel.string = this.errorText;
      return;
    }
    const level = this.levels[this.levelIndex];
    if (!level) return;
    const source = level.source === 'mechanism-sample' ? '机制样例·非原关复刻' : level.source;
    this.titleLabel.string = `${level.name}  ${this.levelIndex + 1}/${this.levels.length}`;
    const progress = level.source === 'product-data'
      ? `par ${level.parOps ?? '-'}  走格 ${state.moves}  推 ${state.pushes}  顶 ${state.hits}`
      : `${source}  坑位 ${state.filledPits.length}/${this.rules.requiredPitCount}`;
    this.statusLabel.string = `${progress}  撤销 ${this.rules.undoDepth}  ${state.won ? '✔ 已完成，可点下一关' : ''}`;
    this.hintLabel.string = level.hints?.[0] ?? '←/→ 移动与按住推石 · 跳 · Z 撤销 · R 重来';
    this.hintLabel.color = state.won ? new Color(133, 238, 169, 255) : new Color(181, 198, 211, 255);
  }

  private onKeyDown(event: EventKeyboard): void {
    switch (event.keyCode) {
      case KeyCode.ARROW_LEFT:
      case KeyCode.KEY_A:
        this.controls.setKeyboardDirection(-1, true);
        break;
      case KeyCode.ARROW_RIGHT:
      case KeyCode.KEY_D:
        this.controls.setKeyboardDirection(1, true);
        break;
      case KeyCode.SPACE:
      case KeyCode.ARROW_UP:
      case KeyCode.KEY_W:
        this.rules.jump();
        break;
      case KeyCode.KEY_Z:
        this.undo();
        break;
      case KeyCode.KEY_R:
        this.restart();
        break;
      case KeyCode.KEY_N:
        this.switchLevel(1);
        break;
      default:
        break;
    }
  }

  private onKeyUp(event: EventKeyboard): void {
    switch (event.keyCode) {
      case KeyCode.ARROW_LEFT:
      case KeyCode.KEY_A:
        this.controls.setKeyboardDirection(-1, false);
        break;
      case KeyCode.ARROW_RIGHT:
      case KeyCode.KEY_D:
        this.controls.setKeyboardDirection(1, false);
        break;
      default:
        break;
    }
  }
}
