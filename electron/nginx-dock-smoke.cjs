const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

// Commands now stay outside the scrolling document. Verify their positions,
// the footer and keyboard reachability in both editor modes.
module.exports = async function checkNginxDock(window, output) {
  const js = (source) => window.webContents.executeJavaScript(source);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 220));
  const size = window.getSize(),
    report = [];
  const rects = () =>
    js(`(() => {
    const rect = s => {
      const el = document.querySelector(s), r = el.getBoundingClientRect();
      return { top:r.top, bottom:r.bottom, left:r.left, right:r.right,
        height:r.height, overflow:el.scrollWidth-el.clientWidth, scroll:el.scrollTop };
    };
    return { dock:rect('.ng-control-dock'), footer:rect('.ng-editor-footer'),
      editor:rect('.ng-editor-fieldset'), workspace:rect('.nginx-workspace'), detail:rect('.ng-detail') };
  })()`);
  try {
    for (const width of [1440, 1024, 900, 390]) {
      window.setContentSize(width, width === 390 ? 780 : width === 900 ? 720 : 980);
      await settle();
      for (const theme of ['light', 'dark']) {
        await js(
          `document.documentElement.dataset.theme=${JSON.stringify(theme)};document.querySelector('.nginx-workspace').scrollTop=0`,
        );
        for (const mode of ['结构', '全文']) {
          await js(`[...document.querySelectorAll('.ng-mode button')].find(b => b.textContent === '${mode}').click()`);
          await settle();
          const first = await rects();
          assert.ok(
            first.dock.top >= first.workspace.top - 1 && first.footer.bottom <= first.workspace.bottom + 1,
            JSON.stringify(first),
          );
          assert.ok(first.detail.right <= width + 1 && first.detail.overflow <= 1, JSON.stringify(first));
          assert.ok(
            first.dock.bottom <= first.editor.top + 1 && first.footer.top >= first.editor.bottom - 1,
            JSON.stringify(first),
          );
          assert.deepEqual(
            await js(`[...document.querySelectorAll('.ng-toolbar button')].map(button=>button.textContent.trim())`),
            ['重新读取文件', '检查配置', '应用配置'],
          );
          assert.equal(
            await js(
              `new Set([...document.querySelectorAll('.ng-toolbar button')].map(b=>Math.round(b.getBoundingClientRect().top + b.offsetHeight / 2))).size`,
            ),
            1,
          );
          if (mode === '全文' && width >= 900) assert.ok(first.editor.height >= 8 * 24, JSON.stringify(first));
          const scroll = mode === '结构' ? '.ng-fields' : '.ng-source .cm-scroller';
          const moved = await js(
            `(() => { const n=document.querySelector('${scroll}');n.scrollTo({top:n.scrollHeight,behavior:'instant'});return [n.scrollTop,n.scrollHeight-n.clientHeight] })()`,
          );
          assert.ok(moved[1] <= 1 || moved[0] > 0, `${width} ${mode} must scroll: ${JSON.stringify({ moved, first })}`);
          await settle();
          const last = await rects();
          assert.ok(
            Math.abs(first.dock.top - last.dock.top) <= 1 && Math.abs(first.footer.top - last.footer.top) <= 1,
            'Controls stay fixed',
          );
          await fs.writeFile(
            path.join(output, `nginx-${mode === '结构' ? 'fields' : 'source'}-${theme}-${width}.png`),
            (await window.webContents.capturePage()).toPNG(),
          );
          if (mode === '结构') {
            await js(
              `{const input=document.querySelector('.ng-argument input');input.scrollIntoView({block:'start'});input.focus()}`,
            );
            await settle();
            const focus = await js(
              `({field:document.activeElement.getBoundingClientRect().top,dock:document.querySelector('.ng-field-tools').getBoundingClientRect().bottom})`,
            );
            assert.ok(focus.field >= focus.dock - 2, `${width}: field is clear of the toolbar ${JSON.stringify(focus)}`);
          }
          await js('document.querySelector(".ng-toolbar button").focus()');
          assert.ok(
            await js(
              'document.activeElement.matches(".ng-toolbar button") && document.activeElement.getBoundingClientRect().right <= innerWidth+1',
            ),
          );
          report.push({ width, theme, mode, ...first, moved });
        }
      }
    }
    window.webContents.debugger.attach('1.3');
    try {
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      });
      assert.equal(await js('getComputedStyle(document.querySelector(".ng-control-dock")).transitionDuration'), '0s');
      if (await js('!!document.querySelector(".ng-output-body")'))
        assert.equal(await js('getComputedStyle(document.querySelector(".ng-output-body")).animationName'), 'none');
    } finally {
      window.webContents.debugger.detach();
    }
    await fs.writeFile(path.join(output, 'nginx-sticky-report.json'), JSON.stringify(report, null, 2));
    console.log('Nginx pinned controls passed: both modes, four widths, both themes, keyboard and reduced motion.');
  } finally {
    await js('document.querySelector(".ng-mode button").click();document.documentElement.dataset.theme="light"');
    window.setSize(...size);
    await settle();
  }
};
