// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { LEADERBOARDS, platform } from './platform';

describe('Яндекс SDK вне платформы', () => {
  it('инициализируется в офлайн-режиме без ошибок', async () => {
    expect(platform.available).toBe(false);
    expect(platform.name).toBe('offline');
    await platform.init();
    expect(platform.available).toBe(false);
    expect(platform.name).toBe('offline');
  });

  it('безопасно отвечает на рекламу и лидерборды', async () => {
    await expect(platform.showInterstitial()).resolves.toBe(false);
    await expect(platform.showRewarded()).resolves.toBe(false);
    await expect(platform.submitScore(LEADERBOARDS.totalWins, 12)).resolves.toBeUndefined();
  });

  it('не требует облака и не теряет локальный прогресс', async () => {
    await expect(platform.pullCloudSave()).resolves.toBeNull();
    await expect(platform.pushCloudSave({ coins: 5 })).resolves.toBe(false);
    expect(LEADERBOARDS.klondikeTime).toBe('klondike_best_time');
    expect(LEADERBOARDS.spiderTime).toBe('spider_best_time');
    expect(LEADERBOARDS.freecellTime).toBe('freecell_best_time');
    expect(LEADERBOARDS.pyramidTime).toBe('pyramid_best_time');
  });
});

describe('Яндекс SDK: реклама и облако', () => {
  it('учитывает wasShown, выдаёт награду только по callback и блокирует параллельную рекламу', async () => {
    const { PlatformService } = await import('./platform');
    let callbacks: any;
    const service = new PlatformService();
    window.YaGames = { init: async () => ({ adv: {
      showFullscreenAdv: ({ callbacks: c }: any) => { callbacks = c; },
      showRewardedVideo: ({ callbacks: c }: any) => { callbacks = c; },
    } }) };
    await service.init();
    const first = service.showInterstitial();
    await expect(service.showRewarded()).resolves.toBe(false);
    callbacks.onClose(false);
    await expect(first).resolves.toBe(false);
    const video = service.showRewarded();
    callbacks.onOpen();
    callbacks.onRewarded();
    callbacks.onClose();
    await expect(video).resolves.toBe(true);
    const cancelled = service.showRewarded();
    callbacks.onClose();
    await expect(cancelled).resolves.toBe(false);
    delete window.YaGames;
  });

  it('не перезаписывает облако после ошибки чтения и отправляет снимки последовательно', async () => {
    const { PlatformService } = await import('./platform');
    const { vi } = await import('vitest');
    const getData = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    let release!: () => void;
    const setData = vi.fn().mockImplementationOnce(() => new Promise<void>((r) => { release = r; })).mockResolvedValue(undefined);
    const getPlayer = vi.fn().mockResolvedValue({ getData, setData });
    window.YaGames = { init: async () => ({ getPlayer }) };
    const service = new PlatformService();
    await service.init();
    await service.pullCloudSave();
    await service.pushCloudSave({ n: 0 });
    expect(setData).not.toHaveBeenCalled();
    await service.pullCloudSave();
    const first = service.pushCloudSave({ n: 1 });
    const second = service.pushCloudSave({ n: 2 });
    await vi.waitFor(() => expect(setData).toHaveBeenCalledTimes(1));
    release();
    await Promise.all([first, second]);
    expect(setData.mock.calls.map((call) => call[0]['solitaire-club'].n)).toEqual([1, 2]);
    expect(getPlayer).toHaveBeenCalledTimes(1);
    delete window.YaGames;
  });
});

describe('надёжность облака', () => {
  it('ограничивает время чтения и не разрешает запись после запоздавшего ответа', async () => {
    const { PlatformService } = await import('./platform');
    const { vi } = await import('vitest');
    vi.useFakeTimers();
    let resolveRead!: (data: Record<string, unknown>) => void;
    const setData = vi.fn().mockResolvedValue(undefined);
    window.YaGames = { init: async () => ({ getPlayer: async () => ({
      getData: () => new Promise((resolve) => { resolveRead = resolve; }),
      setData,
    }) }) };
    try {
      const service = new PlatformService();
      await service.init();
      const read = service.pullCloudSave();
      await vi.advanceTimersByTimeAsync(5000);
      await expect(read).resolves.toBeNull();
      resolveRead({ 'solitaire-club': { coins: 1 } });
      await Promise.resolve();
      expect(service.cloudReady).toBe(false);
      await expect(service.pushCloudSave({ coins: 0 })).resolves.toBe(false);
      expect(setData).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      delete window.YaGames;
    }
  });

  it('не позволяет запоздавшему старому снимку затереть новый', async () => {
    const { PlatformService } = await import('./platform');
    const { vi } = await import('vitest');
    const setData = vi.fn().mockResolvedValue(undefined);
    window.YaGames = { init: async () => ({ getPlayer: async () => ({
      getData: async () => ({}), setData,
    }) }) };
    try {
      const service = new PlatformService();
      await service.init();
      await service.pullCloudSave();
      await expect(service.pushCloudSave({ updatedAt: 200, coins: 20 })).resolves.toBe(true);
      await expect(service.pushCloudSave({ updatedAt: 100, coins: 10 })).resolves.toBe(false);
      expect(setData).toHaveBeenCalledTimes(1);
    } finally { delete window.YaGames; }
  });
});
