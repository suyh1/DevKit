import { describe, expect, it } from 'vitest';
import { detectTools } from './detection';
import { searchToolResults, searchWorkspaceResults } from './discovery';
import { findTaskAction, supportsArchiveIntake } from './task-discovery';

describe('offline task search and recommendations', () => {
  it.each([
    ['看下 SSL 证书离失效还有多久', 'cert-inspect'],
    ['两次截图哪里不一样', 'pixel-diff'],
    ['旧的 ZIP 和新的 ZIP 里面哪些文件不一样', 'zip-inventory'],
    ['打开压缩包看文件名', 'zip-inventory'],
    ['把 JSON 的数据转换成 CSV 表格', 'json-csv'],
    ['把 TSV 文件变成 JSON', 'csv-json'],
    ['看日志里的 SQL 参数是什么', 'mybatis-sql'],
    ['截图里面的二维码咋读', 'qr-code'],
    ['去除重复的文本行', 'text'],
  ])('generalizes from task examples to “%s”', (query, id) => {
    expect(findTaskAction(query)).toMatchObject({ kind: 'tool', id });
    expect(searchToolResults(query)[0]?.item.id).toBe(id);
    expect(detectTools(query)[0]).toMatchObject({ kind: 'tool', id });
  });

  it.each([
    ['把 TSV 表格变成 JSON 数组', 'csv-json', { delimiter: 'tab' }],
    ['怎么把 CSV 转为 JSON', 'csv-json', { delimiter: 'comma' }],
    ['把 YAML 文档变成 JSON', 'yaml', { mode: 'yaml-json' }],
    ['把 JSON 文件变成 YML', 'yaml', { mode: 'json-yaml' }],
    ['两份 JSON 配置有哪些差别', 'diff', { mode: 'json' }],
    ['能把 JSON 缩成一行吗', 'json', { mode: 'compact' }],
    ['去除重复的文本行', 'text', { mode: 'dedupe' }],
    ['截图里面的二维码咋读', 'qr-code', { view: 'scan' }],
    ['给网站生成二维码', 'qr-code', { view: 'generate' }],
  ])('selects the operation and its input mode for “%s”', (query, id, options) => {
    expect(searchToolResults(query)[0]).toMatchObject({ item: { id }, action: { options } });
    expect(detectTools(query)[0]).toMatchObject({ id, options });
  });

  it.each([
    ['哪个程序占着 8080', 'ports:8080'],
    ['９０００端口是哪个程序占的', 'ports:9000'],
    ['找找是谁在监听 3000 端口', 'ports:3000'],
    ['排查端口占用', 'ports'],
  ])('opens port inspection on the requested number for “%s”', (query, resourceId) => {
    expect(searchWorkspaceResults(query)[0]).toMatchObject({ item: { id: 'net-diag' }, action: { resourceId } });
    expect(detectTools(query)[0]).toMatchObject({ id: 'net-diag', resourceId });
  });

  it.each(['压缩', '8080', '8080端口怎么开', '对比两个 RAR 压缩包', '压缩包里要怎么解压', '这个软件还能用几天',
    '这个域名什么时候到期', '把两个视频拼起来', '这两个3D模型哪里有差异', 'foobar 8080'])('preserves ambiguity or unsupported tasks for “%s”', query => {
    expect(findTaskAction(query)).toBeUndefined();
  });

  it('preserves exact tool search and structured content recognition', () => {
    expect(searchToolResults('JSON 转 CSV')[0]?.item.id).toBe('json-csv');
    expect(searchToolResults('证书与域名检查')[0]?.item.id).toBe('cert-inspect');
    expect(detectTools('{"port":8080}')[0]).toMatchObject({ id: 'json', input: '{"port":8080}' });
  });

  it('accepts one or two selected ZIP or JAR files in the order chosen', () => {
    const archive = (name: string) => new File([], name);
    expect(supportsArchiveIntake([archive('old.ZIP'), archive('new.jar')])).toBe(true);
    expect(supportsArchiveIntake([archive('one.zip')])).toBe(true);
    expect(supportsArchiveIntake([archive('one.zip'), archive('two.zip'), archive('three.zip')])).toBe(false);
    expect(supportsArchiveIntake([archive('one.zip'), archive('two.txt')])).toBe(false);
    expect(supportsArchiveIntake([])).toBe(false);
  });
});
