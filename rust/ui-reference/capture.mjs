import electron from 'electron';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareDesktop, root } from '../../scripts/desktop-files.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, 'artifacts', 'rust-ui-fidelity');
const temporary = await mkdtemp(path.join(os.tmpdir(), 'devkit-ui-reference-'));
try {
  const stage = process.env.DEVKIT_REFERENCE_STAGE || (await prepareDesktop(process.platform, process.arch, path.join(temporary, 'stage'))).staging;
  await mkdir(output, { recursive: true });
  const cases = process.argv.slice(2);
  for (const name of cases.length ? cases : ['1080-light','390-light','1080-dark','390-dark']) {
    if (!/^(1080|390)-(light|dark)$/.test(name)) throw new Error('Unknown reference size or theme');
    const profile = path.join(temporary, name);
    await mkdir(profile);
    const env = {...process.env, DEVKIT_REFERENCE_STAGE:stage, DEVKIT_REFERENCE_OUT:output, DEVKIT_REFERENCE_CASE:name,
      DEVKIT_PREVIEW_PROFILE:profile, DEVKIT_DEV_ROOT:profile};
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electron,[path.join(dir,'electron.cjs')],{env,stdio:'inherit',windowsHide:true});
    const [status] = await once(child,'exit');
    if (status !== 0) throw new Error(`Capture failed for ${name} with exit status ${status}`);
  }
} finally {
  await rm(temporary,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
