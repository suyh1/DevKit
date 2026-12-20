import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import test from 'node:test';
import http from 'node:http';
import { listen,closeListener } from './http-listener.mjs';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { ZipWriter, Uint8ArrayWriter, TextReader } from '@zip.js/zip.js';
import { createOfficialPluginStore } from './official-plugins.mjs';
import { catalogLimit, pluginBase, validateCatalog } from './plugin-catalog.mjs';
import { filterCatalog, validateAssets, validateVariants, validateDeclaration } from '../shared/plugin-contract-v2.mjs';

const {publicKey,privateKey} = generateKeyPairSync('ed25519');
function proof(...plugins) {
  const data = {schema:2,plugins};
  return {...data,signature:sign(null,Buffer.from(JSON.stringify(data)),privateKey).toString('base64')};
}
const id = 'sample-' + createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex').slice(0,10);
const entry = 'tools/'+id;
async function build(version, extra={}) {
  const manifest = {format:2,publisher:'suyh1',logicalId:id,id,version,kind:'tool',capability:adapterTypes.worker,apiVersion:3,
    tools:[id],assets:{files:['tool.js'],web:[]},platforms:['all'],name:'转换示例',nameEn:'Convert',description:'示例说明',icon:'code',
    category:'example.new',categoryName:'新分类',categoryEn:'New',taxonomyVersion:'3.1',domains:['sample'],outcome:'转换文本',
    contributes:{tools:[id]},primaryEntry:entry,desktop:[{group:'tools',id,action:'转换',commands:['转为大写'],
      fields:[{key:'count',label:'数量',default:'3',min:1,max:5}]}],
    permissions:[{id:'convert',label:'转换',risk:'read'}],
    actions:[{id:'run',entry,permission:'convert',surfaces:['portal'],scope:'own',write:false,maxBytes:50}],...extra};
  const writer = new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false});
  await writer.add('plugin.json',new TextReader(JSON.stringify(manifest)));
  await writer.add('tool.js',new TextReader('export default text=>text.toUpperCase()'));
  const bytes = await writer.close();
  const filename = manifest.id+'-'+version+'.devkit-plugin';
  return {bytes,item:{...manifest,filename,size:bytes.length,url:pluginBase+filename,sha256:createHash('sha256').update(bytes).digest('hex')}};
}

test('signed namesakes have independent routes, revisions and grants in either order', async t=>{
  const {resolveEntry}=await import('../shared/workspace-plugins.mjs');
  const local='show-sample';
  const packages=await Promise.all(['alpha','beta'].map(key=>build('1.0.0',{
    id:key,logicalId:key,tools:[local],contributes:{tools:[local],workspaces:[local]},
    primaryEntry:'tools/'+local,desktop:['tools','workspaces'].map(group=>({group,id:local,name:key})),
    actions:[{id:'run',entry:'tools/'+local,permission:'convert',surfaces:['portal'],scope:'own',write:false,maxBytes:50}]
  })));
  const key=(id,group='tools')=>'suyh1/'+id+'/'+group+'/'+local;
  for(const order of [packages,packages.toReversed()]) {
    const dir=await mkdtemp(path.join(os.tmpdir(),'entry-keys-'));
    t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
    const store=createOfficialPluginStore({directory:path.join(dir,'profile'),publicKey,fetchPackage:()=>assert.fail()});
    const catalog=proof(...order.map(p=>p.item));
    assert.equal(validateCatalog(catalog,publicKey).length,2);
    await writeFile(path.join(dir,'official-plugins.json'),JSON.stringify(catalog));
    for(const {item,bytes} of order) {
      const file=path.join(dir,item.filename);
      await writeFile(file,bytes);
      await store.importFile(file);
    }
    const {registry,desktop}=store.snapshot();
    assert.equal(desktop.length,4);
    for(const group of ['tools','workspaces']) {
      assert.equal(registry[group][local],undefined);
      assert.throws(()=>resolveEntry(registry,group,local),/同名/);
      for(const {item} of order) {
        const full=key(item.id,group);
        assert.equal(registry[group][full],item.id);
        assert.equal(resolveEntry(registry,group,full).provider,item.id);
        assert.equal(desktop.find(e=>e.id===full).name,item.id);
      }
    }
    const ctx={surface:'portal',session:()=>({principal:'guest',allows:(publisher,logical,entry)=>
      publisher+'/'+logical+'/'+entry===key('alpha')}),audit:()=>{}};
    assert.equal(await store.invoke('alpha','run',{},ctx,()=>42),42);
    await assert.rejects(store.invoke('beta','run',{},ctx,assert.fail),/授权/);
    const [first,second]=order.map(p=>p.item.id);
    for(const action of ['disable','enable','uninstall']) {
      await store.change(first,action);
      const snapshot=store.snapshot();
      assert.equal(resolveEntry(snapshot.registry,'tools',key(second)).provider,second);
      assert.equal(resolveEntry(snapshot.registry,'tools',key(first))?.provider,action==='enable'?first:undefined);
      assert.notEqual(snapshot.registry.tools[local],second);
    }
  }
});

test('a V2 LAN install verifies the unmodified signed manifest after displaying local status', async t=>{
  const dir = await mkdtemp(path.join(os.tmpdir(),'lan-contract-'));
  const host = createOfficialPluginStore({directory:path.join(dir,'host'),publicKey,fetchPackage:()=>assert.fail()});
  const client = createOfficialPluginStore({directory:path.join(dir,'client'),publicKey,fetchPackage:()=>assert.fail()});
  t.after(async()=>{await host.library.stop(); await rm(dir,{recursive:true,force:true});});
  const {bytes,item}=await build('1.0.0');
  await writeFile(path.join(dir,'official-plugins.json'),JSON.stringify(proof(item)));
  await writeFile(path.join(dir,item.filename),bytes);
  await host.setOfflineFolder(dir);
  const socket=http.createServer(), ip='127.0.0.1';
  await listen(socket,0,ip);
  const {port}=socket.address();
  await closeListener(socket);
  const {addresses:[address]}=await host.library.start({folder:await host.offlineFolder(),host:ip,port});
  const scan=await client.library.scan(address);
  assert.equal(scan.packages[0].plugin.status,'available');
  scan.packages[0].plugin.status='disabled';
  await client.library.install({address,id,sha256:item.sha256});
  assert.ok(client.has(id));
  assert.equal((await client.library.scan(address)).packages[0].plugin.status,'enabled');
});

test('signed v2 offline installation, live authorization, upgrade, rollback and uninstall without a local catalog', async t=>{
  const dir = await mkdtemp(path.join(os.tmpdir(),'contract-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store = createOfficialPluginStore({directory:path.join(dir,'profile'),publicKey,fetchPackage:()=>assert.fail()});
  assert.deepEqual(store.list(),[]);
  async function install(pkg,item=pkg.item) {
    await writeFile(path.join(dir,'official-plugins.json'),JSON.stringify(proof(item)));
    const file = path.join(dir,item.filename);
    await writeFile(file,pkg.bytes);
    return store.importFile(file);
  }
  await assert.rejects(install(await build('1.0.0',{assets:{files:['tool.js','missing.js'], web:['missing.js']}})),/清单/);
  assert.equal(store.has(id),false);
  const first = await build('1.0.0',{assets:{files:['tool.js'],web:[]}});
  await install(first);
  assert.equal(store.snapshot().desktop[0].fields[0].default,'3');
  assert.equal(store.snapshot().registry.tools[id],id);
  const events=[];
  let allowed=false;
  const ctx={surface:'portal',session:()=>({principal:'A',allows:(publisher,logical,path,p)=>allowed &&
    publisher==='suyh1' && logical===id && path===entry && p==='convert'}),audit:e=>events.push(e)};
  const call=(op,fn)=>store.invoke(id,op,{principal:'B'},ctx,fn);
  await assert.rejects(call('run',assert.fail),/授权/);
  allowed=true;
  assert.equal(await call('run',({principal})=>principal),'A');
  await assert.rejects(call('unknown',assert.fail),/授权/);
  await assert.rejects(call('run',({authorize})=>{allowed=false;authorize()}),/授权/);
  assert.equal(events.length,4);
  const next = await build('1.1.0',{category:'example.revised'});
  await assert.rejects(install(next,{...next.item,permissions:[]}));
  await assert.rejects(install(next,{...next.item,description:'wrong'}),/不一致/);
  assert.equal(store.current(id).version,'1.0.0');
  await install(next);
  assert.equal(store.current(id).version,'1.1.0');
  assert.equal(store.list()[0].rollbackVersion,'1.0.0');
  await assert.rejects(store.change(id,'rollback',{...store.list()[0],rollbackVersion:'2.0.0'}));
  await assert.rejects(call('run',assert.fail),/授权/);
  const renamed=await build('2.0.0',{logicalId:'unrelated'});
  await assert.rejects(install(renamed),/身份/);
  assert.equal(filterCatalog([store.current(id)],{categories:['example.revised']}).length,1);
  await store.change(id,'disable');
  assert.equal(store.snapshot().desktop.length,0);
  await assert.rejects(call('run',assert.fail));
  await store.change(id,'enable');
  await store.change(id,'rollback');
  assert.equal(store.current(id).sha256,first.item.sha256);
  assert.equal(store.list()[0].rollbackVersion,undefined);
  await assert.rejects(store.change(id,'rollback'));
  await store.change(id,'uninstall');
  assert.deepEqual(store.list(),[]);
});

test('v2 rejects forged metadata, invalid categories and catalogs above 256 KiB',async()=>{
  const {item}=await build('1.0.0');
  const data=proof(item);
  data.plugins[0].name='changed';
  assert.throws(()=>validateCatalog(data,publicKey),/签名/);
  for (const bad of [{category:'parent'},{primaryEntry:'tools/other'},{publisher:'unknown'},{entryOverrides:{other:{}}}])
    assert.throws(()=>validateCatalog(proof({...item,...bad}),publicKey));
  const pad='x'.repeat(catalogLimit-Buffer.byteLength(JSON.stringify(proof({...item,description:''}))));
  assert.equal(validateCatalog(proof({...item,description:pad}),publicKey).length,1);
  assert.throws(()=>validateCatalog(proof({...item,description:pad+'x'}),publicKey),/大小/);
});

test('signed workspace fields default closed, intersect with the visitor and stay bound to their provider',async()=>{
  const { emptySharingServices, sharingServices, visitorServices, restoredServices, sessionServices } =
    await import('../shared/sharing.mjs');
  const declarations = { review: { id:'review', owner:'publisher/sample', permissions:[{key:'publish-own'}] } };
  const services = emptySharingServices(declarations);
  assert.deepEqual(services.review,{enabled:false,'publish-own':false});
  services.review.enabled=true;
  const visitor=sharingServices({services}, declarations);
  services.review['publish-own']=true;
  assert.equal(visitorServices(services, visitor).review['publish-own'],false);
  assert.deepEqual(sessionServices({services}), services);
  assert.throws(()=>sharingServices({services}));
  const saved={services,providers:{review:declarations.review.owner}};
  assert.deepEqual(restoredServices(saved,declarations), services);
  assert.equal(restoredServices(saved,{}).review,undefined);
  saved.providers.review='new/sample';
  assert.equal(restoredServices(saved,declarations).review.enabled,false);
  services.review.injected=true;
  assert.throws(()=>sharingServices({services}, declarations));
  for(const key of ['enabled','constructor','__proto__'])
    assert.throws(()=>emptySharingServices([{id:'review',permissions:[{key}]}]));
});

test('public assets must be explicit, local, backend paths are never served',()=>{
  const files=['preview/worker.mjs','model/weights.onnx','server/main.mjs','addon.node','package.json'];
  validateAssets({files,web:files.slice(0,2)});
  for(const value of [...files.slice(2),'extra.js','../request.js','plugin.json','https://remote/worker.js'])
    assert.throws(()=>validateAssets({files,web:[value]}));
  for(const value of ['../escape','server/CON','MODEL/weights.onnx','plugin.json','a//b'])
    assert.throws(()=>validateAssets({files:[...files,value],web:[]}));
});

test('signed capabilities guard upgrades, removal, cycles and optional entries',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'dependency-'));
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:3}));
  const store=createOfficialPluginStore({directory:path.join(dir,'profile'), publicKey, fetchPackage:()=>assert.fail()});
  const provider=id+'-provider', consumer=id+'-consumer', other=id+'-other', widget=id+'-view';
  async function install(key,version,extra={}) {
    const tools=[key,...(key===other?[widget]:[])];
    const {item,bytes}=await build(version,{id:key, logicalId:key, primaryEntry:'tools/'+key,tools,contributes:{tools},
      desktop:tools.map(id=>({id,group:'tools',name:id})),permissions:[],actions:[],...extra});
    const file=path.join(dir,item.filename);
    await writeFile(file,bytes);
    await writeFile(path.join(dir,'official-plugins.json'),JSON.stringify(proof(item)));
    await store.importFile(file);
  }
  const provided={provides:[{id:'palette',version:3}]};
  const need={id:'palette',min:2,max:3,optional:false};
  const dependent={provides:[{id:'ink',version:1}],requires:[need]};
  await assert.rejects(install(consumer,'1.0.0',dependent),/palette/);
  await install(other,'1.0.0',{requires:[{...need,optional:true,entries:['tools/'+widget]}]});
  assert.ok(store.has(other));
  assert.equal(store.snapshot().registry.tools[widget],undefined);
  await assert.rejects(install(widget,'1.0.0',{logicalId:other}),/其他插件/);
  await install(provider,'1.0.0',provided);
  assert.equal(store.snapshot().registry.tools[widget],other);
  await install(consumer,'1.0.0',dependent);
  await assert.rejects(install(id+'-duplicate','1.0.0',provided),/冲突/);
  await assert.rejects(install(provider,'1.1.0',{provides:[{id:'palette',version:4}]}),/palette/);
  await assert.rejects(install(provider,'1.1.0',{...provided,requires:[{id:'ink',min:1,max:1,optional:false}]}),/循环/);
  for (const action of ['disable','uninstall']) await assert.rejects(store.change(provider,action),/palette/);
  assert.equal(store.current(provider).version,'1.0.0');
  assert.ok(store.has(consumer));
  await store.change(consumer,'disable');
  await store.change(provider,'disable');
  assert.equal(store.snapshot().registry.tools[widget],undefined);
  assert.ok(store.has(other));
  await assert.rejects(store.change(consumer,'enable'),/palette/);
  await store.change(provider,'enable');
  await store.change(consumer,'enable');
  assert.equal(store.snapshot().registry.tools[widget],other);
  await writeFile(store.file(provider,'tool.js'),'damaged');
  assert.equal(store.has(consumer),false);
  assert.match(store.list().find(p=>p.id===consumer).dependencyError,/palette/);
  assert.equal(store.snapshot().registry.tools[widget],undefined);
});

test('conditional controls require an unconditional selector and a declared value', async()=>{
  const {item}=await build('1.0.0');
  const fields=item.desktop[0].fields;
  fields.push({key:'mode',label:'模式',default:'single',entries:[['single','单个'],['many','多个']]});
  fields[0].hideWhen={key:'mode',value:'single'};
  validateDeclaration(item);
  for(const key of ['missing','count','mode']) {
    fields[0].hideWhen={key,value:'other'};
    assert.throws(()=>validateDeclaration(item),/hideWhen/);
  }
});

test('portal routes must belong to an advertised slot and cannot duplicate an operation', async () => {
  const {item}=await build('1.0.0',{contributes:{tools:[id],features:['illustration']}});
  const rule={group:'features',slot:'illustration',section:'projects',grants:['approve-sample'],routes:['illustrate']};
  const owner={...item,portalAccess:[rule]};
  validateDeclaration(owner);
  assert.throws(()=>validateVariants([owner,{...owner,id:'other',logicalId:'other'}]),/duplicate operation/);
  for(const bad of [{slot:'unowned'},{section:'../outside'},{group:'tools'},{grants:['approve-sample','approve-sample']},{routes:['bad/route']}]) {
    assert.throws(()=>validateDeclaration({...item,portalAccess:[{...rule,...bad}]}),/portalAccess/);
  }
  assert.throws(()=>validateDeclaration({...item,portalAccess:[rule,{...rule}]}),/portalAccess/);
});

test('session schemas bind to their own slot and reject malformed options before registration', async()=>{
  const {item}=await build('1.0.0',{kind:'protocol',contributes:{tools:[id],protocols:['sample']}});
  const profile={slot:'sample',kind:'terminal',name:'Sample',detail:'Example',title:'Setup',port:2222,fields:[
    {key:'length',label:'Length',min:1,max:5,default:3}]};
  const check = (...sessionProfiles)=>validateDeclaration({...item,sessionProfiles});
  check(profile);
  assert.throws(()=>check(profile,profile),/sessionProfiles/);
  for(const override of [{slot:'foreign'},{port:0},{kind:'other'},{kind:'device'},{localRoutes:['save']},
    {fields:[...profile.fields,...profile.fields]},{fields:[{...profile.fields[0],key:'password'}]},
    {fields:[{...profile.fields[0],default:6}]},{fields:[{...profile.fields[0],choices:[{label:'three',value:'3'}]}]}]) {
    assert.throws(()=>check({...profile,...override}),/sessionProfile/);
  }
});

test('protocol operations enforce declared ownership, body limits and scopes',async()=>{
  const {item}=await build('1.0.0',{contributes:{tools:[id],protocols:['sample']},service:{}});
  item.permissions.push({id:'read-sample',label:'Read sample',risk:'read'});
  const grant={group:'protocols',slot:'sample',section:'lan-hosts',grants:['read-sample'],routes:['read-sample']};
  const valid={mode:'binary',maxBytes:512};
  const check=(operation,rule=grant)=>validateDeclaration({...item,portalAccess:[{...rule,operations:{'read-sample':operation}}]});
  check(valid);
  const sample={...item,portalAccess:[grant]};
  assert.throws(()=>validateDeclaration({...sample,permissions:[]}),/portalAccess.grants/);
  assert.throws(()=>check({...valid,grants:['foreign']}),/portalAccess.grants/);
  check({...valid,grants:['files']});
  assert.throws(()=>validateVariants([sample,{...sample,id:'second',logicalId:'second',portalAccess:[{...grant,routes:['read-second']}]}]),/duplicate grant/);
  for (const bad of [{mode:'other'},{maxBytes:0},{maxBytes:16_100_001},{grants:['../name']},{audit:1}])
    assert.throws(()=>check({...valid,...bad}),/portalAccess/);
  assert.throws(()=>check(valid,{...grant,routes:[]}),/portalAccess/);
  assert.throws(()=>check(valid,{...grant,grants:[]}),/portalAccess/);
});

test('browser palette consent is per entry, bound to one installed digest, and never inherited',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'visual-contract-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const store=createOfficialPluginStore({directory:path.join(dir,'data'),publicKey,fetchPackage:()=>assert.fail()});
  const key=id+'-style',kind='theme';
  const offer={id:key,name:'试用主题',tokensVersion:1,light:'tokens/day.json',dark:'tokens/night.json',surfaces:['desktop','portal']};
  const colors={bg:'#ffffff',surface:'#ffffff',text:'#111111',line:'#dddddd',muted:'#222222',accent:'#123456','accent-ink':'#ffffff'};
  async function install(version,day=colors) {
    const manifest={format:2,publisher:'suyh1',logicalId:key,id:key,version,kind,capability:kind+'-v1',apiVersion:1,
      platforms:['all'],name:'试用主题',nameEn:'Palette',description:'示例说明',icon:'palette',
      category:'example.new',categoryName:'新分类',categoryEn:'New',taxonomyVersion:'3.1',domains:['sample'],outcome:'试用颜色',
      contributes:{themes:[offer]},primaryEntry:'themes/'+key,themePreviews:[{id:key,light:day,dark:colors}]};
    const writer=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false});
    await writer.add('plugin.json',new TextReader(JSON.stringify(manifest)));
    for(const name of [offer.light,offer.dark])await writer.add(name,new TextReader(JSON.stringify(colors)));
    const bytes=await writer.close();
    const filename=key+'-'+version+'.devkit-plugin';
    const item={...manifest,filename,url:pluginBase+filename,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    await writeFile(path.join(dir,'official-plugins.json'),JSON.stringify(proof(item)));
    await writeFile(path.join(dir,filename),bytes);
    await store.importFile(path.join(dir,filename));
    return item.sha256;
  }
  for(const change of [{bg:'url(https://invalid.example)'},{text:'#ffffff'},{finish:'raised'}]) {
    await assert.rejects(install('1.0.0',{...colors,...change}));
    assert.equal(store.snapshot().extensions,undefined);
  }
  await assert.rejects(install('1.0.0',{...colors,bg:'#eeeeee'}),/预览与安装包配色不一致/);
  assert.equal(store.snapshot().extensions,undefined);
  const revision=await install('1.0.0');
  const request={id:key,entry:key,revision,surfaces:['portal']};
  const access=()=>store.snapshot().extensions[0].sharedWith;
  assert.deepEqual(access(),[]);
  await assert.rejects(store.shareTheme({...request,surfaces:['transfer']}));
  await store.shareTheme(request);
  assert.deepEqual(access(),['portal']);
  await install('1.0.1');
  assert.deepEqual(access(),[]);
  await assert.rejects(store.shareTheme(request));
  await store.change(key,'rollback');
  assert.deepEqual(access(),[]);
});

test('toolbar mounts must own the feature and require terminal access for every guest projection',async()=>{
  const {item}=await build('1.2.0');
  const {tools,desktop,permissions,actions,...base}=item;
  const view={slot:id,mount:'terminal.toolbar',component:'SampleActions'};
  const access={section:'lan-hosts',group:'features',slot:id,grants:['terminal'],routes:[]};
  const spec={...base,kind:'workspace',capability:adapterTypes.panel,apiVersion:4,contributes:{features:[id],workspaces:[]},
    primaryEntry:'features/'+id,featureViews:[view],portalAccess:[access]};
  validateDeclaration(spec);
  for(const patch of [{slot:'unclaimed'},{component:'constructor'},{mount:'html'},{script:'alert(1)'}])
    assert.throws(()=>validateDeclaration({...spec,featureViews:[{...view,...patch}]}));
  for (const patch of [{grants:[]},{section:'projects'}])
    assert.throws(()=>validateDeclaration({...spec,portalAccess:[access,{...access,...patch}]}));
});

test('only installed revisions describe config files, including disabled packages', async t => {
  const { configGuide } = await import('../shared/config-directory.mjs');
  const dir = await mkdtemp(path.join(os.tmpdir(),'guide-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const folder = 'demo', title = '示例', files = { 'sample-*.json':'已保存的条目' };
  const guide = {folder,title,files,restoreNotice:'检查恢复的内容'};
  const {bytes,item} = await build('1.0.0',{configGuide:[guide]});
  for (const invalid of [{folder:'../demo'}, {title:'x\ncommand'}, {files:{'../x':'bad'}}, {restoreNotice:'x'.repeat(241)}]) {
    assert.throws(()=>validateDeclaration({...item,configGuide:[{...guide,...invalid}]}),/configGuide/);
  }
  const catalogFile = path.join(dir,'official-plugins.json');
  await writeFile(catalogFile,JSON.stringify(proof(item)));
  const store = createOfficialPluginStore({directory:path.join(dir,'store'),catalogFile,publicKey});
  const supplied = () => configGuide(store.list()).filter(g=>g.provider === id);
  assert.deepEqual(supplied(),[]);
  await writeFile(path.join(dir,item.filename),bytes);
  await store.importFile(path.join(dir,item.filename));
  assert.deepEqual(supplied(),[{path:'demo/',title,files,provider:id}]);
  await store.change(id,'disable');
  assert.equal(supplied().length,1);
  const { prepareProjectConfigs } = await import('./project-configs.mjs');
  const newer = await build('2.0.0', {configGuide:[{...guide, title:'后续版本'}]});
  await writeFile(catalogFile, JSON.stringify(proof(newer.item)));
  const startup = createOfficialPluginStore({directory:path.join(dir,'store'),catalogFile,publicKey});
  const configs = path.join(dir,'configs');
  const instructions = async () => {
    await prepareProjectConfigs(configs, [], { ...startup, list: () => assert.fail('full verification before warmup') });
    return readFile(path.join(configs,'README.txt'), 'utf8');
  };
  const text = await instructions();
  assert.match(text, /demo\/  示例/);
  assert.doesNotMatch(text, /后续版本/);
  const marker = path.join(dir,'store',id+'.json');
  const original = await readFile(marker, 'utf8');
  const record = JSON.parse(original);
  record.proof.signature = 'invalid';
  await writeFile(marker, JSON.stringify(record));
  assert.doesNotMatch(await instructions(), /demo\//);
  await writeFile(marker, original);
  await store.change(id,'uninstall');
  assert.deepEqual(supplied(),[]);
  assert.doesNotMatch(await instructions(), /demo\//);
});
