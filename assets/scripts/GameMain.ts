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
  TextAsset,
  UITransform,
  view,
} from 'cc';
import { GameRules } from './core/GameRules';
import { LevelValidationError, parseLevelFileJson } from './core/LevelLoader';
import { validateManifest } from './core/LevelManifest';
import { FIXED_STEP_MS, InputState, LevelData, LevelManifest, WorldState } from './core/LevelTypes';
import { TouchControls } from './input/TouchControls';
import { applyPerformanceBudget, detectQuality, getSafeDesignRect, PlatformInfo } from './platform/PlatformConfig';
import { GridRenderer } from './render/GridRenderer';
import { DESIGN_HEIGHT, DESIGN_WIDTH, calculateHudLayout, clampSafeRect } from './ui/ViewportLayout';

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
  private portraitBlocked = false;

  onLoad(): void {
    console.log('[Bibilab] onLoad: startup scene and GameMain component are active');
    view.setDesignResolutionSize(DESIGN_WIDTH, DESIGN_HEIGHT, ResolutionPolicy.SHOW_ALL);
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

    this.titleLabel = makeLabel(this.node, 'hud-title', 0, 335, 520, 24);
    this.statusLabel = makeLabel(this.node, 'hud-status', 0, 309, 820, 18);
    this.hintLabel = makeLabel(this.node, 'hud-hint', 0, -286, 900, 16);
    this.hintLabel.color = new Color(181, 198, 211, 255);
    this.statusLabel.string = '正在加载关卡数据…';
    this.hintLabel.string = '小石灵 v0.5';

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
    this.logViewportDiagnostics();
    this.layout();
  }

  start(): void {
    console.log('[Bibilab] start: visible loading UI ready; loading level-data bundle');
    this.statusLabel.string = '正在加载关卡数据…';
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
    this.logViewportDiagnostics();
    this.layout();
  };

  private readSystemOrientation(): string {
    try {
      const wx = (globalThis as unknown as {
        wx?: { getSystemInfoSync?: () => { deviceOrientation?: string } };
      }).wx;
      return String(wx?.getSystemInfoSync?.().deviceOrientation ?? '').toLowerCase();
    } catch {
      return '';
    }
  }

  private logViewportDiagnostics(): void {
    const visible = view.getVisibleSize();
    const design = view.getDesignResolutionSize();
    const wx = (globalThis as unknown as {
      wx?: {
        getSystemInfoSync?: () => Record<string, unknown>;
        getFileSystemManager?: () => { readFileSync?: (path: string, encoding: string) => string | ArrayBuffer };
        env?: { USER_DATA_PATH?: string };
      };
    }).wx;
    let system: Record<string, unknown> = {};
    try {
      const info = wx?.getSystemInfoSync?.();
      if (info) {
        system = {
          windowWidth: info.windowWidth,
          windowHeight: info.windowHeight,
          screenWidth: info.screenWidth,
          screenHeight: info.screenHeight,
          deviceOrientation: info.deviceOrientation,
          platform: info.platform,
        };
      }
    } catch (error) {
      console.warn('[Bibilab] getSystemInfoSync failed', error);
    }
    let gameJsonOrientation = 'unavailable';
    try {
      const fs = wx?.getFileSystemManager?.();
      if (fs?.readFileSync) {
        const text = fs.readFileSync('game.json', 'utf8');
        const parsed = JSON.parse(String(text)) as Record<string, unknown>;
        gameJsonOrientation = String(parsed.deviceOrientation ?? parsed.orientation ?? 'missing');
      }
    } catch (error) {
      gameJsonOrientation = `read-failed: ${error instanceof Error ? error.message : String(error)}`;
    }
    console.log('[Bibilab] viewport diagnostic', JSON.stringify({
      system,
      gameJsonOrientation,
      visibleSize: { width: visible.width, height: visible.height },
      designResolution: { width: design.width, height: design.height },
      safeArea: this.platform?.safeArea,
    }));
  }

  private layout(): void {
    const visible = view.getVisibleSize();
    this.platform.safeArea = clampSafeRect(visible.width, visible.height, getSafeDesignRect());
    const systemOrientation = this.readSystemOrientation();
    const portrait = systemOrientation.includes('portrait')
      || visible.height > visible.width * 1.05;
    this.portraitBlocked = portrait;
    this.renderer.root.active = !portrait;
    this.controls.node.active = !portrait;
    this.renderer.layout(visible.width, visible.height, this.platform.safeArea);
    this.controls.layout(this.platform.safeArea, this.compactControls);
    if (portrait) {
      this.titleLabel.string = '请横屏游玩';
      this.statusLabel.string = '当前仍是竖屏：请在微信开发者工具模拟器顶部切换为横屏，或旋转手机并关闭方向锁定。';
      this.hintLabel.string = '若不会自动旋转，请删除旧 build/wechatgame 后用 Creator 3.8.8 重新构建，并确认 game.json 的 deviceOrientation=landscape。';
      this.statusLabel.getComponent(UITransform)?.setContentSize(900, 120);
      this.hintLabel.getComponent(UITransform)?.setContentSize(840, 100);
      this.statusLabel.color = new Color(255, 211, 128, 255);
    } else {
      this.statusLabel.getComponent(UITransform)?.setContentSize(820, 27);
      this.hintLabel.getComponent(UITransform)?.setContentSize(900, 24);
      this.statusLabel.color = new Color(235, 241, 245, 255);
    }
    const hud = calculateHudLayout(this.platform.safeArea);
    this.titleLabel.node.setPosition(hud.centerX, hud.titleY, 0);
    if (this.errorText || this.portraitBlocked) {
      this.statusLabel.node.setPosition(hud.centerX, 40, 0);
      this.hintLabel.node.setPosition(hud.centerX, -80, 0);
    } else {
      this.statusLabel.node.setPosition(hud.centerX, hud.statusY, 0);
      this.hintLabel.node.setPosition(hud.centerX, hud.hintY, 0);
    }
  }

  private async loadLevels(): Promise<void> {
    try {
      const bundle = await this.loadLevelBundle();
      console.log('[Bibilab] bundle loaded: level-data');
      const manifestAsset = await this.loadJson(bundle, 'manifest');
      const formalText = await this.loadText(bundle, 'formal');
      console.log(`[Bibilab] formal text loaded: ${formalText.text.length} UTF-16 code units`);
      this.manifest = validateManifest(manifestAsset.json);
      this.levels = parseLevelFileJson(formalText.text, 'formal.txt');
      this.loading = false;
      this.loadLevel(0);
      console.log(`[Bibilab] level loaded: ${this.levels.length} levels; showing ${this.levels[0]?.id}`);
    } catch (error) {
      this.showStartupError(error);
    }
  }

  private showStartupError(error: unknown): void {
    this.loading = false;
    const detail = error instanceof Error ? error.message : String(error);
    const isValidation = error instanceof LevelValidationError || /^\[level:/.test(detail);
    this.errorText = isValidation ? `关卡数据错误: ${detail}` : `关卡加载失败: ${detail}`;
    this.titleLabel.string = '小石灵 v0.5 — 启动诊断';
    this.statusLabel.string = this.errorText;
    this.statusLabel.node.setPosition(0, 40, 0);
    this.statusLabel.getComponent(UITransform)?.setContentSize(860, 150);
    this.hintLabel.string = isValidation
      ? '请保留此屏并反馈关卡 ID、行号、实际长度和字符预览；不要改关卡布局或 par。'
      : '请检查 level-data 分包、formal.txt/manifest 是否构建成功，以及 Console 红色报错。';
    this.hintLabel.node.setPosition(0, -80, 0);
    this.hintLabel.getComponent(UITransform)?.setContentSize(820, 90);
    this.hintLabel.color = new Color(255, 196, 120, 255);
    console.error('[Bibilab] startup failed:', this.errorText, error);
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

  private loadText(bundle: AssetManager.Bundle, path: string): Promise<TextAsset> {
    return new Promise((resolve, reject) => {
      bundle.load(path, TextAsset, (error, asset) => {
        if (error || !asset) reject(error ?? new Error(`${path}.txt missing`));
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
    if (this.portraitBlocked) return;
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
