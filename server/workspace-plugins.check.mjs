import assert from 'node:assert/strict';
import test from 'node:test';
import {createPluginRegistry} from '../shared/workspace-plugins.mjs';
import {portalPluginReads,sharedPluginSnapshot,workspacePluginFor} from './workspace-plugins.mjs';

// Business routes and the authenticated HTTP suite live in DevKit-Plugins/tests/portal.host.mjs.
const binding=(slot,grants,routes=[])=>({group:'protocols',slot,section:'projects',grants,routes});
const provider={id:'sample',publisher:'fixture',logicalId:'sample',format:2,contributes:{protocols:['alpha','beta']},
  portalAccess:[binding('alpha',['read','share'],['send-sample']),binding('beta',['approve-sample'])]};
const registry=createPluginRegistry([provider]);
const view=rights=>sharedPluginSnapshot({snapshot:()=>({registry,revisions:{sample:'installed'}})},{projects:rights});
test('concurrent polls verify once, authorize separately and never reuse a previous result', async () => {
  let reads = 0, revision = 'original';
  const read = portalPluginReads(() => {
    reads++;
    if (!revision) throw Error('unavailable');
    return {registry, revisions:{sample:revision}};
  });
  const granted = { projects: { enabled:true, read:true, share:true } };
  const restricted = { projects: { enabled:true, read:true } };
  const requests = Array.from({ length: 40 }, (_, i) =>
    read().then(plugins => sharedPluginSnapshot(plugins, i % 2 ? granted : restricted)));
  revision = 'replacement';
  const results = await Promise.all(requests);
  assert.equal(reads, 1);
  results.forEach((result, i) => assert.deepEqual(result.revisions, i % 2 ? {sample:revision} : {}));
  revision = '';
  await assert.rejects(Promise.all([read(), read()]), /unavailable/);
  revision = 'restored';
  assert.deepEqual(sharedPluginSnapshot(await read(), granted).revisions, {sample:revision});
  assert.equal(reads, 3);
});
test('only the registered service operation acquires a lease',()=>{
  assert.equal(workspacePluginFor('projects','send-sample',registry),'sample');
  assert.equal(workspacePluginFor('projects','read',registry),undefined);
  assert.equal(workspacePluginFor('projects','send-sample',createPluginRegistry([])),undefined);
  assert.equal(workspacePluginFor('other','send-sample',registry),undefined);
});
test('guest registration requires every grant and exposes only the authorized slots',()=>{
  for(const rights of [{enabled:false,share:true,read:true},{enabled:true,read:true},{enabled:true,share:true}]){
    assert.deepEqual(view(rights).revisions,{});
  }
  const result=view({enabled:true,read:true,share:true});
  assert.equal(result.registry.protocols.alpha,'sample');
  assert.equal(result.registry.protocols.beta,undefined);
  assert.equal(result.registry.portalAccess,undefined);
  assert.deepEqual(result.revisions,{sample:'installed'});
});
test('reject duplicate routes and ignore unowned declarations',()=>{
  const collision={...provider,portalAccess:[...provider.portalAccess,binding('beta',[],['send-sample'])]};
  assert.throws(()=>createPluginRegistry([collision]),/重复/);
  const unowned=createPluginRegistry([{...provider,contributes:{protocols:['third']}}]);
  assert.equal(workspacePluginFor('projects','send-sample',unowned),undefined);
});

test('guest operation names follow the signed protocol, surface and additional per-operation rights', () => {
  const linked = { ...provider, portalAccess: [{
    ...binding('alpha', ['read'], ['read-sample','send-sample']),
    operations: { 'read-sample': { mode: 'json' }, 'send-sample': { mode: 'upload', grants: ['share'] } },
  }] };
  const registry = createPluginRegistry([linked]);
  const projected = grants => sharedPluginSnapshot({ snapshot: () => ({ registry, revisions: { sample: 'installed' } }) },
    { projects: { enabled: true, ...grants } }).registry;
  const link = { section: 'projects', provider: 'sample', slot: 'alpha' };
  assert.equal(projected({ share: true }).allowedOperations, undefined);
  assert.deepEqual(projected({ read: true }).allowedOperations, [{ ...link, action: 'read-sample' }]);
  const visible = projected({ read: true, share: true });
  assert.deepEqual(visible.allowedOperations, [{ ...link, action: 'read-sample' }, { ...link, action: 'send-sample' }]);
  assert.equal(visible.portalAccess, undefined);
  assert.equal(projected({ read: true, share: true, enabled: false }).allowedOperations, undefined);
});
