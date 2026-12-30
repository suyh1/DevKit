import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtemp,
  access,
  mkdir,
  writeFile,
  readFile,
  rm,
  realpath,
  cp,
} from "node:fs/promises";
import { createProjectHost } from "./project-host.mjs";
import { createProjectStore } from "./project-store.mjs";
import { createNginxManager } from "./nginx-manager.mjs";
import { createApiWorkspace } from "./api-workspace.mjs";

const freePort = async () => {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
};

async function standaloneFixture(directory) {
  const source = path.dirname(fileURLToPath(import.meta.url));
  for (const folder of ['server', 'shared']) await cp(path.join(source, '..', folder), path.join(directory, folder), { recursive: true, filter: file => !/\.(check|test)\.mjs$/.test(file) });
  const pluginDir = path.join(directory, 'plugins');
  await writeFile(path.join(directory, 'package.json'), '{"type":"module"}');
  await mkdir(path.join(directory, 'dist/.vite'), { recursive: true });
  await writeFile(path.join(directory, 'dist/portal.html'), 'shared portal');
  await writeFile(path.join(directory, 'dist/.vite/manifest.json'), JSON.stringify({ 'portal.html': { file: 'portal.html' } }));
  return { pluginDir };
}

test('standalone service exposes opt-in workspaces without installed npm dependencies', async () => {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), 'devkit-sharing-server-')));
  let child;
  try {
    const { pluginDir } = await standaloneFixture(directory);
    const origin = `http://127.0.0.1:${await freePort()}`;
    const stateFile = path.join(directory, 'configs/sample-clock/state.json');
    await mkdir(path.dirname(stateFile), { recursive: true });
    const broken = '{"jobs":[{"command":"private-task"';
    await writeFile(stateFile, broken);
    const sketchpadFile = path.join(directory, 'configs/collaboration/sketchpad.json');
    await mkdir(path.dirname(sketchpadFile), { recursive: true });
    await writeFile(sketchpadFile, '{');
    child = spawn(process.execPath, [path.join(directory, 'server/start.mjs')], { cwd: tmpdir(), windowsHide: true, env: {
      ...process.env, HOST: '127.0.0.1', PORT: new URL(origin).port, DEVKIT_PROJECT_DATA: path.join(directory, 'configs'), DEVKIT_PLUGIN_DIR: pluginDir,
      DEVKIT_REMOTE_ADMIN_NAME: 'ops', DEVKIT_REMOTE_ADMIN_PASSWORD: 'isolated-test-operator',
      DEVKIT_PROJECT_PASSWORD: 'standalone-test-only', DEVKIT_SHARE_PROJECTS: 'true', DEVKIT_PROJECT_EDIT: 'true',
      DEVKIT_SHARE_SAMPLE_CLOCK: 'true', DEVKIT_SAMPLE_CLOCK_EDIT: 'true',
      DEVKIT_SHARE_NGINX: 'true', DEVKIT_SHARE_HTTP: 'true', DEVKIT_SHARE_JAR: 'true',
      DEVKIT_SHARE_LOGS: 'true', DEVKIT_LOGS_JAR: 'true', DEVKIT_LOGS_NGINX: 'true',
      DEVKIT_SHARE_MONITOR: 'true', DEVKIT_MONITOR_EDIT: 'true', DEVKIT_MONITOR_CONTROL: 'false',
      DEVKIT_JAR_EDIT: 'false', DEVKIT_JAR_CONTROL: 'false', DEVKIT_NGINX_CONTROL: 'false',
      DEVKIT_SHARE_TRANSFER: 'true', DEVKIT_TRANSFER_EDIT: 'true', DEVKIT_SHARE_EXAMPLE: 'true', DEVKIT_SHARE_SKETCHPAD: 'true', DEVKIT_SHARE_DEMO: 'true',
      DEVKIT_SHARE_RELEASES: 'true', DEVKIT_RELEASES_EDIT: 'true', DEVKIT_SHARE_SNIPPETS: 'true', DEVKIT_SNIPPETS_EDIT: 'true',
    } });
    let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
    let ready = false;
    for (let attempt = 0; attempt < 400; attempt++) {
      if (child.exitCode !== null) throw new Error(output);
      try { ready = (await fetch(origin + '/api/projects/session')).ok; } catch {}
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(ready, true, output);
    const login = await fetch(origin + '/api/projects/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{"password":"standalone-test-only"}' });
    const capabilities = await login.json();
    assert.equal(capabilities.remoteAdmin, undefined);
    const named = await fetch(origin + '/api/sharing/login', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ visitor: 'ops', password: 'isolated-test-operator' }),
    });
    const admin = await named.json();
    assert.equal(admin.remoteAdmin, true);
    assert.deepEqual(admin.services, capabilities.services);
    assert.doesNotMatch(await readFile(path.join(directory, 'configs/sharing/sharing.json'), 'utf8'), /isolated-test-operator|remoteAdmin|"ops"/);

    assert.equal(capabilities.shareNginx, true); assert.equal(capabilities.shareHttp, true); assert.equal(capabilities.nginxControl, false);
    assert.deepEqual(capabilities.services.jar, { enabled: true, edit: false, control: false, backend: false });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const post = (route, input = {}) => fetch(origin + '/api/' + route, {
      method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    const installed = async () => {
      const response = await fetch(origin + '/api/official-plugins', { headers: { Cookie: cookie } });
      assert.equal(response.status, 200);
      return (await response.json()).installed.sort();
    };
    for (const retired of ['releases', 'snippets']) {
      assert.equal(Object.hasOwn(capabilities.services, retired), false);
      assert.equal((await post(retired + '/get')).status, 404);
    }
    for (const route of ['http/get-library', 'nginx/get', 'jar/get', 'monitor/get', 'logs/sources', 'transfer/list']) {
      const response = await post(route);
      assert.equal(response.status, 200, await response.text());
    }
    const optional = ['example','sketchpad','demo'];
    const projectStatus = async () => (await fetch(origin + '/api/projects/state', { headers: { Cookie: cookie } })).status;
    assert.equal(await projectStatus(), 200);
    assert.deepEqual(await installed(), []);
    assert.equal((await post('sample-clock/get')).status, 404);
    assert.equal(await readFile(stateFile, 'utf8'), broken);
    assert.doesNotMatch(output, /sample-clock[\\/]state.json|sketchpad.json/);
    for (const section of optional) {
      assert.equal(Object.hasOwn(capabilities.services, section), false, 'Unsigned environment variables cannot create a service');
      const response = await post(section + '/list');
      assert.equal(response.status, 404, section);
      assert.match((await response.json()).error, /启用.*插件/, section);
    }
    assert.ok((await readFile(path.join(directory, 'configs/sharing/sharing.json'), 'utf8')).includes('shareHttp'));
  } finally {
    if (child && child.exitCode === null) { const exited = new Promise(resolve => child.once('exit', resolve)); child.kill(); await exited; }
    assert.equal(path.dirname(directory), await realpath(tmpdir()));
    assert.ok(path.basename(directory).startsWith('devkit-sharing-server-'));
    await rm(directory, { recursive: true, force: true });
  }
});
test("LAN workspaces: opt-in, roles, shared files, conflicts, origin checks and per-session HTTP cancellation", async () => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "devkit-sharing-")),
  );
  const dist = path.join(root, "dist");
  await mkdir(path.join(dist, ".vite"), { recursive: true });
  await writeFile(path.join(dist, "portal.html"), "portal");
  await writeFile(
    path.join(dist, ".vite/manifest.json"),
    JSON.stringify({ "portal.html": { file: "portal.html" } }),
  );
  const store = await createProjectStore(path.join(root, "configs"));
  const nginx = await createNginxManager(path.join(root, "configs"));
  const library = await createApiWorkspace(path.join(root, "configs"));
  const host = await createProjectHost(store, dist, {
    nginx: () => nginx,
    library: () => library,
  });
  const target = http.createServer((req, res) => {
    if (req.url === "/slow") {
      req.on("close", () => res.destroy());
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end('{"id":9007199254740993}');
  });
  await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
  let origin;
  const options = {
    host: "127.0.0.1",
    port: await freePort(),
    password: "sharing-test-only",
    canEdit: false,
  };
  const call = async (route, cookie, payload = {}, source) =>
    fetch(`${origin}${route}`, {
      method: "POST",
      headers: {
        Cookie: cookie || "",
        Origin: source || origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  const start = async (extra) => {
    await host.start({ ...options, ...extra });
    origin = host.status().addresses[0].slice(0, -1);
  };
  const login = async () =>
    (
      await call("/api/projects/login", "", { password: options.password })
    ).headers
      .get("set-cookie")
      .split(";")[0];
  try {
    const conf = path.join(root, "nginx.conf");
    await writeFile(conf, "events {} http {}");
    const state = await nginx.request("get");
    const registered = await nginx.request("upsert", {
      revision: state.revision,
      instance: {
        name: "shared",
        main: conf,
        prefix: root,
        files: [],
        executable: process.env.DEVKIT_NGINX_TEST_EXECUTABLE || "",
        platform: "any",
      },
    });
    const id = registered.instances[0].id;
    await start({});
    let cookie = await login();
    assert.equal((await call("/api/http/get-library", cookie)).status, 404);
    assert.equal((await call("/api/nginx/get", cookie)).status, 404);
    await start({ shareNginx: true, shareHttp: true });
    cookie = await login();
    assert.equal((await call("/api/nginx/get")).status, 401);
    assert.equal(
      (await call("/api/nginx/get", cookie, {}, "http://evil.test")).status,
      403,
    );
    assert.equal(
      (await call("/api/nginx/documents", cookie, { id })).status,
      200,
    );
    assert.equal((await call("/api/http/get-library", cookie)).status, 200);
    for (const route of [
      "/api/http/send",
      "/api/http/save-library",
      "/api/http/restore-library",
      "/api/nginx/save-files",
      "/api/nginx/command",
      ...['create', 'upsert', 'remove', 'detect', 'discover'].map(action => `/api/nginx/${action}`),
    ])
      assert.equal((await call(route, cookie)).status, 403);
    await start({ shareNginx: true, shareHttp: true, canEdit: true });
    cookie = await login();
    for (const action of ["detect", "pick"])
      assert.equal((await call(`/api/nginx/${action}`, cookie)).status, 403);
    const discovered = await call('/api/nginx/discover', cookie, { main: conf });
    assert.equal(discovered.status, 200);
    assert.equal((await discovered.json()).main, conf);
    const original = (await nginx.request('get')).instances[0];
    const revision = (await nginx.request('get')).revision;
    const edited = await call('/api/nginx/upsert', cookie, { revision, instance: { ...original, name: 'remote-host-path' } });
    assert.equal(edited.status, 200);
    assert.equal((await nginx.request('get')).instances[0].name, 'remote-host-path');
    assert.notEqual((await call('/api/nginx/upsert', cookie, { revision, instance: original })).status, 200);
    const destination = path.join(root, 'remote-created');
    await mkdir(destination);
    const created = await call('/api/nginx/create', cookie, { revision: (await nginx.request('get')).revision, name: 'remote-created', platform: 'any', executable: '', directory: destination, mainName: 'nginx.conf', commonName: 'common.conf', port: 8080 });
    assert.equal(created.status, 200);
    const added = (await created.json()).instances.find(instance => instance.name === 'remote-created');
    assert.match(await readFile(path.join(destination, 'nginx.conf'), 'utf8'), /include/);
    const removed = await call('/api/nginx/remove', cookie, { id: added.id, revision: (await nginx.request('get')).revision, forgetOnly: true });
    assert.equal(removed.status, 200);
    assert.match(await readFile(path.join(destination, 'nginx.conf'), 'utf8'), /include/);
    assert.equal(
      (await call("/api/nginx/command", cookie, { id, command: "test" }))
        .status,
      403,
    );
    const files = (
      await (await call("/api/nginx/documents", cookie, { id })).json()
    ).files;
    const changed = files.map((file) => ({
      ...file,
      content: "events {} http { # LAN\n }",
    }));
    assert.equal(
      (await call("/api/nginx/save-files", cookie, { id, files: changed }))
        .status,
      200,
    );
    assert.match(await readFile(conf, "utf8"), /LAN/);
    assert.notEqual(
      (await call("/api/nginx/save-files", cookie, { id, files: changed }))
        .status,
      200,
    );
    const initial = await library.get();
    assert.equal(
      (
        await call("/api/http/save-library", cookie, {
          data: initial.state,
          revision: initial.state.revision,
        })
      ).status,
      200,
    );
    assert.notEqual(
      (
        await call("/api/http/save-library", cookie, {
          data: initial.state,
          revision: initial.state.revision,
        })
      ).status,
      200,
    );
    const base = `http://127.0.0.1:${target.address().port}`;
    const response = await call("/api/http/send", cookie, {
      id: "echo",
      request: { url: base, method: "GET", headers: {}, timeout: 2000 },
    });
    assert.equal(response.status, 200);
    assert.match((await response.json()).body, /9007199254740993/);
    const second = await login();
    const pending = call("/api/http/send", cookie, {
      id: "same-id",
      request: {
        url: base + "/slow",
        method: "GET",
        headers: {},
        timeout: 4000,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(
      await (await call("/api/http/cancel", second, { id: "same-id" })).json(),
      false,
    );
    assert.equal(
      await (await call("/api/http/cancel", cookie, { id: "same-id" })).json(),
      true,
    );
    assert.match((await (await pending).json()).error, /取消/);
    const pendingLogout = call("/api/http/send", cookie, {
      id: "logout",
      request: {
        url: base + "/slow",
        method: "GET",
        headers: {},
        timeout: 4000,
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    await call("/api/projects/logout", cookie);
    assert.match((await (await pendingLogout).json()).error, /取消/);
    assert.equal((await call("/api/http/get-library", cookie)).status, 401);
    await start({ shareNginx: true, canEdit: true, nginxControl: true });
    cookie = await login();
    assert.equal(
      (
        await call("/api/nginx/command", cookie, {
          id: "missing",
          command: "test",
        })
      ).status,
      400,
    );
    if (process.env.DEVKIT_NGINX_TEST_EXECUTABLE) {
      for (const command of ["test", "start", "reload", "stop"]) {
        const result = await (
          await call("/api/nginx/command", cookie, { id, command })
        ).json();
        assert.equal(result.ok, true, JSON.stringify(result));
      }
    }
  } finally {
    if (process.env.DEVKIT_NGINX_TEST_EXECUTABLE) {
      const state = await nginx.request("get");
      for (const instance of state.instances)
        await nginx
          .request("command", { id: instance.id, command: "stop" })
          .catch(() => {});
    }
    await host.stop();
    target.closeAllConnections();
    await new Promise((resolve) => target.close(resolve));
    await library.close();
    await nginx.close();
    await store.close();
    assert.equal(path.dirname(root), await realpath(tmpdir()));
    assert.ok(path.basename(root).startsWith("devkit-sharing-"));
    await rm(root, { recursive: true, force: true });
  }
});

test('optional workspaces retry after failure, share in-flight creation and retain the healthy manager', async () => {
  const { workspaceLoader } = await import('./workspace-loader.mjs');
  let attempts = 0;
  const optionalData = workspaceLoader('测试服务', 'sample-clock/state.json', async () => {
    if (++attempts === 1) throw new SyntaxError();
    return {};
  });
  await Promise.all([assert.rejects(optionalData.load(), { status: 503 }), assert.rejects(optionalData.load(), { status: 503 })]);
  assert.equal(optionalData.current(), undefined);
  const [left, right] = await Promise.all([optionalData.load(), optionalData.load()]);
  assert.equal(left, right);
  assert.equal(await optionalData.load(), left);
  assert.equal(attempts, 2);
});

test('standalone cold starts isolate damaged data from absent plugins and leave unused collaboration storage untouched', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'devkit-deferred-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { pluginDir } = await standaloneFixture(directory);
  {
    const data = path.join(directory, 'missing');
    const optionalData = path.join(data, 'sample-clock/state.json');
    await mkdir(path.dirname(optionalData), { recursive: true });
    await writeFile(optionalData, '{"jobs":[null]}');
    const origin = `http://127.0.0.1:${await freePort()}`;
    const child = spawn(process.execPath, [path.join(directory, 'server/start.mjs')], { windowsHide: true, env: {
      ...process.env, HOST: '127.0.0.1', PORT: new URL(origin).port, DEVKIT_PROJECT_DATA: data, DEVKIT_PLUGIN_DIR: pluginDir,
      DEVKIT_PROJECT_PASSWORD: 'test-startup-only', DEVKIT_SHARE_PROJECTS: 'true', DEVKIT_SHARE_SAMPLE_CLOCK: 'true',
      DEVKIT_SHARE_TRANSFER: 'false', DEVKIT_SHARE_DEMO: 'true', DEVKIT_SHARE_SKETCHPAD: 'true',
    } });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    try {
      await t.waitFor(() => assert.match(output, /DevKit shared workspaces/), { timeout: 20_000 });
      const login = await fetch(origin + '/api/projects/login', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'test-startup-only' }),
      });
      assert.equal(login.status, 200, output);
      const headers = { Origin: origin, Cookie: login.headers.get('set-cookie').split(';')[0], 'Content-Type': 'application/json' };
      const post = route => fetch(origin + '/api/' + route, { method: 'POST', headers, body: '{}' });
      assert.equal((await fetch(origin + '/api/projects/state', { headers })).status, 200);
      assert.equal((await post('sketchpad/list')).status, 404);
      assert.equal((await post('transfer/list')).status, 404);
      await assert.rejects(access(path.join(data, 'collaboration')), { code: 'ENOENT' });
      assert.equal((await post('sample-clock/get')).status, 404);
      assert.doesNotMatch(output, /sample-clock[\\/]state.json/);
      assert.equal(await readFile(optionalData, 'utf8'), '{"jobs":[null]}');
    } finally {
      if (child.exitCode === null) {
        const exited = new Promise(resolve => child.once('exit', resolve));
        child.kill();
        await exited;
      }
    }
  }
});
