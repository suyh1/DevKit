import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from 'vite';
import electron from 'electron';
import { runDesktop } from './desktop-process.mjs';
import { prepareUI } from './ui-sources.mjs';

await prepareUI();
const directory = await mkdtemp(resolve(tmpdir(), 'devkit-effects-'));
try {
  await build({
    configFile: false, publicDir: false, base: './', logLevel: 'warn',
    build: {
      outDir: directory, cssCodeSplit: false,
      rollupOptions: {
        input: resolve('test/ui-effects.tsx'),
        output: { entryFileNames: 'check.js', assetFileNames: '[name][extname]' },
      },
    },
  });
  await writeFile(resolve(directory, 'index.html'),
    '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="./style.css"><div id="root"></div><script type="module" src="./check.js"></script>');
  const env = { ...process.env, DEVKIT_EFFECTS_TEST: directory };
  delete env.ELECTRON_RUN_AS_NODE;
  process.exitCode = await runDesktop(electron, [resolve('electron/ui-effects.check.cjs')], { env, stdio:'inherit', windowsHide:true });
} finally {
  await rm(directory, { recursive:true, force:true });
}
