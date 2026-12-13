import { createRoot } from 'react-dom/client';
import { ConfirmationDialog } from './Confirmation';
import type { Extension } from './AppearanceExtensions';
import { normalizeThemeStyle, syncThemes } from './themes';
import './theme.css';

type Message = { themes?:Extension[]; title: string; detail: string; confirm: string; cancel?: string; context?: string; dismissOnly?: boolean };
const desktop = (window as Window & {
  devkitMessage?: { get: () => Promise<Message>; answer: (allow: boolean) => void };
}).devkitMessage;

let preferences: { theme?: string; themeStyle?: string; displayMode?: string } = {};
try { preferences = JSON.parse(localStorage.getItem('devkit:preferences') || 'null') ?? {}; } catch { /* Use system appearance. */ }
const root = document.documentElement;
root.dataset.themeStyle = normalizeThemeStyle(preferences.themeStyle);
root.dataset.theme = preferences.theme === 'dark' || preferences.theme === 'light' ? preferences.theme
  : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
root.dataset.displayMode = preferences.displayMode === 'performance' ? 'performance' : 'normal';

if (desktop) {
  void desktop.get().then(message => {
    syncThemes(message.themes ?? []);
    root.dataset.themeStyle = normalizeThemeStyle(preferences.themeStyle);
    const detail = <span className="desktop-message">{message.detail}</span>;
    createRoot(document.getElementById('root')!).render(<ConfirmationDialog options={{ ...message, detail }} settle={desktop.answer} />);
  }).catch(error => {
    console.error(error);
    desktop.answer(false);
  });
}
