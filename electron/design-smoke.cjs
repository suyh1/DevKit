const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { clipboard, shell } = require('electron');
const { version, author, homepage } = require('../package.json');

module.exports = async function designSmoke(window, output) {
  window.webContents.setBackgroundThrottling(false);
  window.show(); window.focus(); window.webContents.focus();
  const js = code => window.webContents.executeJavaScript(code);
  const settle = () => js('new Promise(resolve => setTimeout(resolve, 350))');
  async function capturePalette(name, mode) {
    // A busy compositor can still return the previous theme after the DOM changes.
    for (let attempt = 0; attempt < 3; attempt++) {
      await js(`(async () => {
        const frame = () => new Promise(requestAnimationFrame);
        await frame();
        const transitions = document.getAnimations().filter(animation =>
          animation.playState === 'running' && animation.playbackRate > 0 && animation.effect?.getComputedTiming().endTime < 800);
        await Promise.allSettled(transitions.map(animation => animation.finished));
        await frame();
        await frame();
      })()`);
      const image = await window.webContents.capturePage();
      const [blue, green, red] = image.resize({ width: 1, height: 1, quality: 'best' }).toBitmap();
      if ((red + green + blue > 3 * 128) === (mode === 'light')) {
        await fs.writeFile(path.join(output, name), image.toPNG());
        return;
      }
    }
    throw new Error(`No settled ${mode} frame for ${name}`);
  }
  async function wheel(delta) {
    const point = await js(`(() => {
      const rect = document.querySelector('.home-overview').getBoundingClientRect();
      return { x: Math.round(rect.x + rect.width * .78), y: Math.round(rect.y + rect.height * .47) };
    })()`);
    window.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaY: -delta });
  }
  async function wait(expression) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await js(expression)) return;
      await js('new Promise(resolve => setTimeout(resolve, 50))');
    }
    throw new Error(`Design condition not met: ${expression} · ${await js('document.querySelector(".smart-open")?.innerText.slice(0,320)')}`);
  }
  const size = window.getSize(), minimum = window.getMinimumSize();
  await require('./navigation-smoke.cjs')(window, output);
  window.setMinimumSize(360, 600);
  const report = [];
  for (const theme of ['light', 'dark']) {
    await js(`document.documentElement.dataset.theme = '${theme}'`);
    for (const width of [1920, 1440, 1024, 768, 620, 375]) {
      window.setContentSize(width, width === 1920 ? 1080 : 1000);
      await settle();
      const geometry = await js(`(() => {
        const workspace = document.querySelector('.overview-workspace');
        const launch = workspace.querySelector('.home-launch');
        const catalog = workspace.querySelector('.home-catalog');
        const navbar = document.querySelector('.floating-navbar');
        const controls = [...navbar.querySelectorAll('button')].filter(button => button.getClientRects().length);
        return { width: innerWidth, pageOverflow: document.documentElement.scrollWidth > innerWidth,
          workspaceOverflow: workspace.scrollWidth > workspace.clientWidth + 1,
          navbarOutside: controls.some(button => { const rect = button.getBoundingClientRect(); return rect.left < 0 || rect.right > innerWidth + 1; }),
          floating: navbar.getBoundingClientRect().top > 0,
          launchScrollbar: getComputedStyle(launch).scrollbarWidth,
          workspaceOverflowY: getComputedStyle(workspace).overflowY,
          launchFits: launch.scrollHeight <= launch.clientHeight + 1,
          catalogHidden: catalog.inert && catalog.getBoundingClientRect().top >= workspace.getBoundingClientRect().bottom - 1,
          background: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
          panel: getComputedStyle(document.querySelector('.smart-open')).backgroundColor,
          text: getComputedStyle(workspace).color,
          accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
          appGradient: getComputedStyle(document.querySelector('.app')).backgroundImage };
      })()`);
      assert.equal(geometry.pageOverflow, false, `${theme} ${width}: page overflow`);
      assert.equal(geometry.workspaceOverflow, false, `${theme} ${width}: workspace overflow`);
      assert.equal(geometry.navbarOutside, false, `${theme} ${width}: navbar outside viewport`);
      assert.equal(geometry.floating, true);
      assert.equal(geometry.background, theme === 'dark' ? '#161c24' : '#f3f5f7');
      assert.equal(geometry.panel, theme === 'dark' ? 'rgb(30, 39, 51)' : 'rgb(255, 255, 255)');
      assert.equal(geometry.text, theme === 'dark' ? 'rgb(236, 241, 246)' : 'rgb(25, 37, 54)');
      assert.equal(geometry.accent, theme === 'dark' ? '#9cc7ff' : '#20599a');
      assert.equal(geometry.appGradient, 'none');
      assert.equal(geometry.catalogHidden, true, `${theme} ${width}: library is off-screen and inert on arrival`);
      assert.equal(geometry.launchScrollbar, 'none');
      assert.equal(geometry.workspaceOverflowY, 'clip');
      if (geometry.launchFits === false) {
        const reachable = await js(`(() => {
          const launch = document.querySelector('.home-launch');
          const directory = launch.querySelector('.directory-index');
          const entry = directory.querySelector('button:last-child');
          const top = launch.scrollTop, left = directory.scrollLeft;
          entry.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
          const r = entry.getBoundingClientRect();
          const hit = entry.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          launch.scrollTop = top;
          directory.scrollLeft = left;
          return hit;
        })()`);
        assert.ok(reachable, `${theme} ${width}: last directory entry is reachable`);
      }
      report.push({ theme, ...geometry });
      if ([1920, 1440, 375].includes(width)) await fs.writeFile(path.join(output, `design-home-${theme}-${width}.png`), (await window.webContents.capturePage()).toPNG());
    }
  }
  window.setContentSize(1440, 1000);
  await js("document.documentElement.dataset.theme = 'light'");
  assert.equal(await js('document.querySelector(".breadcrumb strong").textContent'), '开发工作台');
  {
    const previousClipboard = await clipboard.readText();
    try {
      window.focus(); window.webContents.focus();
      await clipboard.writeText('{"name":"DevKit","ready":true}');
      await js('document.querySelector(".smart-open-paste").click()');
      assert.equal(await js('document.activeElement.matches(".smart-open textarea")'), true);
      window.webContents.paste();
      await wait('[...document.querySelectorAll(".smart-suggestion strong")].some(el => el.textContent === "JSON 格式化")');
      await js('document.querySelector(".smart-open-results summary").click()');
      await wait('!!document.querySelector(".smart-open-results details[open] .smart-suggestion")');
      await js('document.querySelector(".smart-open-actions .text-button").click()');
      await wait('!document.querySelector(".smart-suggestion")');
      async function paste(content) {
        // Wait until returning from another task has finished restoring focus.
        await settle();
        window.focus(); window.webContents.focus();
        await clipboard.writeText(content);
        await js('document.querySelector(".smart-open-paste").click()');
        await wait('document.activeElement.matches(".smart-open textarea")');
        window.webContents.paste();
        await wait(`document.querySelector(".smart-open textarea").value === ${JSON.stringify(content)}`);
      }
      await paste('#1984ae');
      await wait('document.querySelectorAll(".smart-suggestion").length === 6');
      await js('document.querySelector(".smart-suggestion").click()');
      await wait('document.querySelector(".task-pane:not([hidden]) input[aria-label=主颜色]")?.value === "#1984ae"');
      await js('document.querySelector(".task-tab.selected .tab-close").click()');
      await js('document.querySelector(\'.sidebar button[title="工作台"]\').click()');
      await wait('!!document.querySelector(".overview-workspace:not([hidden]) .smart-open-paste")');
      await js('document.querySelector(".smart-open-actions .text-button")?.click()');
      await require('./plugin-test-suite.cjs').desktop('catalog-samples').pasteSample({ paste, wait, js });
      await js('document.querySelector(\'.sidebar button[title="工作台"]\').click()');
      await wait('!!document.querySelector(".overview-workspace:not([hidden]) .smart-open-paste")');
    } finally {
      if (previousClipboard) await clipboard.writeText(previousClipboard);
      else clipboard.clear();
    }
  }
  const atLibrary = '!!document.querySelector(".home-overview[data-screen=library]")';
  const atLaunchEnd = '(() => { const pane = document.querySelector(".home-launch"); return pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1; })()';
  await settle(); // Wait for the return from the shared workspace before measuring the launch pane.
  if (!await js(atLaunchEnd)) {
    await wheel(2400);
    await wait(atLaunchEnd);
    assert.ok(!await js(atLibrary), 'Scrolling to the directory leaves the launch screen open');
    await settle();
  }
  await wheel(120);
  await wait(atLibrary);
  await wait('!!document.querySelector(".home-catalog:not([inert]) .tool-card")');
  assert.equal(await js(`(() => {
    const pane = document.querySelector('.home-catalog');
    return pane.dispatchEvent(new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true }));
  })()`), true, 'After switching panes a continuing wheel gesture must remain native');
  await wait(`(() => {
    const catalog = document.querySelector('.home-catalog');
    const viewport = document.querySelector('.home-overview');
    const bounds = catalog.getBoundingClientRect();
    return !catalog.inert && Math.abs(bounds.top - viewport.getBoundingClientRect().top) < 1 &&
      Math.abs(bounds.height - viewport.clientHeight) < 1 && catalog.scrollHeight > catalog.clientHeight && catalog.offsetWidth > catalog.clientWidth;
  })()`);
  assert.equal(await js('document.querySelector(".home-launch").inert'), true);
  assert.equal(await js('document.querySelector(".home-catalog .category-filters, .home-catalog .library-scope")'), null);
  const toolCount = Number(await js('document.querySelector(".sidebar-workspace [title=工具库] small").textContent'));
  assert.ok(toolCount > 0);
  const library = require('./navigation-helpers.cjs')(window);
  assert.equal((await library.libraryIds()).length, toolCount);
  assert.equal(await js('document.querySelectorAll(".tool-card").length'), Math.min(24, toolCount));
  await js('document.querySelector(".home-catalog .tool-card").scrollIntoView({block:"nearest",behavior:"instant"})');
  await settle();
  const firstCard = await js(`(() => {
    const card = document.querySelector('.home-catalog .tool-card');
    const rect = card.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width * .7), y = Math.round(rect.top + rect.height * .35);
    return { x, y, hit: card.contains(document.elementFromPoint(x, y)) };
  })()`);
  assert.ok(firstCard.hit, 'The pointer must reach the first visible card');
  const inspector = window.webContents.debugger;
  const display = await js('document.documentElement.dataset.displayMode');
  inspector.attach('1.3');
  try {
    await js('document.documentElement.dataset.displayMode = "normal"');
    for (const pref of ['no-preference', 'reduce']) {
      await inspector.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: pref }] });
      await inspector.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await inspector.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: firstCard.x, y: firstCard.y });
      await wait((pref === 'reduce' ? '!' : '!!') + 'document.querySelector(".tool-card[data-lit]")');
    }
    await inspector.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await wait('!document.querySelector(".tool-card[data-lit]")');
  } finally {
    await inspector.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    inspector.detach();
    if (display === undefined) await js('delete document.documentElement.dataset.displayMode');
    else await js('document.documentElement.dataset.displayMode = ' + JSON.stringify(display));
  }
  await fs.writeFile(path.join(output, 'design-library-light.png'), (await window.webContents.capturePage()).toPNG());
  await settle();
  assert.equal(await js(`(() => {
    const pane = document.querySelector('.home-catalog');
    const measure = Element.prototype.getBoundingClientRect;
    let reads = 0;
    try {
      Element.prototype.getBoundingClientRect = function () {
        if (this.classList.contains('tool-card')) reads++;
        return measure.call(this);
      };
      for (let i = 0; i < 60; i++) pane.dispatchEvent(new Event('scroll'));
      return reads;
    } finally { Element.prototype.getBoundingClientRect = measure; }
  })()`), 0, 'Scrolling an unchanged library does not measure its cards');
  await wheel(320);
  await wait('document.querySelector(".home-catalog").scrollTop > 50');
  await wheel(-500);
  await wait('document.querySelector(".home-catalog").scrollTop === 0');
  assert.equal(await js(atLibrary), true, 'The list scrolls to its top before returning to the launch screen');
  await settle();
  await wheel(-120);
  await wait(`!(${atLibrary})`);
  await js('document.body.dispatchEvent(new KeyboardEvent("keydown", {key:"/", bubbles:true, cancelable:true}))');
  await wait(atLibrary);
  assert.equal(await js('document.activeElement.matches(".library-search input")'), true);
  await require('./plugin-test-suite.cjs').desktop('catalog-samples').search(window, wait);
  await js('document.querySelector(".home-catalog button[aria-label=列表视图]").click()');
  await wait('!!document.querySelector(".home-catalog .tool-list")');
  await js(`{
    const input = document.querySelector('.library-search input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.home-catalog button[aria-label=卡片视图]').click();
    document.querySelector('.overview-back').click();
  }`);
  await wait(`!(${atLibrary})`);
  try {
    window.webContents.setZoomFactor(2);
    await settle();
    assert.equal(await js(`(() => {
      const bar = document.querySelector('.floating-navbar');
      return document.documentElement.scrollWidth <= innerWidth &&
        [...bar.querySelectorAll('button')].every(button => {
          const bounds = button.getBoundingClientRect();
          return !bounds.width || bounds.left >= 0 && bounds.right <= innerWidth;
        });
    })()`), true, 'Desktop controls fit at 200% zoom');
  } finally {
    window.webContents.setZoomFactor(1);
    await settle();
  }
  const allowsMotion = await js('!matchMedia("(prefers-reduced-motion: reduce)").matches && document.documentElement.dataset.displayMode !== "performance"');
  await js('document.querySelector(".top-search").focus();document.querySelector(".top-search").click()');
  await wait('!!document.querySelector(".command-dialog[open] input")');
  assert.equal(await js('document.activeElement.matches(".command-dialog input")'), true);
  assert.equal(await js('document.querySelector(".command-dialog").hasAttribute("data-capsule")'), allowsMotion);
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await wait('!document.querySelector(".command-dialog[open]")');
  await settle();
  window.webContents.debugger.attach('1.3');
  try {
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await js('getComputedStyle(document.querySelector(".overview-deck")).transitionDuration'), '0s');
    assert.equal(await js('getComputedStyle(document.querySelector(".segmented-control .motion-pill")).transitionDuration'), '0s');
    await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await settle();
    // Dynamic suggestions and pinned workspaces can make the launch page
    // scroll. A swipe changes surfaces only once it reaches the end.
    await js('document.querySelector(".home-launch").scrollTo({top:1e6,behavior:"instant"})');
    await wait(atLaunchEnd);
    await settle();
    const point = await js(`(() => {
      const rect = document.querySelector('.home-launch').getBoundingClientRect();
      const x = Math.round(rect.x + rect.width * .5), y = Math.round(rect.y + rect.height * .75);
      const target = document.elementFromPoint(x,y);
      return { x, y, active: !!target?.closest('.home-launch:not([inert])') && !target.closest('input,textarea') };
    })()`);
    assert.ok(point.active, 'Swipe starts on the active workbench surface');
    delete point.active;
    await window.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await window.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, y: point.y - 100 }] });
    await window.webContents.debugger.sendCommand('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await wait(atLibrary);
    await js('document.querySelector(".overview-back").click()');
    await wait(`!(${atLibrary})`);
  } finally {
    await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    window.webContents.debugger.detach();
  }
  await js('document.querySelector(".quick-start button").click()');
  await wait('document.querySelector(".task-pane:not([hidden]) h1")?.textContent === "JSON 格式化"');
  await js("document.documentElement.dataset.theme = 'dark'");
  const sample = `[...document.querySelectorAll(".task-pane:not([hidden]) :is(.rp-commands, .doc-edit-tools) button")]
    .find(button => button.getClientRects().length && button.textContent.includes("示例"))`;
  await wait(`!!(${sample})`);
  await js(`(${sample}).click()`);
  await js('document.querySelector(".task-pane:not([hidden]) .run-button").focus()');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
  window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  await wait('!!document.querySelector(".task-pane:not([hidden]) .status-success")');
  assert.equal(await js('document.activeElement.matches(".task-pane:not([hidden]) .run-button")'), true,
    'The run button regains keyboard focus after the JSON worker finishes');
  const result = ".task-pane:not([hidden]) .doc-json .output-card:not([hidden])";
  await wait(`!!document.querySelector("${result} .cm-line")`);
  assert.equal(await js(`getComputedStyle(document.querySelector("${result}")).borderInlineStartWidth`), '1px');
  assert.ok(await js(`document.querySelector("${result}").getBoundingClientRect().height > 100`));
  // Resizing can leave the OS pointer over the run button; compare its base color.
  window.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
  await settle();
  assert.equal(await js('getComputedStyle(document.querySelector(".task-pane:not([hidden]) .status-success")).color'), 'rgb(149, 216, 180)');
  assert.equal(await js('getComputedStyle(document.querySelector(".task-pane:not([hidden]) .run-button")).backgroundColor'), 'rgb(156, 199, 255)');
  assert.equal(await js('getComputedStyle(document.querySelector(".task-pane:not([hidden]) .doc-json .output-card .cm-gutters")).backgroundColor'), 'rgb(38, 49, 65)');
  await fs.writeFile(path.join(output, 'design-editor-dark.png'), (await window.webContents.capturePage()).toPNG());
  await js("document.documentElement.dataset.theme = 'light'");
  await settle();
  assert.equal(await js('getComputedStyle(document.querySelector(".task-pane:not([hidden]) .status-success")).color'), 'rgb(33, 100, 66)');
  assert.equal(await js('getComputedStyle(document.querySelector(".task-pane:not([hidden]) .run-button")).backgroundColor'), 'rgb(32, 89, 154)');
  assert.equal(await js('getComputedStyle(document.querySelector(".task-pane:not([hidden]) .doc-json .output-card .cm-gutters")).backgroundColor'), 'rgb(248, 249, 251)');
  await fs.writeFile(path.join(output, 'design-editor-light.png'), (await window.webContents.capturePage()).toPNG());
  await js('document.querySelector(".task-tab.selected .tab-close").click()');
  // Closing the editor can return to the previously opened Todo Lists tab.
  await js('document.querySelector(\'.sidebar button[title="工作台"]\').click()');
  await wait('!!document.querySelector(".overview-workspace:not([hidden])")');
  await js('document.querySelector(".overview-library-entry").click()');
  await wait(atLibrary);
  await library.filterLibrary('调色板与色阶');
  await wait('!!document.querySelector(".home-catalog .tool-card[data-motion-key=color-palette]")');
  const expanding = await js(`(() => {
    const button = [...document.querySelectorAll(".tool-card-open")].find(item => item.textContent.startsWith("调色板与色阶"));
    button.click();
    return getComputedStyle(button.closest('.tool-card')).viewTransitionName;
  })()`);
  const supportsTransitions = await js('typeof document.startViewTransition === "function"');
  assert.equal(expanding, allowsMotion && supportsTransitions ? 'tool-detail' : 'none');
  await wait('document.querySelector(".task-pane:not([hidden]) h1")?.textContent === "调色板与色阶"');
  await wait('!document.documentElement.hasAttribute("data-expanding-card")');
  await js('document.querySelector(".task-tab.selected .tab-close").click()');
  const { openWorkspace, openSettings } = require('./navigation-helpers.cjs')(window);
  // Workspace headings moved into the shell. Check the visible surface and its title together.
  for (const [name, surface] of Object.entries({
    日志中心: '.log-center', 监控中心: '.monitor-center', 'HTTP 调试': '.http-studio',
    'Nginx 配置': '.ng-center', 服务管理: '.jar-center', 远程主机与终端: '.lan-center',
  })) {
    await openWorkspace(name);
    await wait(`document.querySelector("${surface}")?.getBoundingClientRect().height > 100`);
    assert.equal(await js('document.querySelector(".breadcrumb strong").textContent'), name);
    assert.ok(await js(`document.querySelector("${surface}").getBoundingClientRect().right <= innerWidth + 1`));
  }
  await openWorkspace('项目中心');
  await wait('!!document.querySelector(".project-directory .pc-directory-head .pc-profile-switch")');
  assert.equal(await js('document.querySelector(".pc-directory-head h1").textContent'), '项目中心');
  await wait('!!document.querySelector(".project-workspace:not([hidden]) .pc-shell")');
  await js("document.documentElement.dataset.theme = 'dark'");
  // A busy compositor can start the button's color transition after the theme mutation.
  await wait('getComputedStyle(document.querySelector(".pc-directory-head .pc-data > button")).backgroundColor === "rgb(30, 39, 51)"');
  await fs.writeFile(path.join(output, 'design-projects-dark.png'), (await window.webContents.capturePage()).toPNG());
  await js("document.documentElement.dataset.theme = 'light'");
  await js('document.querySelector(\'.sidebar button[title="我的收藏"]\').click()');
  await wait('document.querySelector(".breadcrumb strong")?.textContent === "我的收藏"');
  await js('document.querySelector(\'.sidebar button[title="工作台"]\').click()');
  await wait('!!document.querySelector(".overview-workspace:not([hidden]) .home-launch")');
  await js('document.querySelector(\'button[aria-label="关闭通知"]\')?.click()');
  window.setSize(...size); window.setMinimumSize(...minimum);
  window.setMinimumSize(360, 600);
  // Native resize can complete before React switches between the rail and
  // drawer. Do not ask navigation to expand against the previous layout.
  async function waitForNavigationLayout() {
    const width = window.getContentSize()[0] / window.webContents.getZoomFactor();
    await wait(`Math.abs(innerWidth - ${width}) <= 1 &&
      document.querySelector(".app")?.hasAttribute("data-drawer") === matchMedia("(max-width: 1023px)").matches`);
  }
  await waitForNavigationLayout();
  // Use the actual preference controls; check all style/brightness pairs and persistence.
  await openSettings();
  await wait('!!document.querySelector(".settings-page .theme-picker")');
  await settle();
  await js('document.querySelector(".settings-index [aria-controls=preference-about]").click()');
  await wait('document.querySelector(".settings-page").dataset.section === "about"');
  const about = 'section[aria-labelledby="devkit-about-heading"]';
  assert.equal(await js('document.getElementById("devkit-about-heading").textContent'), '关于 DevKit');
  assert.deepEqual(await js(`['版本','作者','联系邮箱'].map(label => {
    const detail = [...document.querySelectorAll('${about} dt')].find(term => term.textContent === label)?.nextElementSibling;
    return (detail.querySelector('span') ?? detail).textContent;
  })`), [version, author.name, author.email]);
  assert.equal(await js(`document.querySelector('${about} .license-details summary').textContent`), '非商业许可');
  await js(`document.querySelector('${about} .license-details summary').click()`);
  await wait(`document.querySelector('${about} .license-details [popover]').matches(':popover-open')`);
  assert.ok(await js(`document.querySelector('${about} .license-details pre').textContent.includes('# PolyForm Noncommercial License 1.0.0')`));
  await js(`document.querySelector('${about} .floating-details-close').click()`);
  await wait(`!document.querySelector('${about} .license-details').open`);
  assert.equal(await js('document.querySelectorAll(".about-contact button").length'), 2);
  assert.equal(await js('document.querySelector(".about-repository").href'), homepage);
  const previousClipboard = await clipboard.readText();
  const openExternal = shell.openExternal;
  let handledUrl;
  shell.openExternal = async url => { handledUrl = url; };
  try {
    await window.webContents.executeJavaScript('document.querySelectorAll(".about-contact button")[1].click()', true);
    await wait('document.querySelector(".app-toast")?.textContent.includes("联系邮箱已复制")');
    assert.equal(await clipboard.readText(), author.email);
    await js('document.querySelector(".about-repository").click()');
    for (let attempt = 0; !handledUrl && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(handledUrl, homepage);
    assert.equal(new URL(window.webContents.getURL()).protocol, 'devkit:');
  } finally {
    shell.openExternal = openExternal;
    if (previousClipboard) await clipboard.writeText(previousClipboard);
    else clipboard.clear();
  }
  window.setContentSize(375, 780);
  await settle();
  assert.equal(await js(`(() => { const section = document.querySelector('${about}'); return section.scrollWidth <= section.clientWidth; })()`), true);
  await js('document.querySelector(\'button[aria-label="关闭通知"]\')?.click()');
  console.log('About DevKit passed: package metadata, real clipboard, desktop browser handler and narrow layout.');
  await js(`{
    const group = document.querySelector('.settings-picker select');
    group.value = "appearance";
    group.dispatchEvent(new Event("change", {bubbles:true}));
  }`);
  await wait('document.querySelector(".settings-page").dataset.section === "appearance"');
  const libraryHeight = () => js('document.querySelector(".setting-theme-library").getBoundingClientRect().height');
  const closedHeight = await libraryHeight();
  await js('document.querySelector(".setting-theme-library summary").click()');
  await wait('document.querySelector(".setting-theme-library [popover]")?.matches(":popover-open")');
  assert.equal(await libraryHeight(), closedHeight, 'opening the theme library leaves its row stationary');
  const sampleToggle = 'document.querySelector(".theme-sample-toggle")';
  assert.equal(await js(sampleToggle + '.getAttribute("aria-expanded")'), 'false');
  await js(sampleToggle + '.click()');
  await wait('document.querySelectorAll(".theme-picker .theme-sample").length === 2 && document.querySelector(".theme-picker .theme-sample input").checkVisibility()');
  await js(sampleToggle + '.click()');
  await wait('!document.querySelector(".theme-picker .theme-sample input").checkVisibility()');
  const radio = 'document.querySelector(".theme-picker .theme-option:last-child input")';
  await js('document.querySelector(".theme-picker input[type=radio]:checked").focus()');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'End' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'End' });
  await wait(radio + '.checked && document.activeElement === ' + radio);
  await wait('!!document.querySelector(".theme-actions [role=timer]")');
  assert.equal(await js(`(() => {
    const card = ${radio}.getBoundingClientRect();
    const view = document.querySelector('.theme-picker-scroll').getBoundingClientRect();
    const footer = document.querySelector('.theme-picker .theme-actions').getBoundingClientRect();
    return card.top >= view.top - 1 && card.bottom <= view.bottom + 1 && footer.bottom <= innerHeight;
  })()`), true, 'the keyboard-selected theme and trial controls fit together');
  await js(`{ const button = document.querySelector(".theme-actions .secondary-button"); button.focus(); button.click(); }`);
  await wait('document.activeElement === document.querySelector(".theme-picker input[type=radio]:checked")');
  assert.equal(await js('document.activeElement.value'), 'default');
  assert.equal(await js('!!document.querySelector(".theme-actions [role=timer]")'), false);
  for (const style of require('./theme-fixtures.cjs').styles) {
    await js(`document.querySelector('input[name="theme-style"][value="${style}"]').click()`);
    await js('document.querySelector(".theme-picker .primary-button")?.click()');
    for (const mode of ['light', 'dark']) {
      await js(`document.querySelector('.settings-page [aria-label="明暗模式"] button[value="${mode}"]').click()`);
      await wait(`document.documentElement.dataset.themeStyle === '${style}' && document.documentElement.dataset.theme === '${mode}'`);
      for (const width of [1440, 768, 375]) {
        window.setContentSize(width, 1000); await settle();
        const appearance = await js(`(() => {
          const section = document.querySelector('.theme-picker');
          const styles = getComputedStyle(document.documentElement);
          return { overflow: document.documentElement.scrollWidth > innerWidth || section.scrollWidth > section.clientWidth + 1,
            background: styles.getPropertyValue('--bg').trim(), text: styles.getPropertyValue('--text').trim(),
            pageImage: getComputedStyle(document.querySelector('.home-launch')).backgroundImage,
            heroImage: getComputedStyle(document.querySelector('.home-launch .smart-open')).backgroundImage,
            panelRadius: getComputedStyle(document.querySelector('.settings-section')).borderRadius,
            panelBlur: getComputedStyle(document.querySelector('.settings-section')).backdropFilter,
            heroBorder: getComputedStyle(document.querySelector('.home-launch .smart-open')).borderTopStyle,
            saved: JSON.parse(localStorage.getItem('devkit:preferences')) };
        })()`);
        assert.equal(appearance.overflow, false, `${style}/${mode}/${width} fits`);
        assert.equal(appearance.saved.themeStyle, style);
        assert.equal(appearance.saved.theme, mode);
        if (style === require('./theme-fixtures.cjs').styles[5]) {
          assert.equal(appearance.panelRadius, width <= 560 ? '12px' : '22px', `${style}/${mode}/${width} panel radius`);
        }
        if (style === require('./theme-fixtures.cjs').styles[7]) {
          assert.match(appearance.pageImage, /linear-gradient/, 'workspace gradient renders in both modes');
          assert.equal(appearance.heroImage, 'none', 'input surface remains solid');
        }
        if (style === require('./theme-fixtures.cjs').styles[8]) assert.equal(appearance.heroBorder, 'double');
        const rgb = hex => hex.match(/[a-f0-9]{2}/gi).map(c => parseInt(c, 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
        const lum = hex => rgb(hex).reduce((sum, c, index) => sum + c * [.2126, .7152, .0722][index], 0);
        const a = lum(appearance.background), b = lum(appearance.text);
        assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5, `${style}/${mode} contrast`);
        if (width === 1440) await capturePalette(`design-theme-${style}-${mode}.png`, mode);
        // Capture the actual palette before the forced-color emulation changes the compositor frame.
        if (style === require('./theme-fixtures.cjs').styles[6]) await require('./check-transparency.cjs')(window);
      }
      window.setContentSize(1440, 1000);
      await waitForNavigationLayout();
      await js(`document.querySelector('.sidebar button[title="工作台"]').click()`);
      await settle();
      await capturePalette(`design-home-${style}-${mode}.png`, mode);
      await openSettings();
      await settle();
    }
  }
  await js(`document.querySelector('input[name="theme-style"][value="default"]').click()`);
  await js('document.querySelector(".theme-picker .primary-button")?.click()');
  await js(`document.querySelector('.sidebar button[title="工作台"]').click()`);
  window.setSize(...size); window.setMinimumSize(...minimum);
  await waitForNavigationLayout();
  await fs.writeFile(path.join(output, 'design-report.json'), JSON.stringify(report, null, 2));
  console.log('Design smoke passed: light and dark palettes, semantic success, editor, projects, responsive themes, navigation, keyboard and reduced motion.');
};
