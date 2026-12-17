import { game, screen, sys, view } from 'cc';

export type QualityTier = 'high' | 'low';

export interface PlatformInfo {
  isWeChat: boolean;
  isMobile: boolean;
  quality: QualityTier;
  safeArea: { x: number; y: number; width: number; height: number };
}

/** No window/document/localStorage references: safe for WeChat mini games. */
export function detectQuality(): QualityTier {
  try {
    const info = (globalThis as unknown as {
      wx?: { getSystemInfoSync?: () => { benchmarkLevel?: number; deviceMemory?: number } };
    }).wx;
    if (info?.getSystemInfoSync) {
      const system = info.getSystemInfoSync();
      if ((system.benchmarkLevel ?? 100) < 12 || (system.deviceMemory ?? 4) <= 2) return 'low';
    }
  } catch {
    // Editor/Web preview falls back to screen-memory heuristics below.
  }
  if (sys.isMobile && screen.windowSize.width * screen.windowSize.height <= 1280 * 720) return 'low';
  return 'high';
}

export function applyPerformanceBudget(quality: QualityTier): void {
  // The fixed simulation remains 60Hz internally; rendering at 30fps on low-end
  // devices halves presentation/GPU work without changing push timings.
  game.frameRate = quality === 'low' ? 30 : 60;
}

export function getSafeDesignRect(): PlatformInfo['safeArea'] {
  const visible = view.getVisibleSize();
  const full = { x: -visible.width / 2, y: -visible.height / 2, width: visible.width, height: visible.height };
  try {
    const safe = sys.getSafeAreaRect(true);
    if (safe && safe.width > 1 && safe.height > 1
      && Number.isFinite(safe.x) && Number.isFinite(safe.y)) {
      // sys returns design-space bottom-left origin. Canvas children use
      // center origin, so translate once here; do not subtract 480/270 again
      // in the renderer or controls.
      return {
        x: safe.x - visible.width / 2,
        y: safe.y - visible.height / 2,
        width: safe.width,
        height: safe.height,
      };
    }
  } catch {
    // Not all platforms implement safe area; full visible rect is valid.
  }
  return full;
}

export function isWeChatMiniGame(): boolean {
  return sys.platform === sys.Platform.WECHAT_GAME;
}
