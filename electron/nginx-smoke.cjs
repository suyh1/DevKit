const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');

module.exports = async function checkNginx(window, output) {
  window.webContents.setBackgroundThrottling(false);
  window.show(); window.focus(); window.webContents.focus();
  const js = source => window.webContents.executeJavaScript(source, true);
  async function wait(expression) {
    for (let index = 0; index < 180; index++) {
      if (await js(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    await fs.writeFile(path.join(output, 'nginx-failure.png'), (await window.webContents.capturePage()).toPNG());
    throw new Error(`Nginx UI condition failed: ${expression}\n${await js('document.querySelector(".ng-center")?.innerText')}`);
  }
  const setTheme = theme => js(`(async () => {
    document.documentElement.dataset.theme = ${JSON.stringify(theme)};
    await new Promise(resolve => requestAnimationFrame(resolve));
    await Promise.allSettled(document.getAnimations()
      .filter(animation => animation instanceof CSSTransition && animation.playState === 'running')
      .map(animation => animation.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  })()`);
  const idle = () => wait('!document.querySelector(".ng-busy")');
  const checkMessage = async () => {
    assert.ok(await js(`(() => {
      const message = document.querySelector('.ng-center > .ng-message');
      const editor = document.querySelector('.ng-layout');
      return message && message.clientHeight + 1 >= parseFloat(getComputedStyle(message).lineHeight) &&
        message.getBoundingClientRect().bottom <= editor.getBoundingClientRect().top;
    })()`), 'The editor must leave at least one full line for the operation result');
  };
  const click = async (text, root = '.ng-center, .ng-modal[open], .confirm-dialog[open]') => {
    if (['启动', '停止', '重载'].includes(text)) {
      await js('document.querySelector(".ng-control > button").click()');
      await wait('!!document.querySelector(".ng-control .action-popover:popover-open")');
    }
    if (text === '刷新实例列表') {
      await js('document.querySelector(".ng-more > button").click()');
      await wait('!!document.querySelector(".ng-more .action-popover:popover-open")');
    }
    const expression = `[...document.querySelectorAll(${JSON.stringify(root)})].flatMap(root => [...root.querySelectorAll('button')]).find(button => button.textContent.trim() === ${JSON.stringify(text)} || button.getAttribute('aria-label') === ${JSON.stringify(text)})`;
    await wait(`!!${expression} && !${expression}.disabled`); await js(`${expression}.click()`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>resolve()))');
    await wait('!document.querySelector("dialog[open][inert]")');
    await idle();
  };
  const input = async (label, value, root = '.ng-modal[open]') => {
    await js(`{const element=[...document.querySelectorAll(${JSON.stringify(root + ' label')})].find(label=>label.childNodes[0]?.textContent.trim()===${JSON.stringify(label)}).querySelector('input'); element.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,${JSON.stringify(value)});element.dispatchEvent(new Event('input',{bubbles:true}));}`);
  };
  const ipc = async (action, payload) => {
    const result = await js(`window.devkitNginx.request(${JSON.stringify(action)},${JSON.stringify(payload) || 'undefined'})`);
    assert.equal(result.error, undefined, result.error); return result.data;
  };
  let lastHelpId = '';
  async function helpFor(control, text, interaction = 'click') {
    const tip = `document.querySelector(${JSON.stringify(control)})`;
    const id = await js(`${tip}.getAttribute('aria-describedby')`);
    assert.ok(id, 'Inputs are linked to their help'); lastHelpId = id;
    const question = `[...document.querySelectorAll('.ng-help-trigger')].find(button=>button.getAttribute('aria-controls')===${JSON.stringify(id)})`;
    await js(`${question}.scrollIntoView({block:'nearest'})`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>resolve()))');
    if (interaction === 'hover') {
      const point = await js(`(()=>{const r=${question}.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
      window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    } else {
      if (interaction === 'focus') await js(`${question}.blur()`);
      await js(`${question}.${interaction === 'focus' ? 'focus' : 'click'}()`);
    }
    await wait(`document.getElementById(${JSON.stringify(id)})?.matches(':popover-open')`);
    await wait(`${question}.getAttribute('aria-expanded') === 'true'`);
    // Native popover state changes before React installs its Escape handler.
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.ok((await js(`document.getElementById(${JSON.stringify(id)}).textContent`)).includes(text));
    assert.equal(await js(`(()=>{const r=document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();return r.x>=0&&r.y>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1})()`), true, 'Help stays inside viewport');
    return id;
  }
  async function dismissHelp() {
    // Capture may outlast the hover leave timer. Focus the real trigger before testing Escape.
    await js(`{ const trigger=[...document.querySelectorAll('.ng-help-trigger')].find(button=>button.getAttribute('aria-controls')===${JSON.stringify(lastHelpId)});trigger.blur();trigger.focus(); }`);
    await wait(`document.getElementById(${JSON.stringify(lastHelpId)})?.matches(':popover-open')`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await wait('!document.querySelector(".ng-help-popover:popover-open")');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  }
  const field = async (name, value) => {
    if (!await js('!!document.querySelector(".ng-tree")')) await click('字段配置');
    const selector = `.ng-argument input[aria-label^="${name} 第"]`;
    if (!await js(`!!document.querySelector('${selector}')`)) {
      await js('document.querySelectorAll(".ng-fields .ng-block").forEach(block=>block.open=true)');
      await wait(`!!document.querySelector('${selector}')`);
    }
    await js(`{ const element=[...document.querySelectorAll('.ng-center .ng-argument input')].find(input=>input.getAttribute('aria-label').startsWith(${JSON.stringify(name + ' 第')})); let parent=element.closest('details');while(parent){parent.open=true;parent=parent.parentElement.closest('details');} element.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,${JSON.stringify(value)}); element.dispatchEvent(new Event('input',{bubbles:true})); }`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>resolve()))');
    await js(`{const element=[...document.querySelectorAll('.ng-center .ng-argument input')].find(input=>input.getAttribute('aria-label').startsWith(${JSON.stringify(name + ' 第')})); element.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));element.blur();}`);
    await wait('!document.querySelector(".ng-warning")?.textContent.includes("请移出字段")');
  };
  async function source(text) {
    await click('全文编辑'); await wait('!!document.querySelector(".ng-source .cm-content")');
    window.show(); window.focus(); window.webContents.focus();
    await js('document.querySelector(".ng-source .cm-content").focus()');
    await wait('!!document.activeElement.closest(".ng-source")');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control'] });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] });
    await js('new Promise(resolve=>requestAnimationFrame(()=>resolve()))');
    await window.webContents.insertText(text);
    await wait(`[...document.querySelectorAll('.ng-source .cm-line')].map(line=>line.textContent).join('\\n') === ${JSON.stringify(text)}`);
  }
  async function sourceColors(name, samples) {
    await click('全文编辑');
    const colors = {};
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      for (const [text, variable] of samples) {
        const expression = `(() => {
          const span=[...document.querySelectorAll('.ng-source .cm-line span')].find(span=>span.textContent===${JSON.stringify(text)});
          if (!span) return false;
          const probe=document.createElement('span'); probe.style.color=${JSON.stringify(`var(${variable})`)};
          document.body.append(probe); const expected=getComputedStyle(probe).color; probe.remove();
          return getComputedStyle(span).color===expected;
        })()`;
        await wait(expression);
      }
      colors[theme] = await js(`[...document.querySelectorAll('.ng-source .cm-line span')].map(span=>({text:span.textContent,color:getComputedStyle(span).color}))`);
      await js('document.querySelector(".ng-source").scrollIntoView({block:"center"})');
      await new Promise(resolve => setTimeout(resolve, 320));
      await fs.writeFile(path.join(output, `nginx-source-${name}-${theme}.png`), (await window.webContents.capturePage()).toPNG());
    }
    assert.notDeepEqual(colors.light, colors.dark, 'Nginx syntax colors follow the active theme');
    await js('document.documentElement.dataset.theme="light"');
    await click('字段配置');
    assert.equal(await js('!!document.querySelector(".ng-warning")'), false, 'Viewing highlighted source leaves the file unchanged');
  }
  await js(`window.__ngErrors = []; window.__ngError = event => {
    if (event.error?.stack) window.__ngErrors.push(event.error.stack);
  }; window.addEventListener('error', window.__ngError); void 0`);
  const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port; await new Promise(resolve => server.close(resolve));
  const dir = path.join(output, `nginx-fixture-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  const main = path.join(dir, 'nginx-win.conf'), common = path.join(dir, 'common_proxy.conf');
  const original = `\uFEFF# 保留此注释\r\nworker_processes 1;\r\npid logs/ui.pid;\r\nerror_log logs/error.log;\r\nevents { worker_connections 64; }\r\nhttp {\r\n    server {\r\n        listen 127.0.0.1:${port};\r\n        server_name localhost;\r\n        location / { return 200 "before"; }\r\n        include common_proxy.conf;\r\n    }\r\n${Array.from({length:7},(_,index)=>`    server { listen 127.0.0.1:${port}; server_name site${index+1}.ui; location / { return 200 \"site${index+1}\"; } include common_proxy.conf; }\r\n`).join('')}}\r\n`;
  const commonOriginal = '# 公共代理\nlocation /api/ {\n    proxy_pass http://127.0.0.1:9000;\n    proxy_set_header Host $host;\n}\n';
  await fs.writeFile(main, original); await fs.writeFile(common, commonOriginal);
  const extra = path.join(dir, 'alternate', 'common_proxy.conf');
  await fs.mkdir(path.dirname(extra), { recursive: true });
  await fs.writeFile(extra, '# alternate include\n');
  const executable = process.env.DEVKIT_NGINX_TEST_EXECUTABLE || '';
  let instanceId, createdId;
  let upstream;
  const oldSize = window.getSize(), oldMinimum = window.getMinimumSize();
  try {
    window.setMinimumSize(360, 600); window.setSize(1440, 1000);
    await require('./navigation-helpers.cjs')(window).openWorkspace('Nginx 配置'); await idle();
    await wait('!!document.querySelector(".ng-heading")');
    await wait('document.querySelector(".ng-empty h2")?.textContent === "尚未添加 Nginx 实例"');
    assert.equal(await js('document.querySelector(".ng-empty").textContent.includes("Windows 和 Linux 均支持相同的多文件配置")'), true);
    await fs.writeFile(path.join(output, 'nginx-empty.png'), (await window.webContents.capturePage()).toPNG());
    await click('新建配置', '.ng-empty'); await wait('document.querySelector(\'.ng-modal .ng-setup-tabs button[aria-pressed=true]\')?.textContent === "新建配置"');
    await click('取消', '.ng-modal[open]'); await wait('!document.querySelector(".ng-modal[open]")');
    assert.equal(await js('!!document.querySelector(".confirm-dialog[open]")'), false, 'Untouched forms must close immediately');
    await click('导入已有文件', '.ng-empty');
    assert.equal(await js(`[...document.querySelectorAll('.ng-form-modal input,.ng-form-modal select,.ng-form-modal textarea')].every(input=>!!document.getElementById(input.getAttribute('aria-describedby'))?.textContent)`), true);
    assert.equal(await js('document.querySelectorAll(".ng-input-help").length'), 0, 'Help is not printed beneath fields');
    const prefixControl = '.ng-form-modal[open] input[placeholder="nginx 安装目录或自定义运行前缀"]';
    await helpFor(prefixControl, 'pid、error_log、root', 'hover');
    await fs.writeFile(path.join(output, 'nginx-help-form-hover.png'), (await window.webContents.capturePage()).toPNG());
    await dismissHelp(); assert.equal(await js('!!document.querySelector(".ng-form-modal[open]")'), true, 'Escape dismisses only help');
    await helpFor(prefixControl, '运行目录', 'focus'); await dismissHelp();
    await helpFor(prefixControl, '运行目录');
    const outside = await js(`(()=>{const r=document.querySelector('.ng-form-modal h2').getBoundingClientRect();return {x:Math.round(r.x+4),y:Math.round(r.y+4)}})()`);
    window.webContents.sendInputEvent({ type: 'mouseDown', ...outside, button: 'left', clickCount: 1 }); window.webContents.sendInputEvent({ type: 'mouseUp', ...outside, button: 'left', clickCount: 1 });
    await wait('!document.querySelector(".ng-help-popover:popover-open")');
    await input('实例名称', '临时名称'); await input('实例名称', '');
    await click('取消', '.ng-modal[open]'); await wait('!document.querySelector(".ng-modal[open]")');
    assert.equal(await js('!!document.querySelector(".confirm-dialog[open]")'), false, 'Reverted forms must close immediately');
    await click('导入已有文件', '.ng-empty');
    await input('实例名称', '保留草稿');
    await click('取消', '.ng-modal[open]'); await wait('!!document.querySelector(".confirm-dialog[open]")');
    assert.equal(await js('document.querySelectorAll(".confirm-dialog[open]").length'), 1);
    const lines = await js(`(() => {
      const detail = document.querySelector('.confirm-dialog[open] .confirm-detail');
      const range = document.createRange();
      let offset = 0;
      return detail.textContent.split('\\n').map(line => {
        range.setStart(detail.firstChild, offset);
        range.setEnd(detail.firstChild, offset + 1);
        offset += line.length + 1;
        return range.getBoundingClientRect().top;
      });
    })()`);
    assert.ok(lines.length === 3 && lines[0] < lines[1] && lines[1] < lines[2],
      'The instance, unsaved settings and consequences must be shown on separate lines');
    assert.equal(await js('document.activeElement.textContent'), '继续编辑');
    assert.equal(await js('document.querySelector(".ng-modal").textContent.includes("实例设置尚未保存")'), false);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await fs.writeFile(path.join(output, `nginx-discard-${theme}.png`), (await window.webContents.capturePage()).toPNG());
    }
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await wait('!document.querySelector(".confirm-dialog[open]")');
    assert.equal(await js('document.querySelector(".ng-modal input").value'), '保留草稿');
    await click('取消', '.ng-modal[open]'); await click('放弃更改', '.confirm-dialog[open]');
    await wait('!document.querySelector(".ng-modal[open]")');
    await click('添加实例');
    await input('实例名称', '界面回归'); await input('主配置文件', main); await input('运行目录（-p prefix）', dir);
    if (executable) await input('nginx 程序路径（留空自动检测）', executable);
    await input('主配置文件', path.join(dir, 'missing.conf')); await click('保存实例');
    await wait('document.querySelector(".ng-modal[open] [role=alert]")?.textContent.includes("ENOENT")');
    await input('主配置文件', main);
    if (executable) {
      await click('检测 nginx 并填入运行目录');
      assert.equal(await js('document.querySelector(".ng-detection").textContent.includes("nginx version")'), true);
      await input('运行目录（-p prefix）', dir);
    }
    await click('解析附属文件');
    assert.equal(await js(`document.querySelector('.ng-modal textarea').value.includes(${JSON.stringify(common)})`), true);
    await js(`{const field = document.querySelector('.ng-modal textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, field.value + '\\n' + ${JSON.stringify(extra)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
    await click('保存实例');
    await wait('document.querySelector(".ng-instance-heading h2")?.textContent.includes("界面回归")');
    const state = await ipc('get'); instanceId = state.instances.find(item => item.main === main).id;
    await wait('!!document.querySelector(".ng-source .cm-content")');
    await click('字段配置');
    assert.ok(await js('!!document.querySelector(".ng-tree")'));
    assert.equal(await js('document.querySelectorAll(".ng-file-tabs button").length'), 3);
    assert.equal(await js('document.querySelector(".ng-runtime").open'), false);
    assert.equal(await js('document.querySelector(".ng-runtime summary").clientHeight < 32'), true);
    await js('document.querySelector(".ng-runtime summary").click()');
    await wait('document.querySelector(".ng-runtime").open');
    assert.equal(await js('document.querySelector(".ng-runtime dl").innerText.includes(' + JSON.stringify(main) + ')'), true);
    await js('document.querySelector(".ng-runtime summary").click()');
    const tabLabels = await js(`[...document.querySelectorAll('.ng-file-tabs [role=tab]')].filter(el=>el.title.endsWith('common_proxy.conf')).map(el=>el.textContent)`);
    assert.equal(new Set(tabLabels).size, 2);
    await wait('!document.querySelector("dialog[open]") && !!document.querySelector(".ng-file-tabs [aria-selected=true]:enabled")');
    await js(`const fileTab = document.querySelector('.ng-file-tabs [aria-selected=true]'); fileTab.focus(); fileTab.dispatchEvent(new KeyboardEvent('keydown', {key:'End', bubbles:true}))`);
    await wait(`document.activeElement === [...document.querySelectorAll('.ng-file-tabs [role=tab]')].at(-1) && document.activeElement.tabIndex === 0`);
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Home', bubbles:true}))`);
    assert.equal(await js(`[...document.querySelectorAll('.ng-argument input')].every(input=>!!document.getElementById(input.getAttribute('aria-describedby'))?.textContent)`), true);
    await helpFor('.ng-argument input[aria-label^="pid 第"]', dir);
    for (const theme of ['light', 'dark']) {
      await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
      await new Promise(resolve=>setTimeout(resolve,200));
      await fs.writeFile(path.join(output, `nginx-help-${theme}.png`), (await window.webContents.capturePage()).toPNG());
    }
    await js('document.querySelector(\'.sidebar button[title="工作台"]\').click()');
    await wait('!document.querySelector(".ng-help-popover:popover-open")');
    await require('./navigation-helpers.cjs')(window).openWorkspace('Nginx 配置');
    assert.equal(await js('document.querySelectorAll(".ng-toolbar .ng-help-trigger,.ng-instance-heading .ng-help-trigger,.ng-operation-help,.ng-block>summary .ng-help-trigger").length'), 0, 'Actions and block headings have no question-mark hints');
    await field('server_name', 'ui.local');
    await wait('document.querySelector(".ng-center .ng-scope")?.textContent.includes("未保存")');
    await js('document.querySelector(\'.sidebar button[title="工作台"]\').click()');
    await require('./navigation-helpers.cjs')(window).openWorkspace('Nginx 配置');
    assert.equal(await js('[...document.querySelectorAll(".ng-argument input")].find(i=>i.getAttribute("aria-label").startsWith("server_name 第")).value'), 'ui.local');
    await click('保存文件 (1)');
    assert.equal(await fs.readFile(main, 'utf8'), original.replace('localhost', 'ui.local'));
    await sourceColors('main', [['# 保留此注释', '--syntax-comment'], ['worker_processes', '--syntax-keyword'], ['1', '--syntax-number'], ['logs/ui.pid', '--syntax-string']]);
    await js(`[...document.querySelectorAll('.ng-file-tabs button')].find(button=>button.textContent.includes('common_proxy.conf')).click()`);
    await sourceColors('include', [['# 公共代理', '--syntax-comment'], ['proxy_pass', '--syntax-keyword'], ['http://127.0.0.1:9000', '--syntax-string'], ['$host', '--syntax-key']]);
    await field('proxy_pass', 'http://127.0.0.1:9001'); await click('保存文件 (1)');
    assert.equal(await fs.readFile(common, 'utf8'), commonOriginal.replace(':9000', ':9001'));
    await click('备份'); await click('载入草稿', '.ng-modal[open]'); await click('保存文件 (1)');
    assert.equal(await fs.readFile(common, 'utf8'), commonOriginal);
    await field('proxy_pass', 'http://127.0.0.1:9002');
    await click('重新读取文件'); await click('继续编辑', '.confirm-dialog[open]');
    assert.equal(await js('[...document.querySelectorAll(".ng-argument input")].find(i=>i.getAttribute("aria-label").startsWith("proxy_pass 第")).value'), 'http://127.0.0.1:9002');
    await fs.writeFile(common, commonOriginal + '# 外部修改\n');
    await click('保存文件 (1)'); await wait('document.querySelector(".ng-center [role=alert]")?.textContent.includes("外部修改")');
    await checkMessage();
    assert.equal(await fs.readFile(common, 'utf8'), commonOriginal + '# 外部修改\n');
    await click('重新读取文件'); await click('放弃草稿并继续', '.confirm-dialog[open]');
    await source('location /api/ {'); await click('字段配置');
    await wait('document.querySelector(".ng-editor-fieldset [role=alert]")?.textContent.includes("缺少")');
    await source(commonOriginal); await click('字段配置'); await click('保存文件 (1)');
    assert.equal(await fs.readFile(common, 'utf8'), commonOriginal);
    await js(`[...document.querySelectorAll('.ng-file-tabs button')].find(button=>button.textContent.includes('nginx-win.conf')).click()`);
    if (executable) {
      // nginx itself rejects BOMs. Earlier assertions exercised lossless BOM editing;
      // explicitly remove it through the BOM action before running this fixture.
      await click('移除 UTF-8 BOM'); await click('保存文件 (1)');
      await click('检查配置'); await wait('!!document.querySelector(".ng-output.success")');
      assert.equal(await js('document.querySelector(".ng-output").textContent.includes("已自动创建运行目录")'), true);
      assert.ok((await fs.readdir(dir)).includes('logs')); assert.ok((await fs.readdir(dir)).includes('temp') || (await fs.readdir(dir)).includes('client_body_temp'));
      await js('document.querySelector(".nginx-workspace").scrollTop=0'); await new Promise(resolve=>setTimeout(resolve,320));
      await fs.writeFile(path.join(output, 'nginx-directory-preparation.png'), (await window.webContents.capturePage()).toPNG());
      await click('启动'); await wait('document.querySelector(".ng-instance-heading .ng-status")?.textContent.includes("运行中")');
      assert.equal(await (await fetch(`http://127.0.0.1:${port}/`)).text(), 'before');
      await field('return', '200 "after"'); await click('保存文件 (1)'); await click('重载');
      let body;
      for (let index = 0; index < 30; index++) { body = await (await fetch(`http://127.0.0.1:${port}/`, { headers: { Connection: 'close' } })).text(); if (body === 'after') break; await new Promise(resolve => setTimeout(resolve, 100)); }
      assert.equal(body, 'after');
      await idle();
      await click('备份');
      await js(`[...document.querySelectorAll('.ng-modal[open] button')].find(button => button.textContent.trim() === '恢复此版本到磁盘').click()`);
      await wait('document.querySelector(".confirm-dialog[open] h2")?.textContent.includes("第 1 步")');
      await click('恢复此版本到磁盘', '.confirm-dialog[open]');
      assert.match(await fs.readFile(main, 'utf8'), /return 200 "before"/);
      assert.equal(await (await fetch(`http://127.0.0.1:${port}/`, { headers: { Connection: 'close' } })).text(), 'after');
      await js(`[...document.querySelectorAll('.ng-center button')].find(button => button.textContent.includes('第 2 步')).click()`);
      await wait('document.querySelector(".confirm-dialog[open] h2")?.textContent.includes("第 2 步") && document.querySelector(".confirm-dialog[open] .confirm-detail")?.textContent.includes("PID")');
      await click('确认并重载', '.confirm-dialog[open]');
      assert.equal(await (await fetch(`http://127.0.0.1:${port}/`, { headers: { Connection: 'close' } })).text(), 'before');
      await click('停止'); await click('停止 Nginx', '.confirm-dialog[open]');
      await wait('document.querySelector(".ng-instance-heading .ng-status")?.textContent.includes("已停止")');
    }
    await require('./nginx-dock-smoke.cjs')(window, output);
    await js('document.querySelector(".workspace.nginx-workspace").scrollTop = 0');
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await fs.writeFile(path.join(output, `nginx-${theme}.png`), (await window.webContents.capturePage()).toPNG());
      assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true);
    }
    window.setSize(390, 844); await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true);
    assert.equal(await js('document.querySelector(".ng-detail").getBoundingClientRect().right <= innerWidth'), true);
    assert.equal(await js(`(() => { const title=document.querySelector('.ng-instance-heading h2');
      return title.textContent.includes('界面回归') && title.getBoundingClientRect().right <= innerWidth + 1 &&
      !!document.querySelector('.ng-browse-instances') && !document.querySelector('.ng-instances'); })()`),true,'Narrow heading shows the selection with a collapsed directory');
    await fs.writeFile(path.join(output, 'nginx-narrow.png'), (await window.webContents.capturePage()).toPNG());
    await helpFor('.ng-argument input[aria-label^="pid 第"]', dir);
    await fs.writeFile(path.join(output, 'nginx-help-narrow.png'), (await window.webContents.capturePage()).toPNG()); await dismissHelp();
    // Other-system profiles can be edited without accidentally executing on this host.
    const latest = await ipc('get'), instance = latest.instances.find(item => item.id === instanceId);
    await ipc('upsert', { revision: latest.revision, instance: { ...instance, platform: process.platform === 'win32' ? 'linux' : 'win32' } });
    await click('刷新实例列表'); assert.equal(await js('document.querySelector(".ng-instance-heading .ng-status").textContent'), '其他系统');
    assert.equal(await js('[...document.querySelectorAll(".ng-control button")].find(b=>b.textContent.includes("启动")).disabled'), true);
    window.setSize(1440, 1000);
    const createdDirectory = path.join(dir, 'new config'); await fs.mkdir(createdDirectory);
    await click('添加实例'); await click('新建配置', '.ng-modal[open]');
    await input('实例名称', '全新配置');
    const { dialog } = require('electron'); const originalPicker = dialog.showOpenDialog;
    dialog.showOpenDialog = async (_window, options) => { assert.deepEqual(options.properties, ['openDirectory']); return { canceled: false, filePaths: [createdDirectory] }; };
    try { await click('选择目录', '.ng-modal[open]'); await click('系统选择…', '.host-directory'); } finally { dialog.showOpenDialog = originalPicker; }
    assert.deepEqual(await fs.readdir(createdDirectory), []);
    await input('主文件名', '../invalid.conf'); await click('创建文件并添加实例', '.ng-modal[open]');
    await wait('document.querySelector(".ng-modal[open] [role=alert]")?.textContent.includes("文件名")');
    assert.deepEqual(await fs.readdir(createdDirectory), []);
    await input('主文件名', 'new.conf'); await input('附属文件名', 'shared.conf'); await input('监听端口', String(port));
    if (executable) {
      await input('nginx 程序路径（留空自动检测）', executable); await click('检测 nginx', '.ng-modal[open]');
      assert.equal(await js('[...document.querySelectorAll(".ng-modal label")].find(label=>label.childNodes[0]?.textContent.trim()==="配置目录").querySelector("input").value'), createdDirectory);
    }
    const footerPosition = await js(`(() => { const body=document.querySelector('.ng-form-scroll'),footer=document.querySelector('.ng-form-footer');body.scrollTop=0;const top=footer.getBoundingClientRect().top;body.scrollTop=body.scrollHeight;const after=footer.getBoundingClientRect();body.scrollTop=0;return {top,after:after.top,bottom:after.bottom,limit:document.querySelector('.ng-form-modal').getBoundingClientRect().bottom}; })()`);
    assert.ok(Math.abs(footerPosition.top - footerPosition.after) < 1); assert.ok(footerPosition.bottom <= footerPosition.limit);
    await fs.writeFile(path.join(output, 'nginx-create.png'), (await window.webContents.capturePage()).toPNG());
    window.setSize(390, 844); await new Promise(resolve => setTimeout(resolve, 250));
    assert.equal(await js('document.querySelector(".ng-modal[open]").scrollWidth <= document.querySelector(".ng-modal[open]").clientWidth + 1'), true, 'Create dialog must fit narrow width');
    window.setSize(900, 720);
    await wait('innerWidth <= 900 && innerWidth > 800');
    await click('创建文件并添加实例', '.ng-modal[open]');
    await wait('document.querySelector(".ng-instance-heading h2")?.textContent.includes("全新配置")');
    await wait('!document.querySelector(".ng-form-modal[open]") && document.querySelector(".ng-notice")?.textContent.includes("已创建")');
    await idle();
    await setTheme('dark');
    await checkMessage();
    await fs.writeFile(path.join(output, 'nginx-created-900.png'), (await window.webContents.capturePage()).toPNG());
    window.setSize(1440, 1000);
    await wait('!!document.querySelector(".ng-file-tabs button")');
    const createdState = await ipc('get'); createdId = createdState.instances.find(item => item.main === path.join(createdDirectory, 'new.conf')).id;
    assert.equal(await js('document.querySelectorAll(".ng-file-tabs button").length'), 2);
    assert.match(await fs.readFile(path.join(createdDirectory, 'new.conf'), 'utf8'), /include "shared.conf"/);
    await js(`[...document.querySelectorAll('.ng-file-tabs button')].find(button=>button.textContent.includes('shared.conf')).click()`);
    if (executable) {
      upstream = require('node:http').createServer((request, response) => response.end(`included:${request.url}`));
      await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve)); const backendPort = upstream.address().port;
      await field('proxy_pass', `http://127.0.0.1:${backendPort}`); await click('保存文件 (1)');
      await click('检查配置'); await click('启动');
      assert.match(await (await fetch(`http://127.0.0.1:${port}/`, { headers: { Connection: 'close' } })).text(), /Nginx ready/);
      assert.equal(await (await fetch(`http://127.0.0.1:${port}/api/ping`, { headers: { Connection: 'close' } })).text(), 'included:/api/ping');
      await field('proxy_pass', `http://127.0.0.1:${backendPort}/`); await click('保存文件 (1)'); await click('重载');
      let body;
      for (let index = 0; index < 30; index++) { body = await (await fetch(`http://127.0.0.1:${port}/api/ping`, { headers: { Connection: 'close' } })).text(); if (body === 'included:/ping') break; await new Promise(resolve => setTimeout(resolve, 100)); }
      assert.equal(body, 'included:/ping'); await click('停止'); await click('停止 Nginx', '.confirm-dialog[open]');
    }
    console.log('Nginx directory preparation passed: missing log and temp directories are created before the real config test and start; created paths are visible in execution details.');
    await require('./nginx-remote-smoke.cjs')(window,output);
    await require('./nginx-delete-smoke.cjs')(window, output, { instanceId, createdId, createdDirectory, main, common, executable, port });
    assert.deepEqual(await js('window.removeEventListener("error", window.__ngError); window.__ngErrors'), []);
    console.log('Nginx help passed: field-only question marks with hover/click/focus, no action hints, accessible descriptions, modal Escape isolation, outside dismissal, route cleanup, themes and narrow viewport bounds.');
    console.log(`Nginx UI passed: import and create sets, directory picker, filename validation, linked main/include editing, lossless save, backup recovery, draft preservation, source repair, external conflicts, themes, narrow layout${executable ? ', real nginx start/reload/quit, homepage and included proxy HTTP routing' : ''}.`);
  } catch (error) {
    console.error(await js('JSON.stringify({error:document.querySelector(".ng-center [role=alert]")?.textContent,notice:document.querySelector(".ng-notice")?.textContent,source:document.querySelector(".ng-source .cm-content")?.textContent,warning:document.querySelector(".ng-warning")?.textContent})'));
    await fs.writeFile(path.join(output, 'nginx-failure.png'), (await window.webContents.capturePage()).toPNG());
    throw error;
  } finally {
    if (createdId && (await ipc('get')).instances.some(instance=>instance.id===createdId)) {
      const statuses = await ipc('statuses'); if (statuses.find(item => item.id === createdId)?.state === 'running') await ipc('command', { id: createdId, command: 'stop' });
      const state = await ipc('get'); await ipc('remove', { id: createdId, revision: state.revision, forgetOnly: true });
    }
    if (upstream) await new Promise(resolve => upstream.close(resolve));
    if (instanceId && (await ipc('get')).instances.some(instance=>instance.id===instanceId)) {
      const statuses = await ipc('statuses');
      if (statuses.find(item => item.id === instanceId)?.state === 'running') await ipc('command', { id: instanceId, command: 'stop' });
      const state = await ipc('get'); await ipc('remove', { id: instanceId, revision: state.revision, forgetOnly: true });
    }
    window.setSize(...oldSize); window.setMinimumSize(...oldMinimum);
    await js('document.documentElement.dataset.theme="light"');
  }
};
