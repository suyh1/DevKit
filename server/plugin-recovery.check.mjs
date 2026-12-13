import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareRestoredPlugins} from '../shared/plugin-recovery.mjs';

test('plugin review uses current catalog names and preserves versions, local choices and unrecognized data', () => {
  const kinds = ['unknown', 'missing', 'incompatible', 'version', 'state', 'matched'];
  const records = kinds.map(id => ({id, version:'1.0.0', enabled:true, name:'untrusted', url:'file://untrusted'}));
  const catalog = [
    { id:'missing', status:'available' }, {id:'incompatible',status:'incompatible'},
    { id:'version', installedVersion:'1.2.0', status:'disabled' },
    { id:'state', installedVersion:'1.0.0', status:'disabled' },
    { id:'matched', installedVersion:'1.0.0', status:'enabled' },
  ].map(row=>({...row,name:'本机名称'}));
  const rows = compareRestoredPlugins(records, catalog);
  assert.deepEqual(rows.map(row=>row.issue), kinds);
  assert.equal(rows[3].installedVersion,'1.2.0');
  assert.equal(rows[3].localEnabled,false);
  assert.match(rows[3].detail,/停用/);
  assert.equal(rows[0].name,'unknown');
  assert.equal(rows[1].name,'本机名称');
  assert.doesNotMatch(JSON.stringify(rows), /untrusted/);
});

test('device backup suggests the driver for the receiving platform while SSH targets remain unchanged', () => {
  const drivers = ['win32-x64','linux-x64','linux-arm64','darwin-arm64'];
  for (const target of drivers) {
    const local = 'sample-adapter-' + target;
    const rows = compareRestoredPlugins(['sample-adapter-win32-x64','remote-agent-linux-arm64'].map(id =>
      ({id,version:'1.0.1',enabled:false})), [{id:local,kind:'driver',logicalId:'sample-adapter',name:target,status:'available'}]);
    assert.deepEqual(rows.map(row=>row.id), [local,'remote-agent-linux-arm64']);
    assert.equal(rows[0].issue, 'missing');
    assert.equal(rows[1].issue, 'unknown');
  }
});

test('different local drivers do not absorb each other, remote targets or unknown records',()=>{
  const plugins=['first','second'].map(logicalId=>({logicalId,id:logicalId+'-linux-x64',kind:'driver'}));
  const records=['first','second','third','fourth'].map(key=>({id:key+'-win32-x64',version:'2.0.0',enabled:true}));
  const rows=compareRestoredPlugins(records,[...plugins,{logicalId:'third',id:'third-linux-x64',kind:'runtime'}]);
  assert.deepEqual(rows.map(r=>r.id),['first-linux-x64','second-linux-x64','third-win32-x64','fourth-win32-x64']);
});
