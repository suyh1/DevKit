import { expect, it } from 'vitest';
import { createTask, editTask, workspaceSnapshot, importWorkspace } from './workbench';
import { geoDefaults, geoSignature } from './geo-config';
import { readGeoCache, mergeGeoOutput } from './geography';
import { pluginForTool, toolPluginAction } from './tool-plugins';
import type { useOfficialPlugins } from './official-plugins';
import { tools } from './tools';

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

it('routes tools to the correct package and leaves core tools usable', () => {
  const state:ReturnType<typeof useOfficialPlugins> = {plugins:[], searchId:'', ready:true, revisions:{}, installed:new Set(), error:''};
  for (const [id, ids] of Object.entries({
    excel:['excel-inspect'], parquet:['parquet-view'], 'sqlite-viewer':['sqlite-inspect'], 'font-inspector':['font-inspect'],
    'image-tools':['image-compress','pixel-diff','favicon-kit'], geography:['geojson-map','geo-coordinates','coord-convert'],
    'svg-optimizer':['svg-optimize'], 'code-format':['code-format'],
  })) for (const tool of ids) {
    expect(tools.some(t=>t.id === tool)).toBe(true);
    expect(pluginForTool(tool)?.id).toBe(id);
    expect(toolPluginAction(tool,state)?.label).toContain('安装');
    expect(toolPluginAction(tool,{...state,installed:new Set([id])})).toBeUndefined();
  }
  for (const id of ['vision-sim','qr-code','zip-inventory','csv-json','db-workbench','text','json','json-path','json-schema','type-json','json-code']) expect(pluginForTool(id)).toBeUndefined();
});
