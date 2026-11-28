export function isApplePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const desktopPlatform = window.devkitDesktop?.platform;
  if (desktopPlatform) return desktopPlatform === 'darwin';
  if (typeof navigator === 'undefined') return false;
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function modShortcut(key: string): string {
  return `${isApplePlatform() ? '⌘' : 'Ctrl'} ${key}`;
}

export function shiftEnterShortcut(): string {
  return isApplePlatform() ? '⇧ ↵' : 'Shift + Enter';
}
