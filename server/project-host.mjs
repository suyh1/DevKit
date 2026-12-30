import { changedVisitors, sameSharingGrants, sharingDeclarations, sharingProviders, visitorName } from '../shared/sharing.mjs';
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { readFile } from "node:fs/promises";
import { randomBytes, createHash, createHmac } from "node:crypto";
import { browserAssets, csp, jsonBody, localAddresses, serveAsset } from './browser-http.mjs';
import { downloadTransfer, transferBody } from './transfer-download.mjs';
import path from "node:path";
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { probeProjects } from "./project-probe.mjs";
import { mergeProjectEdit, projectView } from "./project-access.mjs";
import { createSharedWorkspaces, reservedSessionAction } from './shared-workspaces.mjs';
import { restoredServices, sharingServices, sharingAliases, hasLegacySharing, visitorServices } from '../shared/sharing.mjs';
import { createSharingAudit, matchesPassword, passwordRecord, restoreVisitor, storeVisitor, updateVisitors } from './sharing-visitors.mjs';
import { webTransferLimit } from './lan-sftp.mjs';
import { diskOperation, hostDisk } from './host-disk.mjs';
import { builtInWorkspaces, isEntryKey } from '../shared/workspace-plugins.mjs';
import { portalPluginReads, sharedPluginSnapshot, workspacePluginFor, protocolOperation } from './workspace-plugins.mjs';
import { officialPlugins } from './official-plugins.mjs';

const auditActions = new Set([
  'batch-start', 'batch-cancel', 'guarded-start',
  'dist-commit', 'dist-delete', 'dist-grant', 'dist-revoke', 'dist-protect', 'dist-recover', 'dist-rollback',
  'command', 'replace-begin', 'replace-stage', 'replace-start', 'replace-finish', 'replace-restore',
  'apply-draft', 'restore-backup', 'restore-disk', 'reload-restored', 'save-files', 'config-save',
  'create', 'upsert', 'remove', 'start', 'stop', 'send',
  'save-library', 'restore-library', 'startup-install', 'startup-remove', 'console-claim', 'toggle', 'export',
]);
const lanAuditActions = new Set(['move-host', 'save', 'remove', 'import-connections', 'test', 'diagnose', 'reset-trust', 'terminal-open', 'file-open', 'file-rename', 'file-remove', 'file-mkdir', 'scan-start', 'wake', 'file-upload', 'file-download']);
const sessionCookie = (token, maxAge, secure) => `devkit_project_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
const visitorsFor = settings => settings.visitors || [];
// The shared password and each named visitor have independent grants.
// An ordinary visitor must never fall back to the password's privileges.
const remoteAdministrator = (publication, visitor) => visitor
  ? visitor.remoteAdmin === true
  : publication.allowDefault !== false && !!publication.hash && publication.passwordRemoteAdmin === true;
const tlsFor = settings => settings.tls || null;
function normalizeTls(tls) {
  if (!tls) return null;
  if (![tls.cert, tls.key].every(value => typeof value === 'string' && value.length <= 4096 && !/[\x00-\x1f]/.test(value) && path.isAbsolute(value))) throw new Error('请填写 PEM 证书及私钥的绝对路径。');
  const hostname = typeof tls.hostname === 'string' ? tls.hostname.trim().toLowerCase() : '';
  if (hostname && !(isIP(hostname) === 4 || /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(hostname))) throw new Error('HTTPS 域名必须为有效的主机名或 IPv4 地址。');
  return { cert: tls.cert, key: tls.key, hostname };
}

export async function createProjectHost(store, dist, managers = { nginx: () => null, library: () => null }) {
  const workspaces = createSharedWorkspaces(managers);
  const auditLog = managers.pluginServices?.auditLog ?? createSharingAudit(store.directory);
  let server, activeContext,
    settings = await store.settings();
  settings.visitors = visitorsFor(settings).map(restoreVisitor);
  // Standalone accounts are process-local and never enter the saved visitor list.
  function findVisitor(publication, name) {
    const temporary = managers.runtimeAdministrator;
    return temporary && temporary.name === name ? { ...temporary, services: publication.services } :
      visitorsFor(publication).find(item => item.name === name);
  }
  const scopeKey = randomBytes(32);
  // A guest can resume a draft only for the same account and grant providers.
  // The marker is scoped to this host process and carries no login authority.
  function draftIdentity(publication, visitor, services) {
    const credential = (visitor ?? publication).salt;
    const owners = Object.entries(publication.providers ?? {}).filter(([key]) => {
      const split = key.lastIndexOf('.');
      return services[key]?.enabled || (split > 0 && services[key.slice(0, split)]?.[key.slice(split + 1)]);
    }).sort();
    return { draftIdentity: createHmac('sha256', scopeKey)
      .update(JSON.stringify([visitor?.name ?? '', credential, owners, remoteAdministrator(publication, visitor)])).digest('hex') };
  }
  function scopeIdentity(visitor) {
    if (visitor?.projectScope?.mode !== 'selected') return {};
    return { projectScopeId: createHmac('sha256', scopeKey)
      .update(JSON.stringify([visitor.name, visitor.projectScope])).digest('hex') };
  }
  async function saveSettings(next, input) {
    // Keep only the original grants, without credentials or project contents.
    // Persist the snapshot and the new policy in the same atomic rewrite.
    const migration = !settings.beforeProjectScopes && visitorsFor(settings).some(old =>
      !old.projectScope && next.visitors.some(v => v.name === old.name && v.projectScope));
    if (migration) next.beforeProjectScopes = {
      at: new Date().toISOString(), projects: settings.services?.projects,
      visitors: settings.visitors.map(({ name, services, projectScope }) =>
        ({ name, projects: services.projects, projectScope })),
    };
    const revoked = changedVisitors(settings, next);
    // Explicit password submissions still force reauthentication. Only a
    // verified match may resume a draft once the visitor logs in again.
    for (const item of input?.visitors ?? []) if (item.password) {
      const name = visitorName(item.name);
      if (visitorsFor(settings).some(row => row.name === name)) revoked.add(name);
    }
    await store.saveSettings({ ...next, visitors: next.visitors.map(storeVisitor) });
    if (remoteAdministrator(settings) !== remoteAdministrator(next))
      auditLog.record('', 'password.remote-admin', remoteAdministrator(next) ? 'granted' : 'revoked');
    if (migration) auditLog.record('', 'projects.scope-migration', 'ok');
    for (const visitor of next.visitors) {
      const prior = visitorsFor(settings).find(item => item.name === visitor.name);
      if ((prior?.remoteAdmin === true) !== (visitor.remoteAdmin === true))
        auditLog.record(visitor.name, 'visitor.remote-admin', visitor.remoteAdmin ? 'granted' : 'revoked');
    }
    for (const name of revoked) auditLog.record(name, 'visitor.update', 'revoked');
    return revoked;
  }
  const sessions = new Map(),
    attempts = new Map();
  function revoke(token) {
    managers.collab?.()?.releaseDirect?.(token);
    managers.pluginServices?.release?.(token);
    sessions.get(token)?.abort.abort();
    sessions.delete(token);
    workspaces.release(token);
  }
  function clearSessions() {
    for (const [token, session] of sessions) {
      managers.collab?.()?.releaseDirect?.(token);
      managers.pluginServices?.release?.(token);
      session.abort.abort();
    }
    sessions.clear();
    workspaces.close();
  }
  const readPortalPlugins = portalPluginReads(() => officialPlugins?.runtime());
  const declarations = (plugins = officialPlugins) => managers.pluginServices?.declarations?.() ?? sharingDeclarations(plugins?.runtime()?.registry);
  const fromDisk = (value, schema = declarations()) => restoredServices({ ...value, providers: settings.providers }, schema);
  const status = () => {
    const schema = declarations();
    const current = fromDisk(settings, schema);
    return ({
    running: !!server?.listening,
    port: server?.address()?.port ?? settings.port ?? 8765,
    host: settings.host ?? "0.0.0.0",
    ...sharingAliases(current),
    services: current,
    legacyAccess: hasLegacySharing(settings),
    autoStart: settings.autoStart === true,
    hasPassword: !!settings.hash,
    passwordRemoteAdmin: remoteAdministrator(settings),
    allowDefault: settings.allowDefault !== false,
    tls: tlsFor(settings),
    visitors: visitorsFor(settings).map(({ name, services, projectScope, remoteAdmin }) =>
      ({ name, ...(remoteAdmin === true && { remoteAdmin: true }), services: fromDisk({ services },schema), hasPassword: true, ...(projectScope && { projectScope: structuredClone(projectScope) }) })),
    addresses: server?.listening
      ? (settings.tls?.hostname ? [settings.tls.hostname] : settings.host === "127.0.0.1" ? ["127.0.0.1"] : localAddresses()).map(
          (ip) => `${settings.tls ? 'https' : 'http'}://${ip}:${server.address().port}/`,
        )
      : [],
    directory: store.directory,
  });
  };
  async function stop(disableAutoStart = false) {
    const previous = server;
    server = undefined;
    clearSessions();
    attempts.clear();
    if (previous) {
      previous.disconnectSockets();
      await new Promise((resolve, reject) =>
        previous.close((error) =>
          error && error.code !== "ERR_SERVER_NOT_RUNNING"
            ? reject(error)
            : resolve(),
        ),
      );
    }
    if (disableAutoStart) {
      const next = { ...settings, autoStart: false };
      await saveSettings(next);
      settings = next;
    }
    await auditLog.flush();
    return status();
  }
  async function prepareSettings(input, publish) {
    if (
      !input ||
      !["0.0.0.0", "127.0.0.1"].includes(input.host) ||
      !Number.isInteger(input.port) ||
      input.port < 1 ||
      input.port > 65535
    )
      throw new Error("监听地址、端口或访问权限无效。");
    const schema = declarations();
    const providers = sharingProviders(schema);
    const services = sharingServices(input,schema);
    if (publish && !Object.values(services).some(service => service.enabled)) throw new Error("请至少开放一个共享服务。");
    let next = {
      ...settings,
      host: input.host,
      port: input.port,
      ...sharingAliases(services),
      services, providers, accessVersion: 2,
      autoStart: input.autoStart === true,
      allowDefault: input.allowDefault === undefined ? settings.allowDefault !== false : input.allowDefault === true,
      tls: normalizeTls(input.tls === undefined ? settings.tls : input.tls),
      // Desktop auto-start supplies the saved file. The standalone service
      // omits visitors. Interactive edits never include stored credentials.
      visitors: await updateVisitors(Array.isArray(input.visitors)
        ? input.visitors.map(v => v?.salt && v?.hash ? restoreVisitor(v) : v)
        : input.visitors, visitorsFor(settings).map(v => ({ ...v, services: fromDisk(v,schema) })),schema),
    };
    if (input.password) next = { ...next, ...await passwordRecord(input.password, settings) };
    next.passwordRemoteAdmin = next.allowDefault && !!next.hash && input.passwordRemoteAdmin === true;
    const temporary = managers.runtimeAdministrator;
    if (temporary && next.visitors.some(item => item.name === temporary.name))
      throw Error('临时远程管理员与已有访客重名，请使用独立名称。');
    if (publish && next.allowDefault && !next.hash && !temporary) throw new Error("首次开启共享时请设置至少 8 位访问口令。");
    if (publish && !temporary && !next.allowDefault && !next.visitors.some(visitor => Object.values(visitorServices(services, visitor.services)).some(service => service.enabled))) throw new Error('请给至少一名访客开放一个已启用的共享服务。');
    return next;
  }
  async function saveStopped(input) {
    // Persist even a final revocation without ever publishing an empty policy.
    // A failed write must leave the old listener and configuration intact.
    const autoStart = !server?.listening && input?.autoStart === true;
    const next = await prepareSettings(input, autoStart);
    next.autoStart = autoStart;
    await saveSettings(next);
    settings = next;
    return stop();
  }
  async function start(input) {
    const next = await prepareSettings(input, true);
    const tls = next.tls && { cert: await readFile(next.tls.cert), key: await readFile(next.tls.key), minVersion: 'TLSv1.2' };
    const tlsVersion = tls && createHash('sha256').update(tls.cert).update(tls.key).digest('hex');
    const allowed = await browserAssets(dist, "portal.html");
    const hosts = new Set(["localhost", ...localAddresses(), ...(next.tls?.hostname ? [next.tls.hostname] : [])]);
    if (server?.listening && settings.host === next.host && server.address().port === next.port && tlsVersion === activeContext.tlsVersion) {
      const revoked = await saveSettings(next, input);
      const globalChanged = !!input.password || settings.hash !== next.hash || settings.salt !== next.salt || (settings.allowDefault !== false) !== next.allowDefault ||
        !sameSharingGrants(settings.services, next.services, settings.providers, next.providers);
      const passwordGrantChanged = remoteAdministrator(settings) !== remoteAdministrator(next);
      for (const [token, session] of sessions) {
        if (globalChanged || revoked.has(session.visitor) || (!session.visitor && passwordGrantChanged)) revoke(token);
      }
      settings = next; activeContext.settings = next; activeContext.allowed = allowed; activeContext.hosts = hosts;
      return status();
    }
    const context = { settings: next, allowed, hosts, ready: false, tlsVersion };
    const handler = async (request, response) => {
      // Capture the direct peer while the socket is connected. Neither forwarded
      // headers nor arguments from a service may override this request's address.
      const sourceAddress = request.socket.remoteAddress;
      const audit = {
        record(visitor, action, outcome, detail) {
          return auditLog.record(visitor, action, outcome, detail, sourceAddress);
        },
      };
      const json = (code, value) => {
        response.writeHead(code, {
          "Content-Type": "application/json; charset=utf-8",
        });
        response.end(JSON.stringify(value));
      };
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Content-Security-Policy", csp);
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Frame-Options", "DENY");
      try {
        if (!context.ready) return json(503, { error: "共享设置正在应用，请稍后重试。" });
        const publication = context.settings;
        const secure = !!publication.tls;
        if (secure) response.setHeader('Strict-Transport-Security', 'max-age=86400');
        const sessionPath = urlPath => urlPath.replace(/^\/api\/sharing\//, "/api/projects/");
        if (!request.headers.host) return json(403, { error: "Host required" });
        const origin = `${secure ? 'https' : 'http'}://${request.headers.host}`,
          url = new URL(request.url, origin);
        if (!context.hosts.has(new URL(origin).hostname) || url.origin !== origin)
          return json(403, {
            error: "未知访问地址，请使用共享面板提供的 IP 地址。",
          });
        if (['GET','HEAD'].includes(request.method) && url.pathname.startsWith('/assets/') && context.allowed.has(url.pathname))
          return await serveAsset(dist, url.pathname.slice(1), request, response);
        const token =
          /(?:^|;\s*)devkit_project_session=([a-f0-9]{64})(?:;|$)/.exec(
            request.headers.cookie || "",
          )?.[1];
        const pluginRequest = url.pathname === '/api/official-plugins' || url.pathname.startsWith('/official-plugins/assets/');
        let plugins = officialPlugins;
        if (pluginRequest && request.method === 'GET' && officialPlugins && sessions.has(token)) {
          plugins = await readPortalPlugins();
          if (response.destroyed) return;
          if (context !== activeContext || publication !== context.settings)
            return json(409, { error: '共享设置已变化，请重试。' });
        }
        const schema = declarations(plugins);
        const published = restoredServices(publication, schema);
        const publicSection = /^\/([a-z][a-z0-9-]*)\//.exec(url.pathname)?.[1];
        if (publicSection && published[publicSection]?.enabled && managers.pluginServices?.publicRoute?.(publicSection)) {
          const enabled = () => context === activeContext && context.settings.services[publicSection]?.enabled;
          return await managers.pluginServices.serve(publicSection, request, response, url, enabled);
        }
        if (
          !["GET", "HEAD"].includes(request.method) &&
          request.headers.origin !== origin
        )
          return json(403, { error: "拒绝跨来源操作。" });
        const session = sessions.get(token);
        const visitor = session?.visitor ? findVisitor(publication, session.visitor) : undefined;
        const authorized = !!session && session.expires > Date.now() && (session.visitor ? !!visitor : publication.allowDefault !== false);
        const services = visitor ? visitorServices(published, visitor.services) : published;
        const projectScope = visitor?.projectScope;
        const projectAllow = projectScope?.mode === 'selected' ? new Set(projectScope.allow) : undefined;
        const remoteAdmin = authorized && session.remoteAdmin === true && remoteAdministrator(publication, visitor);
        const next = { services, ...sharingAliases(services), projectAllow, remoteAdmin };
        // Registry availability can change while a visitor edits a draft. Keep
        // the authenticated publication stable until its grants are changed.
        // Only the live intersection above authorizes requests and assets.
        const publishedScope = visitor ? visitorServices(publication.services, visitor.services) : publication.services;
        function guestSnapshot(live, identity, grants, record) {
          const access = { visitor:identity, ...(remoteAdministrator(publication, record) && { remoteAdmin: true }), services:grants, ...scopeIdentity(record), ...draftIdentity(publication, record, grants) };
          const data = { ...sharedPluginSnapshot(plugins, live), access };
          return { ...data, version:createHash('sha256').update(JSON.stringify(data)).digest('hex') };
        }
        function bootstrap(...args) {
          if (request.headers['x-devkit-plugin-snapshot'] !== '1') return {};
          // A damaged registry must not prevent authentication. The normal
          // snapshot endpoint will report the error and allow a retry.
          try { return {pluginSnapshot:guestSnapshot(...args)}; }
          catch { return {}; }
        }
        if (pluginRequest) {
          if (!authorized) return json(401, { error: '请先登录共享工作台。' });
          if (request.method !== 'GET') return json(405, { error: '共享访客只能查看已开放的插件。' });
          if (url.pathname === '/api/official-plugins') {
            const snapshot = guestSnapshot(services, session.visitor, publishedScope, visitor);
            if (request.headers['x-devkit-plugin-version'] === snapshot.version) return json(204);
            return json(200, snapshot);
          }
          const { revisions, searchId } = sharedPluginSnapshot(plugins, services);
          const prefix = searchId && '/official-plugins/assets/' + searchId + '/';
          if (prefix && url.pathname.startsWith(prefix)) {
            const name = url.pathname.slice(prefix.length);
            let file;
            try { file = officialPlugins.publicFile(searchId, name); }
            catch { return json(404, { error: '插件资源未开放。' }); }
            response.setHeader('Cache-Control', 'no-store');
            return await serveAsset(path.dirname(file), path.basename(file), request, response, url.pathname.slice(1));
          }
          const asset = /^\/official-plugins\/assets\/([a-z][a-z0-9-]+)\/(ui\.js|ui\.css)$/.exec(url.pathname);
          if (!asset || !Object.hasOwn(revisions, asset[1])) return json(404, { error: '插件未开放。' });
          let file;
          try { file = officialPlugins.publicFile(asset[1], asset[2]); }
          catch { return json(404, { error: '插件资源未开放。' }); }
          response.setHeader('Cache-Control', 'no-store');
          return await serveAsset(path.dirname(file), path.basename(file), request, response);
        }
        if (session && !authorized) revoke(token);
        function ensureCurrentSession() {
          if (!authorized || sessions.get(token) !== session || session.expires <= Date.now()) throw Object.assign(new Error('请先登录共享工作台。'), { status: 401 });
        }
        if (
          sessionPath(url.pathname) === "/api/projects/session" &&
          request.method === "GET"
        )
          return json(200, {
            authenticated: authorized,
            ...(authorized && { ...sharingAliases(services), services:publishedScope, visitor: session.visitor, ...(remoteAdmin && { remoteAdmin }),
              ...scopeIdentity(visitor), ...draftIdentity(publication, visitor, publishedScope) }),
            ...(authorized && bootstrap(services, session.visitor, publishedScope, visitor)),
            role: authorized && next.canEdit ? "editor" : "viewer",
          });
        async function body(maxBytes = 4_100_000) {
          const limits = {
            '/api/http/save-library': 16_100_000,
          };
          const limit = Number.isSafeInteger(maxBytes) && maxBytes > 0 ? Math.min(maxBytes, 16_100_000) : 4_100_000;
          return jsonBody(request, limits[url.pathname] ?? limit);
        }
        if (
          sessionPath(url.pathname) === "/api/projects/login" &&
          request.method === "POST"
        ) {
          const ip = request.socket.remoteAddress,
            now = Date.now();
          if (attempts.size > 1024)
            for (const [key, value] of attempts)
              if (value.until <= now) attempts.delete(key);
          if (attempts.size > 1024 && !attempts.has(ip))
            return json(429, { error: "请求过多，请稍后重试。" });
          const attempt = attempts.get(ip) || { count: 0, until: now + 60_000 };
          if (attempt.until <= now) {
            attempt.count = 0;
            attempt.until = now + 60_000;
          }
          if (attempt.count >= 5)
            return json(429, { error: "口令尝试过多，请一分钟后重试。" });
          attempt.count++;
          attempts.set(ip, attempt);
          const { password, visitor: entered } = await body();
          if (publication !== context.settings || context !== activeContext) return json(409, { error: '共享设置已变化，请重新提交登录。' });
          const named = entered !== undefined && entered !== '';
          const name = visitorName(entered);
          const account = named
            ? name ? findVisitor(publication, name) : undefined
            : publication.allowDefault !== false && publication.hash ? publication : undefined;
          const matched = await matchesPassword(password, account);
          if (request.aborted || response.destroyed || !server?.listening || publication !== context.settings || context !== activeContext ||
              (authorized && sessions.get(token) !== session))
            return json(409, { error: '共享设置已变化，请重新提交登录。' });
          if (!matched) {
            audit.record(name && account ? name : '', 'session.login', 'denied');
            return json(401, { error: "访客名称或访问口令不正确。" });
          }
          if (session) revoke(token);
          attempts.delete(ip);
          for (const [key, value] of sessions)
            if (value.expires <= now) revoke(key);
          if (sessions.size >= 128) {
            const oldest = sessions.keys().next().value;
            revoke(oldest);
          }
          const created = randomBytes(32).toString("hex");
          const admin = remoteAdministrator(publication, name ? account : undefined) ? { remoteAdmin: true } : {};
          // Internal scope for private plugin resources. Separate it from named
          // accounts and public drafts, and rotate it with the credential.
          const passwordScope = !name && admin.remoteAdmin
            ? { passwordAdminId: createHash('sha256').update('devkit:password-admin:' + publication.salt).digest('hex') }
            : {};
          sessions.set(created, { visitor: name, ...admin, ...passwordScope, expires: now + 8 * 60 * 60 * 1000, abort: new AbortController() });
          const granted = name ? visitorServices(publication.services, account.services) : publication.services;
          const live = restoredServices(publication, declarations());
          const effective = name ? visitorServices(live, account.services) : live;
          audit.record(name, 'session.login', 'ok');
          response.setHeader(
            "Set-Cookie",
            sessionCookie(created, 28800, secure),
          );
          return json(200, {
            authenticated: true,
            ...sharingAliases(granted), services: granted, visitor: name, ...admin, ...scopeIdentity(name ? account : undefined),
            ...draftIdentity(publication, name ? account : undefined, granted),
            ...bootstrap(effective, name, granted, name ? account : undefined),
            role: granted.projects.edit ? "editor" : "viewer",
          });
        }
        if (url.pathname.startsWith("/api/")) {
          if (
            sessionPath(url.pathname) === "/api/projects/logout" &&
            request.method === "POST"
          ) {
            revoke(token);
            if (authorized) audit.record(session.visitor, 'session.logout', 'ok');
            response.setHeader(
              "Set-Cookie",
              sessionCookie('', 0, secure),
            );
            return json(200, {});
          }
          if (!authorized)
            return json(401, { error: "请先登录共享工作台。" });
          const [, , segment, operation] = url.pathname.split('/');
          const expectedScope = request.headers['x-devkit-project-scope'];
          if (expectedScope && (segment === 'projects' || segment === 'monitor') &&
              expectedScope !== (scopeIdentity(visitor).projectScopeId ?? 'full'))
            return json(401, { error: '项目授权已变更，请重新登录。' });
          let section=segment;
          if (segment.includes('%')) {
            const key=segment.replaceAll('%2F','/');
            if (!isEntryKey(key,'workspaces')) return json(404,{error:'共享栏目不存在。'});
            section=managers.pluginServices?.registry?.().entries?.[key]?.route;
            if (!section) return json(404,{error:'共享栏目不可用。'});
          }
          if (Object.hasOwn(services,section) && !services[section].enabled)
            return json(404, {error:'此栏目未开放。'});
          if (officialPlugins && services[section]?.enabled && !builtInWorkspaces.has(section) &&
              !Object.hasOwn((managers.pluginServices?.registry?.() ?? officialPlugins.runtime().registry).workspaces,section))
            return json(404, { error: '此栏目未开放或主机尚未启用对应插件。' });
          // A service dispatcher holds its own lease, including asynchronous
          // downloads. Avoid locking the same revision twice.
          const feature = managers.pluginServices?.supports(section) ? undefined : workspacePluginFor(section, operation, managers.pluginServices?.registry?.());
          if (feature && officialPlugins) {
            if (!services[section]?.enabled || !officialPlugins.has(feature))
              return json(404, { error: '此栏目未开放或主机尚未启用对应插件。' });
            return await officialPlugins.withPlugin(feature, () => { ensureCurrentSession(); return route(); });
          }
          return await route();
          async function route() {
          if (managers.prepare && services[section]?.enabled) {
            await managers.prepare(section, services, operation);
            ensureCurrentSession();
          }
          if (services[section]?.enabled && operation && managers.pluginServices?.supports(section)) {
            return await managers.pluginServices.guest({ section, action: operation, request, response, url, json, body,
              services, session, token, audit, ensureCurrentSession, projectAllow });
          }
          if (url.pathname === '/api/sharing/configs.zip' && request.method === 'GET') {
            if (!services.projects.configBackup) return json(403, { error: '未授予下载工作台配置备份的权限。' });
            const { configArchive } = await import('./config-archive.mjs');
            const closed = new AbortController();
            response.once('close', () => closed.abort());
            const signal = AbortSignal.any([session.abort.signal, closed.signal]);
            const archive = await configArchive(store.directory, signal, officialPlugins);
            try {
              ensureCurrentSession();
              response.setHeader('Content-Type', 'application/zip');
              response.setHeader('Content-Disposition', 'attachment; filename="DevKit-configs.zip"');
              if (archive.pluginWarning) response.setHeader('X-DevKit-Plugin-Inventory', 'partial');
              await pipeline(archive, response, { signal });
              audit.record(session.visitor, 'configs.download', 'ok');
            } finally { archive.destroy(); }
            return;
          }
          const download = /^\/api\/transfer\/download\/([a-f0-9-]{36})$/.exec(url.pathname);
          if (download) {
            if (!services.transfer.enabled) return json(404, { error: '局域网快传未开放。' });
            if (request.method !== 'GET') return json(405, { error: '需要 GET 请求。' });
            const manager = managers.collab?.();
            if (!manager) return json(503, { error: '收件箱暂不可用。' });
            return await downloadTransfer(manager, { id: download[1], ticket: url.searchParams.get('ticket') }, { owner: token, authorize: ensureCurrentSession }, response, session.abort.signal);
          }
          if (url.pathname === '/api/transfer/links-get') {
            if (!services.transfer.enabled) return json(404, { error: '局域网快传未开放。' });
            if (request.method !== 'POST') return json(405, { error: '需要 POST 请求。' });
            ensureCurrentSession();
            return json(200, managers.transferLinks?.()?.status() || []);
          }
          const collaboration = /^\/api\/(transfer)\/([a-z]+)$/.exec(url.pathname);
          if (collaboration) {
            const [, module, action] = collaboration;
            const { enabled, edit } = services[module];
            if (!enabled) return json(404, { error: '此栏目未开放。' });
            if (request.method !== 'POST') return json(405, { error: '需要 POST 请求。' });
            const readOnly = ['list', 'read'].includes(action) || module === 'transfer' && ['unlock', 'claim', 'answer'].includes(action);
            if (!readOnly && !edit) return json(403, { error: '当前访客只有查看权限。' });
            const manager = managers.collab?.();
            if (!manager) return json(503, { error: '共享工具暂不可用。' });
            const input = await transferBody(request, action, body);
            const data = await manager.request(module, action, input, {
              sshAllowed: services['lan-hosts'].enabled && services['lan-hosts'].terminal,
              authorize: ensureCurrentSession, actor: session.visitor || '共享访客', owner: token, publisherSession: token,
            });
            ensureCurrentSession();
            if (!readOnly && !['part', 'begin', 'cancel', 'sweep', 'presence', 'reply'].includes(action)) audit.record(session.visitor, module + '.' + action, 'ok');
            return json(200, data ?? null);
          }
          if (diskOperation(section, operation) && url.pathname === '/api/' + section + '/' + operation) {
            if (request.method !== 'POST') return json(405, { error: '需要 POST 请求。' });
            const closed = new AbortController();
            response.once('close', () => { if (!response.writableFinished) closed.abort(); });
            const signal = AbortSignal.any([session.abort.signal, closed.signal]);
            const result = await hostDisk({
              section, operation, remoteAdmin, services, signal, ensureCurrentSession, directory: store.directory,
              read: () => body(section === 'file-shares' ? 2_000_000 : 65536),
              shares: () => managers.fileShares?.(),
              request: (action, payload, file) => workspaces.request('lan-hosts', action, payload, {
                token, settings: next, declarations: schema, ensureCurrentSession, file,
              }),
              audit: outcome => audit.record(session.visitor, section + '.' + operation, outcome),
            });
            return json(200, result ?? null);
          }
          if (url.pathname.startsWith('/api/file-shares/')) {
            if (!services['file-shares'].enabled) return json(404, { error: '未开放本机文件共享。' });
            const shares = managers.fileShares?.();
            if (!shares) return json(503, { error: '本机文件共享暂不可用。' });
            if (url.pathname === '/api/file-shares/get' && request.method === 'POST') return json(200, shares.get(true));
            if (['sftp-roots', 'sftp-list', 'sftp-upload'].includes(operation) && url.pathname === '/api/file-shares/' + operation) {
              if (request.method !== 'POST') return json(405, { error: '需要 POST 请求。' });
              const lan = services['lan-hosts'];
              if (!lan.enabled || !lan.terminal || !lan.files) return json(403, { error: '未授予终端和文件传输权限。' });
              const input = await body(32768);
              ensureCurrentSession();
              if (operation === 'sftp-roots') return json(200, shares.sftpRoots());
              if (operation === 'sftp-list') {
                const entries = await shares.sftpSource(input?.root, input?.source, ensureCurrentSession);
                ensureCurrentSession();
                return json(200, entries);
              }
              const closed = new AbortController();
              response.once('close', () => { if (!response.writableFinished) closed.abort(); });
              try {
                const result = await shares.sftpSource(input?.root, input?.source, ensureCurrentSession,
                  async ({ handle, info }, stopped) => {
                    if (info.size > BigInt(webTransferLimit))
                      throw Object.assign(new Error('网页单个文件最多 128 MiB。'), { status: 413 });
                    const signal = AbortSignal.any([session.abort.signal, stopped, closed.signal]);
                    signal.throwIfAborted();
                    const stream = handle.createReadStream({ autoClose: false });
                    try {
                      return await workspaces.request('lan-hosts', 'file-upload', {
                        id: input.id, path: input.path, transferId: input.transferId, overwrite: input.overwrite === true,
                      }, {
                        token, settings: next, declarations: schema, ensureCurrentSession,
                        file: { input: stream, name: input.name, signal, sharedSource: true },
                      });
                    } finally { stream.destroy(); }
                  });
                ensureCurrentSession();
                audit.record(session.visitor, 'lan-hosts.file-upload', 'ok');
                return json(200, result);
              } catch (error) {
                audit.record(session.visitor, 'lan-hosts.file-upload', error.status === 404 || error.status === 403 ? 'denied' : 'failed');
                throw error;
              }
            }
            if (!url.pathname.startsWith('/api/file-shares/browse/')) return json(404, { error: '文件共享接口不存在。' });
            try {
              return await shares.browse({ request, response, url, authorize: ensureCurrentSession, sessionSignal: session.abort.signal });
            } catch (error) {
              if (response.destroyed) return;
              if (response.headersSent) { response.destroy(); return; }
              response.removeHeader('Content-Length');
              response.removeHeader('Content-Disposition');
              return json(error.status || 500, { error: error.status ? error.message : '读取共享内容失败。' });
            }
          }
          if (url.pathname.startsWith("/api/projects/") && !next.services.projects.enabled) return json(404, { error: "未开放项目中心共享。" });
          if (
            url.pathname === "/api/projects/state" &&
            request.method === "GET"
          ) {
            const data = await store.get();
            ensureCurrentSession();
            const summary = url.searchParams.get('summary') === '1';
            let visibleMonitors;
            if (!summary && projectAllow && services.monitor.enabled &&
                data.profiles.some(p => p.projects.some(row => row.resources?.monitor && projectAllow.has(p.id + ':' + row.id)))) {
              await managers.prepare?.('monitor', services, 'get');
              ensureCurrentSession();
              visibleMonitors = await managers.monitor?.()?.request('visible-ids', {}, { projectAllow });
              ensureCurrentSession();
            }
            const view = projectView(data, services, projectScope, visibleMonitors);
            if (summary) return json(200, { profiles:view.profiles.map(({id,name,projects}) =>
              ({id,name,projects:projects.map(({id,name}) => ({id,name}))})) });
            return json(200, view);
          }
          if (section === 'net-diag' && operation) {
            const access = services[section];
            if (!access.enabled) return json(404, { error: '此栏目未开放。' });
            if (request.method !== 'POST') return json(405, { error: '需要 POST 请求。' });
            const input = await body();
            ensureCurrentSession();
            const result = await managers.opsHub?.()?.request(section, operation, input,
              { actor: session.visitor || '共享访客', session: token, access, audit });
            ensureCurrentSession();
            return json(200, result ?? null);
          }
          const workspaceRoute = /^\/api\/(nginx|http|jar|monitor|logs|lan-hosts)\/([a-z-]+)$/.exec(url.pathname);
          if (workspaceRoute) {
            if (request.method !== 'POST') return json(405, { error: '需要 POST 请求。' });
            const [, module, action] = workspaceRoute;
            if (module === 'nginx' && action.startsWith('dist-') && !request.socket.encrypted)
              return json(403, { error: '前端部署仅支持 HTTPS 共享连接。' });
            const sessionAction=module==='lan-hosts' && !reservedSessionAction(action) && protocolOperation(
              managers.pluginServices?.registry?.() ?? officialPlugins?.runtime().registry,module,action);
            const upload = module === 'lan-hosts' && (action==='file-upload' || sessionAction?.mode==='upload');
            const download = module === 'lan-hosts' && action === 'file-download';
            const streaming = ['text','binary'].includes(sessionAction?.mode);
            let sessionStream;
            if (streaming) {
              const controller = new AbortController();
              response.once('close', () => { if (!response.writableFinished) controller.abort(); });
              sessionStream = { signal: controller.signal, async write(id, stream, signal, drive, driveNotice) {
                ensureCurrentSession();
                response.writeHead(200, { 'Content-Type': sessionAction.mode === 'binary' ? 'application/octet-stream' : 'text/plain; charset=utf-8', 'X-DevKit-Session': id, 'X-DevKit-File-Access': drive ? '1' : '0', 'X-Accel-Buffering': 'no',
                  ...(remoteAdmin && ['auto', 'configure', 'unsupported'].includes(driveNotice) && { 'X-DevKit-Drive-Notice': driveNotice }) });
                response.flushHeaders();
                audit.record(session.visitor, 'lan-hosts.' + action, 'ok', sessionAction.entryKey);
                await pipeline(Readable.from(stream), response, { signal });
              } };
            }
            let file;
            if (upload || download) {
              const transfers = new AbortController();
              response.once('close', () => { if (!response.writableFinished) transfers.abort(); });
              file = { signal: transfers.signal };
              if (upload) {
                if (request.headers['content-type'] !== 'application/octet-stream') return json(415, { error: '需要二进制文件请求。' });
                if (Number(request.headers['content-length']) > webTransferLimit) return json(413, { error: '网页单个文件最多 128 MiB。' });
                Object.assign(file, { input: request, name: url.searchParams.get('name') });
              } else file.download = async (name, stream, signal) => {
                ensureCurrentSession();
                const encoded = encodeURIComponent(name).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16));
                response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encoded}` });
                if (stream) await pipeline(stream, response, { signal });
                else response.end();
              };
            }
            const payload = upload ? { id: url.searchParams.get('id'), path: url.searchParams.get('path'), transferId: url.searchParams.get('transferId'), overwrite: url.searchParams.get('overwrite') === 'true' } : await body(sessionAction?.maxBytes);
            ensureCurrentSession();
            if (module === 'http' && action === 'send')
              response.once('close', () => { if (!response.writableFinished) workspaces.cancel(token, payload?.id); });
            const key = `${module}.${action}`;
            const audited = module === 'lan-hosts' ? sessionAction?.audit || lanAuditActions.has(action) : auditActions.has(action) || key === 'logs.read' && payload?.raw === true;
            let result;
            try {
              result = await workspaces.request(module, action, payload, { token, settings: next, declarations:schema, file, sessionStream, sessionAction, ensureCurrentSession });
            } catch (error) {
              if (audited && (!streaming || !response.headersSent)) audit.record(session.visitor, key, error.status === 403 || error.status === 404 ? 'denied' : 'failed', sessionAction?.entryKey);
              throw error;
            }
            if (streaming) return;
            if (audited) audit.record(session.visitor, key, result?.ok === false ? 'failed' : 'ok', sessionAction?.entryKey);
            if (download) return;
            ensureCurrentSession();
            return json(200, result);
          }
          const { probe, edit } = services.projects;
          if (url.pathname === "/api/projects/probe" && request.method === "POST") {
            if (!probe) return json(403, { error: "未授予项目探活权限。" });
            const payload = await body();
            ensureCurrentSession();
            const closed = new AbortController();
            response.once('close', () => { if (!response.writableFinished) closed.abort(); });
            const result = await probeProjects(store, payload, AbortSignal.any([session.abort.signal, closed.signal]));
            ensureCurrentSession();
            return json(200, result);
          }
          if (section !== 'projects') return json(404, { error: '此栏目未开放或主机尚未启用对应插件。' });
          if (!edit)
            return json(403, { error: "当前共享为只读模式。" });
          if (
            url.pathname === "/api/projects/state" &&
            request.method === "PUT"
          ) {
            const value = await body();
            ensureCurrentSession();
            const current = await store.get();
            ensureCurrentSession();
            if (current.revision !== value.revision) return json(409, { error: '其他使用者已更新数据，请刷新后合并修改。' });
            const data = mergeProjectEdit(current, value.data, services, value.resourceVersion);
            const saved = await store.save(data, value.revision);
            audit.record(session.visitor, 'projects.save', 'ok');
            ensureCurrentSession();
            return json(200, projectView(saved, services));
          }
          if (
            url.pathname === "/api/projects/snapshots" &&
            request.method === "GET"
          ) {
            const rows = await store.snapshots();
            ensureCurrentSession();
            return json(200, rows);
          }
          if (url.pathname === '/api/projects/snapshot' && request.method === 'POST') {
            const value = await body();
            ensureCurrentSession();
            const data = await store.snapshot(value.id);
            ensureCurrentSession();
            return json(200, projectView(data, services));
          }
          if (
            url.pathname === "/api/projects/backup" &&
            request.method === "POST"
          ) {
            const value = await body();
            ensureCurrentSession();
            const id = await store.backup(value.name);
            audit.record(session.visitor, 'projects.backup', 'ok');
            ensureCurrentSession();
            return json(200, { id });
          }
          if (
            url.pathname === "/api/projects/restore" &&
            request.method === "POST"
          ) {
            const value = await body();
            ensureCurrentSession();
            const restored = await store.restore(value.id, value.revision);
            audit.record(session.visitor, 'projects.restore', 'ok');
            ensureCurrentSession();
            return json(200, projectView(restored, services));
          }
          return json(404, { error: "接口不存在。" });
          }
        }
        if (!["GET", "HEAD"].includes(request.method))
          return json(405, { error: "Method not allowed" });
        const requested = decodeURIComponent(url.pathname);
        if (requested !== "/" && !context.allowed.has(requested))
          return json(404, { error: "这里只提供共享工作台。" });
        const file = requested === "/" ? "portal.html" : requested.slice(1);
        await serveAsset(dist, file, request, response);
      } catch (error) {
        if (!response.headersSent)
          json(error.status || 400, { error: error.message || "请求失败。" });
        else response.end();
      }
    };
    const listener = tls ? https.createServer(tls, handler) : http.createServer(handler);
    const sockets = new Set();
    listener.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
    listener.disconnectSockets = () => { for (const socket of sockets) socket.destroy(); };
    listener.requestTimeout = 15_000;
    listener.headersTimeout = 10_000;
    listener.maxRequestsPerSocket = 100;
    const previous = server;
    // A scope change on the same port cannot bind while the old socket owns it.
    // Keep authentication/settings until the replacement succeeds, and restore on failure.
    const scopeChange = previous?.listening && previous.address().port === next.port;
    const bind = (target, config) => new Promise((resolve, reject) => {
      const done = () => { target.off('error', failed); resolve(); };
      const failed = error => { target.off('listening', done); reject(error); };
      target.once('error', failed); target.once('listening', done);
      target.listen(config.port, config.host);
    });
    const closeListener = async target => {
      target.disconnectSockets();
      await new Promise(resolve => target.close(resolve));
    };
    if (scopeChange) await closeListener(previous);
    try {
      await bind(listener, next);
      await saveSettings(next);
    } catch (error) {
      if (listener.listening) await closeListener(listener);
      if (scopeChange) {
        try { await bind(previous, settings); }
        catch (restoreError) { throw new Error(error.message + '；原监听恢复失败：' + restoreError.message); }
      }
      throw error;
    }
    server = listener; settings = next; activeContext = context; context.ready = true;
    clearSessions(); attempts.clear();
    if (previous?.listening) await closeListener(previous);
    return status();
  }
  let lifecycle = Promise.resolve();
  const serialized = work => { const result = lifecycle.then(work); lifecycle = result.catch(() => {}); return result; };
  return { status, audit: auditLog.recent, start: input => serialized(() => start(input)),
    saveStopped: input => serialized(() => saveStopped(input)), stop: disable => serialized(() => stop(disable)) };
}
