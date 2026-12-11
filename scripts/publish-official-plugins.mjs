import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pluginOutput, verifyPluginFiles } from './official-plugins.mjs';

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_EVENT_NAME !== 'push' ||
    process.env.GITHUB_REF !== 'refs/heads/main') throw new Error('Publish the official plugin channel from a verified main workflow');
const catalog = path.join(pluginOutput, 'official-plugins.json');
await verifyPluginFiles(catalog, pluginOutput);
const { plugins } = JSON.parse(await readFile(catalog, 'utf8'));
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', windowsHide: true }).trim();
const tag = 'official-plugins', repo = process.env.GITHUB_REPOSITORY;
let release;
try {
  release = JSON.parse(gh('api', `repos/${repo}/releases/tags/${tag}`));
} catch (error) {
  if (!/HTTP 404/.test(String(error.stderr))) throw error;
  gh('release', 'create', tag, '--prerelease', '--latest=false', '--target', process.env.GITHUB_SHA,
    '--title', 'DevKit official plugins / DevKit 官方插件',
    '--notes', 'Install from the DevKit plugin manager, or import a matching .devkit-plugin file offline.\n\n在 DevKit 插件管理中安装，或离线导入与本机目录匹配的 .devkit-plugin 文件。');
  release = JSON.parse(gh('api', `repos/${repo}/releases/tags/${tag}`));
}
if (!release.prerelease || release.draft) throw new Error('Unexpected official plugin release state');
const assets = JSON.parse(gh('api', '--paginate', '--slurp', `repos/${repo}/releases/${release.id}/assets?per_page=100`)).flat();
const missing = [];
for (const item of plugins) {
  const existing = assets.find(asset => asset.name === item.filename);
  if (!existing) missing.push(path.join(pluginOutput, item.filename));
  else if (existing.size !== item.size || existing.digest !== 'sha256:' + item.sha256) throw new Error('Conflicting published plugin: ' + item.filename);
}
if (missing.length) gh('release', 'upload', tag, ...missing);
gh('release', 'upload', tag, '--clobber', catalog);
console.log(`Published ${missing.length} new packages; ${plugins.length} catalog entries available.`);
