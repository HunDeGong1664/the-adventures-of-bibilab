export const LEVEL_WIN_TRANSITION_MS = 500;

export type LevelFlowPhase = 'playing' | 'transition' | 'loading' | 'completed';

export interface LevelFlowView {
  phase: LevelFlowPhase;
  /** 0..1 progress of the win transition; 1 on the final completion card. */
  progress: number;
  inputLocked: boolean;
  hasNext: boolean;
  title: string;
  detail: string;
}

/**
 * Engine-independent win/next-level sequencing. GameMain owns actual level
 * loading; this class guarantees that the transition fires the same callback
 * as manual next, exactly once, and never wraps the final level.
 */
export class LevelFlow {
  private levelIndex = 0;
  private levelCount = 0;
  private phase: LevelFlowPhase = 'playing';
  private elapsedMs = 0;

  enterLevel(index: number, count: number): void {
    this.levelIndex = index;
    this.levelCount = count;
    this.phase = 'playing';
    this.elapsedMs = 0;
  }

  /** Return to ordinary input after undo/restart leaves the won state. */
  cancelCompletion(): void {
    if (this.phase === 'completed' || this.phase === 'transition') {
      this.phase = 'playing';
      this.elapsedMs = 0;
    }
  }

  get canManualNext(): boolean {
    return this.hasNext && this.phase === 'playing';
  }

  get canManualPrevious(): boolean {
    return this.levelIndex > 0 && (this.phase === 'playing' || this.phase === 'completed');
  }

  private get hasNext(): boolean {
    return this.levelCount > 0 && this.levelIndex < this.levelCount - 1;
  }

  requestManualNext(nextLevel: () => void, won = false): boolean {
    if (won && this.phase === 'playing') {
      // A win always plays the short transition; tapping early must not skip
      // it or create a second automatic load later.
      this.update(0, true, nextLevel);
      return false;
    }
    if (!this.canManualNext) return false;
    this.phase = 'loading';
    nextLevel();
    return true;
  }

  update(dtMs: number, won: boolean, nextLevel: () => void): LevelFlowView {
    const dt = Math.max(0, Number.isFinite(dtMs) ? dtMs : 0);
    const hasNext = this.hasNext;

    if (this.phase === 'playing' && won) {
      this.phase = 'transition';
      this.elapsedMs = 0;
    }

    if (this.phase === 'transition') {
      this.elapsedMs = Math.min(LEVEL_WIN_TRANSITION_MS, this.elapsedMs + dt);
      if (this.elapsedMs >= LEVEL_WIN_TRANSITION_MS) {
        if (hasNext) {
          // Mark loading before invoking the callback so a late frame cannot
          // call nextLevel twice if loading ever becomes asynchronous.
          this.phase = 'loading';
          nextLevel();
        } else {
          this.phase = 'completed';
        }
      }
    }

    return this.view();
  }

  view(): LevelFlowView {
    const hasNext = this.hasNext;
    const progress = this.phase === 'completed'
      ? 1
      : Math.min(1, this.elapsedMs / LEVEL_WIN_TRANSITION_MS);
    const inputLocked = this.phase === 'transition'
      || this.phase === 'loading'
      || this.phase === 'completed';
    let title = '';
    let detail = '';
    if (this.phase === 'transition') {
      title = hasNext ? '完成！正在进入下一关' : '全部关卡完成！';
      detail = hasNext ? '小石灵继续向洞窟深处前进…' : '感谢游玩，小石灵终于找到了出口。';
    } else if (this.phase === 'completed') {
      title = `全部 ${this.levelCount} 关完成！`;
      detail = '可返回上一关、撤销或重来；下一关不会循环。';
    }
    return { phase: this.phase, progress, inputLocked, hasNext, title, detail };
  }
}
