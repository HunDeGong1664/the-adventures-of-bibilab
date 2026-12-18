import {
  _decorator,
  Color,
  Component,
  EventTouch,
  Graphics,
  Label,
  Layers,
  Node,
  UITransform,
} from 'cc';
import { Direction } from '../core/LevelTypes';
import { THUMB_TOUCH_SCALE, calculateControlLayout } from '../ui/ViewportLayout';

const { ccclass } = _decorator;

export interface SafeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ControlActions {
  setDirection(direction: Direction, pressed: boolean): void;
  jump(): void;
  undo(): void;
  restart(): void;
  previousLevel(): void;
  nextLevel(): void;
}

type ButtonVariant = 'direction' | 'jump' | 'utility';
type ButtonVisualState = 'normal' | 'pressed' | 'disabled';

interface VisualPalette {
  fill: Color;
  border: Color;
  shadow: Color;
  text: Color;
}

interface ButtonVisual {
  node: Node;
  transform: UITransform;
  graphics: Graphics;
  label: Label;
  width: number;
  height: number;
  variant: ButtonVariant;
  state: ButtonVisualState;
  pointerInside: boolean;
  disabled: boolean;
  name: string;
}

interface HoldButton {
  visual: ButtonVisual;
  pointerId: number | null;
  direction: Direction;
}

interface TapButton {
  visual: ButtonVisual;
  pointerId: number | null;
  action: () => void;
  cancelledPointerId: number | null;
}

const PALETTES: Record<ButtonVariant, Record<ButtonVisualState, VisualPalette>> = {
  direction: {
    normal: {
      fill: new Color(42, 62, 86, 246),
      border: new Color(113, 147, 172, 220),
      shadow: new Color(7, 15, 26, 150),
      text: new Color(239, 232, 205, 255),
    },
    pressed: {
      fill: new Color(25, 43, 63, 255),
      border: new Color(244, 205, 116, 255),
      shadow: new Color(5, 11, 20, 180),
      text: new Color(255, 226, 151, 255),
    },
    disabled: {
      fill: new Color(45, 53, 64, 190),
      border: new Color(76, 87, 99, 160),
      shadow: new Color(7, 12, 19, 100),
      text: new Color(128, 139, 148, 210),
    },
  },
  jump: {
    normal: {
      fill: new Color(43, 133, 105, 248),
      border: new Color(126, 226, 174, 230),
      shadow: new Color(7, 28, 27, 160),
      text: new Color(239, 255, 235, 255),
    },
    pressed: {
      fill: new Color(25, 94, 78, 255),
      border: new Color(196, 255, 197, 255),
      shadow: new Color(4, 20, 19, 190),
      text: new Color(255, 241, 166, 255),
    },
    disabled: {
      fill: new Color(43, 76, 70, 200),
      border: new Color(78, 111, 102, 170),
      shadow: new Color(6, 15, 17, 120),
      text: new Color(139, 165, 155, 220),
    },
  },
  utility: {
    normal: {
      fill: new Color(37, 53, 73, 242),
      border: new Color(91, 119, 143, 210),
      shadow: new Color(6, 13, 23, 140),
      text: new Color(220, 231, 237, 255),
    },
    pressed: {
      fill: new Color(22, 37, 54, 255),
      border: new Color(239, 197, 105, 255),
      shadow: new Color(4, 10, 18, 180),
      text: new Color(255, 226, 151, 255),
    },
    disabled: {
      fill: new Color(39, 47, 58, 180),
      border: new Color(69, 80, 92, 140),
      shadow: new Color(5, 10, 16, 90),
      text: new Color(127, 139, 148, 190),
    },
  },
};

function uiNode(name: string, parent: Node, x: number, y: number, width: number, height: number): Node {
  const node = new Node(name);
  node.layer = Layers.Enum.UI_2D;
  parent.addChild(node);
  node.setPosition(x, y, 0);
  const transform = node.addComponent(UITransform);
  transform.setContentSize(width, height);
  return node;
}

function shapePath(
  g: Graphics,
  width: number,
  height: number,
  radius: number,
  yOffset = 0,
  circular = false,
): void {
  if (circular) {
    // Direction/jump controls are true circles regardless of press offset.
    g.circle(0, yOffset, Math.min(width, height) / 2);
    return;
  }
  g.roundRect(-width / 2, -height / 2 + yOffset, width, height, radius);
}

function paintButton(visual: ButtonVisual): void {
  const state = visual.disabled
    ? 'disabled'
    : visual.state === 'pressed' && !visual.pointerInside ? 'normal' : visual.state;
  const palette = PALETTES[visual.variant][state];
  const g = visual.graphics;
  const w = visual.width;
  const h = visual.height;
  const circular = visual.variant !== 'utility';
  const radius = Math.min(22, h / 2);
  const pressed = state === 'pressed' && visual.pointerInside;
  const yOffset = pressed ? -2 : 0;
  g.clear();

  // Soft offset slab: no image asset, and no change to the logical hit node.
  g.fillColor = palette.shadow;
  shapePath(g, w, h, radius, -5, circular);
  g.fill();

  g.fillColor = palette.fill;
  shapePath(g, w, h, radius, yOffset, circular);
  g.fill();

  g.lineWidth = state === 'pressed' ? 4 : 3;
  g.strokeColor = palette.border;
  if (circular) {
    g.circle(0, yOffset, Math.min(w, h) / 2 - 1.5);
  } else {
    shapePath(g, w - 3, h - 3, Math.max(4, radius - 1), yOffset, false);
  }
  g.stroke();

  if (state !== 'disabled') {
    g.strokeColor = new Color(255, 255, 255, pressed ? 38 : 28);
    g.lineWidth = 2;
    g.moveTo(-w * 0.3, h * 0.24 + yOffset);
    g.quadraticCurveTo(0, h * 0.42 + yOffset, w * 0.3, h * 0.24 + yOffset);
    g.stroke();
  }

  visual.label.color = palette.text;
  visual.label.node.setPosition(0, yOffset + (visual.variant === 'utility' ? 1 : 0), 0);
  const scale = state === 'pressed' && visual.pointerInside ? 0.94 : 1;
  visual.node.setScale(scale, scale, 1);
}

function makeLabel(parent: Node, text: string, fontSize: number): Label {
  const node = uiNode('button-label', parent, 0, 0, 1, 1);
  const label = node.addComponent(Label);
  label.string = text;
  label.fontSize = fontSize;
  label.lineHeight = Math.round(fontSize * 1.15);
  label.horizontalAlign = Label.HorizontalAlign.CENTER;
  label.verticalAlign = Label.VerticalAlign.CENTER;
  label.overflow = Label.Overflow.NONE;
  label.enableWrapText = false;
  return label;
}

@ccclass('TouchControls')
export class TouchControls extends Component {
  private actions!: ControlActions;
  private left!: HoldButton;
  private right!: HoldButton;
  private jump!: TapButton;
  private taps: TapButton[] = [];
  private directionKeys = { left: false, right: false };
  private keyboard = { left: false, right: false };
  private inputLocked = false;
  private compact = false;
  private safe: SafeRect = { x: -600, y: -360, width: 1200, height: 720 };

  build(parent: Node, actions: ControlActions, compact: boolean): void {
    this.actions = actions;
    this.compact = compact;
    this.rebuild();
  }

  layout(safe: SafeRect, compact: boolean): void {
    const changed = compact !== this.compact
      || safe.x !== this.safe.x || safe.y !== this.safe.y
      || safe.width !== this.safe.width || safe.height !== this.safe.height;
    this.safe = safe;
    this.compact = compact;
    if (changed && this.actions) this.rebuild();
  }

  /** Lock movement/jump during the win transition and on the final card. */
  setInputLocked(locked: boolean): void {
    const changed = this.inputLocked !== locked;
    this.inputLocked = locked;
    if (changed && locked) this.clearPointers();
    if (this.left) this.setDisabled(this.left.visual, locked);
    if (this.right) this.setDisabled(this.right.visual, locked);
    if (this.jump) this.setDisabled(this.jump.visual, locked);
    this.emitDirection();
  }

  /** Utility taps are locked only while the 0.5s transition is running. */
  setUtilityLocked(locked: boolean): void {
    for (const tap of this.taps) this.setDisabled(tap.visual, locked);
  }

  setNextEnabled(enabled: boolean): void {
    const next = this.taps.find((tap) => tap.visual.name === 'button-next');
    if (next) this.setDisabled(next.visual, !enabled);
  }

  private setDisabled(visual: ButtonVisual, disabled: boolean): void {
    if (visual.disabled === disabled) return;
    visual.disabled = disabled;
    if (disabled) {
      visual.state = 'normal';
      visual.pointerInside = false;
    }
    paintButton(visual);
  }

  private rebuild(): void {
    if (!this.actions) return;
    this.clearPointers();
    this.node.removeAllChildren();
    this.taps = [];
    const layout = calculateControlLayout(this.safe, this.compact);
    const { size, jumpSize, leftX, rightX, jumpX, bottomY: y, topY } = layout;

    this.left = this.makeHoldButton('touch-left', this.node, leftX, y, size, '←', -1);
    this.right = this.makeHoldButton('touch-right', this.node, rightX, y, size, '→', 1);
    this.jump = this.makeTapButton(
      'touch-jump', this.node, jumpX, y, jumpSize, jumpSize, '跳', 'jump',
      () => this.actions.jump(), true,
    );

    this.makeTapButton('button-undo', this.node, layout.undoX, topY, 104, 48, '撤销 Z', 'utility', () => this.actions.undo());
    this.makeTapButton('button-restart', this.node, layout.restartX, topY, 104, 48, '重来 R', 'utility', () => this.actions.restart());
    this.makeTapButton('button-prev', this.node, layout.previousX, topY, 88, 48, '上一关', 'utility', () => this.actions.previousLevel());
    this.makeTapButton('button-next', this.node, layout.nextX, topY, 88, 48, '下一关', 'utility', () => this.actions.nextLevel());
    this.setInputLocked(this.inputLocked);
    this.setUtilityLocked(this.inputLocked);
    this.setNextEnabled(true);
  }

  private makeVisual(
    name: string,
    parent: Node,
    x: number,
    y: number,
    width: number,
    height: number,
    text: string,
    variant: ButtonVariant,
  ): ButtonVisual {
    // Round thumb controls (direction/jump) expand 18% beyond their visible
    // diameter; compact top utility buttons keep 25% slop (48 -> 60px touch).
    const touchScale = variant === 'utility' ? 1.25 : THUMB_TOUCH_SCALE;
    const hitWidth = Math.max(44, width * touchScale);
    const hitHeight = Math.max(44, height * touchScale);
    const node = uiNode(name, parent, x, y, hitWidth, hitHeight);
    const graphics = node.addComponent(Graphics);
    const fontSize = variant === 'utility' ? 19 : Math.round(height * 0.4);
    const label = makeLabel(node, text, fontSize);
    const visual: ButtonVisual = {
      node,
      transform: node.getComponent(UITransform)!,
      graphics,
      label,
      width,
      height,
      variant,
      state: 'normal',
      pointerInside: false,
      disabled: false,
      name,
    };
    paintButton(visual);
    return visual;
  }

  private isInside(visual: ButtonVisual, event: EventTouch): boolean {
    // hitTest expects the touch's screen/window location and performs the
    // Canvas/camera conversion internally. The UITransform is already expanded
    // 25% beyond the visible artwork, including the slide-cancel region.
    return visual.transform.hitTest(event.getLocation(), event.windowId);
  }

  private stop(event: EventTouch): void {
    event.propagationStopped = true;
  }

  private makeTapButton(
    name: string,
    parent: Node,
    x: number,
    y: number,
    width: number,
    height: number,
    text: string,
    variant: ButtonVariant,
    action: () => void,
    immediate = false,
  ): TapButton {
    const visual = this.makeVisual(name, parent, x, y, width, height, text, variant);
    const button: TapButton = { visual, pointerId: null, action, cancelledPointerId: null };
    visual.node.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
      this.stop(event);
      if (visual.disabled || button.pointerId !== null) return;
      button.pointerId = event.getID();
      button.cancelledPointerId = null;
      visual.state = 'pressed';
      visual.pointerInside = true;
      paintButton(visual);
      // Jump fires on START so a simultaneous direction hold never waits for
      // TOUCH_END. Utility buttons fire on END to allow sliding off/cancel.
      if (immediate) {
        this.actions.jump();
      }
    }, this);
    visual.node.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
      this.stop(event);
      if (event.getID() !== button.pointerId) return;
      visual.pointerInside = this.isInside(visual, event);
      paintButton(visual);
    }, this);
    const finish = (event: EventTouch, cancelled: boolean): void => {
      this.stop(event);
      const id = event.getID();
      if (cancelled) {
        if (id === button.pointerId) button.cancelledPointerId = id;
      } else if (id === button.cancelledPointerId) {
        button.cancelledPointerId = null;
        return;
      }
      if (button.pointerId === null || id !== button.pointerId) return;
      const inside = !cancelled && this.isInside(visual, event);
      button.pointerId = null;
      visual.state = 'normal';
      visual.pointerInside = false;
      paintButton(visual);
      if (inside && !visual.disabled && !cancelled && !immediate) button.action();
      if (cancelled) button.cancelledPointerId = id;
    };
    visual.node.on(Node.EventType.TOUCH_END, (event: EventTouch) => finish(event, false), this);
    visual.node.on(Node.EventType.TOUCH_CANCEL, (event: EventTouch) => finish(event, true), this);
    this.taps.push(button);
    return button;
  }

  private makeHoldButton(
    name: string,
    parent: Node,
    x: number,
    y: number,
    size: number,
    text: string,
    direction: Direction,
  ): HoldButton {
    const visual = this.makeVisual(name, parent, x, y, size, size, text, 'direction');
    const button: HoldButton = { visual, pointerId: null, direction };
    const key = direction < 0 ? 'left' : 'right';

    visual.node.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
      this.stop(event);
      if (visual.disabled || button.pointerId !== null) return;
      button.pointerId = event.getID();
      visual.state = 'pressed';
      visual.pointerInside = true;
      paintButton(visual);
      this.directionKeys[key] = true;
      this.emitDirection();
    }, this);
    visual.node.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
      this.stop(event);
      if (event.getID() !== button.pointerId) return;
      const inside = this.isInside(visual, event);
      if (inside !== visual.pointerInside) {
        visual.pointerInside = inside;
        this.directionKeys[key] = inside;
        this.emitDirection();
      }
      paintButton(visual);
    }, this);
    const release = (event: EventTouch, cancelled: boolean): void => {
      this.stop(event);
      if (button.pointerId === null || event.getID() !== button.pointerId) return;
      button.pointerId = null;
      visual.state = 'normal';
      visual.pointerInside = false;
      paintButton(visual);
      this.directionKeys[key] = false;
      this.emitDirection();
      // Cancelled and outside release both clear the hold; no sticky movement.
      void cancelled;
    };
    visual.node.on(Node.EventType.TOUCH_END, (event: EventTouch) => release(event, false), this);
    visual.node.on(Node.EventType.TOUCH_CANCEL, (event: EventTouch) => release(event, true), this);
    return button;
  }

  setKeyboardDirection(direction: Direction, pressed: boolean): void {
    this.keyboard[direction < 0 ? 'left' : 'right'] = pressed;
    this.emitDirection();
  }

  private emitDirection(): void {
    const left = !this.inputLocked && (this.directionKeys.left || this.keyboard.left);
    const right = !this.inputLocked && (this.directionKeys.right || this.keyboard.right);
    this.actions.setDirection(-1, left);
    this.actions.setDirection(1, right);
  }

  private clearPointers(): void {
    for (const button of [this.left, this.right]) {
      if (!button) continue;
      button.pointerId = null;
      button.visual.state = 'normal';
      button.visual.pointerInside = false;
      paintButton(button.visual);
    }
    if (this.jump) {
      this.jump.pointerId = null;
      this.jump.visual.state = 'normal';
      this.jump.visual.pointerInside = false;
      paintButton(this.jump.visual);
    }
    for (const tap of this.taps) {
      tap.pointerId = null;
      tap.visual.state = 'normal';
      tap.visual.pointerInside = false;
      paintButton(tap.visual);
    }
    this.directionKeys.left = false;
    this.directionKeys.right = false;
    this.keyboard.left = false;
    this.keyboard.right = false;
  }

  clearInput(): void {
    this.clearPointers();
    this.actions?.setDirection(-1, false);
    this.actions?.setDirection(1, false);
  }
}
