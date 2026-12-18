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
import { Direction, TouchChordState } from '../core/LevelTypes';
import {
  JUMP_TOUCH_HEIGHT_SCALE,
  JUMP_TOUCH_WIDTH_SCALE,
  THUMB_TOUCH_SCALE,
  calculateControlLayout,
} from '../ui/ViewportLayout';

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
  /** Scaled artwork child; the parent node keeps the unscaled touch rect. */
  art: Node;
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
  activePointers: Set<number>;
  action: () => void;
  cancelledPointerId: number | null;
}

const PALETTES: Record<ButtonVariant, Record<ButtonVisualState, VisualPalette>> = {
  direction: {
    normal: {
      fill: new Color(30, 58, 67, 224),
      border: new Color(190, 230, 222, 64),
      shadow: new Color(0, 0, 0, 70),
      text: new Color(234, 248, 243, 255),
    },
    pressed: {
      fill: new Color(52, 105, 112, 255),
      border: new Color(174, 255, 226, 255),
      shadow: new Color(0, 0, 0, 105),
      text: new Color(244, 255, 250, 255),
    },
    disabled: {
      fill: new Color(30, 58, 67, 110),
      border: new Color(190, 230, 222, 32),
      shadow: new Color(0, 0, 0, 45),
      text: new Color(160, 184, 178, 150),
    },
  },
  jump: {
    normal: {
      fill: new Color(131, 226, 192, 255),
      border: new Color(180, 245, 219, 255),
      shadow: new Color(0, 0, 0, 82),
      text: new Color(16, 37, 31, 255),
    },
    pressed: {
      fill: new Color(190, 255, 226, 255),
      border: new Color(255, 255, 255, 255),
      shadow: new Color(0, 0, 0, 112),
      text: new Color(7, 31, 24, 255),
    },
    disabled: {
      fill: new Color(91, 132, 121, 150),
      border: new Color(180, 245, 219, 70),
      shadow: new Color(0, 0, 0, 45),
      text: new Color(220, 240, 232, 150),
    },
  },
  utility: {
    normal: {
      fill: new Color(27, 51, 61, 209),
      border: new Color(174, 220, 218, 42),
      shadow: new Color(0, 0, 0, 64),
      text: new Color(220, 236, 232, 255),
    },
    pressed: {
      fill: new Color(37, 70, 80, 245),
      border: new Color(131, 226, 192, 170),
      shadow: new Color(0, 0, 0, 90),
      text: new Color(239, 255, 248, 255),
    },
    disabled: {
      fill: new Color(27, 51, 61, 110),
      border: new Color(174, 220, 218, 22),
      shadow: new Color(0, 0, 0, 35),
      text: new Color(150, 174, 169, 145),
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
  const yOffset = pressed ? -1 : 0;
  const shadowYOffset = pressed ? -2 : -5;
  g.clear();

  // Soft offset slab: no image asset, and no change to the logical hit node.
  // Compress the slab on press so the control visibly travels downward.
  g.fillColor = palette.shadow;
  shapePath(g, w, h, radius, shadowYOffset, circular);
  g.fill();

  g.fillColor = palette.fill;
  shapePath(g, w, h, radius, yOffset, circular);
  g.fill();

  if (pressed) {
    g.lineWidth = 7;
    g.strokeColor = new Color(palette.border.r, palette.border.g, palette.border.b, 72);
    if (circular) {
      g.circle(0, yOffset, Math.min(w, h) / 2 + 2);
    } else {
      shapePath(g, w + 2, h + 2, Math.max(4, radius + 1), yOffset, false);
    }
    g.stroke();
  }

  g.lineWidth = pressed ? 5 : 3;
  g.strokeColor = palette.border;
  if (circular) {
    g.circle(0, yOffset, Math.min(w, h) / 2 - 1.5);
  } else {
    shapePath(g, w - 3, h - 3, Math.max(4, radius - 1), yOffset, false);
  }
  g.stroke();

  if (state !== 'disabled' && visual.variant === 'jump') {
    g.strokeColor = new Color(255, 255, 255, pressed ? 72 : 26);
    g.lineWidth = pressed ? 2.2 : 1.6;
    g.moveTo(-w * 0.28, h * 0.25 + yOffset);
    g.quadraticCurveTo(0, h * 0.38 + yOffset, w * 0.28, h * 0.25 + yOffset);
    g.stroke();
  }

  visual.label.color = palette.text;
  visual.label.node.setPosition(0, yOffset + (visual.variant === 'utility' ? 1 : 0), 0);
  const scale = pressed
    ? (visual.variant === 'jump' ? 0.9 : visual.variant === 'direction' ? 0.88 : 0.97)
    : 1;
  // Scale only the artwork child. Scaling the hit node itself would shrink the
  // expanded touch rectangle while a finger is still tracked.
  visual.art.setScale(scale, scale, 1);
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
  private readonly chord = new TouchChordState();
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

    this.makeTapButton('button-undo', this.node, layout.undoX, topY, 104, 48, '撤销', 'utility', () => this.actions.undo());
    this.makeTapButton('button-restart', this.node, layout.restartX, topY, 104, 48, '重开', 'utility', () => this.actions.restart());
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
    // Direction controls expand 18% beyond their visible diameter. Jump keeps
    // the same vertical slop but gets a wider horizontal rectangle for chords;
    // compact top utility buttons keep 25% slop (48 -> 60px touch).
    const baseTouchScale = variant === 'utility' ? 1.25 : THUMB_TOUCH_SCALE;
    const touchScaleX = variant === 'jump' ? JUMP_TOUCH_WIDTH_SCALE : baseTouchScale;
    const touchScaleY = variant === 'jump' ? JUMP_TOUCH_HEIGHT_SCALE : baseTouchScale;
    const hitWidth = Math.max(44, width * touchScaleX);
    const hitHeight = Math.max(44, height * touchScaleY);
    const node = uiNode(name, parent, x, y, hitWidth, hitHeight);
    const art = uiNode(`${name}-art`, node, 0, 0, width, height);
    const graphics = art.addComponent(Graphics);
    const fontSize = variant === 'utility' ? 19 : Math.round(height * 0.4);
    const label = makeLabel(art, text, fontSize);
    const visual: ButtonVisual = {
      node,
      art,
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
    const button: TapButton = { visual, activePointers: new Set<number>(), action, cancelledPointerId: null };
    visual.node.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
      this.stop(event);
      if (visual.disabled) return;
      const pointerId = event.getID()!;
      if (button.activePointers.has(pointerId)) return;
      if (immediate && !this.chord.pressJumpPointer(pointerId)) return;
      button.activePointers.add(pointerId);
      button.cancelledPointerId = null;
      visual.state = 'pressed';
      visual.pointerInside = true;
      paintButton(visual);
      // Jump fires on every new START so a second thumb/finger can buffer a
      // jump even while another jump touch is still physically held. Utility
      // buttons fire on END to allow sliding off/cancel.
      if (immediate) {
        this.actions.jump();
      }
    }, this);
    visual.node.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
      this.stop(event);
      const pointerId = event.getID();
      if (pointerId === null || !button.activePointers.has(pointerId)) return;
      visual.pointerInside = this.isInside(visual, event);
      paintButton(visual);
    }, this);
    const finish = (event: EventTouch, cancelled: boolean): void => {
      this.stop(event);
      const id = event.getID();
      if (id === null) return;
      if (cancelled) {
        if (button.activePointers.has(id)) button.cancelledPointerId = id;
      } else if (id === button.cancelledPointerId) {
        button.cancelledPointerId = null;
        return;
      }
      if (!button.activePointers.has(id)) return;
      const inside = !cancelled && this.isInside(visual, event);
      button.activePointers.delete(id);
      this.chord.releasePointer(id);
      if (button.activePointers.size === 0) {
        visual.state = 'normal';
        visual.pointerInside = false;
      }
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

    visual.node.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
      this.stop(event);
      if (visual.disabled || button.pointerId !== null) return;
      const pointerId = event.getID()!;
      if (!this.chord.pressDirectionPointer(pointerId, direction)) return;
      button.pointerId = pointerId;
      visual.state = 'pressed';
      visual.pointerInside = true;
      paintButton(visual);
      this.emitDirection();
    }, this);
    visual.node.on(Node.EventType.TOUCH_MOVE, (event: EventTouch) => {
      this.stop(event);
      const pointerId = event.getID()!;
      if (pointerId !== button.pointerId) return;
      const inside = this.isInside(visual, event);
      if (inside !== visual.pointerInside) {
        visual.pointerInside = inside;
        this.chord.updateDirectionPointer(pointerId, inside);
        this.emitDirection();
      }
      paintButton(visual);
    }, this);
    const release = (event: EventTouch, cancelled: boolean): void => {
      this.stop(event);
      const pointerId = event.getID()!;
      if (button.pointerId === null || pointerId !== button.pointerId) return;
      button.pointerId = null;
      this.chord.releasePointer(pointerId);
      visual.state = 'normal';
      visual.pointerInside = false;
      paintButton(visual);
      this.emitDirection();
      // Cancelled and outside release both clear the hold; no sticky movement.
      void cancelled;
    };
    visual.node.on(Node.EventType.TOUCH_END, (event: EventTouch) => release(event, false), this);
    visual.node.on(Node.EventType.TOUCH_CANCEL, (event: EventTouch) => release(event, true), this);
    return button;
  }

  setKeyboardDirection(direction: Direction, pressed: boolean): void {
    this.chord.setKeyboardDirection(direction, pressed);
    this.emitDirection();
  }

  private emitDirection(): void {
    const snapshot = this.chord.directionSnapshot(this.inputLocked);
    this.actions.setDirection(-1, snapshot.left);
    this.actions.setDirection(1, snapshot.right);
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
      this.jump.activePointers.clear();
      this.jump.visual.state = 'normal';
      this.jump.visual.pointerInside = false;
      paintButton(this.jump.visual);
    }
    for (const tap of this.taps) {
      tap.activePointers.clear();
      tap.visual.state = 'normal';
      tap.visual.pointerInside = false;
      paintButton(tap.visual);
    }
    this.chord.clear();
  }

  clearInput(): void {
    this.clearPointers();
    this.actions?.setDirection(-1, false);
    this.actions?.setDirection(1, false);
  }
}
