import { readFile, readdir, mkdtemp, mkdir, writeFile, cp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { pathToFileURL } from 'node:url';
import net from "node:net";
import assert from "node:assert/strict";
import { root } from "./desktop-files.mjs";
import { sha256, verifyReleaseReadmes, verifyReleaseSearch } from "./release-integrity.mjs";
import { randomBytes } from 'node:crypto';
const builtPluginCatalog = path.join(root, 'official-plugins.json');
const manifest = JSON.parse(
  await readFile(path.join(root, "package.json"), "utf8"),
);
const release = path.join(root, `artifacts/release-${manifest.version}`);
const identity = JSON.parse(
  await readFile(path.join(release, "project-server.json"), "utf8"),
);
assert.equal(
  sha256(await readFile(path.join(release, identity.name))),
  identity.sha256,
);
const temporary = await realpath(tmpdir());
const folder = await mkdtemp(path.join(temporary, 'devkit-project-server-check-'));
const installation = path.join(folder, "first");
async function extractFixture() {
  await mkdir(installation);
  const python =
    process.env.DEVKIT_PYTHON ||
    (process.platform === "win32" ? "python" : "python3");
  execFileSync(
    python,
    [
      "-c",
      `import sys,zipfile
from pathlib import Path
target=Path(sys.argv[2]).resolve()
with zipfile.ZipFile(sys.argv[1]) as z:
 assert z.testzip() is None
 assert not any(name.startswith(('node_modules/@serialport/', 'node_modules/@faker-js/', 'node_modules/modern-tar/', 'node_modules/basic-ftp/', 'server/linux-manual/')) or name.endswith(('.node', '.devkit-plugin')) for name in z.namelist())
 for name in z.namelist():
  assert chr(92) not in name and (target/name).resolve().is_relative_to(target)
 z.extractall(target)`,
      path.join(release, identity.name),
      installation,
    ],
    { windowsHide: true },
  );
  await verifyReleaseReadmes(root, installation);
  await verifyReleaseSearch(root, path.join(installation, 'dist'));
  const zip = 'node_modules/@zip.js/zip.js';
  const workers = ['zip-module.wasm', 'zip-web-worker-native.js', 'zip-web-worker.js'];
  assert.deepEqual((await readdir(path.join(installation, zip, 'dist'))).sort(), workers);
  for (const name of ['LICENSE', 'index.js', 'index.cjs', ...workers.map(file => 'dist/' + file)]) {
    assert.equal(sha256(await readFile(path.join(installation, zip, name))), sha256(await readFile(path.join(root, zip, name))), name);
  }
  assert.equal(typeof (await import(pathToFileURL(path.join(installation, 'node_modules/ssh2/lib/index.js')).href)).default.Client, 'function');
  assert.equal(typeof (await import(pathToFileURL(path.join(installation, 'node_modules/yazl/index.js')).href)).default.ZipFile, 'function');
  assert.equal(typeof (await import(pathToFileURL(path.join(installation, 'server/project-archive.mjs')).href)).createProjectArchive, 'function');
  const catalog = await readFile(path.join(installation, 'official-plugins.json'));
  assert.deepEqual(catalog, await readFile(builtPluginCatalog));
  assert.equal(sha256(catalog), identity.pluginCatalogSha256);
}
const password = "portable-check-password-only";
async function freePort() {
  return new Promise((resolve) => {
    const socket = net.createServer();
    socket.listen(0, "127.0.0.1", () => {
      const port = socket.address().port;
      socket.close(() => resolve(port));
    });
  });
}
async function launch(directory, reusePassword = false, excludePort) {
  let port = await freePort();
  while (port === excludePort) port = await freePort();
  const env = {
    ...process.env,
    HOST: "127.0.0.1",
    PORT: String(port),
    DEVKIT_PROJECT_PASSWORD: password,
    DEVKIT_PROJECT_EDIT: "true",
    DEVKIT_SHARE_PROJECTS: "true",
    DEVKIT_CONFIG_BACKUP: "true",
    DEVKIT_NGINX_EDIT: "true",
    DEVKIT_HTTP_EDIT: "true",
    DEVKIT_SHARE_NGINX: 'true',
    DEVKIT_SHARE_HTTP: 'true',
    DEVKIT_SHARE_PROJECT_TODOS: 'true',
    DEVKIT_PROJECT_TODOS_EDIT: 'true',
    DEVKIT_PLUGIN_DIR: path.join(directory, 'configs.plugins'),
    DEVKIT_NGINX_CONTROL: 'false',
  };
  delete env.DEVKIT_PROJECT_DATA;
  if (reusePassword) delete env.DEVKIT_PROJECT_PASSWORD;
  const child = spawn(
    process.execPath,
    [path.join(directory, "server/start.mjs")],
    { cwd: root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        if ((await fetch(base + "/api/projects/session")).ok) break;
      } catch {}
      if (child.exitCode !== null || attempt > 100)
        throw new Error(output || "Standalone host did not start");
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    const response = await fetch(base + "/api/projects/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ password }),
    });
    assert.equal(response.status, 200);
    const capabilities = await response.json();
    assert.equal(capabilities.shareNginx, true);
    assert.equal(capabilities.shareHttp, true);
    assert.equal(capabilities.nginxControl, false);
    const cookie = response.headers.get("set-cookie").split(";")[0];
    const request = async (route, method = "GET", body) => {
      const response = await fetch(base + "/api/projects/" + route, {
        method,
        headers: {
          Cookie: cookie,
          Origin: base,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      assert.ok(
        response.ok,
        `${route}: ${response.status} ${await response.clone().text()}`,
      );
      return response.json();
    };
    const workspace = async (module, action, payload = {}) => {
      const result = await fetch(`${base}/api/${module}/${action}`, { method: 'POST', headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      assert.ok(result.ok, await result.clone().text());
      return result.json();
    };
    return { child, base, request, workspace, authenticated: (route, method = 'GET') => fetch(base + route, { method, headers: { Cookie: cookie, Origin: base } }), output: () => output };
  } catch (error) {
    child.kill();
    throw error;
  }
}
async function stop(host) {
  if (host.child.exitCode !== null) return;
  const exit = once(host.child, "exit");
  host.child.kill();
  await exit;
}
let host;
try {
  await extractFixture();
  host = await launch(installation);
  const plugin = JSON.parse(await readFile(path.join(installation, 'official-plugins.json'), 'utf8')).plugins.find(item => item.id === 'project-todos');
  const configurePlugin = (...args) => execFileSync(process.execPath, [path.join(installation, 'server/start.mjs'), '--plugins', ...args], {
    env: { ...process.env, DEVKIT_PLUGIN_DIR: path.join(installation, 'configs.plugins') }, windowsHide: true, stdio: 'pipe',
  });
  const asset = '/official-plugins/assets/project-todos/ui.js';
  assert.equal((await host.authenticated(asset)).status, 404);
  assert.equal((await host.authenticated('/api/project-todos/get', 'POST')).status, 404);
  if (process.argv.includes('--with-plugins')) {
    const { testPackage } = await import('./test-plugins.mjs');
    const formatter = '/official-plugins/assets/code-format/tool.js';
    configurePlugin('import', await testPackage('code-format'));
    assert.equal((await fetch(host.base + formatter)).status, 401);
    assert.equal((await host.authenticated(formatter)).status, 404);
    const guestPlugins = await (await host.authenticated('/api/official-plugins')).json();
    assert.ok(!guestPlugins.installed.includes('code-format'));
    assert.ok(!Object.hasOwn(guestPlugins.revisions, 'code-format'));
    configurePlugin('uninstall', 'code-format');
    const search = '/official-plugins/assets/task-search/';
    assert.equal((await host.authenticated(search + 'worker.js')).status, 404);
    configurePlugin('import', await testPackage('task-search'));
    assert.equal((await fetch(host.base + search + 'worker.js')).status, 401);
    assert.equal((await (await host.authenticated('/api/official-plugins')).json()).searchId, 'task-search');
    const worker = await host.authenticated(search + 'worker.js');
    assert.equal(worker.status, 200);
    assert.match(worker.headers.get('content-security-policy'), /wasm-unsafe-eval/);
    assert.equal((await host.authenticated(search + 'ort.wasm')).headers.get('content-type'), 'application/wasm');
    assert.equal((await host.authenticated(search + 'bge-small-zh-v1.5/onnx/model_quantized.onnx')).status, 200);
    assert.equal((await host.authenticated(search + 'plugin.json')).status, 404);
    configurePlugin('disable', 'task-search');
    assert.equal((await host.authenticated(search + 'worker.js')).status, 404);
    configurePlugin('uninstall', 'task-search');
    const archive = await testPackage(plugin.id);
    configurePlugin('folder', path.dirname(archive));
    assert.ok(JSON.parse(configurePlugin('offline', '--json')).packages.some(p => p.plugin?.id === plugin.id));
    configurePlugin('install', plugin.id, '--offline');
    configurePlugin('folder', '--clear');
    assert.equal(JSON.parse(configurePlugin('offline', '--json')).folder, '');
    assert.equal((await fetch(host.base + asset)).status, 401);
    assert.equal((await host.authenticated(asset)).status, 200);
    assert.equal((await host.authenticated('/official-plugins/assets/project-todos/server/todo-lists.mjs')).status, 404);
    assert.equal((await host.authenticated('/api/official-plugins', 'POST')).status, 405);
    const todo = await host.workspace('project-todos', 'create', { name: '独立服务清单', body: '☐ 保存安装前后的数据' });
    configurePlugin('uninstall', 'project-todos');
    assert.equal((await host.authenticated('/api/project-todos/get', 'POST')).status, 404);
    configurePlugin('import', archive);
    assert.equal((await host.workspace('project-todos', 'get')).documents[0].id, todo.selectedId);
  }
  // Download through the authorized portal of the actual unpacked service, then
  // preview and restore on a clean host with no installed packages.
  const response = await host.authenticated('/api/sharing/configs.zip');
  assert.equal(response.status, 200);
  const source = path.join(folder, 'configs.zip'), restored = path.join(folder, 'restored');
  await writeFile(source, new Uint8Array(await response.arrayBuffer()));
  const restore = (...args) => execFileSync(process.execPath,
    [path.join(installation,'server/start.mjs'),'--restore-configs',source,...args], {
      env: { ...process.env, DEVKIT_PROJECT_DATA:restored, DEVKIT_PLUGIN_DIR:restored + '.plugins' },
      encoding:'utf8', windowsHide:true,
    });
  const report = restore('--preview');
  assert.match(report,/未替换配置/);
  if (process.argv.includes('--with-plugins')) assert.match(report,/project-todos.*尚未安装/);
  assert.match(restore(),/已恢复 configs.zip/);
  await assert.rejects(realpath(restored + '.plugins'), { code:'ENOENT' });
  let state = await host.request("state");
  state.profiles[0].projects.push({
    id: "portable",
    code: "portable",
    name: "目录迁移验收",
    group: "验收",
    description: "",
    url: "https://example.test/project?fixed=yes#route",
    enabled: true,
    query: [],
  });
  state = await host.request("state", "PUT", {
    data: state,
    revision: state.revision,
  });
  await host.request("backup", "POST", { name: "可迁移快照" });
  assert.equal(
    JSON.parse(
      await readFile(path.join(installation, `configs/projects/profile-${Buffer.from(state.profiles[0].id).toString("hex")}.json`), "utf8"),
    ).projects[0].name,
    "目录迁移验收",
  );
  assert.equal((await fetch(host.base + "/index.html")).status, 404);
  assert.equal((await fetch(host.base + "/")).status, 200);
  const api = await host.workspace('http', 'get-library');
  await host.workspace('http', 'save-library', { revision: api.state.revision, data: api.state });
  const configDirectory = path.join(installation, 'nginx-fixture');
  await mkdir(configDirectory);
  const instances = await host.workspace('nginx', 'get');
  const registered = await host.workspace('nginx', 'create', { revision: instances.revision, name: '远程主机路径验收', platform: 'any', executable: '', directory: configDirectory, mainName: 'nginx.conf', commonName: 'common.conf', port: 8080 });
  assert.equal(registered.instances[0].main, path.join(configDirectory, 'nginx.conf'));
  assert.match(await readFile(registered.instances[0].main, 'utf8'), /include/);
  await stop(host);
  host = null;
  const copied = path.join(folder, "second");
  await cp(installation, copied, { recursive: true, filter: source => path.basename(source) !== 'configs' });
  await cp(path.join(installation,'configs'),path.join(copied,'configs'),{recursive:true});
  const quickPort = await freePort();
  const token = randomBytes(24).toString('hex');
  await writeFile(path.join(copied, 'configs/sharing/transfer-links.json'), JSON.stringify([{ port: quickPort, token }]));
  host = await launch(copied, true, quickPort);
  const quick = `http://127.0.0.1:${quickPort}/t/${token}/`;
  const build = JSON.parse(await readFile(path.join(copied, 'dist/.vite/manifest.json'), 'utf8'));
  for (const [entry, base] of [['portal.html', host.base + '/'], ['transfer.html', quick]]) {
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes(build[entry].file), entry);
    const visited = new Set();
    async function verifyEntry(key) {
      if (visited.has(key)) return;
      visited.add(key);
      const item = build[key];
      for (const asset of [item.file, ...(item.css || []), ...(item.assets || [])]) {
        const response = await fetch(new URL(asset, base));
        assert.equal(response.status, 200, `${entry} asset: ${asset}`);
        await response.arrayBuffer();
      }
      for (const dependency of [...(item.imports || []), ...(item.dynamicImports || [])]) await verifyEntry(dependency);
    }
    await verifyEntry(entry);
  }
  assert.equal((await fetch(new URL(build['portal.html'].file, quick))).status, 404);
  assert.equal((await fetch(new URL(build['transfer.html'].file, host.base))).status, 404);

  assert.equal((await host.request("state")).profiles[0].projects[0].name, "目录迁移验收");
  assert.equal((await host.request("snapshots"))[0].name, "可迁移快照");
  assert.equal((await host.workspace('http', 'get-library')).state.revision, api.state.revision + 1);
  assert.equal((await host.workspace('nginx', 'get')).instances[0].name, '远程主机路径验收');
  const proof = {
    version: manifest.version,
    zip: identity.name,
    sha256: identity.sha256,
    actualExtractedNodeServer: true,
    defaultConfigsBesideServer: true,
    workingDirectoryIndependent: true,
    copiedConfigsReadable: true,
    snapshotsTransferred: true,
    storedPasswordReused: true,
    allPortalAssets: true,
    allQuickTransferAssets: true,
    isolatedBrowserEntries: true,
    schemaWorkerAsset: true,
    httpWorkspaceSavedAndTransferred: true,
    remoteNginxCreatedOnHost: true,
    desktopEntryBlocked: true,
    network: "127.0.0.1 only",
  };
  await writeFile(
    path.join(release, "project-server-verification.json"),
    JSON.stringify(proof, null, 2) + "\n",
  );
  console.log(JSON.stringify(proof, null, 2));
} finally {
  try {
    if (host) await stop(host);
  } finally {
    const resolved = await realpath(folder);
    if (path.relative(temporary, path.dirname(resolved)) || !path.basename(resolved).startsWith('devkit-project-server-check-')) throw new Error('Unsafe shared service verification directory');
    await rm(folder, { recursive: true, force: true, maxRetries: 2 });
  }
}
