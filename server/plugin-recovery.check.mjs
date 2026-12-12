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

test('serial backup suggests the driver for the receiving platform while SSH targets remain unchanged', () => {
  const drivers = ['win32-x64','linux-x64','linux-arm64','darwin-arm64'];
  for (const target of drivers) {
    const local = 'serial-driver-' + target;
    const rows = compareRestoredPlugins(['serial-driver-win32-x64','ssh-node-linux-arm64'].map(id =>
      ({id,version:'1.0.1',enabled:false})), [{id:local,name:target,status:'available'}]);
    assert.deepEqual(rows.map(row=>row.id), [local,'ssh-node-linux-arm64']);
    assert.equal(rows[0].issue, 'missing');
    assert.equal(rows[1].issue, 'unknown');
  }
});
