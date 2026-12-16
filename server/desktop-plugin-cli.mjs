import { desktopPluginDirectory } from './desktop-plugin-directory.mjs';
import os from 'node:os';
import path from 'node:path';
import { configureOfficialPlugins } from './official-plugins.mjs';
import { pluginHelp, runPluginCommand } from './plugin-commands.mjs';

// Mirror Electron's appData/DevKit userData path without starting Chromium.
function desktopProfile() {
  if (process.env.DEVKIT_PREVIEW_PROFILE) return path.resolve(process.env.DEVKIT_PREVIEW_PROFILE);
  const home = os.homedir();
  const appData = process.platform === 'win32' ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(appData, 'DevKit');
}

try {
  const [group, ...args] = process.argv.slice(2);
  if (['-h', '--help', 'help'].includes(group)) console.log(pluginHelp('devkit plugin'));
  else {
    if (group !== 'plugin') throw new Error('请使用 devkit plugin --help 查看支持的命令。');
    const packaged = !!process.versions.electron;
    const root = packaged ? path.dirname(process.execPath) : process.env.DEVKIT_DEV_ROOT || path.resolve(import.meta.dirname, '..');
    const directory = await desktopPluginDirectory({
      root: !packaged && process.env.DEVKIT_PREVIEW_PROFILE ? undefined : root,
      profile: !packaged && !process.env.DEVKIT_PREVIEW_PROFILE ? path.join(root, 'artifacts/desktop-preview-profile') : desktopProfile(),
      packaged,
    });
    const plugins = configureOfficialPlugins(directory);
    console.log(await runPluginCommand(plugins, args));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
