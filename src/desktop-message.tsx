import { createRoot } from 'react-dom/client';
import { ConfirmationDialog } from './Confirmation';
import type { Extension } from './AppearanceExtensions';
import { normalizeThemeStyle, syncThemes, themePair } from './themes';
import './theme.css';

type Message = { themes?:Extension[]; title: string; detail: string; confirm: string; cancel?: string; primary?: boolean; context?: string; dismissOnly?: boolean };
const desktop = (window as Window & {
  devkitMessage?: { get: () => Promise<Message>; answer: (allow: boolean) => void };
}).devkitMessage;

let preferences: { theme?: string; themeStyle?: string; themePair?: unknown; displayMode?: string } = {};
try { preferences = JSON.parse(localStorage.getItem('devkit:preferences') || 'null') ?? {}; } catch { /* Use system appearance. */ }
const root = document.documentElement;
const media=window.matchMedia('(prefers-color-scheme: dark)');
function apply(){
  const mode=preferences.theme==='dark'||preferences.theme==='light'?preferences.theme:media.matches?'dark':'light';
  root.dataset.theme=mode;
  root.dataset.themeStyle=normalizeThemeStyle(themePair(preferences)[mode]);
}
apply();
media.addEventListener('change',apply);
root.dataset.displayMode = preferences.displayMode === 'performance' ? 'performance' : 'normal';

if (desktop) {
  void desktop.get().then(message => {
    syncThemes((message.themes ?? []).filter(e=>e.surfaces.includes('desktop')));
    apply();
    const detail = <span tabIndex={0} className="desktop-message">{message.detail}</span>;
    createRoot(document.getElementById('root')!).render(<ConfirmationDialog options={{ ...message, detail }} settle={desktop.answer} />);
  }).catch(error => {
    console.error(error);
    desktop.answer(false);
  });
}
