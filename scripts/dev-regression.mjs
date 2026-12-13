// Cross-repo regression runner. Never loads the user's profile or a public release.
import {mkdir,mkdtemp,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import electron from 'electron';
import {buildPlugins} from './dev-plugins.mjs';
import {loadDevHost,buildDevDesktop} from './dev-plugin-host.mjs';
import {prepareDevPlugins} from './dev-plugin-fixture.mjs';
import {runDesktop} from './desktop-process.mjs';

const mode=process.argv[2] || 'design';
const repo=path.resolve(process.env.DEVKIT_PLUGINS_REPO || '../DevKit-Plugins');
const { selectedSuite }=await import(pathToFileURL(path.join(repo,'scripts/desktop/plan.mjs')));
const selection=selectedSuite(mode);
if(!selection && !['design','portal','logs','config-restart','suite','basic-tools','analysis','collab','sharing-settings','navigation','shared-flows','search','tool-plugins','sessions','offline-plugins','workspace-plugins'].includes(mode))throw Error('Unknown regression');
const suite=process.argv[3];
if(mode==='suite'&&!/^[a-z][a-z0-9-]+$/.test(suite??''))throw Error('Expected plugin regression suite name');
const sessionDir=await mkdtemp(path.join(tmpdir(),'devkit-regression-'));
await mkdir(path.resolve('artifacts/electron-smoke'),{recursive:true});
const output=await mkdtemp(path.resolve('artifacts/electron-smoke/run-'));
try {
  const ids=(await readdir(path.join(repo,'plugins'),{withFileTypes:true})).filter(d=>d.isDirectory()).map(d=>d.name);
  const buildDir=path.join(sessionDir,'build');
  await buildPlugins(repo,buildDir,ids);
  const fixture=await prepareDevPlugins({buildDir,sessionDir,ids,loadHost:options=>loadDevHost({...options,simulateLibrary:['offline-plugins','config-restart'].includes(mode)})});
  await buildDevDesktop(fixture);
  const env={...process.env,DEVKIT_PLUGINS_REPO:repo,DEVKIT_TEST_OUTPUT:output,DEVKIT_TEST_APP:fixture.staging,DEVKIT_DEV_CATALOG:fixture.catalogFile,
    DEVKIT_TEST_PACKAGES:fixture.packagesDir,DEVKIT_TEST_TOOL_PACKAGES:JSON.stringify(fixture.plugins.filter(p=>p.kind==='tool' || (['basic-tools','analysis'].includes(mode) && p.contributes.tools?.length) || (!['search','tool-plugins'].includes(mode) && p.kind==='enhancement')).map(p=>p.id)),
    DEVKIT_TEST_WORKSPACE_PACKAGES:JSON.stringify(fixture.plugins.filter(p=>p.contributes.workspaces?.length || p.contributes.protocols?.length || (mode==='suite' && p.kind==='resource') || (mode==='sessions' && p.featureViews?.length)).map(p=>p.id)),
    ...(selection ?? {['DEVKIT_TEST_'+mode.replaceAll('-','_').toUpperCase()+'_ONLY']:'1'}),
    DEVKIT_TEST_WITHOUT_SHARING_SETTINGS:mode==='design'?'1':''};
  if(mode==='suite') env.DEVKIT_TEST_SUITE_NAME=suite;
  if(mode==='config-restart') {
    // Restore inventory contains recommendations only. Begin with an empty store.
    delete env.DEVKIT_TEST_TOOL_PACKAGES;
    delete env.DEVKIT_TEST_WORKSPACE_PACKAGES;
    env.DEVKIT_TEST_RESTART_INSTALLATION=await mkdtemp(path.join(output,'restore-restart-'));
  }
  if(mode==='portal') env.DEVKIT_PORTAL_LOOPBACK='1';
  delete env.ELECTRON_RUN_AS_NODE;
  console.log(mode,output,env.DEVKIT_TEST_TOOL_PACKAGES,env.DEVKIT_TEST_WORKSPACE_PACKAGES);
  process.exitCode=await runDesktop(electron,[path.resolve(mode==='portal'?'electron/portal-smoke.cjs':'electron/smoke.check.cjs')],{stdio:'inherit',env,windowsHide:true});
} finally {
  await rm(sessionDir,{recursive:true,force:true,maxRetries:3});
}
