import { describe, expect, it } from 'vitest';
import { coreCategories } from './catalog';
import { setToolClients } from './tool-clients';
import { directoryGroups, directoryMatches, encodingInput, toolPurpose } from './directory-layout';
import { coreTools } from './tools';
import { createTask } from './workbench';
import { taskExample } from './task-example';

describe('workbench directories', () => {
  it('places every active entry in exactly one nonempty group and retains additional providers in registry order', () => {
    for (const category of coreCategories) {
      const additional = [{ id: 'demo-two' }, { id: 'demo-one' }];
      const active = [...coreTools.filter(tool => category.ids.includes(tool.id)), ...additional];
      const groups = directoryGroups(category.key, active);
      expect(groups.every(group => group.entries.length > 0)).toBe(true);
      expect(groups.flatMap(group => group.entries.map(item => item.id)).sort()).toEqual(active.map(item => item.id).sort());
      expect(groups.at(-1)?.entries).toEqual(additional);
    }
    expect(directoryGroups('data', [])).toEqual([]);
    expect(directoryGroups('data', [{ id: 'json' }])).toEqual([{ title: '整理格式', entries: [{ id: 'json' }] }]);
  });

  it('merges presentation hints only from active owners and keeps them stable across filtering', () => {
    const items = ['json', 'one', 'json-path', 'demo/two', 'json-schema', 'other'].map(id => ({ id }));
    const hint = { directory: { section: 'format', position: 25, purpose: '按字段查找' } };
    const outsider = { directory: { section:'images', position:1 } };
    const order = (list = items) => directoryGroups('data', list).flatMap(group => group.entries.map(item => item.id));
    const sample = { id: 'demo/two', description: '默认描述' };
    try {
      setToolClients([
        ['example', { tools: { one: hint, two: hint, other: outsider } }],
        ['unrelated', { tools: { two: { directory: { section: 'format', position: 0, purpose: '错误归属' } } } }],
      ], { one: 'example', 'demo/two': 'example', other: 'example' });
      expect(order()).toEqual(['json', 'json-path', 'one', 'demo/two', 'json-schema', 'other']);
      expect(order(items.slice(3))).toEqual(['demo/two', 'json-schema', 'other']);
      expect(directoryGroups('data', items).at(-1)).toEqual({ title:'更多工具', entries:[{ id:'other' }] });
      expect(toolPurpose(sample)).toBe('按字段查找');
    } finally {
      setToolClients([], {});
    }
    expect(order()).toEqual(['json', 'json-path', 'json-schema', 'one', 'demo/two', 'other']);
    expect(toolPurpose(sample)).toBe('默认描述');
  });

  it('retains indirect and English matches in the same filter and prefers the matching action group', () => {
    const input = [
      { id: 'uuid', name: '编号生成', english: 'Identifier', description: '生成随机编号' },
      { id: 'snowflake', name: '编号解析与生成', english: 'Read', description: '读取编号' },
      { id: 'demo', name: '批量数据', english: 'Rows', description: '生成数据' },
    ];
    const visible = directoryMatches('security', input, '生成');
    expect(visible.primary).toEqual(input.slice(0, 1));
    expect(visible.all).toEqual(input);
    expect(directoryMatches('security', input, 'rOwS').primary).toEqual(input.slice(2));
    expect(directoryMatches('security', input, '编号').primary).toEqual(input.slice(0, 2));
    expect(directoryMatches('security', input, '').primary).toEqual(input);
  });

  it('does not guess the input of a newly registered encoder', () => {
    expect(encodingInput('url')).toBe('文本');
    expect(encodingInput('binary-struct')).toBe('文件');
    expect(encodingInput('base64')).toBe('文本或文件');
    expect(encodingInput('sample-encoder')).toBeUndefined();
  });

  it('uses the registered description when a tool has no shorter built-in label', () => {
    expect(toolPurpose({ id: 'demo', description: '查看文件差别。支持文本。' })).toBe('查看文件差别');
    expect(toolPurpose({ id: 'constructor', description: '转换' })).toBe('转换');
    expect(toolPurpose({ id: 'jwt', description: '查看' })).toContain('不验证签名');
  });
});

describe('examples from help', () => {
  it('previews the selected operation without editing or saving the current document', () => {
    const task = { ...createTask('json', '4', '{"private":true}'), fileName: 'draft.json' };
    task.options.mode = 'parse';
    const before = structuredClone(task);
    const patch = taskExample(task);
    expect(JSON.parse(JSON.parse(patch.input!))).toEqual({ name: 'DevKit', offline: true });
    expect(patch).toHaveProperty('fileName', undefined);
    expect(task).toEqual(before);
  });

  it('removes both file associations for paired examples and leaves the original options untouched', () => {
    const task = createTask('diff', '2', 'original');
    Object.assign(task.options, { mode: 'json', target: 'other', targetFileName: 'compare.json' });
    const patch = taskExample(task);
    expect(patch.input).toContain('9007199254740993');
    expect(patch.options?.target).toContain('9007199254740993');
    expect(patch.options?.targetFileName).toBe('');
    expect(task.options.targetFileName).toBe('compare.json');
    expect(task.options.target).toBe('other');
  });
});
