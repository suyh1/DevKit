import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import electron from 'electron';
import { resolve } from 'node:path';

const server = await createServer({ server: { host:'127.0.0.1', port:0, hmr:false, watch:null }, logLevel:'error' });
try {
  await server.listen();
  const env = { ...process.env, DEVKIT_LAYOUT_URL:server.resolvedUrls.local[0], DEVKIT_LAYOUT_OUTPUT:process.argv[2] || '' };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [resolve('electron/layout-regression.cjs')], { env, stdio:'inherit', windowsHide:true });
  process.exitCode = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', code => resolve(code ?? 1)); });
} finally {
  await server.close();
}
