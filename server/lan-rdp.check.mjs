import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPluginRegistry} from '../shared/workspace-plugins.mjs';
import {sharedPluginSnapshot} from './workspace-plugins.mjs';

test('a revoked grant removes its protocol and profile together',()=>{
  const provider={id:'sample-view',publisher:'fixture',logicalId:'sample-view',format:2,contributes:{protocols:['view']},
    sessionProfiles:[{slot:'view',kind:'display',name:'Screen'}],
    portalAccess:[{group:'protocols',slot:'view',section:'lan-hosts',grants:['see-screen'],routes:[]}]};
  const registry=createPluginRegistry([provider]);
  const store={snapshot:()=>({registry,revisions:{'sample-view':'1'},styles:[]})};
  for (const grant of [false,true,false]) {
    const result=sharedPluginSnapshot(store,{'lan-hosts':{enabled:true,'see-screen':grant}});
    assert.equal(!!result.registry.sessions.view,grant);
    assert.equal(!!result.registry.protocols.view,grant);
  }
});
