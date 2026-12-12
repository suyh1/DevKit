import { lstat, readdir, realpath, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';

// Electron uses .pak files on Windows/Linux and two sets of .lproj directories on macOS.
// Keep Chromium's fallback language and both Chinese variants.
export async function desktopLocales(runtime, platform, { prune = false } = {}) {
  const root = await realpath(runtime);
  const mac = platform === 'darwin';
  const locations = mac
    ? ['Contents/Resources', 'Contents/Frameworks/Electron Framework.framework/Versions/A/Resources']
    : ['locales'];
  const required = mac ? ['en', 'zh_CN', 'zh_TW'] : ['en-US', 'zh-CN', 'zh-TW'];
  const extension = mac ? '.lproj' : '.pak';
  for (const location of locations) {
    const folder = path.join(root, location);
    if (await realpath(folder) !== folder) throw new Error('Unexpected locale directory alias: ' + folder);
    const packs = (await readdir(folder, { withFileTypes: true })).filter(entry => entry.name.endsWith(extension));
    for (const language of required) {
      if (!packs.some(entry => entry.name === language + extension)) throw new Error('Missing Electron locale: ' + language);
    }
    for (const entry of packs) {
      const file = path.join(folder, entry.name);
      const name = entry.name.slice(0, -extension.length);
      const language = mac ? name.replace(/_(FEMININE|MASCULINE|NEUTER)$/, '') : name;
      const keep = required.includes(language);
      if (mac ? !entry.isDirectory() : !entry.isFile()) throw new Error('Invalid Electron locale: ' + file);
      if (!keep && !prune) throw new Error('Unexpected Electron locale: ' + file);
      // The outer macOS directories are empty language markers.
      if (!mac || location.includes('Frameworks')) {
        const data = mac ? path.join(file, 'locale.pak') : file;
        const info = await lstat(data);
        if (!info.isFile() || !info.size) throw new Error('Invalid language pack: ' + data);
        if (!keep) await unlink(data);
      }
      if (mac && !keep) await rmdir(file);
    }
  }
}
