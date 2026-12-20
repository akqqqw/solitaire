import { useEffect } from 'react';
import { useGameStore } from './store/gameStore';
import { MenuScreen } from './ui/screens/MenuScreen';
import { GameScreen } from './ui/screens/GameScreen';
import { StatsScreen } from './ui/screens/StatsScreen';
import { AchievementsScreen } from './ui/screens/AchievementsScreen';
import { SettingsScreen } from './ui/screens/SettingsScreen';
import { DailyScreen } from './ui/screens/DailyScreen';
import { ShopScreen } from './ui/screens/ShopScreen';
import { Notifications, Toast } from './ui/components/Notifications';
import { Brand } from './ui/components/Brand';
import { platform } from './services/platform';
import { sound } from './services/sound';

function LoadingScreen() {
  return (
    <div className="loading-screen">
      <div className="loading-mark">
        <Brand />
      </div>
      <div className="loading-bar"><span /></div>
      <p>Раскладываем карты…</p>
    </div>
  );
}

export default function App() {
  const hydrated = useGameStore((s) => s.hydrated);
  const screen = useGameStore((s) => s.screen);
  const settings = useGameStore((s) => s.settings);

  useEffect(() => {
    void useGameStore.getState().init();
  }, []);

  useEffect(() => {
    if (hydrated) platform.ready();
  }, [hydrated]);

  useEffect(() => {
    document.documentElement.dataset.table = settings.tableTheme;
  }, [settings.tableTheme]);

  useEffect(() => {
    const onVisibility = () => {
      const store = useGameStore.getState();
      if (document.visibilityState === 'hidden') {
        sound.setEnabled(false);
        store.pauseForVisibility();
        store.flushProfile();
      } else {
        sound.setEnabled(store.settings.sounds && platform.isPageActive && !platform.isAdInProgress);
        if (platform.isPageActive && !platform.isAdInProgress) store.resumeForVisibility();
        store.refreshDate();
      }
    };
    const onPageHide = () => {
      const store = useGameStore.getState();
      sound.setEnabled(false);
      store.pauseForVisibility();
      store.flushProfile();
    };
    const onBlur = () => { platform.setFocused(false); sound.setEnabled(false); storePause(); };
    const storePause = () => useGameStore.getState().pauseForVisibility();
    const onFocus = () => {
      platform.setFocused(true);
      if (!platform.isPageActive) return;
      sound.setEnabled(useGameStore.getState().settings.sounds && !platform.isAdInProgress);
      if (!platform.isAdInProgress) useGameStore.getState().resumeForVisibility();
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      platform.setFocused(true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  let content = null;
  if (!hydrated) content = <LoadingScreen />;
  else if (screen === 'game') content = <GameScreen />;
  else if (screen === 'stats') content = <StatsScreen />;
  else if (screen === 'achievements') content = <AchievementsScreen />;
  else if (screen === 'settings') content = <SettingsScreen />;
  else if (screen === 'daily') content = <DailyScreen />;
  else if (screen === 'shop') content = <ShopScreen />;
  else content = <MenuScreen />;

  return (
    <div className={`app app-${screen}`} data-table={settings.tableTheme}>
      {content}
      <Notifications />
      <Toast />
    </div>
  );
}
