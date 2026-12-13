import { hasSearch } from './search-fixture.test-helper';
import { expect, it } from 'vitest';
import catalog from '../test/fixtures/v1-signed.json';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { activeCatalog } from './active-catalog';
import { inspectContent } from './detection';

const registered = (...ids: string[]) => activeCatalog(createPluginRegistry(catalog.plugins.filter(p => ids.includes(p.id))));
const match = (input: string, ...ids: string[]) => inspectContent(input).suggestions.filter(registered(...ids).accepts);

it('keeps plugin slots out of the built-in catalog, including when old links and preferences refer to them', () => {
  const core = registered();
  const full = registered(...catalog.plugins.map(p => p.id));
  for (const plugin of catalog.plugins) {
    for (const id of plugin.contributes.tools ?? []) {
      expect(core.hasTool(id), id).toBe(false);
      expect(core.categories.some(c => c.ids.some(key => key === id)), id).toBe(false);
      expect(full.providers[id], id).toBe(plugin.id);
      expect(full.tools.some(t => t.id === id), id).toBe(true);
    }
    for (const id of plugin.contributes.workspaces ?? []) {
      expect(core.hasWorkspace(id), id).toBe(false);
      expect(core.sharedModuleGroups.some(g => g.ids.some(key => key === id)), id).toBe(false);
      expect(full.workspaceModules.some(m => m.id === id), id).toBe(true);
    }
  }
  expect(['dev-docs', 'http', 'knowledge'].filter(core.hasWorkspace)).toEqual(['http']);
  expect(['excel-inspect', 'json'].filter(core.hasTool)).toEqual(['json']);
});

it.runIf(hasSearch)('filters search results by active provider', () => {
  expect(match('团队知识库与开发文档')).toEqual([]);
  expect(match('团队知识库与开发文档', 'documents').map(m => m.id)).toEqual(['knowledge', 'dev-docs']);
  expect(match('Mock 数据与接口')).toEqual([]);
  expect(match('Mock 数据与接口', 'mock-data').map(m => m.id)).toEqual(['mock-data', 'mock']);
  expect(match('{"name":"示例"}').map(m => m.id)).toContain('json');
  expect(match('{"name":"示例"}', 'mock-data')).toContainEqual(expect.objectContaining({ id: 'mock-data', options: { source: 'example' } }));
});

it.runIf(hasSearch)('requires both the destination and its additional registered capability for specific inputs', () => {
  expect(match('df -h', 'documents').map(m => m.id)).not.toContain('dev-docs');
  expect(match('df -h', 'linux-manual').map(m => m.id)).not.toContain('dev-docs');
  expect(match('df -h', 'documents', 'linux-manual')).toContainEqual(expect.objectContaining({ id: 'dev-docs', resourceId: 'search:df' }));
  expect(match('高级终端')).toEqual([]);
  expect(match('高级终端', 'terminal-tools').map(m => m.id)).toEqual(['lan-hosts']);
  expect(match('串口调试', 'protocol-lab')).toEqual([]);
  expect(match('串口调试', 'protocol-lab', 'serial-driver-linux-arm64').map(m => m.id)).toEqual(['protocol-lab']);
  for (const [input, provider, mode] of [
    ['FTP 文件传输', 'file-transfer', 'ftp'], ['VNC 远程桌面', 'remote-desktop', 'vnc'],
    ['串口驱动', 'serial-driver-darwin-arm64', 'serial'], ['Telnet 终端', 'telnet', 'telnet'],
  ]) {
    expect(match(input), input).toEqual([]);
    expect(match(input, provider), input).toMatchObject([{ id: 'lan-hosts', hostDraft: { mode } }]);
  }
});
