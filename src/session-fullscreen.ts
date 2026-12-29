// macOS can leave the HTML fullscreen promise pending indefinitely if the
// native window is still animating into fullscreen when exit is requested.
function nativeTransition(entering: boolean) {
  const event = entering ? 'devkit:entered-fullscreen' : 'devkit:left-fullscreen';
  return new Promise<boolean>((resolve) => {
    const finish = (observed: boolean) => {
      clearTimeout(timer);
      window.removeEventListener(event, onSettled);
      resolve(observed);
    };
    const onSettled = () => finish(true);
    const timer = setTimeout(() => finish(false), 1500);
    window.addEventListener(event, onSettled, { once: true });
  });
}

export class SessionFullscreen {
  private entered?: Promise<boolean>;
  private leaving?: Promise<void>;
  private left?: Promise<boolean>;

  async enter(panel: HTMLElement) {
    if (this.leaving) await this.leaving;
    if (this.left) await this.left;
    if (!panel.isConnected || document.fullscreenElement) return;
    if (window.devkitDesktop?.platform === 'darwin') this.entered = nativeTransition(true);
    await panel.requestFullscreen();
  }

  exit(panel: HTMLElement) {
    return this.leaving ??= this.leave(panel).finally(() => { this.leaving = undefined; });
  }

  private async leave(panel: HTMLElement) {
    if (this.entered) await this.entered;
    if (document.fullscreenElement !== panel) return;
    if (window.devkitDesktop?.platform !== 'darwin') return document.exitFullscreen();
    const nativeExit = this.left = nativeTransition(false);
    const exited = document.exitFullscreen();
    await Promise.race([exited, nativeExit]);
    if (document.fullscreenElement !== panel) return;
    if (await nativeExit && document.fullscreenElement === panel) {
      // Native exit completed but Chromium kept its top-layer flag. Reinserting
      // the same node clears that flag without recreating the React sessions.
      panel.parentNode?.insertBefore(panel, panel.nextSibling);
    }
    if (document.fullscreenElement === panel) throw new Error('未能退出全屏，请再试一次。');
  }
}
