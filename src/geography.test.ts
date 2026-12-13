import './catalog-fixture.test-helper';
import { expect, it, vi } from 'vitest';
import catalog from '../test/fixtures/v1-signed.json';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { createTask, workspaceSnapshot, importWorkspace } from './workbench';
import { setToolClients } from './tool-clients';
import { activeCatalog } from './active-catalog';
import { toolWorkerUrl } from './tool-plugins';

it('delegates task restore and validation to the registered provider', () => {
  setToolClients([['demo', { tools: { json: { defaults: { custom: 'one' }, validate: o => {
    if (o.custom !== 'one') throw Error('invalid mode');
  } } } }]], { json: 'demo' });
  try {
    const original = createTask('json');
    const snapshot = workspaceSnapshot([original], original.id);
    expect(importWorkspace(snapshot).tasks[0].options.custom).toBe('one');
    const corrupt = JSON.parse(snapshot);
    corrupt.tasks[0].options.custom = 'other';
    expect(() => importWorkspace(JSON.stringify(corrupt))).toThrow('invalid mode');
  } finally { setToolClients([], {}); }
  expect(createTask('json').options.custom).toBeUndefined();
});

it('shows only registered tools and keeps core tools available', () => {
  const core = activeCatalog(createPluginRegistry([]));
  const registry = createPluginRegistry(catalog.plugins);
  const enabled = activeCatalog(registry);
  for (const [id, ids] of Object.entries({
    excel:['excel-inspect'], parquet:['parquet-view'], 'sqlite-viewer':['sqlite-inspect'], 'font-inspector':['font-inspect'],
    'image-tools':['image-compress','pixel-diff','favicon-kit'], geography:['geojson-map','geo-coordinates','coord-convert'],
    'svg-optimizer':['svg-optimize'], 'code-format':['code-format'],
  })) for (const tool of ids) {
    expect(core.hasTool(tool), tool).toBe(false);
    expect(registry.tools[tool], tool).toBe(id);
    expect(enabled.tools.some(t => t.id === tool), tool).toBe(true);
  }
  for (const id of ['vision-sim','qr-code','zip-inventory','csv-json','text','json','json-path','json-schema','type-json','json-code']) {
    expect(core.hasTool(id), id).toBe(true);
    expect(registry.tools[id]).toBeUndefined();
  }
  expect(enabled.hasTool('db-workbench')).toBe(false);
});

it('resolves worker assets from the host registration and excludes renderers', ({ onTestFinished }) => {
  vi.stubGlobal('document', { baseURI: 'https://test.invalid/' });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const registry = createPluginRegistry([]);
  const state = { registry, plugins: [
    { id: 'coordinate-provider', capability: 'tool-worker-v1' },
    { id: 'renderer', capability: 'mermaid-v1' },
  ] };
  expect(toolWorkerUrl('geo-coordinates', state)).toBeUndefined();
  registry.tools['geo-coordinates'] = 'coordinate-provider';
  expect(toolWorkerUrl('geo-coordinates', state)).toContain('/official-plugins/assets/coordinate-provider/tool.js?');
  registry.tools['mermaid-diagram'] = 'renderer';
  expect(toolWorkerUrl('mermaid-diagram', state)).toBeUndefined();
  delete registry.tools['geo-coordinates'];
  expect(toolWorkerUrl('geo-coordinates', state)).toBeUndefined();
});
