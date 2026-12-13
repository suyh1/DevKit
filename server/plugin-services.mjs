import { sharingDeclarations } from '../shared/sharing.mjs';
import { builtInWorkspaces, createPluginRegistry, localEntry, resolveEntry } from '../shared/workspace-plugins.mjs';
import * as records from './collab-record.mjs';
import { sshExec } from './ssh-exec.mjs';
import { withDeadline } from './lan-probe.mjs';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { entryKey } from '../shared/plugin-contract-v2.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { atomicFile, atomicJsonUpdates } from './atomic-file.mjs';
import { configGroup } from './config-layout.mjs';
import { displayLocalTimestamp, localFileTimestamp } from '../shared/file-timestamp.mjs';
import { workspaceLoader } from './workspace-loader.mjs';
import { acquireWorkspaceLease } from './workspace-lease.mjs';
import { buildShellCommand, decodeShellOutput } from './shell-output.mjs';
import { createAuditLog } from './sharing-visitors.mjs';
import { jobRunner } from './backend-launch.mjs';
import { redactLogResult } from './log-redaction.mjs';
import { openSharedFile, isInside } from './file-share-browser.mjs';
import { sshCall } from './lan-ssh.mjs';
import { webTransferLimit, useSftp } from './lan-sftp.mjs';
import { openProtocol, protocolDevices } from './protocol-driver-host.mjs';
import { collectBaseline } from './fleet-baseline.mjs';
import { readSshBaseline } from './ssh-workspace-deploy.mjs';

// Only the official, signed, private server artifact can receive these bindings.
// A renderer declaration never gets a server entry or access to a file path.
export function serviceBindings(store, owner) {
  // Only signed package members of this provider, and data-only resources,
  // may be resolved. No install, update, removal, or registry mutation API.
  const officialPlugins = store && Object.freeze({
    has: id => store.has(id),
    current(id) {
      const pkg = store.current(id);
      return pkg && { sha256: pkg.sha256 };
    },
    file(id, name) {
      const pkg = store.current(id);
      if (!pkg?.assets?.files.includes(name) || !(id === owner?.id && pkg.sha256 === owner.sha256 ||
          pkg.kind === 'resource' && !name.startsWith('server/')))
        throw Object.assign(Error('不能读取未声明的插件文件。'), { status: 403 });
      return store.file(id, name);
    },
    onChange: listener => store.onChange(() => listener()),
    withPlugin: (id, work) => store.withPlugin(id, () => work()),
  });
  return Object.freeze({
    ...records, webTransferLimit, sshExec, withDeadline, socksBinding: () => import('socks'),
    officialPlugins, acquireWorkspaceLease, workspaceLoader,
    atomicFile, atomicJsonUpdates, configGroup, displayLocalTimestamp, localFileTimestamp,
    buildShellCommand, decodeShellOutput, jobRunner, createAuditLog, redactLogResult,
    openSharedFile, isInside, sshCall, useSftp, collectBaseline, readSshBaseline,
    openProtocol: store ? (connection, options) => openProtocol(connection, options, store) : openProtocol,
    protocolDevices: store ? mode => protocolDevices(mode, store) : protocolDevices,
    zipBindings: kind => kind === 'zip' ? import('yazl') : import('@zip.js/zip.js'),
  });
}

const unavailable = () => Object.assign(new Error('此栏目缺少可用的后台服务，请安装并启用与当前接口匹配的插件。'), { status: 404 });

// The same dispatcher runs in Electron and in the standalone server. Revision
// changes close old resources before initialization of their replacement.
export function createPluginServices({ plugins, directory, managers = {} }) {
  const active = new Map(), closing = new Map(), requests = new Set();
  let stopped = false, background, declarations, live;
  let observed;
  function registry() {
    if (!stopped && (!live || observed !== plugins.activationStamp?.())) refresh();
    return live ??= plugins.snapshot().registry;
  }
  const started = new Map();
  function retire(section) {
    const entry = active.get(section);
    if (!entry) return;
    active.delete(section);
    const cleanup = entry.loading.then(({ manager }) => manager.close?.(), () => {}).catch(error => {
      console.error('插件后台关闭失败', section, error.message);
    }).finally(() => { if (closing.get(section) === cleanup) closing.delete(section); });
    closing.set(section, cleanup);
  }
  function provider(section) {
    if (section.startsWith('@')) {
      const id = section.slice(1);
      const pkg = plugins.current(id);
      if (pkg?.service && pkg.contributes.protocols?.length) return pkg;
      return;
    }
    const id = resolveEntry(registry(),'workspaces',section)?.provider;
    if (!id || id === 'core') return;
    const pkg = plugins.current(id);
    if (pkg?.service && pkg.contributes.workspaces?.includes(localEntry(section))) return pkg;
  }
  function get(section, pkg) {
    const key = pkg.id + '/' + pkg.sha256;
    if (active.get(section)?.key !== key) {
      retire(section);
      const loading = Promise.resolve(closing.get(section)).then(async () => {
        if (stopped) throw unavailable();
        const file = plugins.file(pkg.id, 'server/service.mjs');
        const mod = await import(pathToFileURL(file).href);
        const bindings = serviceBindings(plugins, pkg);
        const api = mod.register(bindings);
        const local = localEntry(section);
        const route = section.startsWith('@') ? section : entryKey(pkg, 'workspaces', local);
        const owner = !section.startsWith('@') && plugins.entryOwner?.('workspaces', local);
        // The original owner keeps its existing storage even if an alias later
        // becomes ambiguous. A namesake must never inherit that data.
        const suffix = owner && owner !== route ? path.join('plugin-data', createHash('sha256').update(route).digest('hex')) : '';
        const location = suffix ? path.join(directory, suffix) : directory;
        if (suffix) await mkdir(location, { recursive: true, mode: 0o700 });
        const managers = dependencies(pkg, api.dependencies ?? {}, suffix);
        const manager = await workspaceLoader(pkg.name, api.storage || route, () =>
          api.open({ directory: location, plugins: bindings.officialPlugins, section: local, entryKey: route, managers })).load();
        return { api, manager, managers, route, local };
      });
      active.set(section, { key, loading });
      loading.catch(() => { if (active.get(section)?.loading === loading) active.delete(section); });
    }
    return active.get(section).loading;
  }
  async function invoke(section, work, activation) {
    if (!section.startsWith('@') && section.includes('/'))
      section=resolveEntry(registry(),'workspaces',section)?.route ?? section;
    const item = !stopped && provider(section);
    if (!item) throw unavailable();
    const pending = plugins.withPlugin(item.id, async () => {
      if (activation && (stopped || started.get(section) !== activation)) return;
      if (stopped || provider(section)?.sha256 !== item.sha256) throw unavailable();
      return work(await get(section, item));
    }, activation?.revision);
    requests.add(pending);
    try { return await pending; } finally { requests.delete(pending); }
  }
  const call = (section, ...args) => invoke(section, ({ manager }) => manager.request(...args));
  function dependencies(pkg, declared, suffix) {
    const denied = () => { throw Object.assign(Error('未声明的工作区操作。'), { status: 403 }); };
    const allowed = (section, action) => Object.hasOwn(declared, section) &&
      Array.isArray(declared[section]) && declared[section].includes(action);
    const read = (section, actions) => () => {
      const manager = managers[section]?.();
      return manager && Object.freeze({
        request: (action, ...args) => allowed(section, action) && actions.includes(action)
          ? manager.request(action, ...args) : denied(),
      });
    };
    return Object.freeze({
      desktop: !!managers.profile,
      profileFile(name) {
        if (!managers.profile || typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,63}\.json$/.test(name))
          return denied();
        return path.join(managers.profile, suffix, name);
      },
      prepare(section, services) {
        if (!Object.hasOwn(declared, section)) return denied();
        const route = resolveEntry(registry(), 'workspaces', section)?.route;
        if (route && services[section]?.enabled)
          return managers.prepare?.(route, { ...services, [route]: services[section] });
      },
      service: section => Object.freeze({
        request(action, ...args) {
          if (!allowed(section, action) || !section.includes('/')) return denied();
          return invoke(section, ({ api, manager }) => api.dependency
            ? api.dependency(manager, action, ...args) : manager.request(action, ...args));
        },
      }),
      jar: read('jar', ['get', 'statuses', 'log-tail']),
      nginx: read('nginx', ['get', 'statuses']),
      monitor: read('monitor', ['get']),
      opsHub: () => Object.freeze({
        request: (section, action, ...args) => action === 'get' && allowed(section, action)
          ? managers.opsHub?.()?.request(section, action, ...args) : denied(),
      }),
      async ensureLan() { await managers.ensureLan?.(); },
      lan: () => {
        const lan = managers.lan?.();
        if (!lan) return;
        const display = (pkg.sessionProfiles ?? []).filter(p => p.kind === 'display').map(p => p.slot);
        const displaySlot = mode => display.includes(mode) &&
          registry().entries?.[[pkg.publisher,pkg.logicalId,'protocols',mode].join('/')]?.route;
        const original = new WeakMap(), tokens = new WeakMap();
        function current(view) {
          const raw = original.get(view);
          if (!raw || raw !== lan.displayHosts.find(view.id) || displaySlot(view.mode) !== raw.mode) return denied();
          return raw;
        }
        return Object.freeze({
          async hostRequest(action) {
            if (action !== 'list') return denied();
            const hosts = await lan.hostRequest(action);
            return hosts.map(({ id, mode, name, address, port, user, platform, fingerprint, jumpHostId, revision }) =>
              ({ id, mode, name, address, port, user, platform, fingerprint, jumpHostId, revision }));
          },
          sharedHosts: () => lan.sharedHosts({}, {}).map(({ id, name, mode, address, port }) => ({ id, name, mode, address, port })),
          fileTransferHosts: () => lan.fileTransferHosts(),
          openSharedPeer: id => lan.openSharedPeer(id),
          openSftpConnection: (id, expected) => lan.openSftpConnection(id, expected),
          openManagedSsh: id => lan.openManagedSsh(id),
          displayTarget(id, slot) {
            const route = displaySlot(slot);
            if (!route) return denied();
            const target = lan.displayTarget(id, route);
            return target.protocol === route ? { ...target, protocol: slot } : target;
          },
          displayHosts: Object.freeze({
            find(id) {
              const raw = lan.displayHosts.find(id);
              const mode = raw && display.find(slot => displaySlot(slot) === raw.mode);
              if (!mode || raw.provider !== pkg.publisher + '/' + pkg.logicalId) return;
              if (!tokens.has(raw)) tokens.set(raw, Symbol());
              const view = Object.freeze({ id, mode, address: raw.address, port: raw.port, secret: tokens.get(raw) });
              original.set(view, raw);
              return view;
            },
            password: view => lan.displayHosts.password(current(view)),
            setDisplayPassword: (view, value) => lan.displayHosts.setDisplayPassword(current(view), value),
          }),
        });
      },
    });
  }
  function refresh() {
    if (stopped) return;
    const stamp = plugins.activationStamp?.();
    const { revisions, registry, plugins:available = [] } = plugins.snapshot();
    observed = stamp;
    live = registry;
    // Bind preconfigured environment grants to a verified publisher even
    // before installation. Only the live registry can dispatch a request.
    const inactive = available.filter(item=>item.format===2 && item.status!=='enabled' && item.service);
    declarations = sharingDeclarations(registry,createPluginRegistry(inactive));
    for (const [section, { key }] of active) {
      const id = section.startsWith('@') ? section.slice(1) : registry.workspaces[section];
      if (key !== id + '/' + revisions[id]) retire(section);
    }
    if (!background) return;
    for (const [section, activation] of started) {
      if (registry.workspaces[section] !== activation.id || revisions[activation.id] !== activation.revision) started.delete(section);
    }
    for (const [section, id] of Object.entries(registry.workspaces)) {
      if (id === 'core' || active.has(section) || !background(section)) continue;
      if (!started.has(section) && plugins.current(id)?.service?.background) {
        // File notifications can repeat for a single activation. A failed open
        // is retried by a request or a new activation, never in a watch loop.
        const activation = {id, revision: revisions[id]};
        started.set(section, activation);
        void invoke(section, () => {}, activation).catch(error => console.error('插件后台启动失败', section, error.message));
      }
    }
  }
  const unsubscribe = plugins.onChange(refresh);
  return {
    registry,
    declarations() { registry(); return declarations ?? {}; },
    start(allowed = () => true) { background = allowed; refresh(); },
    call,
    protocol(protocol, scope, ...args) {
      const id = resolveEntry(registry(),'protocols',protocol)?.provider;
      if (!id || !['local','shared'].includes(scope)) throw unavailable();
      return invoke('@' + id, ({ manager, managers }) => {
        if (scope === 'shared' && args[2]?.coordinator) {
          const { displayTarget } = managers.lan();
          args[2] = { ...args[2], coordinator: Object.freeze({ displayTarget }) };
        }
        return manager[scope](...args);
      });
    },
    signalProtocol(event) {
      if (!['invalidate','disconnect'].includes(event)) return;
      for (const [key, entry] of active) if (key.startsWith('@'))
        void entry.loading.then(({ manager }) => manager[event]?.()).catch(error => console.error(error.message));
    },
    release(owner) {
      for (const entry of active.values()) void entry.loading.then(({ manager }) => manager.release?.(owner), () => {});
    },
    command(section, args) {
      return invoke(section, ({ api, manager }) => {
        if (!api.command) throw Error('该插件没有命令行入口。');
        return api.command(manager, args);
      });
    },
    supports: section => !!provider(section),
    publicRoute: section => !!provider(section)?.service?.publicRoute,
    serve(section, ...args) {
      return invoke(section, ({ manager }) => {
        if (!provider(section)?.service?.publicRoute) throw unavailable();
        return manager.serve(...args);
      });
    },
    desktop(section, action, value, ui) {
      return invoke(section, async ({ api, manager, route, local }) => {
        const context = { section: local, entryKey: route };
        if (action === 'workspace-resources' && api.resources)
          return { data: await api.resources(manager, context) };
        if (!api.desktop) return { data: await manager.request(action, value) };
        const dialog = ui?.dialog && Object.freeze({
          showOpenDialog: options => ui.dialog.showOpenDialog(ui.window, options),
          showSaveDialog: options => ui.dialog.showSaveDialog(ui.window, options),
        });
        return api.desktop(manager, action, value, { ...context, owner: ui?.owner, dialog });
      });
    },
    guest(ctx) {
      return invoke(ctx.section, async ({ api, manager, managers, route, local }) => {
        const pkg = provider(ctx.section);
        const action = pkg?.actions?.find(a => a.id === ctx.action);
        const run = async request => {
          const grants = request.services[request.section];
          if (!grants?.enabled) return request.json(404, { error: '此栏目未开放。' });
          const services = Object.create(null);
          for (const id of builtInWorkspaces) {
            if (request.services[id]) services[id] = Object.freeze({ ...request.services[id] });
          }
          const targets = new Map();
          for (const key of Object.keys(api.dependencies ?? {})) {
            if (!key.includes('/')) continue;
            const target = resolveEntry(registry(), 'workspaces', key)?.route;
            if (!target || !request.services[target]) continue;
            targets.set(key, target);
            services[key] = Object.freeze({ ...request.services[target] });
          }
          services[local] = Object.freeze({ ...grants });
          const scoped = {
            ...request, section: local, entryKey: route, services: Object.freeze(services),
            targetEditable(key) {
              const current = resolveEntry(registry(), 'workspaces', key)?.route;
              return current && current === targets.get(key) && request.services[current]?.enabled === true &&
                request.services[current]?.edit === true;
            },
            audit: { record(actor, operation, ...rest) {
              const name = operation.startsWith(local + '.') ? operation.slice(local.length + 1) : operation;
              return request.audit.record(actor, route + '.' + name, ...rest);
            } },
          };
          await api.prepare?.(scoped, managers);
          return servePluginRequest(api, manager, scoped);
        };
        if (!action) return run(ctx);
        if (ctx.request.method !== 'POST') return ctx.json(405,{error:'请求方法无效。'});
        const input = await ctx.body(action.maxBytes);
        ctx.ensureCurrentSession();
        return plugins.invoke(pkg.id, action.id, input, {
          surface:'portal',
          session() {
            ctx.ensureCurrentSession();
            return { principal:ctx.token, allows: (publisher, logicalId, entry, permission) =>
              publisher === pkg.publisher && logicalId === pkg.logicalId &&
              entry === 'workspaces/' + localEntry(ctx.section) && ctx.services[ctx.section]?.enabled === true &&
              ctx.services[ctx.section]?.[permission] === true };
          },
          audit: ({outcome}) => ctx.audit.record(ctx.session.visitor,route + '.' + action.id,outcome),
        }, ({authorize}) => run({...ctx, body:async()=>input, ensureCurrentSession:authorize}));

      });
    },
    async close() {
      stopped = true;
      unsubscribe();
      await Promise.allSettled(requests);
      for (const section of active.keys()) retire(section);
      await Promise.allSettled(closing.values());
    },
  };
}

export async function servePluginRequest(api, manager, ctx) {
  const { section, action, request, services, json, body, session, ensureCurrentSession } = ctx;
  const access = services[section];
  if (!access?.enabled) return json(404, { error: '此栏目未开放。' });
  if (request.method !== 'POST' && !(request.method === 'GET' && api.download === action))
    return json(405, { error: '请求方法无效。' });
  ensureCurrentSession();
  if (action === 'workspace-resources' && api.resources) {
    await body();
    ensureCurrentSession();
    const rows = await api.resources(manager, { ...access, portal: true, section, visitor: session.visitor || '', authorize: ensureCurrentSession });
    ensureCurrentSession();
    return json(200, rows);
  }
  if (api.guest) return api.guest(manager, ctx);
  const payload = await body();
  ensureCurrentSession();
  let recorded = false;
  const audit = { record(...args) { recorded = true; return ctx.audit.record(...args); } };
  const requireTargetEdit = (target, label) => {
    ensureCurrentSession();
    if (!services[target]?.enabled || !services[target].edit || ctx.targetEditable && !ctx.targetEditable(target))
      throw Object.assign(new Error('需要' + label + '编辑权限。'), { status: 403 });
  };
  try {
    const result = api.shared
      ? await api.shared(manager, action, payload, { ...ctx, access, audit, requireTargetEdit })
      : await manager.request(action, payload, access);
    ensureCurrentSession();
    if (!recorded && !(api.reads ?? ['get']).includes(action)) audit.record(session.visitor, section + '.' + action, 'ok');
    return json(200, result ?? null);
  } catch (error) {
    if (error.status === 403) audit.record(session.visitor, section + '.' + action, 'denied');
    throw error;
  }
}
