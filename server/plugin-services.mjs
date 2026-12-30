import { browseHostDisk } from './host-disk.mjs';
import { sharingDeclarations } from '../shared/sharing.mjs';
import { builtInWorkspaces, createPluginRegistry, localEntry, resolveEntry } from '../shared/workspace-plugins.mjs';
import * as records from './collab-record.mjs';
import { sshExec } from './ssh-exec.mjs';
import { withDeadline } from './lan-probe.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import { entryKey } from '../shared/plugin-contract-v2.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { atomicFile, atomicJsonUpdates } from './atomic-file.mjs';
import { configGroup } from './config-layout.mjs';
import { displayLocalTimestamp, localFileTimestamp } from '../shared/file-timestamp.mjs';
import { workspaceLoader } from './workspace-loader.mjs';
import { acquireWorkspaceLease } from './workspace-lease.mjs';
import { buildShellCommand, decodeShellOutput } from './shell-output.mjs';
import { createAuditLog, createSharingAudit } from './sharing-visitors.mjs';
import { jobRunner } from './backend-launch.mjs';
import { redactLogResult } from './log-redaction.mjs';
import { openSharedFile, isInside } from './file-share-browser.mjs';
import { sshCall } from './lan-ssh.mjs';
import { webTransferLimit, useSftp } from './lan-sftp.mjs';
import { openProtocol, protocolDevices } from './protocol-driver-host.mjs';
import { prepareSshModule } from './ssh-workspace-deploy.mjs';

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
    openSharedFile, isInside, sshCall, useSftp,
    prepareSshModule: (client, preferred, slot, check) =>
      prepareSshModule(store, owner, client, preferred, slot, check),
    openProtocol: store ? (connection, options) => openProtocol(connection, options, store) : openProtocol,
    protocolDevices: store ? mode => protocolDevices(mode, store) : protocolDevices,
    zipBindings: kind => kind === 'zip' ? import('yazl') : import('@zip.js/zip.js'),
  });
}

const unavailable = () => Object.assign(new Error('此栏目缺少可用的后台服务，请安装并启用与当前接口匹配的插件。'), { status: 404 });

// The same dispatcher runs in Electron and in the standalone server. Revision
// changes close old resources before initialization of their replacement.
export function createPluginServices({ plugins, directory, managers = {} }) {
  const auditLog = createSharingAudit(directory);
  // Coalesce stream activity and anonymous traffic by signed entry and
  // outcome. Never persist URL secrets, request values or session tokens.
  const repeated = new Map();
  let auditDirectory;
  async function recordLocal(surface, key, outcome, frequent) {
    try { await (auditDirectory ??= configGroup(directory, 'sharing')); }
    catch { auditDirectory = undefined; console.error('后台操作审计目录不可用。'); return; }
    const actor = surface === 'anonymous' ? '匿名访问' : surface === 'cli' ? '本机命令行' : '本机';
    if (!frequent) return auditLog.record(actor, key, outcome);
    const group = surface + ':' + key + ':' + outcome;
    const previous = repeated.get(group);
    if (previous && Date.now() - previous.at < 60_000) { previous.count++; return; }
    if (previous?.count) auditLog.record(actor, key, outcome, '重复 ' + previous.count + ' 次');
    if (repeated.size >= 512 && !previous) {
      const [entry, old] = repeated.entries().next().value;
      if (old.count) auditLog.record(old.actor, old.key, old.outcome, '重复 ' + old.count + ' 次');
      repeated.delete(entry);
    }
    repeated.set(group, { at: Date.now(), count: 0, actor, key, outcome });
    return auditLog.record(actor, key, outcome);
  }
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
  const callers = new AsyncLocalStorage();
  const denied = () => { throw Object.assign(Error('此操作未获授权。'), { status: 403 }); };
  const tooLarge = () => { throw Object.assign(Error('输入超出大小限制。'), { status: 413 }); };

  // Only trusted transports construct a call. Never use client-provided
  // access, principal, entry, size or publication flags to make a decision.
  async function invoke(section, work, call, activation) {
    if (!section.startsWith('@') && section.includes('/'))
      section = resolveEntry(registry(), 'workspaces', section)?.route ?? section;
    const item = !stopped && provider(section);
    if (!item) throw unavailable();
    const pending = plugins.withPlugin(item.id, async () => {
      if (activation && (stopped || started.get(section) !== activation)) return;
      if (stopped || provider(section)?.sha256 !== item.sha256) throw unavailable();
      if (activation) {
        if (item.service.background && background?.(section)) return get(section, item);
        return;
      }
      const { action, surface, method = 'POST', protocol, visitor, enabled, parent } = call;
      const group = protocol ? 'protocols' : 'workspaces';
      const local = localEntry(protocol || section);
      const route = entryKey(item, group, local);
      const target = resolveEntry(registry(), group, route)?.route;
      const rule = plugins.serviceAction(item.id, item.sha256, group + '/' + local, action);
      const actor = visitor?.session?.visitor ?? '';
      const token = visitor?.token;
      const operation = route + '.' + (rule?.id ?? 'unknown');
      const profile = protocol && item.sessionProfiles?.find(s => s.slot === local);
      const link = protocol && item.portalAccess?.find(s => s.group === 'protocols' && s.slot === local &&
        s.operations && Object.hasOwn(s.operations, action));
      const frequent = protocol || surface === 'anonymous' || !rule?.write;
      let recorded = false;
      const audit = { record(_actor, reported, ...rest) {
        const name = String(reported).startsWith(local + '.') ? reported.slice(local.length + 1) : reported;
        if (name === action) {
          if (recorded) return;
          recorded = true;
        }
        return visitor?.audit?.record(actor, rule ? route + '.' + name : operation, ...rest);
      } };
      function authorize() {
        parent?.authorize();
        const current = resolveEntry(registry(), group, route);
        if (stopped || !rule?.surfaces.includes(surface) || !current || current.provider !== item.id ||
            current.route !== target || plugins.current(item.id)?.sha256 !== item.sha256) return denied();
        if (surface === 'anonymous' && (!item.service.publicRoute || !enabled?.())) throw unavailable();
        if (protocol && (visitor ? !link : !profile?.localRoutes?.includes(action))) return denied();
        if (visitor) {
          visitor.ensureCurrentSession();
          const access = protocol ? visitor.access : visitor.services[target];
          if (!token || token !== visitor.token || !access?.enabled) return denied();
          const allowed = key => Object.hasOwn(access, key) && access[key] === true;
          if (link && (!link.grants.every(allowed) || !(link.operations[action].grants ?? []).every(allowed))) return denied();
          if (!rule.permission.every(allowed) || rule.anyPermission.length && !rule.anyPermission.some(allowed)) return denied();
        } else if (surface === 'portal') return denied();
      }
      try {
        authorize();
        if (!rule.methods.includes(method)) throw Object.assign(Error('请求方法无效。'), { status: 405 });
        const input = call.read ? await call.read(rule.maxBytes) : call.input;
        let binary = 0;
        const text = JSON.stringify(input ?? {}, (_, value) => {
          if (!ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer)) return value;
          binary += value.byteLength;
          return null;
        });
        if (binary + Buffer.byteLength(text) > rule.maxBytes) tooLarge();
        authorize();
        const service = await get(section, item);
        authorize();
        const context = { input, authorize, audit, rule, entryKey: route,
          owner: rule.scope === 'own' ? token : undefined };
        const result = await callers.run({ visitor, authorize, item }, () => work(service, context));
        authorize();
        if (!visitor) await recordLocal(surface, operation, 'ok', frequent);
        if (visitor?.audit && !recorded && rule.write) audit.record(actor, action, 'ok');
        return result;
      } catch (error) {
        const outcome = [401,403,404].includes(error.status) ? 'denied' : 'failed';
        if (!visitor) await recordLocal(surface, operation, outcome, frequent);
        if (visitor?.audit && !recorded) audit.record(actor, action, outcome);
        throw error;
      }
    }, activation?.revision);
    requests.add(pending);
    try { return await pending; } finally { requests.delete(pending); }
  }
  const call = (section, action, input) => invoke(section,
    ({ manager }, { authorize }) => manager.request(action, input, { authorize, ensureCurrentSession: authorize }),
    { surface: 'service', action, input });
  function dependencies(pkg, declared, suffix) {
    const denied = () => { throw Object.assign(Error('未声明的工作区操作。'), { status: 403 }); };
    function checkBuiltIn(section, action) {
      const caller = callers.getStore();
      if (!caller?.visitor) return;
      caller.authorize();
      const rights = caller.visitor.services;
      if (!rights[section]?.enabled || action === 'log-tail' && !(rights.logs?.enabled && rights.logs[section])) return denied();
    }
    const allowed = (section, action) => Object.hasOwn(declared, section) &&
      Array.isArray(declared[section]) && declared[section].includes(action);
    const read = (section, actions) => () => {
      const manager = managers[section]?.();
      return manager && Object.freeze({
        request(action, ...args) {
          if (!allowed(section, action) || !actions.includes(action)) return denied();
          checkBuiltIn(section, action);
          const caller = callers.getStore();
          if (section === 'monitor' && caller?.visitor) {
            const { services, projectAllow } = caller.visitor;
            return manager.request(action, args[0], {
              allowProjects: services.projects?.enabled === true, projectAllow,
              allowEdit: false, allowWebhook: false, ensureCurrentSession: caller.authorize,
            });
          }
          return manager.request(action, ...args);
        },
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
        request(action, input) {
          const parent = callers.getStore();
          if (!allowed(section, action) || !section.includes('/') || parent?.item.id !== pkg.id ||
              parent.item.sha256 !== pkg.sha256) return denied();
          const { visitor } = parent;
          return invoke(section, ({ api, manager }, { authorize, owner }) => {
            const actor = visitor ? visitor.session.visitor || '共享访客' : '本机';
            const access = { authorize, ensureCurrentSession: authorize, actor, owner };
            return api.dependency ? api.dependency(manager, action, input, access) : manager.request(action, input, access);
          }, { surface: 'plugin', action, input, parent, visitor });
        },
      }),
      jar: read('jar', ['get', 'statuses', 'log-tail']),
      nginx: read('nginx', ['get', 'statuses']),
      monitor: read('monitor', ['get']),
      opsHub: () => Object.freeze({
        request(section, action, ...args) {
          if (!builtInWorkspaces.has(section) || action !== 'get' || !allowed(section, action)) return denied();
          checkBuiltIn(section, action);
          return managers.opsHub?.()?.request(section, action, ...args);
        },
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
    const { revisions, registry, plugins:available = [] } = plugins.snapshot({deferDisabled:true});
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
        void invoke(section, undefined, undefined, activation).catch(error => console.error('插件后台启动失败', section, error.message));
      }
    }
  }
  const unsubscribe = plugins.onChange(refresh);
  return {
    registry, auditLog,
    declarations() { registry(); return declarations ?? {}; },
    start(allowed = () => true) { background = allowed; refresh(); },
    call,
    protocol(protocol, scope, action, input, transport) {
      const id = resolveEntry(registry(), 'protocols', protocol)?.provider;
      if (!id || !['local','shared'].includes(scope)) throw unavailable();
      const shared = scope === 'shared';
      return invoke('@' + id, ({ manager, managers }, { authorize }) => {
        if (!shared) return manager.local(action, input, { authorize });
        const { displayTarget } = managers.lan();
        return manager.shared(action, input, { ...transport, coordinator: Object.freeze({ displayTarget }),
          ensureCurrentSession: authorize, authorize });
      }, { surface: shared ? 'portal' : 'desktop', action, input, protocol, visitor: shared ? transport : undefined });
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
      return invoke(section, ({ api }, { authorize }) => {
        if (!api.command) throw Error('该插件没有命令行入口。');
        const manager = Object.freeze({ request(action, input) {
          return invoke(section, ({ manager }) => manager.request(action, input),
            { action, input, surface: 'cli', parent: { authorize } });
        } });
        return api.command(manager, args);
      }, { surface: 'cli', action: 'command', input: args });
    },
    supports: section => !!provider(section),
    publicRoute: section => !!provider(section)?.service?.publicRoute,
    serve(section, request, response, url, enabled) {
      return invoke(section, ({ manager }, { authorize, rule }) => {
        if (Number(request.headers['content-length']) > rule.maxBytes) tooLarge();
        const stream = Readable.from((async function* () {
          let size = 0;
          for await (const chunk of request) {
            authorize();
            size += chunk.length;
            if (size > rule.maxBytes) tooLarge();
            yield chunk;
          }
        })(), { objectMode: false });
        const { headers, method } = request;
        return manager.serve(Object.assign(stream, { headers, method, url: request.url }), response, url,
          () => { authorize(); return true; });
      }, { surface: 'anonymous', action: 'public', method: request.method, enabled });
    },
    desktop(section, action, input, ui) {
      return invoke(section, async ({ api, manager, route, local }, { authorize }) => {
        const context = { section: local, entryKey: route, authorize, ensureCurrentSession: authorize };
        if (action === 'workspace-resources' && api.resources)
          return { data: await api.resources(manager, context) };
        if (!api.desktop) return { data: await manager.request(action, input) };
        const dialog = ui?.dialog && Object.freeze({
          showOpenDialog: options => ui.dialog.showOpenDialog(ui.window, options),
          showSaveDialog: options => ui.dialog.showSaveDialog(ui.window, options),
        });
        return api.desktop(manager, action, input, { ...context, owner: ui?.owner, dialog });
      }, { surface: 'desktop', action, input });
    },
    async guest(ctx) {
      if (!ctx.services[ctx.section]?.enabled) return ctx.json(404, { error: '此栏目未开放。' });
      const method = ctx.request.method;
      return invoke(ctx.section, async ({ api, manager, managers, route, local }, { input, audit, authorize, owner }) => {
        // Reachable only through a signed action with this entry's own operation grants.
        if (ctx.action === 'browse-host-path') {
          if (!ctx.session?.visitor || ctx.session.remoteAdmin !== true)
            return ctx.json(403, { error: '仅完整远程管理员可以浏览主机目录。' });
          if (!['directory', 'file'].includes(input?.kind)) return ctx.json(400, { error: '请选择文件或目录。' });
          const result = await browseHostDisk(input.directory, await realpath(directory), authorize, input.kind);
          authorize();
          return ctx.json(200, result);
        }
        const permissionsByEntry = new Map();
        for (const id of builtInWorkspaces) {
          if (ctx.services[id]) permissionsByEntry.set(id, Object.freeze({ ...ctx.services[id] }));
        }
        const targets = new Map();
        for (const key of Object.keys(api.dependencies ?? {})) {
          if (!key.includes('/')) continue;
          const target = resolveEntry(registry(), 'workspaces', key)?.route;
          if (!target || !ctx.services[target]) continue;
          targets.set(key, target);
          permissionsByEntry.set(key, Object.freeze({ ...ctx.services[target] }));
        }
        const target = resolveEntry(registry(), 'workspaces', route).route;
        permissionsByEntry.set(local, Object.freeze({ ...ctx.services[target] }));
        const services = Object.fromEntries(permissionsByEntry);
        // The raw project allow-list is host-private and only applies when
        // resolving a built-in dependency on behalf of the caller.
        const { projectAllow: _privateScope, ...publicContext } = ctx;
        const scoped = {
          ...publicContext, section: local, entryKey: route, services: Object.freeze(services), audit, owner,
          body: async () => input, ensureCurrentSession: authorize,
          json(status, data) {
            authorize();
            if (status >= 400) audit.record(ctx.session.visitor, ctx.action, status === 403 ? 'denied' : 'failed');
            return ctx.json(status, data);
          },
          targetGranted(key, permission) {
            const current = resolveEntry(registry(), 'workspaces', key)?.route;
            return current && current === targets.get(key) && ctx.services[current]?.enabled === true &&
              Object.hasOwn(ctx.services[current], permission) && ctx.services[current][permission] === true;
          },
        };
        await api.prepare?.(scoped, managers);
        authorize();
        return servePluginRequest(api, manager, scoped);
      }, { surface: 'portal', action: ctx.action, method, visitor: ctx,
        read: limit => method === 'GET' ? Object.fromEntries(ctx.url.searchParams) : ctx.body(limit) });
    },
    async close() {
      stopped = true;
      unsubscribe();
      await Promise.allSettled(requests);
      for (const section of active.keys()) retire(section);
      await Promise.allSettled(closing.values());
      for (const { actor, key, outcome, count } of repeated.values()) {
        if (count) auditLog.record(actor, key, outcome, '重复 ' + count + ' 次');
      }
      repeated.clear();
      await auditLog.flush();
    },
  };
}

export async function servePluginRequest(api, manager, ctx) {
  const { section, action, request, services, json, body, session, ensureCurrentSession } = ctx;
  const access = Object.freeze({ ...services[section], owner: ctx.owner, authorize: ensureCurrentSession, ensureCurrentSession });
  if (!access.enabled) return json(404, { error: '此栏目未开放。' });
  if (request.method !== 'POST' && !(request.method === 'GET' && api.download === action))
    return json(405, { error: '请求方法无效。' });
  ensureCurrentSession();
  if (action === 'workspace-resources' && api.resources) {
    await body();
    ensureCurrentSession();
    const rows = await api.resources(manager, { ...access, portal: true, section, remoteAdmin: session.remoteAdmin === true, visitor: session.visitor || '', authorize: ensureCurrentSession });
    ensureCurrentSession();
    return json(200, rows);
  }
  if (api.guest) return api.guest(manager, ctx);
  const payload = await body();
  ensureCurrentSession();
  let recorded = false;
  const audit = { record(...args) { recorded = true; return ctx.audit.record(...args); } };
  const requireTargetPermission = (target, permission, label) => {
    ensureCurrentSession();
    const rights = services[target];
    if (!rights?.enabled || !Object.hasOwn(rights, permission) || rights[permission] !== true ||
        !ctx.targetGranted?.(target, permission))
      throw Object.assign(new Error('需要' + label + '权限。'), { status: 403 });
  };
  try {
    const result = api.shared
      ? await api.shared(manager, action, payload, { ...ctx, access, audit, requireTargetPermission })
      : await manager.request(action, payload, access);
    ensureCurrentSession();
    if (!recorded && !(api.reads ?? ['get']).includes(action)) audit.record(session.visitor, section + '.' + action, 'ok');
    return json(200, result ?? null);
  } catch (error) {
    if (error.status === 403) audit.record(session.visitor, section + '.' + action, 'denied');
    throw error;
  }
}
