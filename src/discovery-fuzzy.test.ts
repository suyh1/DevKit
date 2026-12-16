import { describe, expect, it } from 'vitest';
import { findCatalogCorrection, searchToolResults, searchWorkspaceResults } from './discovery';

// Isolate directory retrieval from action recognition. The same functions also
// serve the library and the two scopes of the command palette.
const toolsFor = (query: string) => searchToolResults(query, [], [], null).map(({ item }) => item.id);
const workspacesFor = (query: string) => searchWorkspaceResults(query, null).map(({ item }) => item.id);

describe('offline catalog spelling and parameter lookup', () => {
  it.each([
    ['ＪＳＮＯ', 'json'],
    ['jsno 格式化', 'json'],
    ['JSON 格试化', 'json'],
    ['timestmp', 'timestamp'],
  ])('finds the tool for %s', (query, id) => {
    expect(toolsFor(query)[0]).toBe(id);
  });

  it.each([
    ['HTTP 调试', 'http'],
    ['监控中心', 'monitor'],
    ['monitro', 'monitor'],
    ['日志中芯', 'logs'],
  ])('finds the shared module for %s', (query, id) => {
    expect(workspacesFor(query)[0]).toBe(id);
  });

  it('does not treat a JSON sample as an instruction to run a check or regression', () => {
    expect(workspacesFor('{"ok":true}')).not.toEqual(expect.arrayContaining(['http']));
    expect(workspacesFor('{"ok":true}')).not.toEqual(expect.arrayContaining(['monitor']));
  });

  it('matches port fields without indexing arbitrary port numbers in catalog descriptions', () => {
    expect(workspacesFor('９０２０端口 占用')[0]).toBe('net-diag');
    expect(workspacesFor('端口9020 监听')[0]).toBe('net-diag');
    expect(workspacesFor('9020号端口 进程')[0]).toBe('net-diag');
    expect(workspacesFor('9020')).toEqual([]);
    expect(workspacesFor('70000端口 占用')).toEqual([]);
  });

  it('keeps meaningful unmatched terms, numeric identifiers and unsupported formats', () => {
    expect(toolsFor('RAR 压缩包对比')).toEqual([]);
    expect(toolsFor('SHA257')).toEqual([]);
    expect(toolsFor('JSON qzxwv')).toEqual([]);
    expect(workspacesFor('RAR')).toEqual([]);
  });

  it('only suggests unique corrected names in the content intake', () => {
    expect(findCatalogCorrection('JSNO')).toMatchObject({ kind: 'tool', id: 'json' });
    expect(findCatalogCorrection('日志中芯')).toMatchObject({ kind: 'workspace', id: 'logs' });
    for (const text of ['json', 'cash', 'text', '9020', '中午吃个饭', '谁有空帮帮忙', 'jsno ??']) {
      expect(findCatalogCorrection(text)).toBeUndefined();
    }
  });

  it('preserves exact English titles when an unrelated semantic suggestion is present', () => {
    const rows = searchToolResults('JSON Formatter', ['hash'], [], {
      kind: 'tool', id: 'hash', name: '哈希计算', reason: '计算摘要',
    });
    expect(rows[0].item.id).toBe('json');
    expect(rows[0].action).toBeUndefined();
  });
});
