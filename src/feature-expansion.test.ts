import { describe, expect, it } from 'vitest';
import fixture from '../test/fixtures/v1-signed.json';
import { transform, defaultOptions, updateToolProviders } from './tools';
import { createTask, workspaceSnapshot, importWorkspace } from './workbench';
import { compareProfiles } from './project-comparison';
import { initialState } from '../shared/projects.mjs';
import { parseHttpConfig, readHttpCollection, savedHttpConfig, collectionText } from './http-model';

it('keeps the mock input, rules and previous CSV when its plugin is missing', async () => {
  const options = { ...defaultOptions['mock-data'], count: '2', rules: '{"id":"sequence"}', format: 'csv' };
  const input = '{"id":1}', output = 'id\r\n1\r\n2';
  const task = { ...createTask('mock-data', '2', input), options, output };
  expect(importWorkspace(workspaceSnapshot([task], task.id)).tasks[0]).toMatchObject({ input, options, output, status:'stale' });
  updateToolProviders(fixture.plugins);
  try { await expect(transform('mock-data', input, options)).rejects.toThrow('Mock 数据与接口'); }
  finally { updateToolProviders([]); }
  await expect(transform('mock-data', input, options)).rejects.toThrow('对应的官方插件');
});

describe('scheme comparison', () => {
  it('compares resolved URLs, empty/missing vars, independent projects and query variable names', () => {
    const state = initialState();
    state.profiles = [{ id: 'dev', name: '开发', description: '', variables: [{ key: 'host', value: 'localhost' }, { key: 'q', value: '' }], projects: [] }, { id: 'prod', name: '生产', description: '', variables: [{ key: 'host', value: 'example.com' }], projects: [] }];
    state.profiles[0].projects = [{ id: 'web', name: 'web', code: 'web', group: '', description: '', url: 'https://{{ host }}/', enabled: true, query: [{ id: 'query', key: '{{ q }}', value: 'a', enabled: true }] }];
    state.profiles[1].projects = state.profiles[0].projects.map(project => ({ ...structuredClone(project), enabled: false }));
    const report = compareProfiles(state, ['dev', 'prod']);
    expect(report.variables.find(row => row.key === 'q')?.values).toEqual(['', undefined]);
    expect(report.projects[0].different).toBe(true);
    expect(report.projects[0].values[1]?.missing).toEqual(['q']);
    expect(report.projects[0].values[1]?.enabled).toBe(false);
    expect(state.revision).toBe(0);
  });
});

describe('scheme alignment', () => {
  it('compares the union by code, reports absence and ignores internal IDs', () => {
    const state = initialState();
    const project = { id: 'a', code: 'same', name: '甲', group: '', description: '', url: 'https://example.test/', enabled: true, query: [] };
    state.profiles[0].projects = [project];
    state.profiles.push({ ...structuredClone(state.profiles[0]), id: 'b', name: '乙', projects: [{ ...project, id: 'different' }, { ...project, id: 'other', code: 'only-b' }] });
    let report = compareProfiles(state, ['default', 'b']);
    expect(report.projects[0].different).toBe(false);
    expect(report.projects[1].values[0]).toBeNull();
    expect(report.projects[1].different).toBe(true);
    state.profiles[1].projects[0].description = 'changed';
    report = compareProfiles(state, ['default', 'b']);
    expect(report.projects[0].different).toBe(true);
    expect(() => compareProfiles(state, ['default', 'default'])).toThrow('2–4');
  });
});

describe('HTTP configuration and persistence', () => {
  it('keeps raw JSON bodies and case-insensitively rejects ambiguous headers', () => {
    expect(parseHttpConfig('{"url":"http://localhost","method":"POST","body":{"id":9007199254740993,"n":1.00}}').body).toBe('{"id":9007199254740993,"n":1.00}');
    expect(() => parseHttpConfig('{"url":"http://localhost","headers":{"x":"a","X":"b"}}')).toThrow('重复');
    expect(() => parseHttpConfig('{"url":"http://localhost","method":"GET","body":"x"}')).toThrow('GET');
    expect(() => parseHttpConfig('{"url":"file:///etc/passwd"}')).toThrow('HTTP');
  });
  it('defaults to excluding credentials/body and validates imported collections', () => {
    const source = '{"method":"POST","url":"https://example.com/?token=abc&q=x","headers":{"Authorization":"Bearer a","Cookie":"session=x","X-Test":"ok"},"body":{"secret":"x"}}';
    const safe = savedHttpConfig(source, false);
    expect(safe).not.toMatch(/Bearer|session=x|abc|secret/); expect(safe).toContain('q=x'); expect(safe).toContain('X-Test');
    expect(savedHttpConfig(source, true)).toBe(source);
    const entry = { id: 'x', name: '请求', config: source, timeout: 500, sensitive: false };
    expect(readHttpCollection(collectionText([entry]))[0].config).toBe(safe);
    expect(() => readHttpCollection(collectionText([entry, entry]))).toThrow('无效');
  });
});
