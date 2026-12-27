import { describe, it, expect } from 'vitest';
import { createTask, pairedAnalysisSample } from '../workbench';
import {
  applyTranslation,
  correctedParameter,
  englishSuggestion,
  localePath,
  resourceRoot,
  resourceSpan,
} from './locale-edit';
import { springLocations, springLayers } from './spring-sources';
import { localeRows } from './content';
import { spring } from './runtime';
import { reportTable } from './report-model';

describe('二次核对与原文定位', () => {
  it('新任务不拿示例覆盖当前数据，明确选择示例才填满两侧', () => {
    for (const id of ['reconcile', 'i18n-diff', 'spring-config'] as const) {
      const task = createTask(id);
      expect(task.options.target).toBe('');
      expect(pairedAnalysisSample(task)?.options?.target).toBeTruthy();
      if (id === 'spring-config') {
        expect(task.options.env).toBe('');
        expect(pairedAnalysisSample(task)?.options?.env).toBe('SERVER_PORT=8082');
      }
    }
  });
  it('按实际校对结果解码特殊键，替换精确到目标字符范围', async () => {
    const input = JSON.stringify({ 'u.v': [{ 'a"b': { '': '你好' } }] });
    const target = '{"id":9007199254740993,"u.v":[{"a\\"b":{"":"Hello {b}"}}]}';
    const [, row] = await localeRows(input, { target });
    const path = String(row[0]);
    expect(localePath(path)).toEqual(['u.v', 0, 'a"b', '']);
    expect(resourceSpan(resourceRoot(target), path)?.raw).toBe('"Hello {b}"');
    expect(applyTranslation(target, path, '你好')).toBe(target.replace('Hello {b}', '你好'));
  });
  it('只补缺失的键与连续的数组元素，不触及 JS 原型', () => {
    const raw = '{\r\n  "a": [1, 2]\r\n}';
    expect(applyTranslation(raw, 'a[2].__proto__.label', 'Hi')).toBe(
      '{\r\n  "a": [1, 2, {"__proto__": {"label": "Hi"}}]\r\n}',
    );
    expect(applyTranslation('{}', 'hello[0].foo', '{n}')).toBe('{"hello": [{"foo": "{n}"}]}');
    expect(() => applyTranslation(raw, 'a[4]', 'X')).toThrow('补齐');
    expect(() => applyTranslation(raw, 'a.b', 'X')).toThrow('上级字段');
    expect(() => applyTranslation(raw, 'a', 'X')).toThrow('子项');
    expect({}).not.toHaveProperty('label');
  });
  it('只对单个不一致的参数提供修正，不自动翻译任意语句', () => {
    expect(correctedParameter('你好，{name}', '{username} and {username}')).toBe('{name} and {name}');
    expect(correctedParameter('你好，{name}', '{user} {id}')).toBe('');
    expect(englishSuggestion('{count} 项')).toBe('{count} items');
    expect(englishSuggestion('订单 {count} 项')).toBe('');
  });
  it('基础、Profile、环境变量从低到高，保留空值、带引号原值及实际行号', async () => {
    const input = 'server:\n  port: ""\napp:\n  url: ${SERVICE_URL:localhost}\nitems:\n  - ok';
    const target = 'server:\n  port: 8081';
    const env = 'SERVER_PORT=8000, OTHER=x\n\nSERVER_PORT=8082';
    const data = await springLocations(input, target, env);
    const { rows } = reportTable(await spring(input, { target, env }));
    expect(springLayers(rows[0], data).map((l) => l.at)).toEqual([
      { line: 2, raw: '""' },
      { line: 2, raw: '8081' },
      { line: 3, raw: '8082' },
    ]);
    expect(springLayers(rows[1], data).map((l) => l.at)).toEqual([{ line: 4, raw: '${SERVICE_URL:localhost}' }]);
    expect(data.base.get('items[0]')?.line).toBe(6);
    expect(data.env.get('OTHER')?.line).toBe(1);
  });
});
