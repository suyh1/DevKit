import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rename, rm, stat, statfs } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Readable, addAbortSignal } from 'node:stream';
import { atomicFile } from './atomic-file.mjs';
import { configGroup } from './config-layout.mjs';
import { isInside } from './file-share-browser.mjs';
import { openSource, archiveRule, scanArchive, checkName, remoteDirectory } from './archive-source.mjs';
import { writeArchive } from './archive-writer.mjs';
import { saveArchiveOutput } from './archive-output.mjs';
import { archiveExtension, archiveOutputName, archiveStem, isArchiveOutput, legacyProjectName } from './archive-names.mjs';
import { useSftp } from './lan-sftp.mjs';

const ttl = 24 * 3600_000;
const uuid = /^[a-f0-9-]{36}$/;
const desktop = { admin: true, owner: 'desktop', create: true, download: true };
const denied = () => {
  throw Object.assign(new Error('没有此项权限或资源已失效。'), { status: 403 });
};
const publicJob = (j, admin = true) => ({
  id: j.id,
  rootId: j.rootId,
  label: j.label,
  status: j.status,
  bytes: j.bytes,
  total: j.total,
  files: j.files,
  omitted: j.omitted,
  products: j.products,
  saved: j.saved && (admin ? j.saved : '规则设置的保存目录'),
  error: admin ? j.error : j.error && '打包未完成，请核对目录、排除规则和存储空间，或联系主机管理员。',
  created: j.created,
  finished: j.finished,
});
const productsSize = (j) => j.products.reduce((n, p) => n + p.size, 0);
const expires = (j) => j.finished && j.finished + ttl <= Date.now();

export async function createProjectArchive(directory, lan) {
  const protectedRoot = await realpath(directory),
    configDir = await configGroup(protectedRoot, 'sharing');
  const configPath = path.join(configDir, 'project-archive.json'),
    storage = await configGroup(configDir, 'archive-products');
  let state = await readFile(configPath, 'utf8').then(JSON.parse, (e) => {
    if (e.code !== 'ENOENT') throw e;
    return { roots: [], presets: [] };
  });
  const jobs = new Map(),
    peers = new Map(),
    queues = new Map();
  const rootsLifetime = new Map(state.roots.map((r) => [r.id, new AbortController()]));
  let mutations = Promise.resolve(),
    closed = false;
  function change(update) {
    const next = mutations.then(async () => {
      const draft = structuredClone(state);
      const result = await update(draft);
      await atomicFile(configPath, JSON.stringify(draft));
      state = draft;
      return result;
    });
    mutations = next.catch(() => {});
    return next;
  }
  async function discard(j) {
    jobs.delete(j.id);
    peers.get(j.id)?.close();
    peers.delete(j.id);
    await rm(path.join(storage, j.id), { recursive: true, force: true });
  }
  for (const name of await readdir(storage)) {
    if (/^[a-f0-9-]{36}\.part$/.test(name)) {
      await rm(path.join(storage, name), { recursive: true, force: true });
      continue;
    }
    if (!uuid.test(name)) continue;
    const j = await readFile(path.join(storage, name, 'result.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    if (j?.id === name && !expires(j)) jobs.set(j.id, j);
    else await rm(path.join(storage, name), { recursive: true, force: true });
  }
  function persistJob(j) {
    return atomicFile(
      path.join(storage, j.id, 'result.json'),
      JSON.stringify({
        ...publicJob(j),
        owner: j.owner,
        destination: j.destination,
        outputName: j.outputName,
        separate: j.separate,
      }),
    );
  }
  // Older installations stored the save location on the read grant. Pin it to each opted-in rule/job.
  if (state.roots.some((r) => 'output' in r || 'excludes' in r)) {
    const destinations = new Map(
      state.roots
        .filter((r) => r.output)
        .map((r) => [
          r.id,
          r.mode === 'share'
            ? { peer: true }
            : { output: r.output, hostId: r.hostId, outputCanonical: r.outputCanonical },
        ]),
    );
    for (const j of jobs.values()) {
      if (j.status === '保存失败' && !j.destination && destinations.has(j.rootId)) {
        j.destination = destinations.get(j.rootId);
        await persistJob(j);
      }
    }
    await change((draft) => {
      for (const p of draft.presets) {
        if (p.rule.saveOutput && !p.destination) p.destination = destinations.get(p.rule.rootId);
      }
      for (const root of draft.roots) {
        delete root.excludes;
        delete root.output;
        delete root.outputCanonical;
      }
    });
  }
  const timer = setInterval(() => {
    for (const j of jobs.values()) if (expires(j)) void discard(j).catch(() => {});
  }, 60_000);
  timer.unref();
  const hostList = () => lan?.archiveHosts() || [];
  function rootFor(id, localOnly) {
    const root = state.roots.find((r) => r.id === id);
    if (!root || (localOnly && root.hostId)) denied();
    if (root.hostId && !hostList().some((h) => h.id === root.hostId && h.revision === root.revision))
      throw new Error('来源档案已变更，请重新登记目录。');
    return root;
  }
  function summary(root, admin) {
    const host = root.hostId && hostList().find((h) => h.id === root.hostId);
    return {
      id: root.id,
      label: root.label,
      host: host?.name || (root.hostId ? '远程主机' : '共享主机'),
      platform: host?.platform || root.platform || process.platform,
      mode: root.mode,
      ...(admin ? { path: root.path, hostId: root.hostId } : {}),
    };
  }
  async function prepareRoot(v) {
    if (typeof v.path !== 'string' || !v.path.trim() || v.path.length > 4096)
      throw new Error('请填写来源目录或远端根目录 ID。');
    const host = v.hostId ? hostList().find((h) => h.id === v.hostId) : null;
    if (v.hostId && !host) throw new Error('主机档案无效。');
    let base = v.path,
      platform = host?.platform || process.platform;
    let peerLabel;
    if (host?.mode === 'share') {
      const peer = await lan.archivePeer(host.id);
      try {
        const data = await peer.request('project-archive', 'get', {});
        const remote = data.roots.find((r) => r.id === base);
        if (!remote) throw new Error('目标机未开放此根目录。');
        platform = remote.platform;
        peerLabel = remote.label;
      } finally {
        peer.close();
      }
    } else if (host) {
      base = remoteDirectory(base, platform);
    } else {
      if (!path.isAbsolute(base)) throw new Error('请输入绝对目录。');
      base = await realpath(base);
      if (isInside(protectedRoot, base) || !(await stat(base)).isDirectory()) throw new Error('此目录不可用。');
    }
    const basename = (host ? path.posix : path).basename(base) || 'project';
    const root = {
      id: randomUUID(),
      hostId: host?.id || '',
      mode: host?.mode || 'local',
      platform,
      path: base,
      basename,
      label: String(v.label || peerLabel || basename).slice(0, 120),
    };
    if (host) root.revision = host.revision;
    if (host && host.mode !== 'share') {
      const src = await openSource(root, protectedRoot, lan, AbortSignal.timeout(15000));
      try {
        if ((await src.inspect([])).kind !== 'directory') throw new Error('远端来源须为目录。');
        root.canonical = src.base;
      } finally {
        src.close();
      }
    }
    return root;
  }
  function visiblePreset(p, ctx) {
    const owner = ctx.presetOwner || ctx.owner;
    return {
      id: p.id,
      name: p.name,
      editable: p.owner === owner,
      rule: {
        ...p.rule,
        saveOutput: !!p.destination,
        outputPath: ctx.admin ? p.destination?.output || '' : '',
        outputRef: p.destination ? p.id : '',
      },
    };
  }
  async function ruleDestination(v, root, ctx) {
    if (v.outputPath != null && typeof v.outputPath !== 'string') throw new Error('保存目录须为路径文本。');
    const output = v.outputPath?.trim() || '';
    if (output && !ctx.admin) denied();
    if (v.outputRef) {
      const saved = state.presets.find(
        (p) =>
          p.id === v.outputRef &&
          p.rule.rootId === root.id &&
          (p.owner === 'desktop' || p.owner === (ctx.presetOwner || ctx.owner)),
      );
      if (!saved?.destination) denied();
      if (!output || output === saved.destination.output) return saved.destination;
    }
    if (!output) {
      if (v.saveOutput) throw new Error('请在规则中重新选择成品保存目录。');
      return undefined;
    }
    if (output.length > 4096) throw new Error('保存路径过长。');
    if (root.hostId && root.mode !== 'share') {
      const target = remoteDirectory(output, root.platform);
      const src = await openSource(
        { ...root, path: target, canonical: undefined },
        protectedRoot,
        lan,
        AbortSignal.timeout(15000),
      );
      try {
        if ((await src.inspect([])).kind !== 'directory') throw new Error('请选择远端保存目录。');
        return { output: target, outputCanonical: src.base, hostId: root.hostId };
      } finally {
        src.close();
      }
    }
    if (!path.isAbsolute(output)) throw new Error('请输入成品保存目录的绝对路径。');
    const base = await realpath(output);
    if (isInside(protectedRoot, base) || !(await stat(base)).isDirectory()) throw new Error('此保存目录不可用。');
    return { output: base };
  }
  function insertRoot(draft, root) {
    if (draft.roots.length >= 100) throw new Error('最多登记 100 个根目录。');
    draft.roots.push(root);
  }
  function checkFolder(rule) {
    if (rule.folder.some(isArchiveOutput) || rule.projects.some(isArchiveOutput)) denied();
  }
  function findJob(id, ctx) {
    const j = jobs.get(id);
    if (!j || expires(j) || (!ctx.admin && j.owner !== ctx.owner)) denied();
    rootFor(j.rootId, ctx.localOnly);
    return j;
  }
  function validateSession(ctx) {
    ctx.signal?.throwIfAborted();
    ctx.authorize?.();
    if (closed) throw new Error('打包服务已关闭。');
  }
  async function peerRequest(root, action, v) {
    const peer = await lan.archivePeer(root.hostId);
    try {
      return await peer.request('project-archive', action, { ...v, rootId: root.path });
    } finally {
      peer.close();
    }
  }
  async function execute(j, root, rule, password, ctx, signal) {
    const staging = path.join(storage, j.id + '.part'),
      final = path.join(storage, j.id);
    function check() {
      signal.throwIfAborted();
      validateSession(ctx);
      rootFor(root.id);
    }
    let source;
    try {
      check();
      j.status = '扫描中';
      if (root.mode === 'share') {
        const peer = await lan.archivePeer(root.hostId);
        peers.set(j.id, peer);
        const remote = await peer.request('project-archive', 'start', {
          ...rule,
          rootId: root.path,
          ruleName: j.label,
          timeZone: j.timeZone,
          saveOutput: j.destination?.peer === true,
          password,
          requestId: j.id,
        });
        j.remoteId = remote.id;
        for (;;) {
          check();
          if (!peer.current()) throw new Error('远程档案已变更。');
          const r = await peer.request('project-archive', 'status', { id: j.remoteId });
          Object.assign(j, {
            bytes: r.bytes,
            total: r.total,
            files: r.files,
            omitted: r.omitted,
            status: r.status,
          });
          if (r.finished) {
            if (!r.products.length) throw new Error(r.error || '远程打包未完成。');
            const projectNames = new Set(rule.projects);
            const remoteNames = new Map();
            j.products = r.products.map(product => {
              const original = checkName(product.name);
              const name = rule.separate
                ? projectNames.has(archiveStem(original)) ? original : legacyProjectName(original)
                : j.outputName + archiveExtension(original);
              if (remoteNames.has(name)) throw new Error('远端成品名称重复，请检查项目名称。');
              remoteNames.set(name, original);
              return { ...product, name };
            });
            j.remoteNames = remoteNames;
            j.saved = r.saved;
            j.error = r.error;
            if (j.destination?.output) {
              j.status = '保存中';
              j.saved = await saveJobOutput(j, signal);
              j.status = '完成';
            }
            break;
          }
          await delay(500, undefined, { signal });
        }
      } else {
        source = await openSource(root, protectedRoot, lan, signal);
        const scan = await scanArchive(source, root, rule, check);
        Object.assign(j, { total: scan.bytes, files: scan.files, omitted: scan.omitted, status: '压缩中' });
        const disk = await statfs(storage);
        if (
          disk.bavail * disk.bsize < scan.bytes + 16 * 1024 ** 2 ||
          [...jobs.values()].reduce((n, v) => n + (v.finished ? productsSize(v) : v.total), 0) > 32 * 1024 ** 3
        )
          throw new Error('打包空间不足或已达 32 GiB 成品配额。');
        await mkdir(staging, { mode: 0o700 });
        const groups = new Map();
        for (const entry of scan.entries) {
          const key = rule.separate ? entry.group : rule.folder.at(-1) || root.basename;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(entry);
        }
        const products = [];
        for (const [name, entries] of groups) {
          check();
          products.push(
            ...(await writeArchive({
              source,
              entries,
              rule,
              password,
              directory: staging,
              stem: rule.separate ? checkName(name) : j.outputName,
              signal,
              progress: (n) => {
                check();
                j.bytes += n;
              },
            })),
          );
        }
        check();
        await rename(staging, final);
        j.products = products;
        if (rule.saveOutput) {
          j.status = '保存中';
          j.saved = await saveJobOutput(j, signal);
        }
        j.status = '完成';
      }
    } catch (error) {
      j.status = signal.aborted ? '已取消' : j.products.length ? '保存失败' : '失败';
      j.error = error.message;
      if (j.remoteId && !j.products.length)
        await peers
          .get(j.id)
          ?.request('project-archive', 'cancel', { id: j.remoteId })
          .catch(() => {});
      if (!j.products.length) {
        peers.get(j.id)?.close();
        peers.delete(j.id);
      }
    } finally {
      source?.close();
      j.finished = Date.now();
      await rm(staging, { recursive: true, force: true });
      if (j.products.length && !j.remoteId) await persistJob(j);
    }
  }
  async function saveJobOutput(j, signal) {
    const peer = j.remoteId && peers.get(j.id);
    if (j.remoteId && !peer?.current()) throw new Error('远程档案已变更。');
    if (j.destination?.peer)
      return (await peer.request('project-archive', 'retry-output', { id: j.remoteId })).saved;
    const separate = j.separate ?? (new Set(j.products.map(product => archiveStem(product.name))).size > 1);
    const layout = { name: j.outputName || archiveOutputName(j.label, j.created), separate };
    const products = j.products.map(product => ({
      name: separate && !j.outputName ? legacyProjectName(product.name) : product.name,
      sourceName: j.remoteNames?.get(product.name) ?? product.name,
    }));
    return saveArchiveOutput(
      j.destination,
      layout,
      products,
      peer
        ? async (item) => Readable.fromWeb(await peer.archiveDownload({ id: j.remoteId, name: item.sourceName }, signal))
        : (item) => createReadStream(path.join(storage, j.id, item.sourceName)),
      lan,
      signal,
    );
  }
  async function request(action, v = {}, ctx = desktop) {
    validateSession(ctx);
    const presetOwner = ctx.presetOwner || ctx.owner;
    if (action === 'get')
      return {
        roots: state.roots.filter((r) => !ctx.localOnly || !r.hostId).map((r) => summary(r, ctx.admin)),
        hosts: ctx.admin ? hostList() : [],
        presets: state.presets
          .filter((p) => p.owner === presetOwner || p.owner === 'desktop')
          .map((p) => visiblePreset(p, ctx)),
        jobs: [...jobs.values()]
          .filter(
            (j) =>
              !expires(j) &&
              (ctx.admin || j.owner === ctx.owner) &&
              state.roots.some((r) => r.id === j.rootId && (!ctx.localOnly || !r.hostId)),
          )
          .map((j) => publicJob(j, ctx.admin === true))
          .reverse(),
      };
    if (action === 'add-root') {
      if (!ctx.admin) denied();
      const root = await prepareRoot(v);
      await change((draft) => insertRoot(draft, root));
      rootsLifetime.set(root.id, new AbortController());
      return summary(root, true);
    }
    if (action === 'browse-host-directory') {
      if (!ctx.admin) denied();
      const { client, platform } = await lan.archiveSftp(v.hostId);
      try {
        const listing = await useSftp(client, 'file-list', { path: v.directory }, { platform });
        return {
          ...listing,
          parent: listing.parent === listing.directory ? '' : listing.parent,
          entries: listing.entries
            .filter((e) => e.kind === 'directory')
            .map(({ name, path }) => ({ name, path, directory: true })),
        };
      } finally {
        client.destroy();
      }
    }
    if (action === 'peer-roots') {
      if (!ctx.admin) denied();
      const peer = await lan.archivePeer(v.hostId);
      try {
        return (await peer.request('project-archive', 'get', {})).roots;
      } finally {
        peer.close();
      }
    }
    if (action === 'remove-root') {
      if (!ctx.admin) denied();
      await change((s) => {
        s.roots = s.roots.filter((r) => r.id !== v.id);
        s.presets = s.presets.filter((p) => p.rule.rootId !== v.id);
      });
      rootsLifetime.get(v.id)?.abort();
      rootsLifetime.delete(v.id);
      for (const j of jobs.values())
        if (j.rootId === v.id) {
          j.controller?.abort();
          peers.get(j.id)?.close();
        }
      return true;
    }
    if (action === 'status') return publicJob(findJob(v.id, ctx), ctx.admin === true);
    if (!ctx.create) denied();
    if (action === 'cancel') {
      findJob(v.id, ctx).controller?.abort();
      return true;
    }
    if (action === 'retry-output') {
      const j = findJob(v.id, ctx);
      if (j.status !== '保存失败' || !j.products.length) throw new Error('没有待重试的保存操作。');
      j.status = '保存中';
      try {
        j.saved = await saveJobOutput(
          j,
          AbortSignal.any([rootsLifetime.get(j.rootId).signal, ctx.signal || AbortSignal.timeout(3600_000)]),
        );
        j.error = '';
        j.status = '完成';
      } catch (error) {
        j.status = '保存失败';
        j.error = error.message;
      }
      if (!j.remoteId) await persistJob(j);
      return publicJob(j, ctx.admin === true);
    }
    if (action === 'delete-preset')
      return change((s) => {
        s.presets = s.presets.filter((p) => !(p.id === v.id && p.owner === presetOwner));
        return true;
      });
    if (action === 'save-preset' || action === 'create-preset') {
      if (!v.name?.trim() || v.name.length > 100) throw new Error('请输入 1–100 字的规则名称。');
      if (!ctx.admin && !ctx.named && !ctx.presetOwner?.startsWith('device:'))
        throw new Error('保存规则需要浏览器设备标识或命名访客账号。');
      const addingSource = action === 'create-preset' && !!v.source;
      if (addingSource && !ctx.admin) denied();
      const root = addingSource ? await prepareRoot(v.source) : rootFor(v.rootId, ctx.localOnly);
      const rule = archiveRule(
        addingSource ? { ...v, rootId: root.id, format: root.platform === 'win32' ? 'zip' : 'tar.gz' } : v,
      );
      checkFolder(rule);
      const destination = await ruleDestination(v, root, ctx);
      rule.saveOutput = !!destination;
      const id = await change((s) => {
        validateSession(ctx);
        if (addingSource) insertRoot(s, root);
        else rootFor(root.id, ctx.localOnly);
        const old = s.presets.find((p) => p.owner === presetOwner && p.name === v.name.trim());
        if (action === 'save-preset' && v.id) {
          const current = s.presets.find((p) => p.id === v.id && p.owner === presetOwner);
          if (!current) denied();
          if (old && old.id !== current.id) throw new Error('已有同名规则，请换一个规则名称。');
          current.name = v.name.trim();
          current.rule = rule;
          current.destination = destination;
          return current.id;
        }
        if (old) {
          if (action === 'create-preset') throw new Error('已有同名规则，请换一个规则名称。');
          old.rule = rule;
          old.destination = destination;
          return old.id;
        }
        if (s.presets.length >= 1000) throw new Error('已达规则数量上限。');
        const id = randomUUID();
        s.presets.push({ id, owner: presetOwner, name: v.name.trim(), rule, destination });
        return id;
      });
      if (addingSource) rootsLifetime.set(root.id, new AbortController());
      return action === 'create-preset'
        ? visiblePreset({ id, name: v.name.trim(), rule, owner: presetOwner, destination }, ctx)
        : true;
    }
    const root = rootFor(v.rootId, ctx.localOnly);
    const rule = archiveRule(v);
    checkFolder(rule);
    if (action === 'browse' || action === 'preview') {
      if (root.mode === 'share') return peerRequest(root, action, rule);
      const signal = AbortSignal.any([
        rootsLifetime.get(root.id).signal,
        AbortSignal.timeout(120_000),
        ...(ctx.signal ? [ctx.signal] : []),
      ]);
      const source = await openSource(root, protectedRoot, lan, signal);
      try {
        if (action === 'browse') {
          const dirs = [];
          for (const name of await source.list(rule.folder)) {
            if (isArchiveOutput(name) || (rule.hidden && name.startsWith('.'))) continue;
            if ((await source.inspect([...rule.folder, name])).kind !== 'directory') continue;
            try { dirs.push(checkName(name)); } catch { /* The directory cannot be used for cross-platform archives. */ }
            if (dirs.length > 5000) throw new Error('目录超过 5000 项，请选择更具体的根目录。');
          }
          return dirs;
        }
        const { entries, ...info } = await scanArchive(source, root, rule, () => {
          signal.throwIfAborted();
          validateSession(ctx);
        });
        return { ...info, names: entries.slice(0, 200).map((e) => e.name), entryCount: entries.length };
      } finally {
        source.close();
      }
    }
    if (action !== 'start') throw new Error('未知打包操作。');
    if (rule.encrypt && (typeof v.password !== 'string' || v.password.length < 8 || v.password.length > 256))
      throw new Error('请输入 8–256 字的 ZIP 密码。');
    const destination = await ruleDestination(v, root, ctx);
    validateSession(ctx);
    rootFor(root.id, ctx.localOnly);
    rule.saveOutput = !!destination;
    if (!uuid.test(v.requestId)) throw new Error('任务请求 ID 无效。');
    const duplicate = [...jobs.values()].find((j) => j.owner === ctx.owner && j.requestId === v.requestId);
    if (duplicate) return publicJob(duplicate, ctx.admin === true);
    if (jobs.size >= 256 || [...jobs.values()].filter((j) => !j.finished).length >= 16)
      throw new Error('队列已满，请稍后再试。');
    const controller = new AbortController(),
      signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(3600_000),
        ...(ctx.signal ? [ctx.signal] : []),
      ]);
    const preset = v.outputRef && state.presets.find(p => p.id === v.outputRef);
    const label = typeof v.ruleName === 'string' && v.ruleName.trim() ? v.ruleName.trim().slice(0, 100) : preset?.name || root.label;
    const created = Date.now();
    const timeZone = typeof v.timeZone === 'string' && v.timeZone.length <= 100 ? v.timeZone : undefined;
    const j = {
      id: randomUUID(),
      requestId: v.requestId,
      rootId: root.id,
      label,
      owner: ctx.owner,
      controller,
      destination,
      created,
      timeZone,
      outputName: archiveOutputName(label, created, timeZone),
      separate: rule.separate,
      bytes: 0,
      total: 0,
      products: [],
      status: '排队中',
    };
    jobs.set(j.id, j);
    const key = root.hostId || 'local';
    const done = (queues.get(key) || Promise.resolve()).then(() =>
      execute(j, root, rule, v.password, ctx, signal),
    );
    queues.set(
      key,
      done.catch((error) => {
        j.status = '失败';
        j.error = error.message;
      }),
    );
    return publicJob(j);
  }
  return {
    request,
    async download(v, ctx = desktop) {
      validateSession(ctx);
      if (!ctx.download) denied();
      const j = findJob(v.id, ctx),
        product = j.products.find((p) => p.name === v.name);
      if (!j.finished || !product) denied();
      let stream;
      if (j.remoteId) {
        const peer = peers.get(j.id);
        if (!peer?.current()) denied();
        stream = Readable.fromWeb(
          await peer.archiveDownload(
            { id: j.remoteId, name: j.remoteNames.get(product.name) },
            ctx.signal || AbortSignal.timeout(3600_000),
          ),
        );
      } else stream = createReadStream(path.join(storage, j.id, product.name));
      const signals = [rootsLifetime.get(j.rootId).signal, ...(ctx.signal ? [ctx.signal] : [])];
      return { ...product, stream: addAbortSignal(AbortSignal.any(signals), stream) };
    },
    async close() {
      closed = true;
      clearInterval(timer);
      for (const root of rootsLifetime.values()) root.abort();
      for (const j of jobs.values()) j.controller?.abort();
      await Promise.allSettled([...queues.values(), mutations]);
      for (const peer of peers.values()) peer.close();
    },
  };
}
