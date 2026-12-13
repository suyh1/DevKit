const { app, BrowserWindow, clipboard } = require("electron");
const { checkClipboard, preserveClipboard, pressClipboardKey } = require('./remote-clipboard-smoke.cjs');
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
app.on("window-all-closed", () => {});
let window, fixture;
app
  .whenReady()
  .then(async () => {
    const restoreClipboard = await preserveClipboard();
    const timeout = setTimeout(() => {
      console.error("Portal interaction check timed out");
      app.exit(1);
    }, 240000);
    const output = path.resolve("artifacts/portal-regression");
    try {
      await fs.mkdir(output, { recursive: true });
      fixture = await (
        await import("./portal-fixture.mjs")
      ).portalFixture(process.env.DEVKIT_TEST_APP || process.cwd(),
        process.argv.includes('--plugins-only') || process.env.DEVKIT_PORTAL_LOOPBACK === '1'
          ? { bindAddress: '127.0.0.1' } : undefined);
      const readSnapshot = fixture.plugins.snapshot;
      const {samples}=require('./theme-fixtures.cjs');
      fixture.plugins.snapshot=()=>({...readSnapshot(),extensions:samples.map(e=>({...e,sharedWith:['portal']}))});
      const scrollData = await fixture.store.get();
      scrollData.profiles.push(...Array.from({ length: 29 }, (_, index) => ({
        id: `scroll-profile-${index}`, name: `滚动档案 ${index}`, description: '独立滚动回归', variables: [], projects: [],
      })));
      await fixture.store.save(scrollData, scrollData.revision);
      window = new BrowserWindow({
        show: false,
        width: 1440,
        height: 900,
        webPreferences: {
          backgroundThrottling: false,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      const errors = [];
      window.webContents.on("console-message", (event) => {
        if (event.level === "error" && /Uncaught|Unhandled/.test(event.message))
          errors.push(event.message);
      });
      const js = (code) => window.webContents.executeJavaScript(code, true);
      const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const wait = async (expression) => {
        for (let i = 0; i < 150; i++) {
          if (await js(expression)) return;
          await delay(40);
        }
        throw Error(
          "Condition failed: " +
            expression +
            "\n" +
            (await js("document.body.innerText")).slice(0, 7000),
        );
      };
      const wheel = async (delta, x, y) => {
        const size = await js(
            '(()=>{const r=document.querySelector(".portal-content").getBoundingClientRect();return {x:r.right-40,y:r.bottom-50}})()',
          ),
          zoom = window.webContents.getZoomFactor();
        for (let turn = 0; turn < (Math.abs(delta) > 3000 ? 24 : 1); turn++) {
          window.webContents.sendInputEvent({
            type: "mouseMove",
            x: Math.round((x ?? size.x) * zoom),
            y: Math.round((y ?? size.y) * zoom),
          });
          window.webContents.sendInputEvent({
            type: "mouseWheel",
            x: Math.round((x ?? size.x) * zoom),
            y: Math.round((y ?? size.y) * zoom),
            deltaY: -Math.sign(delta) * Math.min(Math.abs(delta), 900),
            deltaX: 0,
          });
          await delay(35);
        }
        await delay(140);
      };
      // Only geometry is read through JS. Actions use native mouse/keyboard input.
      const pointer = async (expression, clicks = 1) => {
        for (let i = 0; i < 45; i++) {
          const hit = await js(
            `(()=>{const e=${expression};if(!e||!e.getClientRects().length)return null;const r=e.getBoundingClientRect(),p={x:r.x+r.width/2,y:r.y+r.height/2};const bar=e.closest('.portal-bar')?0:document.querySelector('.portal-bar').getBoundingClientRect().bottom;const dock=e.closest('.ng-detail')?.querySelector('.ng-control-dock[data-stuck="true"]');const visibleTop=dock&&!dock.contains(e)?Math.max(bar,dock.getBoundingClientRect().bottom):bar;return {...p,disabled:!!e.disabled,above:p.y<visibleTop,scroll:Math.max(50,Math.min(400,Math.abs(p.y-(visibleTop+innerHeight)/2))),hit:p.y>0&&p.y<innerHeight-12&&e.contains(document.elementFromPoint(p.x,p.y)),sidebar:!!e.closest('.api-sidebar')};})()`,
          );
          if (!hit) {
            await delay(50);
            continue;
          }
          if (hit.disabled) throw Error("Disabled target: " + expression);
          if (hit.hit) {
            const x = Math.round(hit.x * window.webContents.getZoomFactor());
            const y = Math.round(hit.y * window.webContents.getZoomFactor());
            for (let clickCount = 1; clickCount <= clicks; clickCount++) {
              for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({type, button: 'left', x, y, clickCount});
            }
            await delay(60);
            return;
          }
          const panel = await js(`(()=>{const e=(${expression})?.closest('.portal-navigation,.pc-profiles,.pc-content,.log-source-list');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,above:(${expression}).getBoundingClientRect().top<r.top}})()`);
          await wheel((panel?.above ?? hit.above) ? -hit.scroll : hit.scroll, panel?.x ?? (hit.sidebar ? hit.x : undefined), panel?.y);
        }
        throw Error("Target cannot be reached by scrolling: " + expression);
      };
      const button = async (text, scope = "button") => {
        if (scope === '.portal-navigation button' && await js(`innerWidth<=780&&!document.querySelector('.portal-drawer[open]')`)) {
          await pointer(`document.querySelector('[aria-label="打开共享导航"]')`);
          await wait(`!!document.querySelector('.portal-drawer[open]')`);
        }
        return pointer(
          `[...document.querySelectorAll(${JSON.stringify(scope)})].find(e=>e.getClientRects().length&&e.textContent.trim()===${JSON.stringify(text)})`,
        );
      };
      const selector = (value) =>
        pointer(`document.querySelector(${JSON.stringify(value)})`);
      const key = (keyCode, modifiers = []) => {
        window.webContents.sendInputEvent({
          type: "keyDown",
          keyCode,
          modifiers,
        });
        window.webContents.sendInputEvent({
          type: "keyUp",
          keyCode,
          modifiers,
        });
      };
      const fill = async (css, text) => {
        await selector(css);
        await wait(`document.activeElement === document.querySelector(${JSON.stringify(css)})`);
        key("A", ["control"]);
        await wait(`(()=>{const input=document.querySelector(${JSON.stringify(css)});return input.selectionStart===0 && input.selectionEnd===input.value.length})()`);
        await window.webContents.insertText(text);
        await delay(40);
      };
      const screenshot = async (name) =>
        fs.writeFile(
          path.join(output, name + ".png"),
          (await window.webContents.capturePage()).toPNG(),
        );
      const login = async () => {
        await wait('!!document.querySelector("input[type=password]")');
        if (await js('!!document.querySelector("#visitor-login-name")?.value')) {
          await selector('#visitor-login-name');
          key('A', ['control']);
          key('Backspace');
          await wait('document.querySelector("#visitor-login-name").value === ""');
        }
        await fill("input[type=password]", fixture.options.password);
        await button("登录");
        await wait('!!document.querySelector(".portal-navigation")');
      };
      if (process.argv.includes('--legacy-popover') || process.argv.includes('--select-only')) {
        await window.loadURL('about:blank');
        window.webContents.debugger.attach('1.3');
        await window.webContents.debugger.sendCommand('Page.enable');
        await window.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
          const cssSupports = CSS.supports.bind(CSS);
          CSS.supports = (...args) => !String(args[0]).includes('base-select') && cssSupports(...args);
          if (!${process.argv.includes('--legacy-popover')}) return;
          delete HTMLElement.prototype.popover;
          delete HTMLElement.prototype.showPopover;
          delete HTMLElement.prototype.hidePopover;
          delete HTMLElement.prototype.togglePopover;
          for (const [proto, names] of [[Document.prototype, ['querySelector', 'querySelectorAll']], [Element.prototype, ['querySelector', 'querySelectorAll', 'matches', 'closest']]]) {
            for (const name of names) {
              const original = proto[name];
              proto[name] = function(selector) {
                if (String(selector).includes(':popover-open') && !String(selector).includes('\\\\:popover-open')) throw new DOMException('Unsupported :popover-open', 'SyntaxError');
                return original.call(this, selector);
              };
            }
          }
          // Emulate the older UA without native [popover] display:none rules.
          addEventListener('DOMContentLoaded', () => {
            const style = document.createElement('style');
            style.textContent = '.ng-help-popover.\\\\:popover-open { display: block; }';
            document.head.append(style);
          });
        })()` });
      }
      if (!process.argv.includes('--legacy-popover') && !process.argv.includes('--select-only')) {
        window.show();
        window.focus();
        window.webContents.focus();
        await require('./plugin-test-suite.cjs').desktop('portal-plugin-smoke')({ window, fixture, js, wait, login, button, fill });
        assert.deepEqual(errors, []);
        if (process.argv.includes('--plugins-only')) return;
      }
      await window.loadURL(fixture.url + "#projects");
      console.log('Portal: loaded');
      window.show();
      window.focus();
      window.webContents.focus();
      await wait('!!document.querySelector(".portal-login button[type=submit]:enabled")');
      for (const [width, height] of [[1440, 900], [320, 568]]) {
        window.setContentSize(width, height);
        await wait(`Math.abs(innerWidth - ${width}) <= 1`);
        assert.ok(await js(`(() => {
          const panel = document.querySelector('.portal-login');
          const fields = [...panel.querySelectorAll('input, button[type=submit]')].map(el => el.getBoundingClientRect());
          return panel.querySelector('bdi').textContent === location.host &&
            panel.scrollWidth <= panel.clientWidth && panel.getBoundingClientRect().right <= innerWidth &&
            fields.every(r => Math.abs(r.width - fields[0].width) < 1 && r.height >= 44 && r.bottom <= innerHeight);
        })()`), 'Host, both fields and the full-width login action fit the viewport');
        await screenshot(width === 320 ? 'login-mobile' : 'login-desktop');
      }
      await selector('#visitor-login-name');
      key('Tab');
      await wait('document.activeElement.id === "visitor-login-password"');
      key('Tab');
      await wait('document.activeElement.matches("button[aria-label=显示口令]")');
      key('Space');
      await wait('document.querySelector("#visitor-login-password").type === "text"');
      key('Space');
      await wait('document.querySelector("#visitor-login-password").type === "password"');
      key('Tab');
      await wait('document.activeElement.matches("button[type=submit]")');
      window.setContentSize(1440, 900);
      await wait('innerWidth >= 1300');
      await login();
      console.log('Portal: authenticated');
      if (process.argv.includes('--select-only') || process.argv.includes('--legacy-popover')) {
        await selector('.portal-appearance > summary');
        await selector('[aria-label="共享页面主题风格"]');
        await wait('document.activeElement?.matches(".select-menu[role=listbox]")');
        await selector('.select-menu [role=option]:nth-child(2)');
        await wait(`!document.querySelector('.select-menu') && document.querySelector('[aria-label="共享页面主题风格"]').selectedIndex === 1`);
        const touchPoint = await js(`(()=>{const r=document.querySelector('[aria-label="共享页面主题风格"]').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        await window.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchPoint] });
        await window.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await wait('document.activeElement?.matches(".select-menu[role=listbox]")');
        key('Escape');
        await wait('!document.querySelector(".select-menu")');
        key('Return');
        await wait('document.activeElement?.matches(".select-menu[role=listbox]")');
        await js(`{const menu=document.activeElement;for(const key of ['End','Enter'])menu.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));}`);
        await wait(`!document.querySelector('.select-menu') && document.querySelector('[aria-label="共享页面主题风格"]').selectedIndex === document.querySelector('[aria-label="共享页面主题风格"]').options.length - 1`);
        key('Return');
        await wait('document.activeElement?.matches(".select-menu[role=listbox]")');
        key('Home'); key('Return');
        await wait(`document.querySelector('[aria-label="共享页面主题风格"]').selectedIndex === 0`);
        key('Escape');
        await wait("!document.querySelector('.portal-appearance').open");
        if (process.argv.includes('--select-only')) return;
      }
      const navTop = await js("document.querySelector('.portal-sidebar').getBoundingClientRect().top");
      await button('HTTP 调试', '.portal-navigation button');
      await wait("document.querySelector('#tab-http')?.getAttribute('aria-selected') === 'true'");
      const tabLayout = await js(`(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const sidebar = rect('.portal-sidebar'), tabs = rect('.portal-tab-strip'), content = rect('.portal-content');
        return { navTop: sidebar.top, separate: sidebar.right <= tabs.left, aligned: tabs.left === content.left && tabs.right === content.right };
      })()`);
      assert.deepEqual(tabLayout, { navTop, separate: true, aligned: true });
      await selector('#tab-projects');
      await button('HTTP 调试', '.portal-navigation button');
      assert.equal(await js("document.querySelectorAll('.portal-tab-strip [role=tab]').length"), 2);
      await selector('#tab-http');
      key('Delete');
      await wait("location.hash === '#projects' && !document.querySelector('.portal-tab-strip')");
      {
        const [width, height] = window.getContentSize();
        const list = "document.querySelector('.portal-sidebar .portal-navigation')";
        const fixedPositions = () => js(`[
          document.querySelector('.portal-nav-heading').getBoundingClientRect().top,
          document.querySelector('.portal-sidebar > p').getBoundingClientRect().bottom,
          document.querySelector('.portal-sidebar').scrollTop,
          document.querySelector('.portal-content').scrollTop,
          document.scrollingElement.scrollTop
        ]`);
        await wait(`${list}.scrollHeight === ${list}.clientHeight`);
        const rowWidth = () => js(`${list}.firstElementChild.getBoundingClientRect().width`);
        const fullHeightWidth = await rowWidth();
        window.setContentSize(width, 280);
        await wait(`${list}.clientHeight > 0 && ${list}.scrollHeight > ${list}.clientHeight`);
        assert.equal(await rowWidth(), fullHeightWidth, 'A scrollbar must not narrow the module buttons');
        const before = await fixedPositions();
        assert.ok(before[0] >= 0 && before[1] <= await js('innerHeight'));
        const center = await js(`(() => { const r = ${list}.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; })()`);
        await wheel(18000, center.x, center.y);
        await wait(`${list}.lastElementChild.getBoundingClientRect().bottom <= ${list}.getBoundingClientRect().bottom + 1`);
        assert.deepEqual(await fixedPositions(), before, 'Scrolling to the last module leaves the heading, host and page in place');
        await wheel(-18000, center.x, center.y);
        await wait(`${list}.scrollTop === 0`);
        assert.deepEqual(await fixedPositions(), before);
        window.setContentSize(800, height);
        await wait(`innerWidth > 780 && innerWidth < 840 && ${list}.clientWidth > 0`);
        assert.ok(await rowWidth() < fullHeightWidth, 'The navigation gives space back to the page on a narrow desktop');
        assert.ok(await js(`${list}.scrollWidth === ${list}.clientWidth && document.documentElement.scrollWidth <= innerWidth`));
        window.setContentSize(width, height);
        await wait(`${list}.firstElementChild.getBoundingClientRect().width === ${fullHeightWidth} && ${list}.scrollHeight === ${list}.clientHeight`);
        console.log('Portal navigation button width with and without a scrollbar:', fullHeightWidth);
      }
      await button('排序', '.portal-sidebar button');
      await wait('document.querySelectorAll(".shared-order-list li").length === 3');
      const moveNginxUp = '.shared-order-list [aria-label="上移Nginx 配置"]';
      const orderIndex = "Array.from(document.querySelectorAll('.shared-order-list li')).findIndex(row => row.querySelector('[aria-label=\"上移Nginx 配置\"]'))";
      const startIndex = await js(orderIndex);
      assert.ok(startIndex > 0);
      for (let index = startIndex; index > 0; index--) {
        await selector(moveNginxUp);
        await wait(orderIndex + ' === ' + (index - 1));
      }
      await button('保存设置', '.shared-order-dialog button');
      await wait('document.querySelector(".portal-sidebar nav button")?.textContent === "Nginx 配置"');
      await wait('!document.querySelector(".shared-order-dialog[open]")');
      await window.loadURL(fixture.url + '?audit=order#projects');
      await wait('document.querySelector(".portal-sidebar nav button")?.textContent === "Nginx 配置"');
      await button('排序', '.portal-sidebar button');
      await button('恢复默认', '.shared-order-dialog button');
      await button('保存设置', '.shared-order-dialog button');
      await wait('document.querySelector(".portal-sidebar nav button")?.textContent === "项目中心"');
      await wait('!document.querySelector(".shared-order-dialog[open]")');
      await selector('[aria-label="搜索共享资源"]');
      assert.equal(await js("document.querySelectorAll('.command-dialog').length"), 1);
      await fill('.command-dialog input', '共享接口定义');
      assert.equal(await js('document.querySelector(".command-dialog").getAttribute("aria-label")'), '搜索共享资源');
      await wait('[...document.querySelectorAll(".command-dialog button[role=option]")].some(button => button.textContent.includes("共享接口定义"))');
      key('Return');
      await wait('location.hash === "#http/fixture-project%3Afixture-endpoint" && document.querySelector(".api-endpoint-header h2")?.textContent.includes("共享接口定义")');
      await button('项目中心', '.portal-navigation button');
      {
        await button('Nginx 配置', '.portal-navigation button');
        await wait('!!document.querySelector(".ng-editor-fieldset")');
        await wait('[...document.querySelectorAll(".ng-center button")].some(e=>e.textContent.trim()==="实例设置"&&!e.disabled)');
        await button('实例设置');
        await wait('!!document.querySelector(".ng-form-modal[open]")');
        await selector('.ng-form-modal [aria-label="查看实例名称说明"]');
        await wait('!!document.querySelector(".ng-help-popover:popover-open")');
        await wait('(()=>{const e=document.querySelector(".ng-help-popover:popover-open"),s=getComputedStyle(e);return e.getBoundingClientRect().height>0&&Number(s.opacity)===1})()');
        assert.equal(await js('(()=>{const r=document.querySelector(".ng-help-popover:popover-open").getBoundingClientRect(),d=document.querySelector(".ng-form-modal").getBoundingClientRect();return r.left>=d.left&&r.right<=d.right&&r.top>=d.top&&r.bottom<=d.bottom})()'), true, 'Help must remain inside the dialog without clipping');
        await screenshot(process.argv.includes('--legacy-popover') ? 'legacy-popover' : 'native-popover');
        key('Escape');
        await wait('!document.querySelector(".ng-help-popover:popover-open")');
        await selector('.ng-form-modal [aria-label="关闭对话框"]');
        await button('项目中心', '.portal-navigation button');
      }
      for (const [width, height] of [
        [1440, 900],
        [1024, 768],
        [390, 844],
      ]) {
        window.setContentSize(width, height);
        await delay(150);
        await button("项目中心", ".portal-navigation button");
        await wait('document.querySelectorAll(".pc-card").length===24');
        await delay(350);
        for (const index of [0, 23]) {
          await js(`window.returnTrigger = document.querySelectorAll('.pc-card .pc-overview-trigger')[${index}]; returnTrigger.scrollIntoView({block:'center'}); returnTrigger.focus(); returnTrigger.click()`);
          await button('打开API 项目', 'dialog[open] button');
          await wait('location.hash === "#http/fixture-project" && !!document.querySelector(".project-return")');
          await selector('.project-return');
          await wait('location.hash === "#projects" && document.activeElement === returnTrigger');
        }
        if (width === 390) {
          const shell = await js(`(() => {
            const pane = document.querySelector('.pc-shell');
            pane.scrollTop = 0;
            const r = pane.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          })()`);
          await wheel(18000, shell.x, shell.y);
          await wait(`(() => {
            const pane = document.querySelector('.pc-shell');
            return pane.scrollTop > 0 && pane.scrollTop >= pane.scrollHeight - pane.clientHeight - 2 &&
              ['.pc-profiles', '.pc-content'].every(selector => getComputedStyle(document.querySelector(selector)).overflowY === 'visible');
          })()`);
        } else {
          await js(`document.querySelector('.pc-profiles').scrollTop=0;document.querySelector('.pc-content').scrollTop=0`);
          const sidebar = await js(`(()=>{const r=document.querySelector('.pc-profiles').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
          await wheel(18000, sidebar.x, sidebar.y);
          assert.equal(await js(`(()=>{const l=document.querySelector('.pc-profiles'),r=document.querySelector('.pc-content');return l.scrollTop>0&&l.scrollTop>=l.scrollHeight-l.clientHeight-2&&r.scrollTop===0&&l.scrollHeight>l.clientHeight&&r.scrollHeight>r.clientHeight})()`), true, 'Many profiles scroll independently of the project panel');
          const leftTop = await js(`document.querySelector('.pc-profiles').scrollTop`);
          await wheel(18000);
          console.log(
            "Project scroll",
            width,
            await js(
              'JSON.stringify({top:document.querySelector(".portal-content").scrollTop,sh:document.querySelector(".portal-content").scrollHeight,h:document.querySelector(".portal-content").clientHeight})',
            ),
          );
          await wait(
            '(()=>{const r=document.querySelector(".pc-content");return r.scrollTop>=r.scrollHeight-r.clientHeight-2})()',
          );
          assert.equal(await js(`document.querySelector('.pc-profiles').scrollTop`), leftTop, 'Project scrolling leaves profiles in place');
        }
        assert.equal(await js(`(()=>{const e=document.querySelector('.portal-content');return e.scrollHeight<=e.clientHeight+1})()`), true, 'Project overflow stays inside the two panels');
        assert.equal(await js(`(()=>{const s=document.querySelector('.pc-shell').getBoundingClientRect();return s.bottom<=innerHeight+1&&document.querySelector('.project-center').scrollWidth<=document.querySelector('.project-center').clientWidth})()`), true, 'Both panels stay within the viewport: '+await js(`JSON.stringify([...document.querySelectorAll('.portal-content,.portal-page:not([hidden]),.project-center,.pc-shell,.pc-profiles,.pc-content')].map(e=>({c:e.className,h:e.clientHeight,sh:e.scrollHeight,top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom,style:e.getAttribute('style')})))`));
        assert.equal(
          await js("document.documentElement.scrollWidth<=innerWidth"),
          true,
        );
        assert.equal(
          await js(
            '(()=>{const e=[...document.querySelectorAll(".project-center button")].find(e=>e.textContent.trim()==="备份与恢复"),r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()',
          ),
          true,
          "Project footer must be visible and hit-testable",
        );
        await screenshot("projects-bottom-" + width);
      }
      window.setContentSize(1440, 900);
      await delay(150);
      await button("Nginx 配置", ".portal-navigation button");
      await wait(
        'document.querySelector(".ng-status-connection")?.textContent.includes("状态信息已更新")',
      );
      const heading = await js(`(() => {
        const rect = document.querySelector('.ng-instance-heading').getBoundingClientRect();
        return { x: rect.left + 24, y: rect.top + 24 };
      })()`);
      await wheel(1100, heading.x, heading.y);
      await wait(
        'document.querySelector(".ng-control-dock")?.dataset.stuck==="true" && [...document.querySelectorAll(".ng-dock-details")].every(section=>section.inert&&section.clientHeight===0&&getComputedStyle(section).visibility==="hidden")',
      );
      assert.equal(
        await js(
          '(()=>{const dock=document.querySelector(".ng-control-dock").getBoundingClientRect(),bar=document.querySelector(".portal-bar").getBoundingClientRect();const actions=document.querySelector(".ng-toolbar").getBoundingClientRect();return dock.top>=bar.bottom&&Math.abs(dock.height-actions.height)<=2})()',
        ),
        true,
      );
      assert.equal(
        await js(
          'document.querySelectorAll(".ng-editor-heading .ng-help-trigger,.ng-field-tools .ng-help-trigger").length',
        ),
        0,
      );
      await screenshot("nginx-sticky");
      // A short result can lose most of its scroll range when the details disappear.
      await fill('.ng-field-tools input', 'pid');
      window.setContentSize(1280, 565);
      await js("document.querySelector('.portal-content').scrollTop = 0");
      await wait("document.querySelector('.ng-control-dock').dataset.stuck === 'false'");
      const pinChanges = await js(`(async () => {
        const root = document.querySelector('.portal-content');
        const dock = document.querySelector('.ng-control-dock');
        const anchor = document.querySelector('.ng-dock-anchor');
        const changes = [];
        const observer = new MutationObserver(() => changes.push(dock.dataset.stuck));
        observer.observe(dock, { attributes: true, attributeFilter: ['data-stuck'] });
        root.scrollTop += anchor.getBoundingClientRect().top - root.getBoundingClientRect().top + 3;
        await new Promise(resolve => setTimeout(resolve, 600));
        observer.disconnect();
        return changes;
      })()`);
      assert.deepEqual(pinChanges, ['true'], 'A filtered config stays pinned without unfolding at the threshold');
      await js("document.querySelector('.portal-content').scrollTop = 0");
      await wait("document.querySelector('.ng-control-dock').dataset.stuck === 'false'");
      await selector('.ng-field-tools input');
      key('A', ['control']);
      key('Backspace');
      await wait("document.querySelector('.ng-field-tools input').value === ''");
      window.setContentSize(390, 844);
      await delay(150);
      await wheel(18000);
      assert.equal(
        await js("document.documentElement.scrollWidth<=innerWidth"),
        true,
      );
      assert.equal(
        await js(
          '(()=>{const root=document.querySelector(".portal-content").getBoundingClientRect(),dock=document.querySelector(".ng-control-dock").getBoundingClientRect(),fields=document.querySelector(".ng-fields").getBoundingClientRect();const actions=document.querySelector(".ng-toolbar");return dock.top>=root.top&&fields.bottom<=root.bottom+1&&Math.abs(dock.height-actions.getBoundingClientRect().height)<=2&&getComputedStyle(actions).flexWrap==="nowrap"})()',
        ),
        true,
        "Nginx bottom and editor space at phone width",
      );
      await screenshot("nginx-bottom-390");
      window.setContentSize(1440, 900);
      await delay(150);
      await js('document.querySelector(".portal-content").scrollTop=0');
      await wait('[...document.querySelectorAll(".ng-dock-details")].every(section=>!section.inert&&getComputedStyle(section).visibility==="visible")');
      await wait(`(() => {
        const button = [...document.querySelectorAll('.ng-instance-heading button')].find(item => item.textContent.trim() === '实例设置');
        if (!button) return false;
        const bounds = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
      })()`);
      await button("实例设置", ".ng-center button");
      await wait('!!document.querySelector(".ng-form-modal[open]")');
      key("Escape");
      await wait('!document.querySelector(".ng-form-modal[open]")');
      await wait('document.activeElement?.textContent.trim()==="实例设置"');
      fixture.faults.statuses = true;
      await button("重新确认状态", ".ng-center button");
      await wait(
        'document.querySelector(".ng-status-connection")?.dataset.stale==="true"',
      );
      assert.equal(
        await js(
          '[...document.querySelectorAll(".ng-toolbar button")].find(e=>e.textContent.trim()==="启动").disabled',
        ),
        true,
      );
      await screenshot("nginx-stale");
      fixture.faults.statuses = false;
      await button("重新确认状态", ".ng-center button");
      await wait(
        'document.querySelector(".ng-status-connection")?.dataset.stale==="false"',
      );
      await button("HTTP 调试", ".portal-navigation button");
      await wait(
        'document.querySelector(".api-workspace")?.textContent.includes("共享接口定义")',
      );
      await button("接口设计", ".api-tabs button");
      await selector('.portal-appearance summary');
      {
        const { version, author, homepage } = require('../package.json');
        const about = '.portal-about-dialog[open]';
        assert.equal(await js("getComputedStyle(document.querySelector('.portal-about')).fontSize"), await js("getComputedStyle(document.querySelector('.portal-theme > span')).fontSize"));
        await button('关于 DevKit', '.portal-appearance-options button');
        await wait(`!!document.querySelector('${about}') && !document.querySelector('.portal-appearance').open`);
        assert.deepEqual(await js(`[...document.querySelectorAll('${about} dt')].map(term => term.textContent)`),
          ['版本', '软件许可', '作者', '联系邮箱', '项目地址']);
        assert.deepEqual(await js(`[...document.querySelectorAll('${about} dt')].filter(term => ['版本', '作者'].includes(term.textContent)).map(term => term.nextElementSibling.textContent)`), [version, author.name]);
        assert.equal(await js(`document.querySelector('${about} .about-repository').href`), homepage);
        assert.equal(await js(`document.querySelector('${about} .about-repository').target`), '_blank');
        const [originalWidth, originalHeight] = window.getContentSize();
        window.setContentSize(390, 844);
        await wait(`innerWidth < 400 && document.querySelector('${about} .about-details').scrollWidth <= document.querySelector('${about} .about-details').clientWidth`);
        window.focus();
        window.webContents.focus();
        await wait('document.hasFocus()');
        await selector(about + ' .about-contact button');
        await wait(`document.querySelector('${about} [role=status]')?.textContent === '联系邮箱已复制'`);
        assert.equal(await clipboard.readText(), author.email);
        await selector(about + ' .license-details summary');
        await wait(`document.querySelector('${about} [popover]')?.matches(':popover-open')`);
        assert.ok(await js(`document.querySelector('${about} pre').textContent.includes('# PolyForm Noncommercial License 1.0.0')`));
        key('Escape');
        await wait(`!!document.querySelector('${about}') && !document.querySelector('${about} [popover]').matches(':popover-open') && document.activeElement === document.querySelector('${about} .license-details summary')`);
        key('Escape');
        await wait(`!document.querySelector('${about}') && document.activeElement === document.querySelector('.portal-appearance > summary')`);
        window.setContentSize(originalWidth, originalHeight);
        await wait('innerWidth > 780');
        await selector('.portal-appearance > summary');
      }
      await selector('[aria-label="共享页面主题"] button[aria-pressed=true]');
      await js('document.querySelector(\'[aria-label="共享页面主题"] button[aria-pressed=true]\').focus()');
      key("End");
      key("Return");
      await wait('document.documentElement.dataset.theme==="dark"');
      // Shared portal uses the same paired styles, stored only in this browser.
      for (const style of require('./theme-fixtures.cjs').styles) {
        for (const mode of ['light', 'dark']) {
          await js(`{ const style = document.querySelector('select[aria-label="共享页面主题风格"]'); style.value = '${style}'; style.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('[aria-label="共享页面主题"] button[value="${mode}"]').click(); }`);
          await wait(`document.documentElement.dataset.themeStyle === '${style}' && document.documentElement.dataset.theme === '${mode}'`);
          await selector('.web-theme-actions button:last-child');
          assert.equal(await js('localStorage.getItem("devkit:portal-theme-style")'), style);
          window.setContentSize(390, 844); await delay(160);
          assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, `${style}/${mode} mobile portal fits`);
        }
      }
      await js(`{ const select = document.querySelector('select[aria-label="共享页面主题风格"]'); select.value = 'default'; select.dispatchEvent(new Event('change', { bubbles: true })); }`);
      await selector('.web-theme-actions button:last-child');
      await selector('.portal-appearance summary');
      assert.equal(await js('document.querySelector(".portal-bar").getBoundingClientRect().height <= 90'), true);
      window.setContentSize(320, 740);
      await delay(160);
      const fits = selector => js(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        return !!el && el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1;
      })()`);
      const directoryToggle = '.api-workspace button[aria-expanded]';
      const closedDirectory = await js('document.querySelector(".api-sidebar").hidden');
      if (closedDirectory) await button('接口目录', directoryToggle);
      assert.ok(await fits('.api-project-select select'), 'Long project name fits the closed picker');
      if (closedDirectory) await button('接口目录', directoryToggle);
      assert.ok(await fits('.api-parameters .api-table-scroll'), 'Parameter fields and remove action fit together');
      await button("接口文档", ".api-tabs button");
      assert.ok(await fits('.api-documentation > h2'), 'Document title wraps in full');
      await button("接口设计", ".api-tabs button");
      for (const [width, height, zoom] of [
        [1920, 1080, 1],
        [1366, 768, 1.25],
        [1024, 768, 1],
        [390, 844, 1],
      ]) {
        window.setContentSize(width, height);
        window.webContents.setZoomFactor(zoom);
        await delay(160);
        await wheel(18000);
        await wait(
          '(()=>{const e=document.querySelector(".portal-content");return e.scrollTop>=e.scrollHeight-e.clientHeight-2})()',
        );
        assert.equal(
          await js("document.documentElement.scrollWidth<=innerWidth"),
          true,
        );
        assert.equal(
          await js(
            '(()=>{const e=document.querySelector(".api-main"),r=document.querySelector(".portal-content").getBoundingClientRect();return getComputedStyle(e).overflowY==="visible"&&e.getBoundingClientRect().bottom<=r.bottom+1})()',
          ),
          true,
          "API bottom must be reachable without a clipped editor scroller",
        );
        await screenshot("api-bottom-" + width + "-zoom-" + zoom);
      }
      window.webContents.setZoomFactor(1);
      window.setContentSize(1440, 900);
      await delay(150);
      await wheel(-18000);
      await selector('.portal-appearance summary');
      await selector('[aria-label="共享页面主题"] button[aria-pressed=true]');
      key("Home");
      key("Return");
      await selector('.portal-appearance summary');
      await button("运行调试", ".api-tabs button");
      await fill('input[aria-label="参数1示例"]', "temporary-request");
      if (await js('document.querySelector(".api-sidebar").hidden')) await button('接口目录', directoryToggle);
      await selector('button[aria-label="新增API接口"]');
      await wait('!!document.querySelector(".confirm-dialog[open]")');
      await button("继续编辑", ".confirm-dialog button");
      await wait('!document.querySelector(".confirm-dialog[open]")');
      assert.equal(
        await js('document.querySelector("input[aria-label=参数1示例]").value'),
        "temporary-request",
      );
      await button("接口设计", ".api-tabs button");
      await wait('!!document.querySelector("input[aria-label=参数1示例]")');
      assert.equal(
        await js('document.querySelector("input[aria-label=参数1示例]").value'),
        "definition-value",
      );
      assert.equal(
        await js(
          '[...document.querySelectorAll(".api-endpoint-header button")].find(e=>e.textContent.trim()==="保存接口").disabled',
        ),
        true,
      );
      assert.equal(
        (await fixture.library.get()).state.projects[0].endpoints[0]
          .parameters[0].example,
        "definition-value",
      );
      await button("运行调试", ".api-tabs button");
      assert.equal(
        await js('document.querySelector("input[aria-label=参数1示例]").value'),
        "temporary-request",
      );
      await selector(".api-tree-item.selected");
      await wait('!!document.querySelector(".confirm-dialog[open]")');
      await button("放弃草稿", ".confirm-dialog button");
      await wait('!document.querySelector(".confirm-dialog[open]")');
      await wait(
        'document.querySelector("input[aria-label=参数1示例]")?.value === "definition-value"',
      );
      await fill('input[aria-label="参数1示例"]', "another-temporary-request");
      await button("恢复定义值");
      await wait(
        'document.querySelector("input[aria-label=参数1示例]")?.value === "definition-value"',
      );
      await button("快速请求", "[role=tab]");
      await button("生成请求代码");
      await wait(
        'document.querySelector("dialog[open] .cm-content")?.textContent.includes("fetch(")',
      );
      window.show();
      window.focus();
      window.webContents.focus();
      if (!fixture.url.includes("127.0.0.1"))
        assert.equal(
          await js("isSecureContext"),
          false,
          "The clipboard check must use actual untrusted LAN HTTP",
        );
      await button("复制代码", "dialog[open] button");
      await wait(
        'document.querySelector("dialog[open]")?.textContent.includes("代码已复制")',
      );
      assert.match(await clipboard.readText(), /const response = await fetch/);
      await screenshot("lan-copy");
      await js(
        'window.fixtureExecCommand=document.execCommand;document.execCommand=()=>false;Object.defineProperty(navigator,"clipboard",{value:undefined,configurable:true});true',
      );
      await button("复制代码", "dialog[open] button");
      await wait('!!document.querySelector(".manual-copy-dialog[open]")');
      assert.equal(
        await js(
          '(()=>{const e=document.querySelector(".manual-copy-dialog textarea");return e.readOnly&&e.selectionEnd-e.selectionStart===e.value.length})()',
        ),
        true,
      );
      await screenshot("manual-copy");
      key("Escape");
      await wait('!document.querySelector(".manual-copy-dialog")');
      await js("document.execCommand=window.fixtureExecCommand;true");
      await selector('button[aria-label="关闭请求代码"]');
      await wait('!document.querySelector("dialog[open]")');
      await button("接口项目", "[role=tab]");
      await selector('button[aria-label="新增API接口"]');
      await wait('!!document.querySelector(".api-draft-item")');
      await selector('button[aria-label="刷新API工作区"]');
      await wait('!!document.querySelector(".portal-notice")');
      await selector('button[aria-label="删除API接口"]');
      await wait('!!document.querySelector(".confirm-dialog[open]")');
      await button("删除接口", ".confirm-dialog button");
      await wait(
        '!document.querySelector(".api-draft-item")&&!document.querySelector(".portal-notice")',
      );
      await button("项目中心", ".portal-navigation button");
      await wheel(-18000);
      await button("补齐缺少的变量");
      await wait(
        'document.activeElement?.dataset.variableValue==="missing_host"',
      );
      assert.equal(
        await js(
          'document.querySelector("input[data-variable-value=existing]").value',
        ),
        "preserve-me",
      );
      await fill("input[data-variable-value=missing_host]", "127.0.0.1");
      await button("取消", ".pc-dialog button");
      await wait('!!document.querySelector(".pc-discard")');
      await button("放弃更改", ".pc-dialog button");
      await wait('!document.querySelector("dialog[open]")');
      assert.equal((await fixture.store.get()).profiles[0].variables.length, 1);
      await wheel(18000);
      const projectScroll = await js(
        'document.querySelector(".portal-content").scrollTop',
      );
      await button("Nginx 配置", ".portal-navigation button");
      await button("HTTP 调试", ".portal-navigation button");
      window.webContents.navigationHistory.goBack();
      await wait('location.hash==="#nginx"');
      window.webContents.navigationHistory.goBack();
      await wait('location.hash==="#projects"');
      assert.ok(
        Math.abs(
          (await js('document.querySelector(".portal-content").scrollTop')) -
            projectScroll,
        ) < 3,
        "Back restores service scroll position",
      );
      await fixture.host.start(fixture.options);
      await button("退出登录", ".portal-bar button");
      await wait('!!document.querySelector(".confirm-dialog[open]")');
      await button("退出", ".confirm-dialog button");
      await wait('!!document.querySelector(".portal-login")');
      assert.equal(
        await js('document.querySelector(".project-center")===null'),
        true,
      );
      await login();
      await fixture.host.stop();
      await button("退出登录", ".portal-bar button");
      await wait('!!document.querySelector(".confirm-dialog[open]")');
      await button("退出", ".confirm-dialog button");
      await wait('!!document.querySelector(".portal-login")');
      assert.equal(
        await js('document.querySelector(".ng-center")===null'),
        true,
      );
      await fixture.host.start(fixture.options);
      await button("重试连接");
      await wait(
        '!document.querySelector(".portal-bar nav")&&!document.querySelector(".portal-login button[type=submit]").disabled',
      );
      assert.equal(fixture.calls.commands, 0);
      assert.deepEqual(errors, []);
      await require('./project-probe-smoke.cjs')(window, fixture, output);
      assert.deepEqual(errors, []);
      console.log('Portal: validating visitor changes, narrow header, resource links and isolated log streams');
      window.setContentSize(1440, 900);
      await wait('innerWidth >= 1300');
      const global = {
        ...fixture.options.services,
        jar: { enabled: true, edit: true, control: false },
        logs: { enabled: true, jar: true, nginx: true },
      };
      const mobileVisitor = 'mobile-' + 'viewer'.repeat(6);
      const visitorServices = {
        projects: { enabled: false }, http: { enabled: false }, monitor: { enabled: false },
        jar: { enabled: true }, nginx: { enabled: true }, logs: { enabled: true },
      };
      const visitorPassword = 'mobile-visitor-test';
      const shared = { ...fixture.options, services: global, visitors: [{ name: mobileVisitor, password: visitorPassword, services: visitorServices }] };
      await fixture.host.start(shared);
      await window.loadURL(fixture.url + '?audit=visitor#jar');
      await login();
      await wait('document.querySelector(".jar-instance")?.textContent.includes("审查测试应用")');
      await wait('[...document.querySelectorAll(".jar-instance button")].some(button => button.textContent.trim() === "设置" && !button.disabled)');
      await button('添加服务', '.jar-heading button');
      await button('新建主机', '.jar-dialog button');
      await wait('location.hash === "#jar" && document.querySelector(".jar-dialog[open] .workspace-access-bubble")?.textContent.includes("未向当前访客共享")');
      await button('取消', '.jar-dialog button');
      await selector('.jar-instance .jar-advanced summary');
      await button('设置', '.jar-instance button');
      await wait('!!document.querySelector(".jar-dialog[open]")');
      assert.match(await js('document.querySelector(".jar-dialog textarea").value'), /audit-secret/);
      await fill('.jar-dialog textarea', '-Dpassword=unsaved-audit-secret');
      const getJar = `fetch('/api/jar/get', {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.status)`;
      const expire = async () => {
        await fixture.host.start(shared);
        assert.equal(await js(getJar), 401);
        await wait('!!document.querySelector("[aria-label=关闭重新登录提示]")');
      };
      await expire();
      await fill('dialog[open] input[type=password]', fixture.options.password);
      await button('登录', 'dialog[open] button');
      await wait('!document.querySelector("[aria-label=关闭重新登录提示]")');
      assert.match(await js('document.querySelector(".jar-dialog textarea").value'), /unsaved-audit-secret/);
      await expire();
      await fill('dialog[open] input[autocomplete=username]', mobileVisitor);
      await fill('dialog[open] input[type=password]', visitorPassword);
      await button('登录', 'dialog[open] button');
      await wait('!document.querySelector(".jar-dialog") && !!document.querySelector(".jar-instance")');
      assert.ok(!await js('document.body.innerText.includes("unsaved-audit-secret") || [...document.querySelectorAll("textarea")].some(e=>e.value.includes("audit-secret"))'));
      assert.ok(!await js('[...document.querySelectorAll(".jar-instance button")].some(e=>e.textContent.trim()==="日志"||e.textContent.trim()==="控制台")'));
      await button('日志中心', '.jar-instance button');
      await wait('location.hash.startsWith("#jar") && document.querySelector(".workspace-access-bubble")?.textContent.includes("服务日志权限")');
      for (const [page, resource] of [['jar', '应用服务'], ['nginx', 'Nginx 实例'], ['logs', '日志来源']]) {
        await js(`location.hash=${JSON.stringify('#'+page+'/not-a-resource')}`);
        await wait(`[...document.querySelectorAll('[role=status]')].some(e=>e.textContent.includes(${JSON.stringify(resource+'已移除或当前访客无权访问')}))`);
      }
      await js("location.hash='#nginx'");
      await wait('!!document.querySelector(".ng-detail")');
      assert.ok(!await js('[...document.querySelectorAll(".ng-center button")].some(e=>e.textContent.trim()==="查看日志")'));
      for (const width of [390, 321]) {
        window.setContentSize(width, 810);
        await wait(`Math.abs(innerWidth-${width})<=1`);
        const header = await js(`(() => {
          const bar = document.querySelector('.portal-bar'), title = document.querySelector('.portal-current strong');
          const text = document.createRange(); text.selectNodeContents(title);
          return { height: bar.getBoundingClientRect().height, title: title.getBoundingClientRect().width,
            text: text.getBoundingClientRect().width, duplicatedPermission: !!document.querySelector('.portal-access strong') };
        })()`);
        assert.ok(header.height < 68 && header.title >= header.text && !header.duplicatedPermission, `Mobile header at ${width}px: ${JSON.stringify(header)}`);
        assert.equal(await js(`document.querySelector('.portal-current small span:last-child').title`), mobileVisitor);
        await selector('.portal-appearance summary');
        await wait('!!document.querySelector(".portal-appearance[open]")');
        await selector('.portal-current strong');
        await wait('!document.querySelector(".portal-appearance[open]")');
        await selector('.portal-appearance summary');
        key('Escape');
        await wait('!document.querySelector(".portal-appearance[open]")');
      }
      window.setContentSize(1440, 900);
      await fixture.host.start(fixture.options);
      await fixture.host.start(shared);
      await window.loadURL(fixture.url + '?audit=streams#logs');
      await wait(`document.querySelector("#visitor-login-name")?.value === ${JSON.stringify(mobileVisitor)}`);
      await login();
      const gate = Promise.withResolvers();
      fixture.faults.logGate = gate.promise;
      try {
        await wait('document.querySelector(".log-source-list")?.textContent.includes("远程延迟日志")');
        const clickSource = label => pointer(`[...document.querySelectorAll(".log-source-list label")].find(e=>e.textContent.includes(${JSON.stringify(label)})).querySelector("input")`);
        await clickSource('远程延迟日志');
        await clickSource('审查测试应用');
        await wait('document.querySelector(".log-panels")?.textContent.includes("local-first-line")');
        assert.ok(fixture.calls.remoteLogReads > 0);
        await fs.appendFile(fixture.localLog, 'local-second-line\n');
        await wait('document.querySelector(".log-panels")?.textContent.includes("local-second-line")');
        assert.ok(!await js('document.querySelector(".log-panels")?.textContent.includes("remote-ready-line")'));
        gate.resolve();
        await wait('document.querySelector(".log-panels")?.textContent.includes("remote-ready-line")');
      } finally {
        gate.resolve();
        fixture.faults.logGate = null;
      }
      assert.deepEqual(errors, []);
      console.log('Portal: validating LAN host inventory, monitoring and log navigation');
      fixture.faults.shareHosts = true;
      await fixture.host.start({ ...fixture.options, services: {
        projects: { enabled: false }, nginx: { enabled: false }, http: { enabled: false },
        'lan-hosts': { enabled: true, edit: true, diagnose: true, terminal: true, files: true, rdp: true }, monitor: { enabled: true, edit: true, control: true },
        logs: { enabled: true, jar: true },
      }, visitors: [] });
      await window.loadURL(fixture.url + '?audit=lan-hosts#lan-hosts');
      await login();
      await button('监控中心', '.portal-navigation button');
      await button('添加监控', '.monitor-center button');
      await fill('.monitor-form input[maxlength="120"]', 'source draft');
      await button('新建主机', '.monitor-form button');
      await wait('location.hash === "#lan-hosts" && !!document.querySelector(".lan-host-dialog[open]")');
      await button('取消', '.lan-host-dialog button');
      await wait('location.hash === "#monitor" && document.querySelector("dialog[open] .monitor-form input[maxlength]")?.value === "source draft"');
      await button('取消', '.monitor-form button');
      await button('放弃更改', '.pc-discard button');
      await button('远程主机与终端', '.portal-navigation button');
      const inventory = '.lan-host-list';
      const selectHost = name => pointer(`[...document.querySelectorAll('.lan-host-more')].find(button => button.getAttribute('aria-label') === ${JSON.stringify('管理 ' + name)})`);
      await wait(`document.querySelector('${inventory}')?.textContent.includes('慢速目标')`);
      await fill('.lan-search input', '找不到的主机');
      await wait('document.querySelector(".lan-center")?.textContent.includes("没有匹配的主机")');
      await fill('.lan-search input', '测试节点');
      await wait(`document.querySelector('${inventory}')?.textContent.includes('慢速目标')`);
      await selectHost('慢速目标');
      await button('启用端口监控', `${inventory} button`);
      await wait('document.querySelector(".monitor-detail h2")?.textContent==="慢速目标" && location.hash.startsWith("#monitor/lan-")');
      await button('立即检测', '.monitor-detail button');
      await wait('document.querySelector(".monitor-detail")?.textContent.includes("TCP test fixture")');
      await button('查看来源主机', '.monitor-detail button');
      await wait('location.hash.startsWith("#lan-hosts/") && document.querySelector(".lan-connection-select[aria-current=true] strong")?.textContent === "慢速目标"');
      await wait(`document.querySelector('${inventory}')?.textContent.includes('端口可达')`);
      await button('监控历史', `${inventory} button`);
      await wait('location.hash.startsWith("#monitor/lan-")');
      await button('远程主机与终端', '.portal-sidebar button');
      await selectHost('慢速目标');
      await button('查看日志', `${inventory} button`);
      await wait('document.querySelector(".log-source-list")?.textContent.includes("远程延迟日志")');
      assert.ok(!await js('document.querySelector(".log-source-list").textContent.includes("审查测试应用")'));
      for (const width of [390, 321]) {
        window.setContentSize(width, 810);
        await wait(`Math.abs(innerWidth-${width})<=1`);
        await js('location.hash="#lan-hosts"');
        await wait('!!document.querySelector(".portal-page:not([hidden]) .lan-host-list")');
        assert.ok(await js('document.querySelector(".portal-content").scrollWidth<=document.querySelector(".portal-content").clientWidth'));
      }
      window.setContentSize(1440, 900);
      await wait('innerWidth>=1300');
      await selector('.lan-search input');
      key('A', ['control']); key('Backspace');
      const sshPort = await fixture.startSshTarget();
      await button('添加主机', '.lan-heading-actions button');
      await wait('!!document.querySelector(".lan-host-dialog[open]")');
      assert.equal(await js('document.querySelectorAll(".lan-host-form input:is([value=vnc],[value=rdp])").length'), 0);
      await fill('.lan-host-form .lan-address input', '127.0.0.1');
      await js(`(() => { const e=document.querySelector('.lan-host-form .lan-port input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e, '${sshPort}'); e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
      await fill('.lan-host-form .lan-host-name input', '浏览器 SSH');
      await fill('.lan-host-form input[maxlength="120"][autocomplete="off"]', 'portal-fixture');
      await fill('.lan-host-form input[type=password]', 'ssh-portal-fixture');
      await button('保存连接', '.lan-host-form button');
      await wait('document.querySelector(".lan-host-list").textContent.includes("浏览器 SSH")');
      await selectHost('浏览器 SSH');
      await selector('.lan-host-list button[aria-label="编辑 浏览器 SSH"]');
      assert.equal(await js('document.querySelector(".lan-host-form input[type=password]").value'), '');
      await fill('.lan-host-form .lan-host-name input', '网页 SSH 已编辑');
      await button('保存连接', '.lan-host-form button');
      await wait('document.querySelector(".lan-host-list").textContent.includes("网页 SSH 已编辑")');
      await pointer('[...document.querySelectorAll(".lan-connection-select")].find(row => row.querySelector("strong").textContent === "网页 SSH 已编辑")', 2);
      await button('信任并连接', 'dialog[open] button');
      await wait('document.querySelector(".lan-terminal-message [role=status]")?.textContent==="已连接"');
      await wait('document.querySelector(".xterm-rows")?.textContent.includes("portal ssh ready")');
      window.focus(); window.webContents.focus();
      await wait('document.hasFocus() && document.activeElement?.matches(".lan-ssh-session .xterm-helper-textarea")');
      await window.webContents.insertText('browser-echo');
      await wait('document.querySelector(".xterm-rows")?.textContent.includes("browser-echo")');
      await selectHost('网页 SSH 已编辑');
      await button('打开终端', '.lan-host-list button');
      await wait('document.querySelectorAll(".lan-terminal-tabs [role=tab]").length === 2');
      await js('document.querySelector(".lan-terminal-tabs [aria-selected=true]").focus()');
      key('Left');
      await wait('document.activeElement === document.querySelector(".lan-terminal-tabs [role=tab]") && document.activeElement.getAttribute("aria-selected") === "true"');
      assert.equal(await js('[...document.querySelectorAll(".lan-terminal-tabs [role=tab]")].filter(el => el.tabIndex === 0).length'), 1);
      await js('document.querySelectorAll(".lan-terminal-tabs .icon-button")[1].click()');
      await wait('document.querySelectorAll(".lan-terminal-tabs [role=tab]").length === 1');
      await selector('.portal-appearance summary');
      for (const mode of ['light', 'dark']) {
        await selector(`[aria-label="共享页面主题"] button[value="${mode}"]`);
        await wait(`document.documentElement.dataset.theme === '${mode}' &&
          getComputedStyle(document.querySelector('.xterm-rows')).color === getComputedStyle(document.querySelector('.lan-terminal-area')).color &&
          document.querySelector('.xterm-rows').textContent.includes('browser-echo')`);
      }
      await selector('.portal-appearance summary');
      await selectHost('网页 SSH 已编辑');
      await selector('.lan-host-list button[aria-label="移除 网页 SSH 已编辑"]');
      await button('移除连接', 'dialog[open] button');
      await wait('!document.querySelector(".lan-host-list").textContent.includes("网页 SSH 已编辑") && !document.querySelector(".lan-terminal-tabs")');
      console.log('Portal: validating the embedded remote desktop');
      const { testPackage } = await import('../scripts/test-plugins.mjs');
      await fixture.plugins.importFile(await testPackage('remote-desktop'));
      await wait('document.querySelector(".portal-current")?.textContent.includes("可连接远程桌面")');
      const rdp = await (await import('./rdp-fixture.mjs')).rdpFixture();
      const driveRoot = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'devkit-portal-drive-'));
      const gateway = { DEVKIT_RDP_DRIVE_ROOT: driveRoot, DEVKIT_GUACD_DRIVE_ROOT: '', DEVKIT_GUACD_HOST: '127.0.0.1', DEVKIT_GUACD_PORT: String(rdp.port), DEVKIT_GUACD_TLS: 'false' };
      const previousGateway = Object.fromEntries(Object.keys(gateway).map(key => [key, process.env[key]]));
      Object.assign(process.env, gateway);
      try {
        // Only the fixture guacd receives the saved address. No Windows host is contacted.
        const deployed = await js(`fetch('/api/lan-hosts/save', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'测试远程桌面',mode:'ssh',address:'192.0.2.45',user:'fixture',port:22,platform:'win32',displayPort:3391})}).then(r=>r.status)`);
        assert.equal(deployed, 200);
        await button('刷新', '.lan-heading-actions button');
        await selectHost('测试远程桌面');
        await button('连接远程桌面', '.lan-host-list button');
        await fill('.lan-rdp-form input[name=username]', 'portal-rdp-user');
        await fill('.lan-rdp-form input[name=password]', 'portal-rdp-test');
        await button('连接', '.lan-rdp-form button');
        await wait('document.querySelector(".lan-rdp-toolbar [role=status]")?.textContent==="远程桌面已连接"');
        await wait(`Array.from(document.querySelectorAll('.lan-rdp-viewport canvas')).some(canvas=>canvas.width>=640&&Array.from(canvas.getContext('2d').getImageData(1,1,1,1).data).join(',')==='40,100,150,255')`);
        await checkClipboard(window, '.lan-rdp-viewport > div', {
          text: '长文本🙂'.repeat(7000), selection: 'selected-remote'.repeat(3000),
          pasted: () => rdp.pastes.length === 1 && rdp.pastes[0] === '长文本🙂'.repeat(7000),
        });
        await selector('.lan-session-clipboard summary');
        await wait('document.querySelector(".lan-session-clipboard textarea[readonly]").value === "selected-remote".repeat(3000)');
        const drive = rdp.connections.at(-1)['drive-path'];
        assert.ok(drive && drive.startsWith(driveRoot));
        const { nativeImage, ClipboardItem } = require('electron');
        const pixels = Buffer.from([9,15,214,255]), png = nativeImage.createFromBitmap(pixels, { width: 1, height: 1 }).toPNG();
        await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
        await js('document.querySelector(".lan-rdp-viewport > div").focus()');
        pressClipboardKey(window, 'V');
        await wait('document.querySelector(".lan-rdp-toolbar [role=status]").textContent.includes("已发送到远端")');
        const [name] = await fs.readdir(drive);
        assert.deepEqual(nativeImage.createFromBuffer(await fs.readFile(path.join(drive, name))).toBitmap(), pixels);
        assert.equal(rdp.pastes.length, 1, 'drive paste must not type stale text into the remote application');
        if (process.platform === 'win32') {
          const local = path.join(driveRoot, 'from-explorer.bin');
          const bytes = Buffer.from([34,0,8,67,0,255]);
          await fs.writeFile(local, bytes);
          const run = require('node:util').promisify(require('node:child_process').execFile);
          await run('powershell.exe', ['-NoProfile', '-STA', '-Command',
            'Add-Type -AssemblyName System.Windows.Forms; $list = New-Object System.Collections.Specialized.StringCollection; [void]$list.Add($env:DEVKIT_CLIPBOARD_TEST_FILE); [System.Windows.Forms.Clipboard]::SetFileDropList($list)'],
            { windowsHide: true, env: { ...process.env, DEVKIT_CLIPBOARD_TEST_FILE: local } });
          pressClipboardKey(window, 'V');
          await wait('document.querySelector(".lan-rdp-toolbar [role=status]").textContent.includes("DevKit\\\\from-explorer.bin")');
          assert.deepEqual(await fs.readFile(path.join(drive, 'from-explorer.bin')), bytes);
        }
        const oversized = '长文本🙂'.repeat(44000);
        await clipboard.writeText(oversized);
        pressClipboardKey(window, 'V');
        await wait('document.querySelector(".lan-rdp-toolbar [role=status]").textContent.includes("已发送到远端") && document.querySelector(".lan-rdp-toolbar [role=status]").textContent.endsWith(".txt")');
        const textFile = (await fs.readdir(drive)).find(name => name.endsWith('.txt'));
        assert.equal(await fs.readFile(path.join(drive, textFile), 'utf8'), oversized);
        const downloaded = path.join(driveRoot, 'received.bin');
        const received = new Promise((resolve, reject) => window.webContents.session.once('will-download', (_event, item) => {
          item.setSavePath(downloaded);
          item.once('done', (_event, state) => state === 'completed' ? resolve() : reject(Error(state)));
        }));
        const fileBytes = Buffer.from([0,255,8,42,0]);
        rdp.sendFile('received.bin', fileBytes);
        await received;
        assert.deepEqual(await fs.readFile(downloaded), fileBytes);
        const dimensions = window.getSize();
        try {
          window.setSize(520, 700);
          await wait('window.innerWidth <= 520');
          await wait('Array.from(document.querySelectorAll(".lan-rdp-toolbar button")).every(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; })');
        } finally { window.setSize(...dimensions); }
        await fill('.lan-session-clipboard textarea:not([readonly])', '本地文本');
        await button('发送到远端', '.lan-session-clipboard button');
        await wait('document.querySelector(".lan-session-clipboard [role=status]").textContent.includes("已发送")');
        await button('会话全屏', '.lan-rdp-toolbar button');
        await wait('!!(document.fullscreenElement || document.querySelector(".lan-rdp-maximized"))');
        await wait('document.querySelector(".lan-rdp-view .lan-dock-panel").inert');
        assert.ok(await js('document.querySelector(".lan-rdp-viewport").clientHeight >= innerHeight - 1'));
        window.webContents.sendInputEvent({type: 'mouseMove', x: Math.round(await js('innerWidth / 2') * window.webContents.getZoomFactor()), y: 2});
        await wait('!document.querySelector(".lan-rdp-view .lan-dock-panel").inert');
        await button('退出全屏', '.lan-rdp-toolbar button');
        const fixtureConnection = rdp.connections.at(-1);
        assert.deepEqual([fixtureConnection.hostname, fixtureConnection.port, fixtureConnection.username], ['192.0.2.45', '3391', 'portal-rdp-user']);
        await button('发送 Ctrl+Alt+Del', '.lan-rdp-toolbar button');
        for (let attempt = 0; attempt < 40 && !rdp.messages.some(row => row.join(',') === 'key,65535,0'); attempt++) await delay(25);
        assert.ok(rdp.messages.some(row => row.join(',') === 'key,65535,0'));
        await button('断开连接', '.lan-rdp-toolbar button');
        await wait('!document.querySelector(".lan-rdp-form").hidden && !document.querySelector(".lan-rdp-form input[name=password]").value');
        await selector('button[aria-label="关闭远程桌面"]');
        await wait('!document.querySelector(".lan-rdp-dialog[open]")');
        await button('添加主机', '.lan-heading-actions button');
        await js('document.querySelector(".lan-host-form input[value=vnc]").click()');
        await fill('.lan-address input', '192.0.2.46:1');
        await wait('document.querySelector(".lan-port input").value === "5901"');
        await fill('.lan-host-name input', '网页 VNC');
        await button('保存并连接', '.lan-host-form button');
        await wait('document.querySelector(".lan-rdp-dialog h2")?.textContent.includes("VNC")');
        await button('guacd 网关', '.lan-rdp-form button');
        assert.equal(await js('document.querySelector(".lan-rdp-form input[name=username]").required'), false);
        await button('通过网关连接', '.lan-rdp-form button');
        await wait('document.querySelector(".lan-rdp-toolbar [role=status]")?.textContent==="远程桌面已连接"');
        assert.deepEqual(rdp.messages.filter(([op]) => op === 'select').at(-1), ['select', 'vnc']);
        assert.equal(rdp.connections.at(-1).port, '5901');
        rdp.sendClipboardBlob('invalid base64!');
        await wait('document.querySelector(".lan-rdp-toolbar [role=status]")?.textContent.includes("剪贴板文本编码无效")');
        const previousPastes = rdp.pastes.length;
        await checkClipboard(window, '.lan-rdp-viewport > div', {
          text: 'VNC 网关粘贴', selection: 'selected-remote'.repeat(3000),
          pasted: () => rdp.pastes.length === previousPastes + 1 && rdp.pastes.at(-1) === 'VNC 网关粘贴',
        });
        await selector('button[aria-label="关闭远程桌面"]');
      } finally {
        await rdp.close();
        await fs.rm(driveRoot, { recursive: true, force: true, maxRetries: 3 });
        for (const [key, value] of Object.entries(previousGateway)) {
          if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
      }
      assert.deepEqual(errors, []);
      await fs.writeFile(
        path.join(output, "results.json"),
        JSON.stringify(
          {
            lanUrl: fixture.url,
            projectBottomWidths: [1440, 1024, 390],
            apiBottomWidths: [1920, 1366, 1024, 390],
            zoomFactors: [1, 1.25],
            darkTheme: true,
            nativePointerAndWheel: true,
            sticky: true,
            nginxPhoneBottom: true,
            legacyPopover: process.argv.includes('--legacy-popover'),
            statusFailureAndRecovery: true,
            copyAndManualFallback: true,
            debugDefinitionIsolation: true,
            variableDraftOnly: true,
            hashHistoryAndScroll: true,
            expiredAndOfflineLogout: true,
            visitorDraftIsolation: true,
            compactHeader: true,
            brokenResourceLinks: true,
            independentLogStreams: true,
            sharedLanInventory: true,
            embeddedRemoteDesktop: true,
            commandsExecuted: 0,
          },
          null,
          2,
        ),
      );
      console.log(
        "Portal regression passed: native clicks/wheels, actual LAN HTTP clipboard, vertical reachability, sticky controls, failed status/recovery, isolated debug values, variable drafts, hash history and offline/expired logout.",
      );
    } finally {
      clearTimeout(timeout);
      await restoreClipboard();
      window?.destroy();
      await fixture?.close();
    }
  })
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
