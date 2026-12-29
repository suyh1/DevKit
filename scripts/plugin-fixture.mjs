import { createHash } from 'node:crypto';
import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { libraryName } from '../shared/plugin-catalog-v3.mjs';
// Locally generated, non-publishable adapters exercise registration without a release catalog.
import { pluginBase } from '../server/plugin-catalog.mjs';
import { publicKey, signedCatalog } from './sign-fixture.mjs';
export { publicKey, signedCatalog };
export { onlineFixture } from './sign-fixture.mjs';

const targets=['win32-x64','linux-x64','linux-arm64','darwin-arm64'];
const entries=new Map();
function define(id,kind,apiVersion,capability,contributes,extra={}) {
  const member = {tool:'tool.js',workspace:'ui.js',driver:'server/driver.mjs',protocol:'server/driver.mjs',
    runtime:'runtime.gz',enhancement:'worker.js'}[kind];
  entries.set(id,{id,name:id,nameEn:id,description:'test',category:'example.sample',categoryName:'示例',categoryEn:'Sample',
    format:2,publisher:'suyh1',taxonomyVersion:'1.0',domains:['sample'],outcome:'Test the sample',
    icon:'sample',kind,apiVersion,capability,contributes,platforms:['all'],assets:{files:[member],web:[]},...extra});
}
for(const [id,tools] of [['echo',['echo-inspect']],['cleaner',['cleaner']],['gallery',['alpha','beta','gamma']]])
  define(id,'tool',3,adapterTypes.worker,{tools},{tools});
for(const [id,workspaces] of [['duo',['notes','articles']],['panel',['panel']],['clockwork',['clockwork']],['board',['board']]])
  define(id,'workspace',4,adapterTypes.panel,{workspaces});
define('streamer','protocol',4,'streamer-v1',{protocols:['streamer']});
define('sketch','renderer',1,'sketch-v1',{tools:['sketch-diagram']},{assets:{files:['sketch.min.js'],web:['sketch.min.js']}});
define('matcher','enhancement',2,adapterTypes.search,{features:[adapterTypes.search]});
for (const target of targets) {
  define('socket-driver-'+target,'driver',4,'socket-driver-v1',{protocols:['sample-socket']},{platforms:[target],logicalId:'socket-driver'});
  if(target!=='darwin-arm64') define('agent-runtime-'+target,'runtime',1,adapterTypes.nodeRuntime,{features:[adapterTypes.nodeRuntime]},
    {platforms:[target],logicalId:'agent-runtime',nodeVersion:'24.1.0',nodeSha256:'e'.repeat(64)});
}
export function pluginManifest(id,version,overrides={}) {
  const item=entries.get(id);
  if(!item) throw Error('Missing fixture: '+id);
  const manifest = {...structuredClone(item),version,...overrides};
  manifest.logicalId ??= manifest.id;
  const [group, values] = Object.entries(manifest.contributes ?? item.contributes)[0];
  manifest.primaryEntry ??= group + '/' + values[0];
  return manifest;
}
export function fixtureCatalog() {
  return JSON.parse(signedCatalog(...[...entries.keys()].map(id=>{
    const version='1.2.0',filename=id+'-'+version+'.devkit-plugin';
    return {...pluginManifest(id,version),filename,sha256:createHash('sha256').update(id).digest('hex'),size:42,url:pluginBase+filename};
  })));
}

// Exercise actual deployment in a clean host checkout with its own Node binary.
export async function localRuntime(folder) {
  const {readFile,writeFile}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const {createHash}=await import('node:crypto');
  const {gzipSync}=await import('node:zlib');
  const {default:JSZip}=await import('jszip');
  const hash=data=>createHash('sha256').update(data).digest('hex');
  const node=await readFile(process.execPath),zip=new JSZip();
  const id='agent-runtime-'+process.platform+'-'+process.arch, version='1.0.0';
  const manifest=pluginManifest(id,version,{nodeVersion:process.versions.node,nodeSha256:hash(node)});
  zip.file('plugin.json',JSON.stringify(manifest));
  zip.file('runtime.gz',gzipSync(node));
  const bytes=await zip.generateAsync({type:'nodebuffer'});
  const filename=id+'-'+version+'.devkit-plugin',archive=join(folder,filename);
  const catalogFile=join(folder,libraryName);
  await writeFile(archive,bytes);
  await writeFile(catalogFile,signedCatalog({...manifest,filename,size:bytes.length,sha256:hash(bytes)}));
  return {archive,options:{catalogFile,publicKey}};
}
