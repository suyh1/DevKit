import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import JSZip from 'jszip';
import pako from 'pako';
import { sshNodeCache, sshNodeRuntimes, sshNodeVersion } from '../server/ssh-node-runtimes.mjs';
import { stageSshNode } from './stage-ssh-node.mjs';
import { updateReadme } from './update-readme.mjs';
import { pluginFilename, pluginVersions, pluginReleaseUrl, validatePluginCatalog } from './plugin-versions.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
export const pluginOutput = path.join(root, 'artifacts', `release-${version}`);
export const builtPluginCatalog = path.join(root, 'dist', '.vite', 'official-plugins.json');
const pinsFile = path.join(root, 'scripts', 'ssh-plugin-pins.json');
const platforms = { 'win32-x64': 'Windows x64', 'linux-x64': 'Linux x64', 'linux-arm64': 'Linux ARM64' };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';

async function publishFile(destination, bytes) {
  await mkdir(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}

// ZIP entry dates, order, metadata and JS deflate implementation are identical on every build host.
async function pack(id, files) {
  const pluginVersion = pluginVersions[id];
  const archive = new JSZip();
  const payload = { ...files, 'plugin.json': json({ id, version: pluginVersion }) };
  for (const name of Object.keys(payload).sort()) {
    archive.file(name, payload[name], { date: new Date('2000-01-01T00:00:00Z'), createFolders: false,
      compression: name.endsWith('.gz') ? 'STORE' : 'DEFLATE' });
  }
  const bytes = await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const sha256 = digest(bytes), filename = pluginFilename(id);
  await publishFile(path.join(pluginOutput, filename), bytes);
  return { version: pluginVersion, size: bytes.length, sha256, filename };
}

async function buildSshPlugins() {
  await stageSshNode();
  const pins = {};
  for (const target of Object.keys(sshNodeRuntimes)) {
    const binary = gunzipSync(await readFile(path.join(sshNodeCache, target + '.gz')));
    const license = await readFile(path.join(sshNodeCache, target + '.LICENSE'));
    // Native zlib output varies with the OS and Node version. The lockfile pins pako.
    const runtime = pako.gzip(binary, { level: 6 });
    pins[target] = { nodeVersion: sshNodeVersion, ...await pack('ssh-node-' + target, { 'runtime.gz': runtime, LICENSE: license }) };
  }
  return pins;
}

async function tree(directory, relative = '', output = {}) {
  for (const entry of await readdir(path.join(directory, relative), { withFileTypes: true })) {
    const name = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) await tree(directory, name, output);
    else if (entry.isFile()) {
      const bytes = await readFile(path.join(directory, name));
      output[name] = /\.(?:[cm]?js|css|json|txt)$/.test(name) ? bytes.toString('utf8').replaceAll('\r\n', '\n') : bytes;
    } else throw new Error('Unsupported plugin file: ' + name);
  }
  return output;
}

const describe = (id, name, description, metadata) => ({ id, name, description, ...metadata, url: pluginReleaseUrl + metadata.filename });

export async function buildOfficialPlugins({ includeRuntimes = false } = {}) {
  await updateReadme();
  const pins = JSON.parse(await readFile(pinsFile, 'utf8'));
  if (includeRuntimes && json(await buildSshPlugins()) !== json(pins)) throw new Error('SSH plugin archives differ from their pinned hashes');
  const plugins = [];
  for (const [target, label] of Object.entries(platforms)) {
    if (pins[target]?.nodeVersion !== sshNodeVersion || pins[target].version !== pluginVersions['ssh-node-' + target])
      throw new Error('Refresh SSH plugin pins for ' + target);
    plugins.push(describe('ssh-node-' + target, `远程托管运行时（${label}）`, `为 ${label} SSH 目标提供便携 Node.js ${sshNodeVersion}，用于托管远程服务。`, pins[target]));
  }
  const mermaid = path.join(root, 'node_modules', 'mermaid');
  const mermaidVersion = JSON.parse(await readFile(path.join(mermaid, 'package.json'), 'utf8')).version;
  plugins.push(describe('mermaid', 'Mermaid 绘图', `使用 Mermaid ${mermaidVersion} 在工作台本地把源码渲染为图形。`, await pack('mermaid', {
    'mermaid.min.js': await readFile(path.join(mermaid, 'dist', 'mermaid.min.js')), LICENSE: await readFile(path.join(mermaid, 'LICENSE')),
  })));
  const scratch = await mkdtemp(path.join(tmpdir(), 'devkit-todo-plugin-'));
  try {
    const { buildTodoPlugin } = await import('../plugins/project-todos/build.mjs');
    await buildTodoPlugin(scratch);
    plugins.push(describe('project-todos', '待办清单', '在桌面编辑待办，按权限共享给浏览器访客。', await pack('project-todos', await tree(scratch))));
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 2 });
  }
  validatePluginCatalog({ plugins });
  const catalog = json({ plugins });
  await publishFile(builtPluginCatalog, catalog);
  await publishFile(path.join(pluginOutput, 'official-plugins.json'), catalog);
  if (includeRuntimes) {
    const { cleanArtifacts } = await import('./clean-artifacts.mjs');
    await cleanArtifacts();
  }
  return plugins;
}

export async function ensurePluginCatalog() {
  try { validatePluginCatalog(JSON.parse(await readFile(builtPluginCatalog, 'utf8'))); }
  catch (error) {
    if (error.code && error.code !== 'ENOENT') throw error;
    await buildOfficialPlugins();
  }
}

export async function verifyPluginFiles(catalogFile, directory) {
  const catalog = JSON.parse(await readFile(catalogFile, 'utf8'));
  validatePluginCatalog(catalog);
  for (const item of catalog.plugins) {
    const bytes = await readFile(path.join(directory, item.filename));
    if (bytes.length !== item.size || digest(bytes) !== item.sha256) throw new Error('Plugin checksum mismatch: ' + item.filename);
    const manifest = JSON.parse(await (await JSZip.loadAsync(bytes)).file('plugin.json').async('string'));
    if (manifest.id !== item.id || manifest.version !== item.version) throw new Error('Plugin manifest mismatch: ' + item.filename);
  }
}

async function ensurePluginFiles() {
  await ensurePluginCatalog();
  try { await verifyPluginFiles(builtPluginCatalog, pluginOutput); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await buildOfficialPlugins({ includeRuntimes: true });
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [mode, input] = process.argv.slice(2);
  if (mode === '--refresh-ssh-pins') await publishFile(pinsFile, json(await buildSshPlugins()));
  else if (mode === '--verify') await verifyPluginFiles(builtPluginCatalog, input || pluginOutput);
  else if (mode === '--ensure') await ensurePluginCatalog();
  else if (mode === '--ensure-all') await ensurePluginFiles();
  else if (!mode || mode === '--catalog-only') {
    const plugins = await buildOfficialPlugins({ includeRuntimes: !mode });
    console.log(`Built official catalog with ${plugins.length} plugins at ${builtPluginCatalog}`);
  } else throw new Error('Unknown plugin build option: ' + mode);
}
