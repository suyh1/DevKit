import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const workspace = path.join(root, 'rust');
const target = 'wasm32-unknown-unknown';
const temp = await mkdtemp(path.join(tmpdir(), 'devkit-bindgen-'));
try {
  execFileSync('cargo', ['build', '--locked', '--release', '--target', target], { cwd: workspace, stdio: 'inherit' });
  for (const [crate, folder, name, types] of [
    ['devkit_tools', 'src/wasm', 'tools', true],
    ['devkit_hash', 'src/wasm', 'hash', true],
    ['devkit_text_binding', 'src/wasm', 'text', true],
    ['devkit_home_binding', 'src/wasm', 'home', true],
    ['devkit_clipboard_binding', 'src/wasm', 'clipboard', true],
    ['devkit_geo_binding', 'src/wasm', 'geo', true],
    ['devkit_ssh_agent', 'server', 'ssh-agent-core', false],
    ['devkit_browser_assets', 'server', 'browser-assets-core', false],
  ]) {
    const out = path.join(root, folder);
    await mkdir(out, { recursive: true });
    const input = path.join(process.env.CARGO_TARGET_DIR || path.join(workspace, 'target'), target, 'release', crate + '.wasm');
    execFileSync('wasm-bindgen', [input, '--target', 'web', '--omit-default-module-path', '--out-name', name, '--out-dir', temp], { stdio: 'inherit' });
    await copyFile(path.join(temp, name + '.js'), path.join(out, name + (types ? '.js' : '.mjs')));
    await copyFile(path.join(temp, name + '_bg.wasm'), path.join(out, name + '_bg.wasm'));
    if (types) await copyFile(path.join(temp, name + '.d.ts'), path.join(out, name + '.d.ts'));
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
