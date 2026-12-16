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

interface HoldButton {
  node: Node;
  pointerId: number | null;
  direction: Direction;
}

function uiNode(name: string, parent: Node, x: number, y: number, width: number, height: number): Node {
  const node = new Node(name);
  node.layer = Layers.Enum.UI_2D;
  parent.addChild(node);
  node.setPosition(x, y, 0);
  const transform = node.addComponent(UITransform);
  transform.setContentSize(width, height);
  return node;
}

function paintRoundRect(graphics: Graphics, width: number, height: number, color: Color, border?: Color): void {
  graphics.clear();
  graphics.fillColor = color;
  graphics.roundRect(-width / 2, -height / 2, width, height, Math.min(18, height * 0.22));
  graphics.fill();
  if (border) {
    graphics.strokeColor = border;
    graphics.lineWidth = 3;
    graphics.roundRect(-width / 2 + 2, -height / 2 + 2, width - 4, height - 4, Math.min(16, height * 0.2));
    graphics.stroke();
  }
}

function makeLabel(node: Node, text: string, fontSize: number, color = new Color(245, 247, 250, 255)): Label {
  const label = node.addComponent(Label);
  label.string = text;
  label.fontSize = fontSize;
  label.lineHeight = Math.round(fontSize * 1.15);
  label.color = color;
  label.horizontalAlign = Label.HorizontalAlign.CENTER;
  label.verticalAlign = Label.VerticalAlign.CENTER;
  return label;
}

@ccclass('TouchControls')
export class TouchControls extends Component {
  private actions!: ControlActions;
  private left!: HoldButton;
  private right!: HoldButton;
  private directionKeys = { left: false, right: false };
  private keyboard = { left: false, right: false };
  private compact = false;
  private safe: SafeRect = { x: -480, y: -270, width: 960, height: 540 };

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

  private rebuild(): void {
    if (!this.actions) return;
    this.node.removeAllChildren();
    const leftEdge = this.safe.x - 480 + 12;
    const rightEdge = this.safe.x - 480 + this.safe.width - 12;
    const bottomEdge = this.safe.y + 270;
    const topEdge = this.safe.y + 270 + this.safe.height;
    const size = this.compact ? 64 : 72;
    const leftX = leftEdge + size / 2;
    const rightX = leftX + size + 12;
    const jumpX = rightEdge - size * 0.59;
    const y = bottomEdge + 16 + size / 2;
    const topY = topEdge - 27 - 12;

    this.left = this.makeHoldButton('touch-left', this.node, leftX, y, size, '←', -1);
    this.right = this.makeHoldButton('touch-right', this.node, rightX, y, size, '→', 1);

    const jump = this.makeButton('touch-jump', this.node, jumpX, y, size * 1.18, size, '跳', new Color(50, 132, 111, 235));
    jump.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
      event.propagationStopped = true;
      this.actions.jump();
    }, this);

    this.makeButton('button-undo', this.node, leftEdge + 46, topY, 92, 38, '撤销 Z', new Color(46, 57, 78, 230))
      .on(Node.EventType.TOUCH_END, this.guardTap(() => this.actions.undo()), this);
    this.makeButton('button-restart', this.node, leftEdge + 148, topY, 92, 38, '重来 R', new Color(46, 57, 78, 230))
      .on(Node.EventType.TOUCH_END, this.guardTap(() => this.actions.restart()), this);
    this.makeButton('button-prev', this.node, rightEdge - 114, topY, 76, 38, '上一关', new Color(46, 57, 78, 230))
      .on(Node.EventType.TOUCH_END, this.guardTap(() => this.actions.previousLevel()), this);
    this.makeButton('button-next', this.node, rightEdge - 26, topY, 76, 38, '下一关', new Color(46, 57, 78, 230))
      .on(Node.EventType.TOUCH_END, this.guardTap(() => this.actions.nextLevel()), this);
  }

  private guardTap(action: () => void): (event: EventTouch) => void {
    return (event: EventTouch) => {
      event.propagationStopped = true;
      action();
    };
  }

  private makeButton(
    name: string,
    parent: Node,
    x: number,
    y: number,
    width: number,
    height: number,
    text: string,
    color: Color,
  ): Node {
    const node = uiNode(name, parent, x, y, width, height);
    const graphics = node.addComponent(Graphics);
    paintRoundRect(graphics, width, height, color, new Color(255, 255, 255, 45));
    makeLabel(node, text, height > 60 ? 30 : 20);
    return node;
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
    const node = this.makeButton(name, parent, x, y, size, size, text, new Color(43, 57, 81, 225));
    const button: HoldButton = { node, pointerId: null, direction };
    node.on(Node.EventType.TOUCH_START, (event: EventTouch) => {
      event.propagationStopped = true;
      if (button.pointerId !== null) return;
      button.pointerId = event.getID();
      this.directionKeys[direction < 0 ? 'left' : 'right'] = true;
      this.emitDirection();
      node.setScale(0.94, 0.94, 1);
    }, this);
    const release = (event: EventTouch) => {
      event.propagationStopped = true;
      if (button.pointerId !== null && event.getID() !== button.pointerId) return;
      button.pointerId = null;
      this.directionKeys[direction < 0 ? 'left' : 'right'] = false;
      this.emitDirection();
      node.setScale(1, 1, 1);
    };
    node.on(Node.EventType.TOUCH_END, release, this);
    node.on(Node.EventType.TOUCH_CANCEL, release, this);
    return button;
  }

  setKeyboardDirection(direction: Direction, pressed: boolean): void {
    this.keyboard[direction < 0 ? 'left' : 'right'] = pressed;
    this.emitDirection();
  }

  private emitDirection(): void {
    const left = this.directionKeys.left || this.keyboard.left;
    const right = this.directionKeys.right || this.keyboard.right;
    this.actions.setDirection(-1, left);
    this.actions.setDirection(1, right);
  }

  clearInput(): void {
    if (this.left) {
      this.left.pointerId = null;
      this.left.node.setScale(1, 1, 1);
    }
    if (this.right) {
      this.right.pointerId = null;
      this.right.node.setScale(1, 1, 1);
    }
    this.directionKeys.left = false;
    this.directionKeys.right = false;
    this.keyboard.left = false;
    this.keyboard.right = false;
    this.actions?.setDirection(-1, false);
    this.actions?.setDirection(1, false);
  }
}
