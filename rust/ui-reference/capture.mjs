import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sameDependencyLock from './dependency-lock.cjs';

const baseline = '617a1cc00e2e55df90928993c3e7333c575fe8ce';
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../..');
const output = path.join(root, 'artifacts', 'rust-ui-fidelity');
const inputs = ['src', 'server', 'shared', 'public', 'build/icons', 'scripts', 'electron',
  'docs/apache-guacamole-license.md', 'LICENSE', 'package.json', 'package-lock.json',
  'index.html', 'portal.html', 'transfer.html', 'app-icon.svg', 'tsconfig.json', 'vite.config.ts'];
const allCases = ['1080-light', '390-light', '1080-dark', '390-dark'];
const smallDisplayCases = ['960x560-light', '390x560-light', '960x560-dark', '390x560-dark'];
const candidate = process.argv.includes('--candidate');
const cardsMotion = process.argv.includes('--cards-motion');
const args = process.argv.slice(2).filter(arg => arg !== '--candidate' && arg !== '--cards-motion');
const defaults = process.env.DEVKIT_UI_COMPACT_DISPLAY === '1' && !cardsMotion ? smallDisplayCases : allCases;
const cases = [...new Set(args.length ? args : defaults)];
if (cases.some(name => ![...allCases, ...smallDisplayCases].includes(name))) throw new Error('Unknown reference case');

async function run(program, args, cwd, env = process.env) {
  const child = spawn(program, args, { cwd, env, stdio: 'inherit', windowsHide: true });
  const [status] = await once(child, 'exit');
  if (status !== 0) throw new Error(`${path.basename(program)} exited with ${status}`);
}

const temporary = await mkdtemp(path.join(os.tmpdir(), 'devkit-ui-reference-'));
const source = path.join(temporary, 'source');
const destination = candidate ? path.join(output, 'candidate') : output;
const moduleDir = path.join(source, 'node_modules');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  await mkdir(source);
  if (candidate) {
    for (const name of inputs) {
      const target = path.join(source, name);
      await mkdir(path.dirname(target), { recursive: true });
      await cp(path.join(root, name), target, { recursive: true });
    }
  } else {
    const archive = path.join(temporary, 'base.tar');
    await run('git', ['archive', '--format=tar', '-o', archive, baseline, '--', ...inputs], root);
    // Git Bash tar interprets an absolute Windows drive name as a remote archive.
    await run('tar', ['-xf', path.basename(archive), '-C', path.basename(source)], temporary);
  }

  // Version text is visible in two places. Compare the original UI with the same
  // release metadata as the candidate, without masking any pixels or editing UI code.
  const packageFile = path.join(source, 'package.json');
  const manifest = JSON.parse(await readFile(packageFile, 'utf8'));
  const sourceVersion = manifest.version;
  const displayVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
  if (!candidate && sourceVersion !== displayVersion) {
    await writeFile(packageFile, JSON.stringify({ ...manifest, version: displayVersion }, null, 2) + '\n');
  }

  // Each actual package is reused. Vite's hidden cache/config directories remain private.
  const lock = await readFile(path.join(source, 'package-lock.json'));
  const sharedLock = await readFile(path.join(root, 'package-lock.json'));
  const sameDeps = sameDependencyLock(lock, sharedLock);
  if (sameDeps) {
    await mkdir(moduleDir);
    for (const entry of await readdir(path.join(root,'node_modules'),{withFileTypes:true})) {
      if (!entry.name.startsWith('.') && (entry.isDirectory() || entry.isSymbolicLink())) {
        await symlink(path.join(root,'node_modules',entry.name),path.join(moduleDir,entry.name),'junction');
      }
    }
  } else {
    const npm = process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : 'npm';
    const args = process.platform === 'win32' ? ['/d','/c','npm','ci','--no-audit','--no-fund'] : ['ci','--no-audit','--no-fund'];
    await run(npm, args, source);
  }

  const require = createRequire(path.join(source, 'package.json'));
  const resolveBin = (packageName, bin) => path.join(path.dirname(require.resolve(packageName + '/package.json')), bin);
  await run(process.execPath, [resolveBin('typescript','bin/tsc'), '--noEmit'], source);
  await run(process.execPath, [resolveBin('vite','bin/vite.js'), 'build', '--logLevel', 'warn'], source);

  if (sameDeps) {
    // prepareDesktop reads each package below source/node_modules by its real name.
    await rename(moduleDir,path.join(temporary,'build-module-view'));
    await symlink(path.join(root, 'node_modules'), moduleDir, 'junction');
  }
  const {prepareDesktop} = await import(pathToFileURL(path.join(source, 'scripts/desktop-files.mjs')));
  const {staging} = await prepareDesktop(process.platform, process.arch, path.join(temporary, 'stage'));
  const electron = require('electron');
  const provenance = {
    kind: candidate ? 'candidate' : 'baseline',
    revision: candidate ? execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim() : baseline,
    source: candidate ? 'working-tree' : 'git-archive',
    sourceVersion, displayVersion,
    lockSha256: hash(lock),
    mainSha256: hash(await readFile(path.join(staging,'main.cjs'))),
    preloadSha256: hash(await readFile(path.join(staging,'preload.cjs'))),
    overviewSha256: hash(await readFile(path.join(source,'src/Overview.tsx'))),
  };
  if (candidate) {
    const wasm = await readFile(path.join(source,'src/wasm/home_bg.wasm'));
    const encoded = wasm.toString('base64');
    const assets = path.join(staging,'dist/assets');
    const chunks = [];
    for (const filename of await readdir(assets)) {
      if (filename.endsWith('.js') && (await readFile(path.join(assets,filename),'utf8')).includes(encoded)) chunks.push(filename);
    }
    if (!chunks.length) throw Error('Homepage Wasm from the candidate source is missing from the built frontend');
    provenance.homeWasm = {sha256:hash(wasm),bytes:wasm.length,chunks};
  }
  await mkdir(destination, { recursive: true });
  const results = [];
  for (const name of cases) {
    const profile = path.join(temporary, name);
    await mkdir(profile);
    const env = {...process.env, DEVKIT_REFERENCE_STAGE:staging, DEVKIT_REFERENCE_OUT:destination, DEVKIT_REFERENCE_CASE:name,
      DEVKIT_REFERENCE_BASE:output, DEVKIT_REFERENCE_REVISION:baseline, DEVKIT_REFERENCE_SOURCE:JSON.stringify(provenance),
      DEVKIT_PREVIEW_PROFILE:profile, DEVKIT_DEV_ROOT:profile};
    delete env.ELECTRON_RUN_AS_NODE;
    if (cardsMotion) {
      for (const preference of ['no-preference', 'reduce']) {
        const motionProfile = path.join(profile, preference);
        await mkdir(motionProfile);
        await run(electron, [path.join(dir,'dev/cards-motion.cjs')], source, {
          ...env, DEVKIT_MOTION_PREFERENCE: preference, DEVKIT_PREVIEW_PROFILE: motionProfile, DEVKIT_DEV_ROOT: motionProfile,
        });
      }
    } else {
      await run(electron, [path.join(dir,'electron.cjs')], source, env);
    }
    if (candidate && !cardsMotion) {
      const report = JSON.parse(await readFile(path.join(destination, 'candidate-' + name + '.json'),'utf8'));
      results.push({ name, ...report.baselineComparison });
    }
  }
  if (candidate && !cardsMotion) {
    const summary = { baseline, cases: results, changedPixels: results.reduce((sum,r)=>sum+r.changedPixels,0) };
    await writeFile(path.join(destination,'comparison.json'),JSON.stringify(summary,null,2)+'\n');
    if (summary.changedPixels) throw Error(`Full-window comparison found ${summary.changedPixels} differing pixels`);
  }
} finally {
  await rm(temporary, { recursive:true, force:true, maxRetries:5, retryDelay:300 });
}
