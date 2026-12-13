import './catalog-fixture.test-helper';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { syncThemes, themeStyles } from './themes';
import { transferOrigin, taskAncestors, createTask, editTask, hasUnsavedTask, importWorkspace, validatePreferences, sensitiveTaskSummary, workspaceFileByteLimit, workspaceSnapshot } from './workbench';
import { searchTools, searchWorkspaceModules } from './discovery';
import { categories, workspaceModules } from './catalog';
import { tools } from './tools';
import { diffRows, jsonTree, nodePath } from './result-model';
import { readText } from './files';

describe('workbench workflows', () => {
  it('assigns every existing tool to exactly one task category', () => {
    const ids = categories.flatMap(category => category.ids);
    expect(new Set(ids).size).toBe(114);
    expect(ids.sort()).toEqual(tools.map(tool => tool.id).sort());
    for (const tool of tools) expect(categories.find(category => category.ids.includes(tool.id))?.name).toBe(tool.category);
  });
  it('shares alias, multi-term and fuzzy search with stable preference ranking', () => {
    expect(searchTools('令牌')[0].id).toBe('jwt');
    expect(searchTools('pojo')[0].id).toBe('json-code');
    expect(searchTools('json 表格').map(tool => tool.id)).toContain('json-csv');
    expect(searchTools('bs64')[0].id).toBe('base64');
    expect(searchTools('unlikely-nonexistent-tool')).toHaveLength(0);
    expect(searchTools('', ['hash'], ['json'])[0].id).toBe('hash');
  });
  it.each(['压缩', '对比'])('keeps the archive comparison visible when searching %s', query => {
    expect(searchTools(query).slice(0, 3).map(tool => tool.id)).toContain('zip-inventory');
  });
  it.each([
    ['压缩包', 'zip-inventory'],
    ['对比两个压缩包的内容', 'zip-inventory'],
    ['我想看看两个ＺＩＰ里面哪些文件不一样', 'zip-inventory'],
    ['压缩包里的文件改了什么', 'zip-inventory'],
    ['查看 ZIP 清单', 'zip-inventory'],
    ['ZIP 清单与比较', 'zip-inventory'],
    ['compare contents of two zip files', 'zip-inventory'],
    ['截图找不同', 'pixel-diff'],
    ['把图片压小一点', 'image-compress'],
    ['截图里的二维码怎么识别', 'qr-code'],
    ['对比两份 JSON 文件', 'diff'],
    ['怎么把 JSON 变成表格', 'json-csv'],
    ['怎么把表格变成JSON', 'csv-json'],
    ['两个目录有什么不同', 'hash'],
    ['对比 OpenAPI 接口', 'openapi-diff'],
    ['怎么查看证书过期时间', 'cert-inspect'],
    ['批量生成随机密码', 'password'],
    ['文本去重', 'text'],
    ['时间戳转日期', 'timestamp'],
    ['看一下IP属于哪个子网', 'ipv4'],
    ['预览颜色对比度', 'color-contrast'],
  ])('finds the relevant tool from the task “%s”', (query, id) => {
    expect(searchTools(query, ['json'], ['diff'])[0]?.id).toBe(id);
  });
  it('distinguishes archive formats and keeps multiple meaningful words in the search', () => {
    expect(searchTools('ZIP').map(tool => tool.id)).toEqual(['zip-inventory']);
    expect(searchTools('RAR 压缩包对比')).toEqual([]);
    expect(searchTools('压缩 ZIP')).toEqual([]);
    expect(searchTools('对比度').map(tool => tool.id)).not.toContain('zip-inventory');
  });
  it.each([
    ['帮我看看端口被谁占用了', 'net-diag'],
    ['压缩 ZIP', 'project-archive'],
    ['调试 WebSocket', 'protocol-lab'],
  ])('finds the shared workspace for “%s”', (query, id) => {
    expect(searchWorkspaceModules(query)[0]?.id).toBe(id);
  });
  it('keeps independent duplicate tasks and preserves the last result on edit', () => {
    const first = createTask('json', '4'), second = createTask('json');
    expect(first.id).not.toBe(second.id);
    expect(first.input).toBe('');
    const changed = editTask({ ...first, output: '{"a":1}', elapsed: 8, status: 'success' }, { input: '{"a":2}' });
    expect(changed.output).toBe('{"a":1}');
    expect(changed.status).toBe('stale');
    expect(second.options.indent).toBe('2');
    expect(first.options.indent).toBe('4');
  });
  it('excludes passwords, JWTs and color tasks unless explicitly appropriate', () => {
    const tasks = [createTask('json'), createTask('password'), createTask('jwt'), createTask('color-picker')];
    const standard = JSON.parse(workspaceSnapshot(tasks, tasks[0].id));
    expect(standard.tasks.map((task: { toolId: string }) => task.toolId)).toEqual(['json']);
    const explicit = JSON.parse(workspaceSnapshot(tasks, tasks[2].id, true));
    expect(explicit.tasks).toHaveLength(3);
    expect(explicit.active).toBe(2);
  });
  it('counts only sensitive text tasks and keeps input values out of the export summary', () => {
    const ids = ['password', 'jwt', 'hmac', 'otp-debug', 'otp-debug'] as const;
    const sensitive = ids.map(id => ({ ...createTask(id), input: 'private-fixture' }));
    for (const tasks of [[createTask('color-picker')], [sensitive[3]], sensitive, [...sensitive, createTask('json')]]) {
      const summary = sensitiveTaskSummary(tasks);
      const count = (include: boolean) => JSON.parse(workspaceSnapshot(tasks, null, include)).tasks.length;
      expect(summary.reduce((total, item) => total + item.count, 0)).toBe(count(true) - count(false));
      expect(JSON.stringify(summary)).not.toContain('private-fixture');
    }
    expect(sensitiveTaskSummary(sensitive).map(item => item.count)).toEqual([1, 1, 1, 2]);
  });
  it('restores validated tasks with fresh IDs and untrusted results marked stale', () => {
    const task = { ...createTask('diff'), input: 'before', output: 'old result' };
    const restored = importWorkspace(workspaceSnapshot([task], task.id));
    expect(restored.tasks[0].id).not.toBe(task.id);
    expect(restored.tasks[0].input).toBe('before');
    expect(restored.tasks[0].options.target).toBe(task.options.target);
    expect(restored.tasks[0].status).toBe('stale');
    expect(restored.tasks[0].elapsed).toBeNull();
    expect(editTask(restored.tasks[0], { input: 'edited' }).status).toBe('stale');
  });
  it('remaps branches on restore, including closed and changed parents', () => {
    const root = { ...createTask('json'), fileName: 'items.json', revision: 3 };
    const first = { ...createTask('json-path'), ...transferOrigin(root) };
    const branch = { ...createTask('yaml'), ...transferOrigin(root) };
    const csv = { ...createTask('json-csv'), ...transferOrigin(first) };
    const restored = importWorkspace(workspaceSnapshot([csv, editTask(root, { input: '{}' }), branch, first], csv.id)).tasks;
    expect(taskAncestors(restored[0], restored).map(t => t.toolId)).toEqual(['json', 'json-path', 'json-csv']);
    expect(restored[0].originFile).toBe('items.json');
    expect(restored[2].source?.id).toBe(restored[1].id);
    expect(restored[2].source?.revision).not.toBe(restored[1].revision);
    const orphan = importWorkspace(workspaceSnapshot([csv], null)).tasks[0];
    expect(orphan.source?.toolId).toBe('json-path');
    expect(taskAncestors(orphan, [orphan])).toEqual([orphan]);
    const fixture = JSON.parse(workspaceSnapshot([first, csv], null));
    fixture.tasks[0].source = { index: 1, toolId: 'json-csv' };
    expect(() => importWorkspace(JSON.stringify(fixture))).toThrow('循环');
  });
  it('excludes sensitive descendants even after closing their source', () => {
    const first = { ...createTask('base64'), ...transferOrigin(createTask('password')) };
    const second = { ...createTask('text'), ...transferOrigin(first) };
    expect(JSON.parse(workspaceSnapshot([second], null)).tasks).toEqual([]);
    const [restored] = importWorkspace(workspaceSnapshot([second], null, true)).tasks;
    expect(restored.sensitiveOrigin).toBe(true);
    expect(sensitiveTaskSummary([restored])[0].count).toBe(1);
  });
  it('rejects invalid and oversized workspace imports and drops unknown option keys', () => {
    expect(() => importWorkspace('{"tasks":[]}')).toThrow();
    const fixture = JSON.parse(workspaceSnapshot([createTask('json')], null));
    fixture.tasks[0].options.__protoField = 'injected';
    expect(Object.hasOwn(importWorkspace(JSON.stringify(fixture)).tasks[0].options, '__protoField')).toBe(false);
    fixture.tasks[0].toolId = 'unknown';
    expect(() => importWorkspace(JSON.stringify(fixture))).toThrow();
    fixture.tasks[0].toolId = 'json'; fixture.tasks[0].input = 'a'.repeat(2_000_001);
    expect(() => importWorkspace(JSON.stringify(fixture))).toThrow();
  });
  it('round-trips more than twelve independent tasks and restores the active tab', () => {
    const tasks = Array.from({ length: 24 }, (_, i) => createTask('json', '2', String(i)));
    const restored = importWorkspace(workspaceSnapshot(tasks, tasks[23].id));
    expect(restored.tasks.map(task => task.input)).toEqual(tasks.map(task => task.input));
    expect(restored.active).toBe(23);
  });
  it('round-trips a valid Chinese workspace above the former byte limit', () => {
    const input = '{"note":"' + '中'.repeat(900_000) + '"}';
    const tasks = Array.from({ length: 5 }, () => ({ ...createTask('json', '2', input), output: input }));
    const saved = workspaceSnapshot(tasks, tasks[2].id);
    expect(Buffer.byteLength(saved)).toBeGreaterThan(24_000_000);
    expect(Buffer.byteLength(saved)).toBeLessThanOrEqual(workspaceFileByteLimit);
    expect(importWorkspace(saved).tasks.map(task => task.input)).toEqual(tasks.map(task => task.input));
  });
  it('counts only restorable tasks and protects edited content until it is saved', () => {
    const json = createTask('json');
    const edited = editTask(json, { input: '{}' });
    expect(hasUnsavedTask(json)).toBe(false);
    expect(hasUnsavedTask(createTask('uuid'))).toBe(false);
    expect(hasUnsavedTask(edited)).toBe(true);
    expect(hasUnsavedTask({ ...edited, saved: true })).toBe(false);
    expect(hasUnsavedTask(editTask({ ...edited, saved: true }, { input: '[]' }))).toBe(true);
    expect(importWorkspace(workspaceSnapshot([edited, createTask('zip-inventory'), {...createTask('external-file'),fileOnly:true}], edited.id)).tasks.map(task => task.toolId)).toEqual(['json']);
  });
  it('migrates old appearance settings and preserves paired style and brightness on import', () => {
    expect(validatePreferences({ theme: 'dark' }).themeStyle).toBe('default');
    expect(validatePreferences({ themeStyle: 'unknown', theme: 'light' }).themeStyle).toBe('default');
    expect(themeStyles.map(s=>s.id)).toEqual(['default']);
    const generated=Array.from({length:11},(_,i)=>({
      ...themeStyles[0].preview,provider:'test-provider-'+i,id:'fixture-'+i,name:'Test '+i,
      surfaces:['desktop'],tokensVersion:1 as const,description:'Fixture'
    }));
    syncThemes(generated);
    expect(themeStyles.map(s=>s.id)).toEqual(['default',...generated.map(e=>e.id)]);
    for (const style of themeStyles) {
      for (const theme of ['light', 'dark', 'system']) {
        const imported = validatePreferences(JSON.parse(JSON.stringify({ themeStyle: style.id, theme })));
        expect(imported).toMatchObject({ themeStyle: style.id, theme });
      }
    }
    syncThemes([]);
    expect(validatePreferences({themeStyle:generated[0].id}).themeStyle).toBe('default');
  });
  it('maintains WCAG AA contrast and unique focus accents for built-in light and dark palettes', () => {
    const tokensCss = readFileSync(resolve('src/theme-tokens.css'), 'utf8');
    const parseVars = (css: string, selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
      expect(match, `missing CSS block for ${selector}`).toBeTruthy();
      const vars: Record<string, string> = {};
      for (const [, name, value] of match![1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) vars[name] = value.trim();
      return vars;
    };
    const expandHex = (hex: string) => {
      const raw = hex.trim();
      if (/^#[0-9a-f]{3}$/i.test(raw)) return '#' + raw.slice(1).split('').map(c => c + c).join('');
      return raw;
    };
    const toRgb = (hex: string) => {
      const full = expandHex(hex);
      expect(full, `expected hex color, got ${hex}`).toMatch(/^#[0-9a-f]{6}$/i);
      return [0, 2, 4].map(i => parseInt(full.slice(1 + i, 3 + i), 16));
    };
    const luminance = (hex: string) => toRgb(hex)
      .map(c => c / 255)
      .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, idx) => sum + c * [0.2126, 0.7152, 0.0722][idx], 0);
    const contrast = (a: string, b: string) => {
      const l1 = luminance(a), l2 = luminance(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const focusMix = (accent: string, muted: string) => {
      const a = toRgb(accent), m = toRgb(muted);
      return a.map((c, idx) => Math.round(c * 0.85 + m[idx] * 0.15)).join(',');
    };
    const focusColors = new Set<string>();
    for (const style of themeStyles) {
      for (const mode of ['light', 'dark'] as const) {
        const vars = parseVars(tokensCss, mode === 'light' ? ':root' : ':root[data-theme=dark]');
        expect(contrast(vars['--bg'], vars['--text']), `${style.id}/${mode} bg-text`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(vars['--surface'], vars['--text']), `${style.id}/${mode} surface-text`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(vars['--surface'], vars['--muted']), `${style.id}/${mode} surface-muted`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(vars['--accent'], vars['--accent-ink']), `${style.id}/${mode} accent-ink`).toBeGreaterThanOrEqual(4.5);
        const pv = style.preview[mode];
        expect(contrast(pv.bg, pv.text), `${style.id}/${mode} preview bg-text`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(pv.surface, pv.text), `${style.id}/${mode} preview surface-text`).toBeGreaterThanOrEqual(4.5);
        focusColors.add(focusMix(vars['--accent'], vars['--muted']));
      }
    }
    expect(focusColors.size).toBe(themeStyles.length * 2);
  });
  it('validates corrupted preferences rather than trusting local storage', () => {
    const prefs = validatePreferences({ theme: 'invalid', fontSize: 2000, indent: '4', wrap: 'false', startup: 'missing' });
    expect(prefs.theme).toBe('system'); expect(prefs.fontSize).toBe(14);
    expect(prefs.indent).toBe('4'); expect(prefs.wrap).toBe(true); expect(prefs.startup).toBe('home');
  });
  it('keeps the saved shared navigation order and appends missing catalog entries', () => {
    const defaults = workspaceModules.map(module => module.id);
    expect(validatePreferences({}).sharedModuleOrder).toEqual(defaults);
    const preferences = validatePreferences({ sharedModuleOrder: ['jar', 'removed', 'jar', null, 'http'] });
    expect(preferences.sharedModuleOrder).toEqual(['jar', 'http', ...defaults.filter(id => id !== 'jar' && id !== 'http')]);
    expect(validatePreferences(JSON.parse(JSON.stringify(preferences)))).toEqual(preferences);
  });
});

describe('structured results', () => {
  it('preserves integer precision, exponent notation, repeated keys and special paths', () => {
    const tree = jsonTree('{"id":9007199254740993123,"id":1e+9,"a.b":[null,"汉字"]}');
    expect(tree.children[0].node.raw).toBe('9007199254740993123');
    expect(tree.children[1].key).toBe('id');
    expect(tree.children[1].node.raw).toBe('1e+9');
    expect(tree.children[2].node.children[1].node.raw).toBe('"汉字"');
    expect(nodePath('$', 'a.b', false)).toBe('$["a.b"]');
    expect(nodePath('$', '0', true)).toBe('$[0]');
    expect(() => jsonTree('[1,]')).toThrow();
  });
  it('bounds preview work for large and deeply nested documents', () => {
    expect(() => jsonTree(JSON.stringify(Array.from({ length: 8100 }, () => 1)))).toThrow(/节点/);
    expect(() => jsonTree('['.repeat(102) + '0' + ']'.repeat(102))).toThrow();
  });
  it('aligns additions, removals and empty-file diff hunks', () => {
    const rows = diffRows('--- a\n+++ b\n@@ -1,2 +1,2 @@\n same\n-old\n+new\n');
    expect(rows[2]).toMatchObject({ left: 'old', right: 'new', leftLine: 2, rightLine: 2, kind: 'change' });
    const added = diffRows('--- a\n+++ b\n@@ -0,0 +1,1 @@\n+new\n');
    expect(added[1]).toMatchObject({ right: 'new', rightLine: 1, kind: 'change' });
  });
});

describe('local text import', () => {
  it('decodes UTF-8 and BOM-marked UTF-16 without changing content', async () => {
    expect(await readText(new File(['你好'], 'data.json'))).toEqual({ text: '你好', encoding: 'UTF-8' });
    expect(await readText(new File([new Uint8Array([255, 254, 65, 0, 66, 0])], 'utf16.txt'))).toEqual({ text: 'AB', encoding: 'UTF-16LE' });
    await expect(readText(new File([new Uint8Array([0, 5, 8])], 'binary.bin'))).rejects.toThrow(/二进制/);
    await expect(readText(new File([new Uint8Array([0xff, 0x89])], 'bad.txt'))).rejects.toThrow(/编码/);
  });
});


