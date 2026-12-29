import test from 'node:test';
import assert from 'node:assert/strict';
import {fixtureCatalog, publicKey as fixtureKey, signedCatalog} from '../scripts/plugin-fixture.mjs';
import {resolveCapabilities,validateVariants} from '../shared/plugin-contract-v2.mjs';
import {catalogInventory, fetchCatalogInventory, pluginBase, receiptFor, supportedPluginFor, validateCatalog} from './plugin-catalog.mjs';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {buildSnapshot, fetchSnapshot, snapshotFiles, verifyCatalog, sealCatalog, objectUrl, limits} from '../shared/plugin-catalog-v3.mjs';

const {publicKey,privateKey} = generateKeyPairSync('ed25519');
const plugins = Array.from({length:500},(_,i)=>({publisher:'demo',logicalId:'sample-'+i,description:'示'.repeat(400)}));
test('authenticated pages are nested, deterministic and reusable',async()=>{
  const first = buildSnapshot(plugins,privateKey);
  assert.equal(first.head.root.type,'index');
  const files = snapshotFiles(first);
  const clone = await fetchSnapshot(first.head,publicKey,async r=>files.get(objectUrl(r)));
  assert.equal(verifyCatalog(clone,publicKey).plugins.length,500);
  const changed = structuredClone(plugins);
  changed[0].description='changed';
  const next = buildSnapshot(changed,privateKey,2,first);
  assert.equal([...snapshotFiles(next).keys()].filter(url=>!files.has(url)).length,2);
  assert.deepEqual(buildSnapshot(changed,privateKey,2,first),next);
  await assert.rejects(fetchSnapshot({...next.head,sequence:3},publicKey,()=>assert.fail()),/签名/);
  await assert.rejects(fetchSnapshot(first.head,publicKey,async r=>Buffer.alloc(r.size)),/分片/);
  delete clone.objects[first.head.root.sha256];
  assert.throws(()=>verifyCatalog(clone,publicKey),/分片/);
});
test('receipts isolate logical groups and are bounded independently of market size',()=>{
  const library=sealCatalog([...plugins, {...plugins[0],platforms:['linux-arm64']}],privateKey);
  assert.equal(library.receipts.length,500);
  const receipt=library.receipts[0];
  assert.equal(verifyCatalog(receipt,publicKey).plugins.length,2);
  assert.throws(()=>verifyCatalog({schema:2,plugins},publicKey));
  assert.throws(()=>verifyCatalog({...receipt,signature:receipt.signature+'extra'},publicKey),/签名/);
  assert.throws(()=>verifyCatalog({...receipt,plugins:receipt.plugins.slice(1)},publicKey),/签名/);
  assert.throws(()=>sealCatalog([{...plugins[0],description:'大'.repeat(limits.receipt)}],privateKey),/大小/);
});

test('different packages cannot share an offline lookup digest',()=>{
  const [one,two] = validateCatalog(fixtureCatalog(),fixtureKey);
  const bad = JSON.parse(signedCatalog(one,{...two,sha256:one.sha256}));
  assert.throws(()=>validateCatalog(bad,fixtureKey),/重复使用同一包摘要/);
});

test('platform claims stay local to a logical plugin regardless of catalog order',()=>{
  const [one,two] = validateCatalog(fixtureCatalog(),fixtureKey);
  const target = platform=>({...one,platforms:[platform]});
  const linux=target('linux-x64'), windows=target('win32-x64');
  validateVariants([linux,two,windows]);
  for (const mixed of [[one,linux],[linux,one],[windows,linux,windows],[{...linux,platforms:['win32-x64','all']}]])
    assert.throws(()=>validateVariants(mixed),/duplicate platform/);
});

const platforms = ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64'];
const offer = {id:'sample-bus', version:2};
const needBus = {id:offer.id, min:2, max:2, optional:false};
function graphFixture() {
  const rows = validateCatalog(fixtureCatalog(), fixtureKey);
  const providers = rows.filter(row=>row.kind==='driver').map(row=>({...row, provides:[offer]}));
  // Place the consumer on its own page so no page alone can prove completeness.
  const consumer = {...rows.find(row=>row.kind==='tool'), description:'x'.repeat(limits.page / 2), requires:[needBus]};
  return {providers, consumer};
}

async function fetchGraph(snapshot) {
  const files = snapshotFiles(snapshot);
  return fetchCatalogInventory(snapshot.head, publicKey, async ref=>files.get(objectUrl(ref)));
}

test('the host orders a cross-page dependency after every required platform variant and keeps the signed group', async ()=>{
  const {providers, consumer} = graphFixture();
  const snapshot = buildSnapshot([consumer, ...providers], privateKey);
  const pages = Object.values(snapshot.objects).filter(node=>node.type==='page');
  assert.equal(pages.length, 2);
  assert.ok(pages.every(page=>page.receipts.length===1));
  for (const inventory of [catalogInventory(snapshot, publicKey), await fetchGraph(snapshot)]) {
    for (const platform of platforms) {
      const supported = inventory.plugins.filter(row=>supportedPluginFor(row, platform));
      assert.deepEqual(supported.map(p=>p.id), ['socket-driver-'+platform, consumer.id]);
      assert.deepEqual(receiptFor(inventory, supported[0]).plugins, providers);
      assert.deepEqual(receiptFor(inventory, supported[1]).plugins, [consumer]);
    }
  }
});

for (const platform of platforms) {
  test(platform+' rejects missing, misplaced, incompatible and competing capability providers', async ()=>{
    const {providers, consumer} = graphFixture();
    const local = providers.find(p=>p.platforms.includes(platform));
    const others = providers.filter(p=>p!==local);
    const id = 'other-driver';
    const filename = id+'-'+local.version+'.devkit-plugin';
    const competing = {...local, id, logicalId:id, filename, url:pluginBase+filename,
      sha256:createHash('sha256').update(id).digest('hex'), description:consumer.description};
    const targeted = {...local, provides:[], requires:[needBus]};
    for (const [rows, requester, matches] of [
      [[consumer, ...others], consumer, 0],
      [[targeted, {...competing, platforms:others[0].platforms}], targeted, 0],
      [[consumer, ...others, {...local, provides:[{...offer,version:1}]}], consumer, 0],
      [[consumer, ...providers, competing], consumer, 2],
    ]) {
      const snapshot = buildSnapshot(rows, privateKey);
      assert.equal(snapshot.head.root.type, 'index');
      const reason = new RegExp('插件依赖缺失或有冲突.*'+offer.id+'.*'+requester.id+'.*'+platform+'.*匹配数 '+matches);
      assert.throws(()=>validateCatalog(snapshot,publicKey), reason);
      await assert.rejects(fetchGraph(snapshot), reason);
    }
  });
}

test('a cycle through just one platform variant invalidates the complete signed snapshot', async ()=>{
  const {providers, consumer} = graphFixture();
  const feedback = {id:'sample-feedback',version:1};
  const requires = [{id:feedback.id,min:1,max:1,optional:false}];
  for (const platform of platforms) {
    const rows = providers.map(row=>row.platforms.includes(platform) ? {...row,requires} : row);
    const snapshot = buildSnapshot([{...consumer,provides:[feedback]},...rows],privateKey);
    assert.equal(snapshot.head.root.type,'index');
    assert.throws(()=>validateCatalog(snapshot,publicKey),/循环依赖/);
    await assert.rejects(fetchGraph(snapshot),/循环依赖/);
  }
});

test('catalog counts are bounded separately from encoded byte limits',()=>{
  const small=Array.from({length:limits.count},(_,i)=>({publisher:'demo',logicalId:'compact-'+i}));
  const snapshot=buildSnapshot(small,privateKey);
  assert.equal(snapshot.head.count,limits.count);
  assert.equal(verifyCatalog(snapshot,publicKey).plugins.length,limits.count);
  assert.throws(()=>buildSnapshot([...small,small[0]],privateKey));
});

test('a full-depth dependency chain activates and fails closed without recursion',()=>{
  const need=n=>({id:'slot-'+n,min:1,max:1,optional:false});
  const rows=Array.from({length:limits.count},(_,i)=>({
    format:2, id:'sample-'+i, name:'sample-'+i, provides:[{id:'slot-'+i,version:1}],
    requires:i+1<limits.count ? [need(i+1)] : [],
  }));
  assert.equal(resolveCapabilities(rows).active.length,limits.count);
  rows.at(-1).requires=[need(limits.count)];
  assert.equal(resolveCapabilities(rows).blocked.size,limits.count);
  rows.at(-1).requires=[need(limits.count-3)];
  const {blocked}=resolveCapabilities(rows);
  assert.equal(blocked.size,limits.count);
  assert.match(blocked.get('sample-0'),/循环依赖/);
});
