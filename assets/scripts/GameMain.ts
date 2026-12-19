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
  Graphics,
  Node,
  ResolutionPolicy,
  TextAsset,
  UITransform,
  view,
} from 'cc';
import { GameRules } from './core/GameRules';
import { LevelFlow, LevelFlowView } from './core/LevelFlow';
import { LevelValidationError, parseLevelFileJson } from './core/LevelLoader';
import { validateManifest } from './core/LevelManifest';
import { DirectionInputBuffer, FEEL, FIXED_STEP_MS, LevelData, LevelManifest, WEB_DEMO_RULES_PROFILE, WorldState } from './core/LevelTypes';
import { TouchControls } from './input/TouchControls';
import { applyPerformanceBudget, detectQuality, getSafeDesignRect, PlatformInfo } from './platform/PlatformConfig';
import { GridRenderer } from './render/GridRenderer';
import { DESIGN_HEIGHT, DESIGN_WIDTH, calculateHudLayout, clampSafeRect } from './ui/ViewportLayout';

const { ccclass } = _decorator;

/**
 * Manual build fingerprint for play-test packages. Round 11 starts from the
 * pushed snapshot 0daef75; the '+' means this build also contains the current
 * round-11 working-tree changes before the next snapshot/commit is generated.
 */
const BUILD_COMMIT = '0daef75692325d11755e9b5a663f01a1223fe5bb';
const BUILD_LABEL = 'r11 · 0daef75+';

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
  // Live game uses the web-demo feel: 267ms walking, a 150ms grounded push
  // wind-up, 801ms heavy push cadence and strict Sokoban stone blocking. The
  // deterministic par/solution audit tools still use the product profile.
  private rules = new GameRules(WEB_DEMO_RULES_PROFILE);
  private controls!: TouchControls;
  private renderer!: GridRenderer;
  private hudChrome!: Graphics;
  private titleLabel!: Label;
  private statusLabel!: Label;
  private hintLabel!: Label;
  private buildLabel!: Label;
  private flowTitleLabel!: Label;
  private flowDetailLabel!: Label;
  private flowPanel!: Node;
  private input = new DirectionInputBuffer();
  private flow = new LevelFlow();
  private flowView: LevelFlowView | null = null;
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
  private flowGraphics!: Graphics;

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
    this.renderer.setGlideSpeed(WEB_DEMO_RULES_PROFILE.glideCellsPerSecond);
    this.renderer.setPushGlideSpeed(WEB_DEMO_RULES_PROFILE.pushGlideCellsPerSecond);

    const hudChromeNode = new Node('hud-chrome');
    hudChromeNode.layer = Layers.Enum.UI_2D;
    this.node.addChild(hudChromeNode);
    hudChromeNode.addComponent(UITransform).setContentSize(DESIGN_WIDTH, DESIGN_HEIGHT);
    this.hudChrome = hudChromeNode.addComponent(Graphics);

    this.titleLabel = makeLabel(this.node, 'hud-title', 0, 335, 520, 24);
    this.titleLabel.color = new Color(237, 247, 242, 255);
    this.statusLabel = makeLabel(this.node, 'hud-status', 0, 309, 780, 18);
    this.statusLabel.color = new Color(195, 215, 212, 255);
    this.hintLabel = makeLabel(this.node, 'hud-hint', 0, -286, 780, 16);
    this.hintLabel.color = new Color(195, 215, 212, 255);
    this.buildLabel = makeLabel(this.node, 'hud-build', 470, 348, 228, 11);
    this.buildLabel.color = new Color(154, 181, 178, 190);
    this.buildLabel.string = BUILD_LABEL;
    this.statusLabel.string = '正在加载关卡数据…';
    this.hintLabel.string = '小石灵 v0.5';
    console.log('[Bibilab] build/rules fingerprint', JSON.stringify({
      buildCommit: BUILD_COMMIT,
      buildLabel: BUILD_LABEL,
      profileId: WEB_DEMO_RULES_PROFILE.id,
      stepIntervalMs: WEB_DEMO_RULES_PROFILE.stepIntervalMs,
      pushActivateMs: WEB_DEMO_RULES_PROFILE.pushActivateMs,
      pushRepeatMs: WEB_DEMO_RULES_PROFILE.pushRepeatMs,
      pushGlideCellsPerSecond: WEB_DEMO_RULES_PROFILE.pushGlideCellsPerSecond,
      jumpBufferMs: FEEL.jumpBufferMs,
      coyoteTimeMs: FEEL.coyoteTimeMs,
      jumpDurationMs: FEEL.jumpDurationMs,
      normalJumpHeightCells: FEEL.normalJumpHeightCells,
    }));
    this.createLevelFlowOverlay();

    const controlsNode = new Node('controls');
    controlsNode.layer = Layers.Enum.UI_2D;
    this.node.addChild(controlsNode);
    this.controls = controlsNode.addComponent(TouchControls);
    this.controls.build(controlsNode, {
      setDirection: (direction, pressed) => this.input.setDirection(direction, pressed),
      jump: () => {
        if (!this.flowView?.inputLocked) this.rules.jump();
      },
      undo: () => this.undo(),
      restart: () => this.restart(),
      previousLevel: () => this.switchLevel(-1),
      nextLevel: () => this.requestManualNext(),
    }, this.effectiveCompactControls());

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
    this.input.clear();
    this.controls.clearInput();
    this.accumulatorMs = 0;
  }

  private onResize = (): void => {
    this.logViewportDiagnostics();
    this.layout();
  };

  private effectiveCompactControls(): boolean {
    return this.compactControls || this.platform.safeArea.height < 500;
  }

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
    this.controls.layout(this.platform.safeArea, this.effectiveCompactControls());
    const safe = this.platform.safeArea;
    const hud = calculateHudLayout(safe);
    const compactHud = safe.height < 500;
    const statusWidth = Math.max(340, Math.min(780, safe.width - 380));
    const hintWidth = compactHud
      ? Math.max(360, Math.min(760, safe.width - 220))
      : Math.max(420, Math.min(860, safe.width - 420));
    if (portrait) {
      this.titleLabel.string = '请横屏游玩';
      this.statusLabel.string = '当前仍是竖屏：请在微信开发者工具模拟器顶部切换为横屏，或旋转手机并关闭方向锁定。';
      this.hintLabel.string = '若不会自动旋转，请删除旧 build/wechatgame 后用 Creator 3.8.8 重新构建，并确认 game.json 的 deviceOrientation=landscape。';
      this.statusLabel.getComponent(UITransform)?.setContentSize(900, 120);
      this.hintLabel.getComponent(UITransform)?.setContentSize(840, 100);
      this.statusLabel.color = new Color(255, 211, 128, 255);
    } else {
      this.statusLabel.getComponent(UITransform)?.setContentSize(statusWidth, 27);
      this.hintLabel.getComponent(UITransform)?.setContentSize(hintWidth, 24);
      this.statusLabel.color = new Color(195, 215, 212, 255);
      this.hintLabel.color = new Color(195, 215, 212, 255);
    }
    this.titleLabel.node.setPosition(hud.centerX, hud.titleY, 0);
    this.buildLabel.node.setPosition(
      safe.x + 118,
      safe.y + safe.height - 84,
      0,
    );
    this.hudChrome.node.active = !portrait && !this.errorText;
    if (this.errorText || this.portraitBlocked) {
      this.statusLabel.node.setPosition(hud.centerX, 40, 0);
      this.hintLabel.node.setPosition(hud.centerX, -80, 0);
      this.hudChrome.clear();
    } else {
      this.statusLabel.node.setPosition(hud.centerX, hud.statusY, 0);
      this.hintLabel.node.setPosition(hud.centerX + (compactHud ? 0 : 14), hud.hintY, 0);
      this.paintHudChrome(hud.centerX, hud.statusY, hud.hintY, statusWidth, hintWidth, compactHud);
    }
  }

  /** Translucent web-demo-like instrument and mission strips, drawn without assets. */
  private paintHudChrome(
    centerX: number,
    statusY: number,
    hintY: number,
    statusWidth: number,
    hintWidth: number,
    compactHud: boolean,
  ): void {
    const g = this.hudChrome;
    g.clear();

    const statusPillWidth = statusWidth + 28;
    g.fillColor = new Color(9, 24, 30, 128);
    g.roundRect(centerX - statusPillWidth / 2, statusY - 16, statusPillWidth, 32, 12);
    g.fill();
    g.strokeColor = new Color(174, 220, 218, 30);
    g.lineWidth = 1;
    g.roundRect(centerX - statusPillWidth / 2 + 0.5, statusY - 15.5, statusPillWidth - 1, 31, 11.5);
    g.stroke();

    if (compactHud) return;
    const barWidth = hintWidth + 48;
    const barLeft = centerX - barWidth / 2;
    g.fillColor = new Color(10, 25, 31, 194);
    g.roundRect(barLeft, hintY - 17, barWidth, 34, 12);
    g.fill();
    g.strokeColor = new Color(174, 220, 218, 24);
    g.roundRect(barLeft + 0.5, hintY - 16.5, barWidth - 1, 33, 11.5);
    g.stroke();

    const dotX = barLeft + 20;
    g.fillColor = new Color(131, 226, 192, 38);
    g.circle(dotX, hintY, 9);
    g.fill();
    g.fillColor = new Color(131, 226, 192, 255);
    g.circle(dotX, hintY, 4);
    g.fill();
  }

  private createLevelFlowOverlay(): void {
    this.flowPanel = new Node('level-flow-overlay');
    this.flowPanel.layer = Layers.Enum.UI_2D;
    this.node.addChild(this.flowPanel);
    this.flowPanel.setPosition(0, 18, 0);
    this.flowPanel.addComponent(UITransform).setContentSize(480, 190);
    this.flowGraphics = this.flowPanel.addComponent(Graphics);
    this.flowTitleLabel = makeLabel(this.flowPanel, 'flow-title', 0, 34, 430, 28);
    this.flowTitleLabel.color = new Color(239, 246, 235, 255);
    this.flowDetailLabel = makeLabel(this.flowPanel, 'flow-detail', 0, -16, 420, 17);
    this.flowDetailLabel.color = new Color(177, 205, 194, 255);
    this.flowPanel.active = false;
  }

  private updateFlowOverlay(view: LevelFlowView): void {
    const visible = view.phase === 'transition' || view.phase === 'completed';
    this.flowPanel.active = visible && !this.portraitBlocked;
    if (!visible) return;
    this.flowTitleLabel.string = view.title;
    this.flowDetailLabel.string = view.detail;
    const g = this.flowGraphics;
    g.clear();
    g.fillColor = new Color(5, 13, 22, 150);
    g.roundRect(-250, -108, 500, 216, 28);
    g.fill();
    g.fillColor = new Color(24, 46, 58, 248);
    g.roundRect(-240, -98, 480, 196, 24);
    g.fill();
    g.strokeColor = new Color(111, 224, 161, 235);
    g.lineWidth = 4;
    g.roundRect(-238, -96, 476, 192, 22);
    g.stroke();
    g.fillColor = new Color(9, 24, 31, 255);
    g.roundRect(-170, -65, 340, 8, 4);
    g.fill();
    g.fillColor = new Color(111, 224, 161, 255);
    g.roundRect(-170, -65, Math.max(12, 340 * view.progress), 8, 4);
    g.fill();
    this.flowPanel.setSiblingIndex(this.node.children.length - 1);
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
    this.hudChrome.node.active = false;
    this.hudChrome.clear();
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
    this.levelIndex = Math.max(0, Math.min(this.levels.length - 1, index));
    const level = this.levels[this.levelIndex];
    this.controls.clearInput();
    this.input.clear();
    this.rules.load(level);
    this.renderer.load(level);
    this.flow.enterLevel(this.levelIndex, this.levels.length);
    this.flowView = this.flow.view();
    this.controls.setInputLocked(false);
    this.controls.setUtilityLocked(false);
    this.controls.setNextEnabled(this.levelIndex < this.levels.length - 1);
    this.updateFlowOverlay(this.flowView);
    this.accumulatorMs = 0;
    this.previousTimeMs = 0;
    this.updateHud(this.rules.snapshot());
  }

  private requestManualNext(): void {
    if (this.loading) return;
    this.flow.requestManualNext(
      () => this.loadLevel(this.levelIndex + 1),
      this.rules.snapshot().won,
    );
  }

  private switchLevel(delta: number): void {
    if (this.loading || this.levels.length === 0) return;
    const target = this.levelIndex + delta;
    if (target < 0 || target >= this.levels.length) return;
    if (delta > 0 && !this.flow.canManualNext) return;
    if (delta < 0 && !this.flow.canManualPrevious && this.flowView?.phase !== 'transition') return;
    this.loadLevel(target);
  }

  private undo(): void {
    if (this.loading || this.flowView?.phase === 'transition') return;
    this.rules.undo();
    this.renderer.snapToState(this.rules.snapshot());
    this.input.clear();
    this.controls.clearInput();
    this.flow.cancelCompletion();
    this.syncFlowAfterManualRecovery();
    this.updateHud(this.rules.snapshot());
  }

  private restart(): void {
    if (this.loading || this.flowView?.phase === 'transition') return;
    this.rules.restart();
    this.renderer.snapToState(this.rules.snapshot());
    this.input.clear();
    this.controls.clearInput();
    this.flow.cancelCompletion();
    this.accumulatorMs = 0;
    this.syncFlowAfterManualRecovery();
    this.updateHud(this.rules.snapshot());
  }

  private syncFlowAfterManualRecovery(): void {
    this.flowView = this.flow.view();
    this.controls.setInputLocked(this.flowView.inputLocked);
    this.controls.setUtilityLocked(false);
    this.controls.setNextEnabled(this.flow.canManualNext);
    this.updateFlowOverlay(this.flowView);
  }

  update(dtSeconds: number): void {
    if (this.loading || this.levels.length === 0) return;
    const now = game.totalTime;
    if (this.previousTimeMs === 0) this.previousTimeMs = now;
    const frameMs = Math.min(100, Math.max(0, now - this.previousTimeMs));
    this.previousTimeMs = now;
    this.accumulatorMs += frameMs;
    let state = this.rules.snapshot();
    if (!state.won && this.flowView?.phase === 'playing') {
      let steps = 0;
      while (this.accumulatorMs >= FIXED_STEP_MS && steps < 6) {
        const stepInput = this.input.forFixedStep();
        state = this.rules.advance(FIXED_STEP_MS, stepInput);
        this.accumulatorMs -= FIXED_STEP_MS;
        steps++;
        if (state.won) {
          this.accumulatorMs = 0;
          break;
        }
      }
      if (steps === 6) this.accumulatorMs = 0;
    } else {
      this.accumulatorMs = 0;
    }

    this.flowView = this.flow.update(frameMs, state.won, () => {
      console.log(`[Bibilab] level transition complete: ${this.levelIndex + 1} → ${this.levelIndex + 2}`);
      this.loadLevel(this.levelIndex + 1);
    });
    // The transition callback can load the next level inside flow.update. The
    // pre-update `state` still contains the completed/old level, so never feed
    // it to the renderer after loadLevel: that interpolates from the old exit
    // to the new spawn and creates the visible “ghost” return flight.
    state = this.rules.snapshot();
    this.controls.setInputLocked(this.flowView.inputLocked || this.flowView.phase === 'completed');
    this.controls.setUtilityLocked(this.flowView.phase === 'transition' || this.flowView.phase === 'loading');
    this.controls.setNextEnabled(this.flow.canManualNext);
    this.updateFlowOverlay(this.flowView);
    this.renderer.render(state, this.rules.chargeView().value, frameMs, now);
    this.updateHud(state);
    const events = this.rules.drainEvents();
    for (const event of events) {
      if (event.type === 'push') {
        console.log('[Bibilab] push committed', {
          stoneId: event.stoneId,
          contactHeldMs: Math.round(event.contactHeldMs ?? state.pushStrainMs),
          walkGlideArmMs: Math.round(event.contactArmDelayMs ?? 0),
          activateMs: WEB_DEMO_RULES_PROFILE.pushActivateMs,
          pushRepeatMs: WEB_DEMO_RULES_PROFILE.pushRepeatMs,
        });
      }
    }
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
    const wonText = state.won
      ? this.levelIndex === this.levels.length - 1 ? '✔ 全部关卡完成' : '✔ 已完成，即将进入下一关'
      : '';
    this.statusLabel.string = `${progress}  撤销 ${this.rules.undoDepth}  ${wonText}`;
    this.hintLabel.string = level.hints?.[0] ?? '←/→ 移动与按住推石 · 跳 · Z 撤销 · R 重来';
    this.hintLabel.color = state.won ? new Color(131, 226, 192, 255) : new Color(195, 215, 212, 255);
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
        if (!this.flowView?.inputLocked && this.flowView?.phase !== 'completed') this.rules.jump();
        break;
      case KeyCode.KEY_Z:
        this.undo();
        break;
      case KeyCode.KEY_R:
        this.restart();
        break;
      case KeyCode.KEY_N:
        this.requestManualNext();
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
