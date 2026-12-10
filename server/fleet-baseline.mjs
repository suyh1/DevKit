import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, statfs } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);

async function cmdVersion(bin, args = ['--version']) {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, { timeout: 3500, maxBuffer: 512 * 1024 });
    const first = String(stdout || stderr || '').trim().split(/\r?\n/)[0] || '';
    return first.slice(0, 100);
  } catch {
    return '';
  }
}

async function hashDirectoryManifest(dirPath) {
  const result = Object.create(null);
  const clean = String(dirPath || '').trim();
  if (!clean) return result;
  try {
    const entries = await readdir(clean, { withFileTypes: true });
    let count = 0;
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || count >= 50) continue;
      const full = path.join(clean, entry.name);
      const info = await stat(full).catch(() => null);
      if (!info || info.size > 16 * 1024 * 1024) continue;
      const bytes = await readFile(full);
      result[entry.name] = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
      count++;
    }
  } catch { /* directory inaccessible */ }
  return result;
}

export async function collectBaseline({ envKeys = [], watchDir = '' } = {}) {
  const [nodeV, javaV, pyV, nginxV, dockerV, gitV, glibcV, ulimitV, diskPct] = await Promise.all([
    cmdVersion('node'),
    cmdVersion('java', ['-version']),
    cmdVersion(process.platform === 'win32' ? 'python' : 'python3', ['--version']).then((v) => v || cmdVersion('python', ['--version'])),
    cmdVersion('nginx', ['-v']),
    cmdVersion('docker', ['--version']).then((v) => v || cmdVersion('podman', ['--version'])),
    cmdVersion('git', ['--version']),
    process.platform === 'linux' ? cmdVersion('ldd', ['--version']) : Promise.resolve(process.platform === 'darwin' ? 'macOS libSystem' : 'Windows CRT'),
    process.platform === 'win32'
      ? Promise.resolve('Windows N/A')
      : execFileAsync('/bin/sh', ['-c', 'ulimit -n'], { timeout: 2500 }).then((r) => r.stdout.trim()).catch(() => ''),
    statfs(path.parse(process.cwd()).root).then(({ blocks, bavail }) => blocks > 0
      ? ((blocks - bavail) * 100 / blocks).toFixed(1) + '%' : '').catch(() => ''),
  ]);

  const envHashes = Object.create(null);
  for (const rawKey of envKeys) {
    const key = String(rawKey || '').trim();
    if (!key) continue;
    const val = process.env[key];
    envHashes[key] = val === undefined ? 'MISSING' : `SET#${createHash('sha256').update(val).digest('hex').slice(0, 8)}`;
  }

  const files = watchDir ? await hashDirectoryManifest(watchDir) : {};
  return {
    id: 'local',
    name: `本机 (${os.hostname()})`,
    address: '127.0.0.1',
    reachable: true,
    error: '',
    collectedAtMs: Date.now(),
    clockOffsetMs: 0,
    metrics: {
      os: `${process.platform} ${os.release()}`,
      arch: process.arch,
      glibc: glibcV || '-',
      cpus: `${os.cpus().length} 核`,
      memoryGb: `${(os.totalmem() / (1024 ** 3)).toFixed(1)} GB`,
      diskRoot: diskPct || '-',
      ulimitNofile: ulimitV || '-',
      node: nodeV || '未安装',
      java: javaV || '未安装',
      python: pyV || '未安装',
      nginx: nginxV || '未安装',
      containerRuntime: dockerV || '未安装',
      git: gitV || '未安装',
    },
    envHashes,
    files,
  };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const input = JSON.parse(Buffer.from(process.argv[2], 'base64url').toString('utf8'));
  console.log(JSON.stringify(await collectBaseline(input)));
}
