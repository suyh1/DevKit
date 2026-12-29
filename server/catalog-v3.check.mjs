import test from 'node:test';
import assert from 'node:assert/strict';
import {fixtureCatalog, publicKey as fixtureKey, signedCatalog} from '../scripts/plugin-fixture.mjs';
import {validateCatalog} from './plugin-catalog.mjs';
import {generateKeyPairSync} from 'node:crypto';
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
