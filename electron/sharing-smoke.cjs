const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { pathToFileURL } = require("node:url");
app.on("window-all-closed", () => {});
const root = path.resolve(__dirname, "..");
const appRoot = process.env.DEVKIT_TEST_APP || root;
const load = (file) => import(pathToFileURL(path.join(appRoot, file)).href);
let window, host, store, nginx, library, target, directory;
let requestCount = 0;
app
  .whenReady()
  .then(async () => {
    const watchdog = setTimeout(() => {
      console.error("Sharing UI test exceeded 60 seconds.");
      app.exit(1);
    }, 60_000);
    try {
      directory = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), "devkit-sharing-ui-")),
      );
      store = await (
        await load("server/project-store.mjs")
      ).createProjectStore(directory);
      nginx = await (
        await load("server/nginx-manager.mjs")
      ).createNginxManager(directory);
      library = await (
        await load("server/api-workspace.mjs")
      ).createApiWorkspace(directory);
      host = await (
        await load("server/project-host.mjs")
      ).createProjectHost(store, path.join(appRoot, "dist"), {
        nginx: () => nginx,
        library: () => library,
      });
      target = http.createServer((_req, res) => {
        requestCount++;
        res.setHeader("Content-Type", "application/json");
        res.end('{"ok":true}');
      });
      await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
      const { initialApiState, newApiEndpoint } = await load(
        "shared/api-workspace.mjs",
      );
      const endpoint = {
        ...newApiEndpoint("echo"),
        name: "共享回显接口",
        path: "/",
      };
      endpoint.responses[0].schema =
        '{"type":"object","required":["ok"],"properties":{"ok":{"type":"boolean"}}}';
      await library.save(
        {
          ...initialApiState(),
          projects: [
            {
              id: "shared",
              name: "共享API项目",
              description: "",
              baseUrl: `http://127.0.0.1:${target.address().port}`,
              groups: ["zeta", "alpha", "账户", "订单", "Beta"],
              environments: [],
              endpoints: [
                endpoint,
                { ...newApiEndpoint("lookup", "alpha"), name: "查询用户", path: "/lookup" },
                { ...newApiEndpoint("create", "alpha"), name: "创建用户", path: "/create" },
                { ...newApiEndpoint("status", "zeta"), name: "服务状态", path: "/status" },
              ],
            },
          ],
        },
        0,
      );
      const conf = path.join(directory, "nginx.conf");
      await fs.writeFile(conf, "events {} http { server { listen 8080; } }");
      await nginx.request("upsert", {
        revision: 0,
        instance: {
          name: "共享Nginx",
          main: conf,
          files: [],
          prefix: directory,
          executable: "",
          platform: "any",
        },
      });
      const portServer = http.createServer();
      await new Promise((resolve) =>
        portServer.listen(0, "127.0.0.1", resolve),
      );
      const port = portServer.address().port;
      await new Promise((resolve) => portServer.close(resolve));
      const options = {
        host: process.env.DEVKIT_PORTAL_LOOPBACK === "1" ? "127.0.0.1" : "0.0.0.0",
        port,
        password: "sharing-ui-test",
        canEdit: true,
        shareNginx: true,
        shareHttp: true,
      };
      await host.start(options);
      const url = host.status().addresses[0];
      window = new BrowserWindow({
        show: false,
        width: 1360,
        height: 900,
        webPreferences: {
          backgroundThrottling: false,
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
        },
      });
      window.webContents.on("will-prevent-unload", (event) =>
        event.preventDefault(),
      );
      const errors = [];
      window.webContents.on("console-message", (event) => {
        if (event.level === "error") errors.push(event.message);
      });
      const js = async (code) => {
        try { return await window.webContents.executeJavaScript(code, true); }
        catch (error) { throw new Error(`Sharing UI check failed: ${code}\n${errors.join("\n")}`, { cause: error }); }
      };
      const wait = async (expression) => {
        for (let i = 0; i < 100; i++) {
          if (await js(expression)) return;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error(
          `Timed out: ${expression}\n${await js("document.body.innerText")}\n${errors.join("\n")}`,
        );
      };
      const click = async (text, selector = "button") => {
        if (selector === ".portal-navigation button") {
          await js("document.querySelector('.portal-menu-button').click()");
          await wait("!!document.querySelector('.portal-drawer[open]')");
        }
        const code = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim()===${JSON.stringify(text)})`;
        await wait(`!!${code}`);
        await js(`${code}.click()`);
      };
      const login = async (blockedStorage = false, visitor = "", hash = "") => {
        console.log("Loading shared portal:", url);
        await window.loadURL(url + (hash ? '?scope-check=1' + hash : ''));
        await wait(
          '!!document.querySelector(".portal-login button[type=submit]:not(:disabled)")',
        );
        await js(`document.querySelector('.portal-login-form [value=${visitor ? "visitor" : "shared"}]').click()`);
        await js(
          `Object.defineProperty(crypto,'randomUUID',{value:undefined,configurable:true});let input=document.querySelector('input[type=password]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'sharing-ui-test');input.dispatchEvent(new Event('input',{bubbles:true}));`,
        );
        if (visitor) await js(`(()=>{const name=document.querySelector('#visitor-login-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(name,${JSON.stringify(visitor)});name.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        if (blockedStorage)
          await js(
            `Storage.prototype.getItem=()=>{throw new Error("test blocked preferences")};Storage.prototype.setItem=()=>{throw new Error("test blocked preferences")};true`,
          );
        await click("登录");
        await wait('!!document.querySelector(".portal-drawer nav")');
      };
      await login();
      assert.equal(
        await js('document.querySelectorAll(".portal-appearance").length'),
        1,
      );
      assert.equal(await js(`document.querySelectorAll('select[aria-label="共享页面主题风格"]').length`), 1);
      assert.equal(await js(`document.querySelectorAll('[role=group][aria-label="共享页面主题"]').length`), 1);
      assert.equal(
        await js('document.querySelectorAll(".portal-logout").length'),
        1,
      );
      assert.equal(
        await js(
          '[...document.querySelectorAll(".project-center button")].some(button=>/切换主题|退出/.test(button.textContent))',
        ),
        false,
      );
      await js(
        `document.querySelector('[aria-label="共享页面主题"] button[value=dark]').click()`,
      );
      await wait('document.documentElement.dataset.theme==="dark"');
      console.log("Portal login passed; checking shared API.");
      await click("HTTP 调试", ".portal-navigation button");
      await click("接口项目", ".http-product-tabs button");
      await wait(
        'document.querySelector(".api-workspace")?.textContent.includes("共享API项目")',
      );
      const folderNames = () => js(
        'Array.from(document.querySelectorAll(".api-folder summary span"), item => item.textContent)',
      );
      const searchApi = (value) => js(`(() => {
        const input = document.querySelector('input[aria-label="搜索API接口"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);
      const fullDirectory = ["未分组", "订单", "账户", "alpha", "Beta", "zeta"];
      assert.deepEqual(await folderNames(), fullDirectory);
      await searchApi(" LOOKUP ");
      assert.deepEqual(await folderNames(), ["alpha"]);
      assert.equal(await js('document.querySelector(".api-folder summary small")?.textContent'), "1");
      assert.equal(await js('document.querySelector(".api-folder .api-tree-item strong")?.textContent'), "查询用户");
      await searchApi("不存在的接口");
      assert.deepEqual(await folderNames(), []);
      assert.equal(await js('document.querySelector(".api-empty-note")?.textContent'), "没有匹配的接口。");
      await searchApi("");
      assert.deepEqual(await folderNames(), fullDirectory);
      await click("运行调试");
      await click("发送API请求");
      await wait('!!document.querySelector(".api-live-response")');
      await wait(
        'document.querySelector(".api-live-response")?.textContent.includes("200")',
      );
      await js(
        `[...document.querySelectorAll('.api-debug button')].find(e=>e.textContent.trim().startsWith('校验 '))?.click()`,
      );
      await wait(
        'document.querySelector(".api-checks")?.textContent.includes("JSON Schema")',
      );
      assert.ok(
        await js(
          `[...document.querySelectorAll('.api-checks li')].some(e=>e.textContent.includes('JSON Schema')&&e.dataset.result==='pass')`,
        ),
        "Schema worker runs from portal manifest assets",
      );
      await click("Nginx 配置", ".portal-navigation button");
      await wait(
        'document.querySelector(".ng-instance-heading")?.textContent.includes("共享Nginx")',
      );
      await wait('!document.querySelector(".ng-busy") && [...document.querySelectorAll(".ng-center button:enabled")].some(e=>e.textContent.trim()==="添加实例")');
      assert.equal(
        await js(
          `[...document.querySelectorAll('.ng-center button')].find(e=>e.textContent.trim()==='重载').disabled`,
        ),
        true,
      );
      assert.equal(
        await js(
          `[...document.querySelectorAll('.ng-center button')].find(e=>e.textContent.trim()==='添加实例').disabled`,
        ),
        false,
      );
      await click("全文", ".ng-mode button");
      await wait(
        'document.querySelector(".ng-source .cm-content")?.textContent.includes("listen 8080")',
      );
      await wait('!document.querySelector(".ng-busy")');
      await js('document.querySelector(".ng-source .cm-content").focus()');
      window.webContents.sendInputEvent({
        type: "keyDown",
        keyCode: "A",
        modifiers: ["control"],
      });
      window.webContents.sendInputEvent({
        type: "keyUp",
        keyCode: "A",
        modifiers: ["control"],
      });
      await window.webContents.insertText(
        "events {} http { server { listen 8081; } }",
      );
      await wait(
        `[...document.querySelectorAll('.ng-center button')].some(e=>e.textContent.trim()==='保存文件 (1)'&&!e.disabled)`,
      );
      await click("保存文件 (1)");
      await wait(
        'document.querySelector(".ng-notice")?.textContent.includes("保存")',
      );
      assert.match(await fs.readFile(conf, "utf8"), /8081/);
      await wait('!document.querySelector(".ng-busy")');
      await js("document.querySelector('.ng-more > button').click()");
      await click("实例设置");
      await wait('!!document.querySelector(".ng-form-modal[open]")');
      assert.equal(
        await js(
          'document.querySelector(".ng-form-modal").textContent.includes("共享主机")',
        ),
        true,
      );
      assert.equal(
        await js(
          '[...document.querySelectorAll(".ng-form-modal button")].filter(e=>/^(选择|选择目录|选择附属文件)$/.test(e.textContent.trim())&&e.getClientRects().length>0).length',
        ),
        0,
      );
      const remoteMain = path.join(directory, "remote-path.conf");
      await fs.writeFile(
        remoteMain,
        "events {} http { server { listen 8082; } }",
      );
      await js(
        `(()=>{const input=[...document.querySelectorAll('.ng-instance-form label')].find(e=>e.textContent.startsWith('主配置文件')).querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(remoteMain)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`,
      );
      await click("保存实例");
      await wait(
        '!document.querySelector(".ng-form-modal[open]")&&!document.querySelector(".ng-busy")',
      );
      assert.equal((await nginx.request("get")).instances[0].main, remoteMain);
      await click("添加实例");
      await wait('!!document.querySelector(".ng-form-modal[open]")');
      await click("取消", ".ng-form-modal button");
      await wait('!document.querySelector(".ng-form-modal[open]")');
      window.showInactive();
      await new Promise((resolve) => setTimeout(resolve, 600));
      const output = path.join(root, "artifacts", "sharing-smoke");
      await fs.mkdir(output, { recursive: true });
      await fs.writeFile(
        path.join(output, "nginx-editor.png"),
        (await window.webContents.capturePage()).toPNG(),
      );
      await host.start({ ...options, canEdit: false });
      await login();
      await click("HTTP 调试", ".portal-navigation button");
      await click("接口项目", ".http-product-tabs button");
      await wait(
        'document.querySelector(".api-workspace")?.textContent.includes("共享API项目")',
      );
      assert.equal(
        await js(
          `![...document.querySelectorAll('.http-api-toolbar button')].some(e=>e.textContent.trim()==='新建API项目')`,
        ),
        true,
      );
      await click("运行调试");
      await wait('document.querySelector(".api-debug .preview-note")?.textContent.includes("未授予从主机发送请求的权限")');
      assert.equal(await js('!!document.querySelector(".api-request-bar .run-button")'), false);
      await click("Nginx 配置", ".portal-navigation button");
      await click("全文", ".ng-mode button");
      await wait('!!document.querySelector(".ng-source .cm-content")');
      assert.equal(
        await js(
          '!!document.querySelector(".ng-source .code-editor.is-readonly")',
        ),
        true,
      );
      const before = await js(
        'document.querySelector(".ng-source .cm-content").textContent',
      );
      await js('document.querySelector(".ng-source .cm-content").focus()');
      window.webContents.sendInputEvent({ type: "char", keyCode: "x" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(
        await js(
          'document.querySelector(".ng-source .cm-content").textContent',
        ),
        before,
      );
      for (const [width, theme] of [
        [1360, "dark"],
        [390, "light"],
      ]) {
        window.setSize(width, 900);
        await js(
          `document.documentElement.dataset.theme=${JSON.stringify(theme)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 300));
        await wait('!document.querySelector(".ng-busy")');
        assert.equal(
          await js("document.documentElement.scrollWidth<=innerWidth"),
          true,
          `${width}px portal overflow`,
        );
        await fs.writeFile(
          path.join(output, `viewer-${width}-${theme}.png`),
          (await window.webContents.capturePage()).toPNG(),
        );
      }
      console.log(
        "Portal computed colors:",
        await js(
          'JSON.stringify({surface:getComputedStyle(document.documentElement).getPropertyValue("--surface"),button:getComputedStyle(document.querySelector(".portal-navigation button")).backgroundColor,text:getComputedStyle(document.querySelector(".ng-instance-heading :is(h1,h2)")).color})',
        ),
      );
      // Only HTTP is open: saving definitions and sending requests are independent.
      const onlyHttp = (send) => ({
        projects: { enabled: false },
        nginx: { enabled: false },
        http: { enabled: true, edit: !send, send },
      });
      for (const send of [false, true]) {
        await host.start({ ...options, services: onlyHttp(send) });
        await login();
        await click("接口项目", ".http-product-tabs button");
        await wait('!!document.querySelector(".api-workspace")');
        assert.deepEqual(
          await js(
            '[...document.querySelectorAll(".portal-drawer nav .portal-nav-row > button:first-child")].map(button=>button.textContent.trim())',
          ),
          ["HTTP 调试"],
        );
        assert.equal(
          await js(
            'document.querySelector(".project-center")===null&&document.querySelector(".ng-center")===null',
          ),
          true,
        );
        await wait(
          'document.querySelector(".api-workspace")?.textContent.includes("共享API项目")',
        );
        assert.equal(
          await js(
            '![...document.querySelectorAll(".http-api-toolbar button")].some(e=>e.textContent.trim()==="新建API项目" && !e.disabled)',
          ),
          send,
        );
        await click("运行调试");
        await wait('!!document.querySelector(".api-debug .api-request-bar")');
        assert.equal(await js('!!document.querySelector(".api-request-bar .run-button:enabled")'), send);
        if (send) {
          await click("发送API请求");
          await wait('!!document.querySelector(".api-live-response")');
        }
        const beforeGeneration = requestCount;
        await click("生成请求代码");
        await wait(
          'document.querySelector("dialog[open] .cm-content")?.textContent.includes("fetch(")',
        );
        await js(
          '(()=>{const input=document.querySelector("select[aria-label=请求代码格式]");Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(input,"curl");input.dispatchEvent(new Event("change",{bubbles:true}));})()',
        );
        await wait(
          'document.querySelector("dialog[open] .cm-content")?.textContent.includes("curl --request")',
        );
        assert.equal(requestCount, beforeGeneration);
        await js(
          'document.querySelector("button[aria-label=关闭请求代码]").click()',
        );
        await wait('!document.querySelector("dialog[open]")');
      }
      // Expired sessions reopen authentication while preserving the existing workspace.
      await host.start({ ...options, services: onlyHttp(true) });
      await click("发送API请求");
      await wait(
        '!!document.querySelector("dialog[open] input[type=password]")',
      );
      assert.equal(
        await js('!!document.querySelector(".api-workspace")'),
        true,
      );
      await js(
        'document.querySelector("button[aria-label=关闭重新登录提示]").click()',
      );
      await wait('!document.querySelector("dialog[open]")');
      await login();
      await click("退出登录", ".portal-bar button");
      await wait('!!document.querySelector(".confirm-dialog[open]")');
      await click("取消", ".confirm-dialog button");
      await wait('!document.querySelector("dialog[open]")');
      assert.equal(
        await js('!!document.querySelector(".portal-drawer nav")'),
        true,
      );
      await click("退出登录", ".portal-bar button");
      await click("退出", ".confirm-dialog button");
      await wait('!!document.querySelector(".portal-login")');
      assert.equal(
        await js('document.querySelector(".api-workspace")===null'),
        true,
      );
      for (const module of ["projects", "nginx"]) {
        const services = {
          projects: { enabled: module === "projects", edit: module === "projects" },
          nginx: { enabled: module === "nginx" },
          http: { enabled: false },
        };
        await host.start({ ...options, services });
        await login(module === "projects");
        await wait(
          module === "projects"
            ? '!!document.querySelector(".project-center")'
            : '!!document.querySelector(".ng-detail")',
        );
        assert.equal(
          await js(
            'document.querySelectorAll(".portal-drawer nav .portal-nav-row > button:first-child").length',
          ),
          1,
        );
        assert.equal(
          await js('document.querySelectorAll(".portal-appearance").length'),
          1,
        );
        assert.equal(
          await js('document.querySelectorAll(".portal-logout").length'),
          1,
        );
        if(module==='projects') {
          await wait('[...document.querySelectorAll(".project-center button")].some(e=>e.textContent.trim()==="添加项目")');
          const readOnly = { ...services, projects: { enabled: true, edit: false } };
          await host.start({ ...options, services: readOnly });
          await js('document.querySelector(".pc-refresh").click()');
          await wait('!!document.querySelector("dialog[open] input[type=password]")');
          await js('(()=>{const input=document.querySelector("dialog[open] input[type=password]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"sharing-ui-test");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
          await click('登录','dialog[open] button');
          await wait('!document.querySelector("dialog[open]")');
          await wait('document.querySelector(".portal-access summary")?.textContent.includes("只读")');
          await wait('![...document.querySelectorAll(".project-center button")].some(e=>e.textContent.trim()==="添加项目"&&e.getClientRects().length>0&&!e.disabled)');
        }
      }
      // The same visitor can be reassigned without changing any service flags.
      // Reauth must replace the project list and the global search index.
      const sample = await store.get();
      sample.profiles[0].projects = ['orders', 'reports'].map(id => ({
        id, name: 'Scope-' + id, code: id, group: '', description: '', query: [],
        url: 'https://example.invalid/' + id, enabled: true,
      }));
      await store.save(sample, sample.revision);
      const services = { projects: { enabled: true, edit: true, probe: true }, nginx: { enabled: false }, http: { enabled: false } };
      const authorize = allow => host.start({ ...options, services, allowDefault: false, visitors: [{
        name: 'scope-reader', password: options.password, services, projectScope: { version: 1, mode: 'selected', allow },
      }] });
      await authorize(['default:orders']);
      await login(false, 'scope-reader', '#projects/default%3Areports');
      await wait('document.querySelector(".pc-card")?.textContent.includes("Scope-orders")');
      await wait('document.querySelector(".pc-notice")?.textContent.includes("当前访客无权访问")');
      assert.equal(await js('document.body.innerText.includes("Scope-reports")'), false);
      const checkSearch = async (visible, hidden) => {
        await js('document.querySelector("[data-search-capsule]").click()');
        await wait('!!document.querySelector(".command-search input")');
        await js('(()=>{const input=document.querySelector(".command-search input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Scope-");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
        await wait(`document.querySelector(".command-results")?.textContent.includes(${JSON.stringify(visible)})`);
        assert.equal(await js(`document.querySelector(".command-results").textContent.includes(${JSON.stringify(hidden)})`), false);
        await js('document.querySelector(".command-search button").click()');
        await wait('!document.querySelector(".command-dialog[open]")');
      };
      await checkSearch("Scope-orders", "Scope-reports");
      await authorize(['default:reports']);
      await js('document.querySelector(".pc-refresh").click()');
      await wait('!!document.querySelector("dialog[open] input[type=password]") && !document.querySelector(".project-center")');
      await js('(()=>{const input=document.querySelector("#visitor-login-password");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"sharing-ui-test");input.dispatchEvent(new Event("input",{bubbles:true}));})()');
      await click("登录", "dialog[open] button");
      await wait('document.querySelector(".pc-card")?.textContent.includes("Scope-reports")');
      assert.equal(await js('document.body.innerText.includes("Scope-orders")'), false);
      await checkSearch("Scope-reports", "Scope-orders");
      assert.deepEqual(errors, []);
      console.log(
        "LAN browser UI passed: login, shared API docs, host send, Schema worker, Nginx source, editor/viewer permissions, HTTP-origin IDs, light/dark and narrow layout.",
      );
    } finally {
      clearTimeout(watchdog);
      window?.destroy();
      await host?.stop();
      await library?.close();
      await nginx?.close();
      await store?.close();
      if (target) {
        target.closeAllConnections();
        await new Promise((resolve) => target.close(resolve));
      }
      if (directory) {
        assert.equal(path.dirname(directory), await fs.realpath(os.tmpdir()));
        assert.ok(path.basename(directory).startsWith("devkit-sharing-ui-"));
        await fs.rm(directory, { recursive: true, force: true });
      }
    }
  })
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
