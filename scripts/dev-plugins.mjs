import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { resolveEntry, localEntry } from '../shared/workspace-plugins.mjs';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { root } from './desktop-files.mjs';
import { runDesktop } from './desktop-process.mjs';
import { prepareDevPlugins } from './dev-plugin-fixture.mjs';
import { buildDevDesktop, loadDevHost } from './dev-plugin-host.mjs';

const help = `用法（从 DevKit 根目录运行，Node.js 24）
  npm run dev:plugins -- <目录名> [目录名…]           构建、校验并在临时宿主安装
  npm run dev:plugins -- --changed                   检查插件库里尚未提交的新增或修改
  npm run dev:plugins -- demo-upper --run demo-upper hello
  npm run dev:plugins -- --smoke <目录名> [目录名…]   使用 Electron 运行界面回归
  npm run dev:plugins -- --desktop <目录名>          打开隔离的桌面预览

指定 plugins/ 下的目录名，可同时指定多个。默认读取 ../DevKit-Plugins，
也可以用 DEVKIT_PLUGINS_REPO 指定插件仓库。运行前在两仓分别执行 npm ci。
每次按当前源码重新构建，结束后删除本次临时包和配置。仅运行受信任的源码。`;

const git = promisify(execFile);

// npm test should not run code from an unrelated sibling with a similar name.
// Alternate checkouts can be selected explicitly by the developer.
export async function autoCheckReason(repo, explicit) {
  if (!existsSync(path.join(repo, '.git'))) return '没有找到插件仓库';
  if (!explicit) {
    const remote = await git('git', ['remote', 'get-url', 'origin'], { cwd: repo, windowsHide: true }).catch(() => null);
    if (!/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)suyh1\/DevKit-Plugins(?:\.git)?\/?$/i.test(remote?.stdout.trim() ?? ''))
      return '未识别相邻插件仓库的来源，可用 DEVKIT_PLUGINS_REPO 显式指定受信任的路径';
  }
  if (!existsSync(path.join(repo, 'scripts/build.mjs'))) return '插件仓库缺少构建脚本';
  if (!existsSync(path.join(repo, 'node_modules/vite/package.json'))) return '插件依赖未就绪，请在插件仓库执行 npm ci';
}

export function parseArgs(args) {
  const ids = [];
  let mode = 'check', request, changed = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--changed') {
      changed = true;
    } else if (['--smoke', '--desktop', '--run'].includes(arg)) {
      if (mode !== 'check') throw Error('一次只能选择一种联调模式。');
      mode = arg.slice(2);
      if (mode === 'run') {
        const id = args[++i], input = args[++i];
        if (!id || input === undefined) throw Error('--run 需要工具 ID 和输入文本。');
        request = { id, input, options: {} };
      }
    } else {
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(arg) || arg.length > 64 || ids.includes(arg))
        throw Error('无效或重复的插件 ID：' + arg);
      ids.push(arg);
    }
  }
  if (!ids.length && !changed) throw Error(help);
  return { ids, mode, request, changed };
}

// Include staged, unstaged and new files. Git's NUL delimiters preserve spaces
// and non-ASCII filenames on Windows as well as Unix.
export async function changedPlugins(repo) {
  const paths = new Set();
  for (const args of [['diff', '--name-only', '-z', 'HEAD'], ['ls-files', '--others', '--exclude-standard', '-z']]) {
    const { stdout } = await git('git', [...args, '--', 'plugins/'], { cwd: repo, windowsHide: true });
    for (const file of stdout.split('\0')) {
      const id = /^plugins\/([a-z][a-z0-9-]{0,63})\//.exec(file)?.[1];
      if (id) paths.add(id);
    }
  }
  return [...paths].sort();
}

export async function buildPlugins(repo, buildDir, ids) {
  const file = path.join(repo, 'scripts/build.mjs');
  const source = await readFile(file, 'utf8').catch(() => '');
  if (!source.includes('--dev-output'))
    throw Error('未找到支持联调的插件仓库。请更新 DevKit-Plugins 或设置 DEVKIT_PLUGINS_REPO。当前路径为 ' + repo);
  const child = spawn(process.execPath, [file, '--dev-output', buildDir, ...ids], {
    cwd: repo, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true,
  });
  const [code] = await once(child, 'exit');
  if (code !== 0) throw Error('插件构建失败，请核对目录 ID 和插件仓库依赖。');
}

async function runTextTool(fixture, request) {
  const provider = resolveEntry(fixture.registry,'tools',request.id)?.provider;
  const item = fixture.plugins.find(p => p.id === provider && p.capability === adapterTypes.worker);
  if (!item) throw Error('所选插件不提供此文本工具：' + request.id);
  const file = path.join(fixture.directory, item.id, item.sha256, 'tool.js');
  const worker = new Worker(new URL('./dev-plugin-worker.mjs', import.meta.url), { workerData: { file, request:{...request,id:localEntry(request.id)} } });
  try {
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('工具运行超过 30 秒。')), 30_000);
      worker.once('exit', () => { clearTimeout(timer); reject(Error('工具未返回结果。')); });
      worker.once('error', reject);
      worker.once('message', resolve);
    });
    if (typeof result?.output !== 'string') throw Error(result?.error || '该工具需要文件或浏览器环境，请使用 --desktop。');
    console.log(request.id + ' → ' + result.output);
  } finally { await worker.terminate(); }
}

async function desktop(fixture, mode) {
  console.log('正在用本次清单构建独立的桌面工作台…');
  const entries = await buildDevDesktop(fixture);
  const packages = entries.map((entry, i) => ({ ...entry, file: path.join(fixture.packagesDir, fixture.plugins[i].filename) }));
  const env = { ...process.env, DEVKIT_TEST_APP: fixture.staging, DEVKIT_DEV_SESSION: path.join(fixture.sessionDir, 'desktop'),
    DEVKIT_DEV_PACKAGES: JSON.stringify(packages), DEVKIT_DEV_CATALOG: fixture.catalogFile,
    DEVKIT_DEV_INTERACTIVE: mode === 'desktop' ? '1' : '' };
  if (mode === 'smoke') env.DEVKIT_DEV_SMOKE_ID = randomUUID();
  else delete env.DEVKIT_DEV_SMOKE_ID;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.DEVKIT_DEV_PLUGIN_DIR;
  const { default: electron } = await import('electron');
  const code = await runDesktop(electron, [path.join(root, 'electron/dev-plugins.check.cjs')], {
    cwd: root, env, stdio: 'inherit', windowsHide: mode !== 'desktop',
  });
  await checkDesktopExit(code, mode, env, packages);
}

export async function checkDesktopExit(code, mode, env, packages) {
  if (code !== 0) throw Error('桌面联调未通过。Linux 无显示器时请用 xvfb-run -a 启动 --smoke。');
  // Electron may exit with code 0 when stopped before the first frame.
  if (mode !== 'smoke') return;
  const expected = JSON.stringify([env.DEVKIT_DEV_SMOKE_ID, packages.map(({id, sha256}) => [id, sha256])]);
  const result = await readFile(path.join(env.DEVKIT_DEV_SESSION, 'smoke-result.json'), 'utf8')
    .catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (!env.DEVKIT_DEV_SMOKE_ID || result !== expected) throw Error('桌面联调未完成，缺少与本次开发包一致的检查结果。');
  console.log('桌面联调完成，已核对 ' + packages.length + ' 个开发包及其入口。');
}

export async function runDevPlugins(args) {
  const automatic = args.length === 1 && args[0] === '--if-changed';
  const { ids, mode, request, changed } = parseArgs(automatic ? ['--changed'] : args);
  const repo = path.resolve(process.env.DEVKIT_PLUGINS_REPO || path.join(root, '../DevKit-Plugins'));
  if (automatic) {
    const reason = await autoCheckReason(repo, Boolean(process.env.DEVKIT_PLUGINS_REPO));
    if (reason) return console.log('跳过插件联调。' + reason + '。');
  }
  if (changed) for (const id of await changedPlugins(repo)) if (!ids.includes(id)) ids.push(id);
  if (automatic && !ids.length) return console.log('plugins/ 下没有待提交的插件变更，跳过联调。');
  if (!ids.length) throw Error('plugins/ 下没有待提交的插件变更。已提交改动或仅修改 SDK 时请明确指定插件目录名。');
  const sessionDir = await mkdtemp(path.join(await realpath(tmpdir()), 'devkit-joint-'));
  try {
    const buildDir = path.join(sessionDir, 'build');
    console.log('正在从 ' + repo + ' 构建 ' + ids.join('、') + '。结束时会清理临时包和预览配置。');
    await buildPlugins(repo, buildDir, ids);
    const fixture = await prepareDevPlugins({ buildDir, sessionDir, ids, loadHost: loadDevHost });
    for (const p of fixture.plugins) console.log('临时宿主已启用 ' + p.id + '@' + p.version + '  SHA-256 ' + fixture.revisions[p.id]);
    if (request) await runTextTool(fixture, request);
    else if (mode !== 'check') await desktop(fixture, mode);
    else console.log('插件安装和入口注册已核对。需要实测界面时加 --smoke。');
  } finally {
    await rm(sessionDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.includes('--help')) console.log(help);
  else await runDevPlugins(process.argv.slice(2)).catch(error => {
    console.error('联调失败。' + error.message);
    process.exitCode = 1;
  });
}
