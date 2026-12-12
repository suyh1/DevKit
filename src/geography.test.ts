import { expect, it, vi } from 'vitest';
import catalog from '../official-plugins.json';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { createTask, editTask, workspaceSnapshot, importWorkspace } from './workbench';
import { geoDefaults, geoSignature } from './geo-config';
import { readGeoCache, mergeGeoOutput } from './geography';
import { activeCatalog } from './active-catalog';
import { toolWorkerUrl } from './tool-plugins';

it('preserves geographic results and validates restored input without a plugin', () => {
  const options = { ...geoDefaults, lon:'116', lat:'39' };
  const point = { lon:116, lat:39 };
  const converted = JSON.stringify({mode:'convert',signature:geoSignature('', options),points:[point],issues:[],removed:0});
  const circle = JSON.stringify({mode:'circle',signature:'circle',points:[point],issues:[],removed:0});
  const merged = mergeGeoOutput(mergeGeoOutput('',converted),circle);
  const original = { ...createTask('geo-coordinates'), options, output:merged, elapsed:1, status:'success' as const };
  const restored = importWorkspace(workspaceSnapshot([original], original.id)).tasks[0];
  expect(restored.options).toEqual(options);
  expect(restored.elapsed).toBeNull();
  expect(restored.status).toBe('stale');
  expect(readGeoCache(merged).circle?.points).toEqual([point]);
  const changed = editTask(original, {options:{ ...options, lon:'115' }});
  expect(geoSignature('',changed.options)).not.toBe(readGeoCache(merged).convert!.signature);
  const corrupt = JSON.parse(workspaceSnapshot([original],original.id));
  corrupt.tasks[0].options.mode = 'script';
  expect(() => importWorkspace(JSON.stringify(corrupt))).toThrow();
  expect(readGeoCache('{"convert":{"mode":"convert","signature":"x","points":[null],"issues":[]}}')).toEqual({});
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
