import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdir, readFile, realpath } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { atomicFile, atomicJsonUpdates } from './atomic-file.mjs';

const execFileAsync = promisify(execFile);
const accessFile = file => access(file).then(() => true, () => false);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

async function detectRuntime() {
  for (const bin of ['docker', 'podman']) {
    try {
      const { stdout } = await execFileAsync(bin, ['version', '--format', '{{.Client.Version}}'], { timeout: 3000 });
      let compose = false;
      try {
        await execFileAsync(bin, ['compose', 'version'], { timeout: 3000 });
        compose = true;
      } catch { /* compose plugin optional */ }
      return { available: true, binary: bin, version: stdout.trim(), compose };
    } catch { /* try next */ }
  }
  return {
    available: false,
    binary: '',
    version: '',
    compose: false,
    hint: process.platform === 'win32'
      ? '本机未检测到 Docker Desktop 或 Podman，仍可登记、编辑与对比 Compose 编排文件。'
      : process.platform === 'darwin'
        ? '本机未检测到 Docker / OrbStack / Podman，仍可管理与编辑 Compose 编排文件。'
        : '本机未检测到 docker / podman CLI，安装后可实时查看容器并执行启停与重建。',
  };
}

export async function createContainersManager(directory) {
  const folder = path.join(directory, 'containers');
  const file = path.join(folder, 'projects.json');
  await mkdir(folder, { recursive: true });
  const state = { projects: [] };
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(parsed.projects)) state.projects = parsed.projects;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const updates = atomicJsonUpdates(file, state);

  async function assertInsideDirectory(baseDir, fileInput) {
    const clean = String(fileInput || '').trim();
    if (!clean) throw fail('Compose 文件名不能为空。');
    if (path.isAbsolute(clean) || /^[/\\]/.test(clean) || /^[a-zA-Z]:/.test(clean)) {
      throw fail('Compose 文件名必须位于登记的项目目录内，不允许使用绝对路径。');
    }
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, clean);
    const rel = path.relative(resolvedBase, resolvedTarget);
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw fail('Compose 文件路径不允许超出项目目录。');
    }
    const realBase = await realpath(resolvedBase).catch(() => resolvedBase);
    const realTarget = await realpath(resolvedTarget).catch(async () => {
      const realParent = await realpath(path.dirname(resolvedTarget)).catch(() => path.dirname(resolvedTarget));
      return path.join(realParent, path.basename(resolvedTarget));
    });
    const realRel = path.relative(realBase, realTarget);
    if (!realRel || realRel === '..' || realRel.startsWith(`..${path.sep}`) || path.isAbsolute(realRel)) {
      throw fail('Compose 文件路径不允许通过符号链接超出项目目录。');
    }
    return resolvedTarget;
  }

  async function resolveComposeFile(project, { forSave = false } = {}) {
    const defaultCandidates = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'];
    const explicit = String(project.file || '').trim();
    if (explicit) {
      const target = await assertInsideDirectory(project.directory, explicit);
      if (forSave) return target;
      try { await access(target); return target; } catch { /* fallthrough only if default name */ }
      if (!defaultCandidates.includes(explicit)) return target;
    }
    if (!forSave) {
      for (const candidate of defaultCandidates) {
        const full = await assertInsideDirectory(project.directory, candidate);
        try { await access(full); return full; } catch { /* next */ }
      }
    }
    return assertInsideDirectory(project.directory, explicit || 'docker-compose.yml');
  }

  async function composeBackup(project, target, writing = false) {
    const key = createHash('sha256').update(process.platform === 'win32' ? target.toLowerCase() : target).digest('hex').slice(0, 16);
    const next = path.join(folder, `${project.id}-${key}.bak.yml`);
    if (writing || await accessFile(next)) return next;
    const legacy = path.join(folder, `${project.id}.bak.yml`);
    if (project.legacyBackupTarget && project.legacyBackupTarget !== target) return next;
    return await accessFile(legacy) ? legacy : next;
  }

  function parseContainerList(stdout) {
    const trimmed = String(stdout || '').trim();
    if (!trimmed) return [];
    let rawItems = [];
    if (trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) rawItems = parsed;
    } else {
      rawItems = trimmed.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    }
    return rawItems.map((item) => {
      const rawName = Array.isArray(item.Names) ? item.Names.join(', ') : String(item.Names || item.Name || '');
      const rawPorts = Array.isArray(item.Ports)
        ? item.Ports.map((p) => (typeof p === 'string' ? p : `${p.host_ip || ''}:${p.host_port || ''}->${p.container_port || ''}/${p.protocol || 'tcp'}`)).join(', ')
        : String(item.Ports || '');
      return {
        id: String(item.ID || item.Id || ''),
        name: rawName.replace(/^\//, ''),
        image: String(item.Image || ''),
        state: String(item.State || ''),
        status: String(item.Status || ''),
        ports: rawPorts,
        created: String(item.CreatedAt || item.Created || ''),
      };
    });
  }

  let detection;
  let checkedAt = 0;
  function runtimeInfo(refresh = false) {
    if (!detection || refresh || Date.now() - checkedAt > 30_000) {
      checkedAt = Date.now();
      detection = detectRuntime();
    }
    return detection;
  }
  const changes = new Map();
  function queueFileChange(id, change) {
    const next = (changes.get(id) || Promise.resolve()).catch(() => {}).then(change);
    changes.set(id, next);
    return next.finally(() => { if (changes.get(id) === next) changes.delete(id); });
  }

  return {
    async request(action, payload = {}, access = { edit: true, control: true }) {
      if (action === 'get') {
        const runtime = await runtimeInfo(payload.refresh === true);
        let containers = [];
        let runtimeError = '';
        if (runtime.available) {
          try {
            const { stdout } = await execFileAsync(runtime.binary, ['ps', '-a', '--format', '{{json .}}'], { timeout: 6000, maxBuffer: 4 * 1024 * 1024 });
            containers = parseContainerList(stdout);
          } catch (err) {
            runtimeError = (err.stderr || err.message || '容器引擎未启动').trim();
          }
        }
        return { runtime, runtimeError, projects: state.projects, containers };
      }

      if (action === 'save-project') {
        await updates.update(async draft => {
          if (!access.edit) throw fail('未授予容器编排编辑权限。', 403);
          const name = String(payload.name || '').trim().slice(0, 80);
          const dir = String(payload.directory || '').trim();
          if (!name || !dir || !path.isAbsolute(dir)) throw fail('请填写项目名称和 Compose 绝对目录路径。');
          const fileName = String(payload.file || 'docker-compose.yml').trim().slice(0, 120);
          await assertInsideDirectory(dir, fileName);
          const existing = payload.id ? draft.projects.find((p) => p.id === payload.id) : null;
          const item = {
            id: existing?.id || randomUUID(),
            name,
            directory: dir,
            file: fileName,
            project: String(payload.project || '').trim().slice(0, 80),
            updatedAt: new Date().toISOString(),
          };
          if (existing) {
            if (!existing.legacyBackupTarget && (dir !== existing.directory || fileName !== existing.file) &&
                await accessFile(path.join(folder, `${existing.id}.bak.yml`))) {
              item.legacyBackupTarget = await resolveComposeFile(existing);
            }
            Object.assign(existing, item);
          } else draft.projects.unshift(item);
        });
        return { projects: state.projects };
      }

      if (action === 'remove-project') {
        await updates.update(draft => {
          if (!access.edit) throw fail('未授予容器编排编辑权限。', 403);
          draft.projects = draft.projects.filter((p) => p.id !== payload.id);
        });
        return { projects: state.projects };
      }

      if (action === 'read-compose') {
        const project = state.projects.find((p) => p.id === payload.id);
        if (!project) throw fail('未找到编排项目。', 404);
        const target = await resolveComposeFile(project);
        const content = await readFile(target, 'utf8').catch((err) => {
          if (err.code === 'ENOENT') return '';
          throw err;
        });
        const backup = await composeBackup(project, target);
        const backupPath = access.edit && await accessFile(backup) ? backup : '';
        return { path: target, content, backupPath };
      }

      if (action === 'save-compose' || action === 'restore-compose') {
        if (!access.edit) throw fail('未授予编排文件保存权限。', 403);
        const project = state.projects.find((p) => p.id === payload.id);
        if (!project) throw fail('未找到编排项目。', 404);
        return queueFileChange(project.id, async () => {
          const target = await resolveComposeFile(project);
          const backup = await composeBackup(project, target, action === 'save-compose');
          const content = action === 'restore-compose' ? await readFile(backup, 'utf8').catch(err => {
            if (err.code === 'ENOENT') throw fail('该项目还没有可恢复的编排备份。', 404);
            throw err;
          }) : String(payload.content ?? '');
          if (content.length > 2_000_000) throw fail('Compose 文件超过 2 MB 限制。');
          await mkdir(path.dirname(target), { recursive: true });
          const previous = await readFile(target, 'utf8').catch(err => {
            if (err.code === 'ENOENT') return null;
            throw err;
          });
          if (typeof payload.original === 'string' && (previous ?? '') !== payload.original) {
            throw fail('编排文件已在其他位置修改。请重新读取后核对并重试。', 409);
          }
          if (action === 'save-compose' && previous !== null && previous !== content) await atomicFile(backup, previous);
          await atomicFile(target, content, 0o644);
          const available = await composeBackup(project, target);
          return { path: target, saved: true, content, backupPath: await accessFile(available) ? available : '' };
        });
      }

      if (action === 'logs') {
        const runtime = await runtimeInfo();
        if (!runtime.available) throw fail('当前主机未安装容器引擎。', 503);
        const containerId = String(payload.containerId || '').trim();
        if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(containerId)) throw fail('容器标识无效。');
        const tail = Math.min(500, Math.max(10, Number.parseInt(payload.tail, 10) || 150));
        const { stdout, stderr } = await execFileAsync(runtime.binary, ['logs', '--tail', String(tail), containerId], { timeout: 8000, maxBuffer: 2 * 1024 * 1024 });
        return { text: (stdout + (stderr ? '\n' + stderr : '')).trim() };
      }

      if (action === 'container-action') {
        if (!access.control) throw fail('未授予容器运行控制权限。', 403);
        const runtime = await runtimeInfo();
        if (!runtime.available) throw fail('当前主机未安装容器引擎。', 503);
        const containerId = String(payload.containerId || '').trim();
        const op = String(payload.op || '');
        if (!/^[a-zA-Z0-9_.-]{1,128}$/.test(containerId) || !['start', 'stop', 'restart'].includes(op)) throw fail('无效的容器操作。');
        const { stdout, stderr } = await execFileAsync(runtime.binary, [op, containerId], { timeout: 30000 });
        return { ok: true, output: (stdout || stderr || '已执行').trim() };
      }

      if (action === 'compose-action') {
        if (!access.control) throw fail('未授予 Compose 运行控制权限。', 403);
        const runtime = await runtimeInfo();
        if (!runtime.available || !runtime.compose) throw fail('当前主机未检测到 docker/podman compose。', 503);
        const project = state.projects.find((p) => p.id === payload.id);
        if (!project) throw fail('未找到编排项目。', 404);
        const target = await resolveComposeFile(project);
        const op = String(payload.op || '');
        const argMap = {
          config: ['compose', '-f', target, 'config', '--quiet'],
          up: ['compose', '-f', target, 'up', '-d'],
          down: ['compose', '-f', target, 'down'],
          restart: ['compose', '-f', target, 'restart'],
          pull: ['compose', '-f', target, 'pull'],
        };
        if (!argMap[op]) throw fail('不支持的 Compose 操作。');
        const { stdout, stderr } = await execFileAsync(runtime.binary, argMap[op], { cwd: project.directory, timeout: 60000, maxBuffer: 4 * 1024 * 1024 });
        return { ok: true, output: (stdout + (stderr ? '\n' + stderr : '')).trim() || '执行成功' };
      }

      throw fail('未知的容器管理操作。', 404);
    },
    async close() { await updates.flush(); await Promise.allSettled(changes.values()); },
  };
}
