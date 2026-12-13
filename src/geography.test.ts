import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { expect, it, vi } from 'vitest';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { createTask, workspaceSnapshot, importWorkspace } from './workbench';
import { setToolClients } from './tool-clients';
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

it('resolves worker assets from the host registration and excludes renderers', ({ onTestFinished }) => {
  vi.stubGlobal('document', { baseURI: 'https://test.invalid/' });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const registry = createPluginRegistry([]);
  const state = { registry, plugins: [
    { id: 'coordinate-provider', capability: adapterTypes.worker },
    { id: 'renderer', capability: 'renderer-v1' },
  ] };
  expect(toolWorkerUrl('example-worker', state)).toBeUndefined();
  registry.tools['example-worker'] = 'coordinate-provider';
  expect(toolWorkerUrl('example-worker', state)).toContain('/official-plugins/assets/coordinate-provider/tool.js?');
  registry.tools['example-renderer'] = 'renderer';
  expect(toolWorkerUrl('example-renderer', state)).toBeUndefined();
  delete registry.tools['example-worker'];
  expect(toolWorkerUrl('example-worker', state)).toBeUndefined();
});
