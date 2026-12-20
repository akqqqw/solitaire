import { iap } from './iap';

/**
 * Тонкая обёртка над Yandex Games SDK.
 * Вне платформы все методы безопасно работают как офлайн-заглушки,
 * поэтому игра остаётся полностью функциональной без интернета.
 */

interface YandexCallbacks {
  onOpen?: () => void;
  onClose?: (wasShown?: boolean) => void;
  onError?: (error: unknown) => void;
  onRewarded?: () => void;
}

interface YandexPlayer {
  getData(keys?: string[]): Promise<Record<string, unknown>>;
  setData(data: Record<string, unknown>, flush?: boolean): Promise<void>;
}

interface YandexSDK {
  features?: { LoadingAPI?: { ready?: () => void } };
  adv?: {
    showFullscreenAdv?: (options?: { callbacks?: YandexCallbacks }) => void;
    showRewardedVideo?: (options?: { callbacks?: YandexCallbacks }) => void;
  };
  getPlayer?: (options?: unknown) => Promise<YandexPlayer>;
  getLeaderboards?: () => Promise<{
    setLeaderboardScore(name: string, score: number): Promise<void>;
  }>;
  environment?: { i18n?: { lang?: string } };
}

declare global {
  interface Window {
    YaGames?: { init(): Promise<YandexSDK> };
    /** Флаги загрузки официального скрипта SDK из index.html. */
    __yaSdkLoaded?: boolean;
    __yaSdkFailed?: boolean;
  }
}

const SDK_WAIT_MS = 10000;
const CLOUD_READ_TIMEOUT_MS = 5000;

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type PlatformName = 'yandex' | 'offline';

export class PlatformService {
  private sdk: YandexSDK | null = null;
  private initPromise: Promise<void> | null = null;
  private playerPromise: Promise<YandexPlayer> | null = null;
  private cloudReadSucceeded = false;
  private cloudWrites: Promise<void> = Promise.resolve();
  private newestCloudWrite = 0;
  private adInProgress = false;
  private readySent = false;
  private focused = true;
  onAdStart: (() => void) | null = null;
  onAdEnd: (() => void) | null = null;

  get isAdInProgress(): boolean { return this.adInProgress; }
  get cloudReady(): boolean { return this.cloudReadSucceeded; }
  get isPageActive(): boolean {
    return this.focused && (typeof document === 'undefined' || document.visibilityState === 'visible');
  }
  setFocused(focused: boolean): void { this.focused = focused; }

  get available(): boolean {
    return this.sdk !== null;
  }

  get name(): PlatformName {
    return this.sdk ? 'yandex' : 'offline';
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.doInit();
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    if (typeof window === 'undefined') return;
    // Скрипт SDK подключён асинхронно: даём ему короткое время на загрузку,
    // но не задерживаем игру, если площадка недоступна (офлайн-режим).
    const hasSdkScript =
      typeof document !== 'undefined' && !!document.querySelector('script[src*="sdk"]');
    if (hasSdkScript && !window.YaGames && !window.__yaSdkFailed && !window.__yaSdkLoaded) {
      const deadline = Date.now() + SDK_WAIT_MS;
      while (!window.YaGames && !window.__yaSdkFailed && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    }
    if (!window.YaGames) return;
    try {
      // Вне площадки init() может не завершиться — не держим игрока
      // на экране загрузки и через пару секунд уходим в офлайн-режим.
      const sdk = await Promise.race([
        window.YaGames.init(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 10000)),
      ]);
      if (!sdk) return;
      this.sdk = sdk;
      // Покупки работают через тот же SDK, второй YaGames.init() не нужен.
      iap.bindSdk(() => this.sdk);
      // Игра сейчас только загружается; ready вызывается после отрисовки меню.
      void this.sdk.environment?.i18n?.lang; // Единственный поддерживаемый язык — русский.

    } catch {
      this.sdk = null;
    }
  }

  ready(): void {
    if (!this.sdk || this.readySent) return;
    this.readySent = true;
    try { this.sdk.features?.LoadingAPI?.ready?.(); } catch { /* SDK недоступен */ }
  }

  private getPlayer(): Promise<YandexPlayer> {
    if (!this.playerPromise) {
      this.playerPromise = this.sdk!.getPlayer!().catch((error) => {
        this.playerPromise = null;
        throw error;
      });
    }
    return this.playerPromise;
  }

  private async showAdv(
    type: 'interstitial' | 'rewarded',
  ): Promise<{ shown: boolean; rewarded: boolean }> {
    const method = type === 'interstitial' ? this.sdk?.adv?.showFullscreenAdv : this.sdk?.adv?.showRewardedVideo;
    if (!method || this.adInProgress) return { shown: false, rewarded: false };
    this.adInProgress = true;
    this.onAdStart?.();
    return new Promise((resolve) => {
      let rewarded = false;
      let opened = false;
      let settled = false;
      let timeout: ReturnType<typeof setTimeout>;
      const finish = (shown = opened) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.adInProgress = false;
        this.onAdEnd?.();
        resolve({ shown, rewarded });
      };
      const callbacks: YandexCallbacks = {
        onOpen: () => { opened = true; },
        onClose: (wasShown) => finish(wasShown ?? opened),
        onError: () => finish(false),
        onRewarded: () => { if (!settled) rewarded = true; },
      };
      // Не ограничиваем длительность уже открытого ролика: иначе игра
      // возобновится под рекламой, а поздняя награда будет потеряна.
      timeout = setTimeout(() => { if (!opened) finish(false); }, 45000);
      try { method.call(this.sdk!.adv, { callbacks }); } catch { finish(false); }
    });
  }

  async showInterstitial(): Promise<boolean> {
    const result = await this.showAdv('interstitial');
    return result.shown;
  }

  async showRewarded(): Promise<boolean> {
    const result = await this.showAdv('rewarded');
    return result.rewarded;
  }

  async submitScore(board: string, score: number): Promise<void> {
    if (!this.sdk?.getLeaderboards) return;
    try {
      const leaderboards = await this.sdk.getLeaderboards();
      await leaderboards.setLeaderboardScore(board, Math.round(score));
    } catch {
      // Таблица лидеров недоступна — не мешаем игре.
    }
  }

  async pullCloudSave(): Promise<unknown | null> {
    if (!this.sdk?.getPlayer) return null;
    try {
      const data = await withTimeout(
        this.getPlayer().then((player) => player.getData(['solitaire-club'])),
        CLOUD_READ_TIMEOUT_MS,
      );
      this.cloudReadSucceeded = true;
      return data['solitaire-club'] ?? null;
    } catch {
      // Не перезаписываем облако локальным профилем, если чтение не удалось.
      this.cloudReadSucceeded = false;
      return null;
    }
  }

  async pushCloudSave(profile: unknown): Promise<boolean> {
    if (!this.sdk?.getPlayer || !this.cloudReadSucceeded) return false;
    const snapshot = JSON.parse(JSON.stringify(profile)) as unknown;
    const timestamp = typeof snapshot === 'object' && snapshot !== null &&
      typeof (snapshot as { updatedAt?: unknown }).updatedAt === 'number'
      ? (snapshot as { updatedAt: number }).updatedAt : 0;
    // Отложенная старая операция (например, ожидавшая IndexedDB) не должна
    // записываться после более свежего снимка и затирать его.
    if (timestamp > 0 && timestamp < this.newestCloudWrite) return false;
    this.newestCloudWrite = Math.max(this.newestCloudWrite, timestamp);
    const write = this.cloudWrites.then(async () => {
      try {
        const player = await this.getPlayer();
        await player.setData({ 'solitaire-club': snapshot }, true);
        return true;
      } catch {
        return false;
      }
    });
    this.cloudWrites = write.then(() => undefined);
    return write;
  }

}

export const platform = new PlatformService();

export const LEADERBOARDS = {
  klondikeTime: 'klondike_best_time',
  spiderTime: 'spider_best_time',
  freecellTime: 'freecell_best_time',
  pyramidTime: 'pyramid_best_time',
  totalWins: 'total_wins',
} as const;
