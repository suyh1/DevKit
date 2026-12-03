import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));

export const workspaceManifests = ['rust/Cargo.toml', 'rust/Cargo.lock'];

export const shippedRustModules = [
  {
    name: 'geo',
    inputs: ['rust/geo-binding/src', 'rust/geo-binding/Cargo.toml', 'rust/geo-config-rs/src', 'rust/geo-config-rs/settings.json', 'rust/geo-config-rs/Cargo.toml'],
    outputs: ['src/wasm/geo.js', 'src/wasm/geo.d.ts', 'src/wasm/geo_bg.wasm'],
  },
  {
    name: 'tools',
    inputs: ['rust/tools/src', 'rust/tools/Cargo.toml'],
    outputs: ['src/wasm/tools.js', 'src/wasm/tools.d.ts', 'src/wasm/tools_bg.wasm'],
  },
  {
    name: 'hash',
    inputs: ['rust/hash/src', 'rust/hash/Cargo.toml'],
    outputs: ['src/wasm/hash.js', 'src/wasm/hash.d.ts', 'src/wasm/hash_bg.wasm'],
  },
  {
    name: 'text',
    inputs: ['rust/text-binding/src', 'rust/text-binding/Cargo.toml', 'rust/text-tools/src', 'rust/text-tools/Cargo.toml'],
    outputs: ['src/wasm/text.js', 'src/wasm/text.d.ts', 'src/wasm/text_bg.wasm'],
  },
  {
    name: 'home',
    inputs: ['rust/home-binding/src', 'rust/home-binding/Cargo.toml', 'rust/ui-home/src', 'rust/ui-home/Cargo.toml'],
    outputs: ['src/wasm/home.js', 'src/wasm/home.d.ts', 'src/wasm/home_bg.wasm'],
  },
  {
    name: 'clipboard',
    inputs: [
      'rust/clipboard-binding/src',
      'rust/clipboard-binding/Cargo.toml',
      'rust/clipboard-formats-rs/src/port/limits.rs',
      'rust/clipboard-formats-rs/native/src',
      'rust/clipboard-formats-rs/native/Cargo.toml',
    ],
    outputs: ['src/wasm/clipboard.js', 'src/wasm/clipboard.d.ts', 'src/wasm/clipboard_bg.wasm'],
  },
  {
    name: 'browser-assets',
    inputs: ['rust/browser-assets/src', 'rust/browser-assets/Cargo.toml'],
    outputs: ['server/browser-assets-core.mjs', 'server/browser-assets-core_bg.wasm'],
  },
  {
    name: 'ssh-agent',
    inputs: ['rust/ssh-agent/src', 'rust/ssh-agent/Cargo.toml'],
    outputs: ['server/ssh-agent-core.mjs', 'server/ssh-agent-core_bg.wasm'],
  },
];

function isTruthy(value) {
  return /^(?:1|true|yes)$/i.test(String(value || '').trim());
}

function matchesPrefix(relativePath, target) {
  return relativePath === target || relativePath.startsWith(`${target}/`);
}

function unquoteGitPath(raw) {
  if (!raw.startsWith('"') || !raw.endsWith('"')) return raw;
  return raw.slice(1, -1).replace(/\\(["\\])/g, '$1');
}

function parsePorcelain(output) {
  const paths = [];
  for (const line of output.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const raw = line.slice(3).trim();
    const renamed = raw.includes(' -> ') ? raw.split(' -> ').pop() : raw;
    if (renamed) paths.push(unquoteGitPath(renamed).replace(/\\/g, '/'));
  }
  return paths;
}

export function lockedWasmBindgenVersion(rootDir = root) {
  const lockPath = path.join(rootDir, 'rust', 'Cargo.lock');
  if (!existsSync(lockPath)) return null;
  const content = readFileSync(lockPath, 'utf8');
  const match = /\[\[package\]\]\r?\nname = "wasm-bindgen"\r?\nversion = "([^"]+)"/.exec(content);
  return match ? match[1] : null;
}

export function dirtyRustPaths(rootDir = root) {
  try {
    const inside = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim();
    if (inside !== 'true') return null;
    const output = execFileSync('git', ['status', '--porcelain', '--untracked-files=all', '--', 'rust'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    return parsePorcelain(output);
  } catch {
    return null;
  }
}

export function findStaleRustModules(rootDir = root, dirtyPaths = dirtyRustPaths(rootDir)) {
  const issues = [];
  for (const mod of shippedRustModules) {
    const missing = mod.outputs.filter(file => !existsSync(path.join(rootDir, file)));
    if (missing.length) {
      issues.push({ name: mod.name, reason: 'missing', files: missing });
      continue;
    }
    if (!dirtyPaths || dirtyPaths.length === 0) continue;
    const touched = dirtyPaths.filter(file =>
      workspaceManifests.some(prefix => matchesPrefix(file, prefix))
      || mod.inputs.some(prefix => matchesPrefix(file, prefix)));
    if (!touched.length) continue;

    let maxInputMtime = 0;
    for (const file of touched) {
      const full = path.join(rootDir, file);
      if (existsSync(full)) {
        const mtime = statSync(full).mtimeMs;
        if (mtime > maxInputMtime) maxInputMtime = mtime;
      } else {
        // A deleted source file updates its nearest surviving parent directory's mtime,
        // so rebuilding Wasm afterwards clears staleness without requiring a commit first.
        let ancestor = path.dirname(full);
        while (!existsSync(ancestor) && ancestor !== rootDir) ancestor = path.dirname(ancestor);
        const mtime = existsSync(ancestor) ? statSync(ancestor).mtimeMs : 0;
        if (mtime > maxInputMtime) maxInputMtime = mtime;
      }
    }
    const minOutputMtime = Math.min(...mod.outputs.map(file => statSync(path.join(rootDir, file)).mtimeMs));
    if (minOutputMtime < maxInputMtime) {
      issues.push({ name: mod.name, reason: 'stale', files: touched });
    }
  }
  return issues;
}

export function checkRustToolchain(rootDir = root, exec = execFileSync) {
  try {
    exec('cargo', ['--version'], { stdio: 'ignore', windowsHide: true });
  } catch {
    throw new Error('Rebuilding Rust/Wasm requires cargo on PATH (install Rust with target wasm32-unknown-unknown and wasm-bindgen-cli).');
  }
  let bindgenOut;
  try {
    bindgenOut = exec('wasm-bindgen', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  } catch {
    const expected = lockedWasmBindgenVersion(rootDir);
    const pin = expected ? ` --version ${expected}` : '';
    throw new Error(`Rebuilding Rust/Wasm requires wasm-bindgen on PATH (install with: cargo install --locked wasm-bindgen-cli${pin}).`);
  }
  const expected = lockedWasmBindgenVersion(rootDir);
  const actual = /\b(\d+\.\d+\.\d+(?:-[^\s]+)?)\b/.exec(bindgenOut)?.[1];
  if (expected && actual !== expected) {
    throw new Error(`wasm-bindgen version mismatch: found "${bindgenOut}", expected ${expected} (matching rust/Cargo.lock).`);
  }
}

export function parsePreviewArgs(argv = process.argv.slice(2), env = process.env) {
  let rebuild = isTruthy(env.DEVKIT_REBUILD_RUST);
  let allowStale = isTruthy(env.DEVKIT_ALLOW_STALE_WASM);
  for (const arg of argv) {
    if (arg === '--rebuild-rust') rebuild = true;
    else if (arg === '--allow-stale-wasm') allowStale = true;
    else if (arg === '--help' || arg === '-h') return { help: true, rebuild, allowStale };
    else throw new Error(`Unknown preview option: ${arg}. Supported options: --rebuild-rust, --allow-stale-wasm`);
  }
  return { help: false, rebuild, allowStale };
}

export function preparePreviewRust({
  rootDir = root,
  argv = process.argv.slice(2),
  env = process.env,
  dirtyPaths,
  exec = execFileSync,
  log = message => process.stdout.write(`${message}\n`),
  warn = message => process.stderr.write(`${message}\n`),
} = {}) {
  const options = parsePreviewArgs(argv, env);
  if (options.help) {
    log('Usage: node scripts/prepare-preview-rust.mjs [--rebuild-rust | --allow-stale-wasm]');
    log('  Checks Wasm assets for web/service development; not used by the native desktop.');
    log('  --rebuild-rust     Rebuild shipped Rust/Wasm modules (or set DEVKIT_REBUILD_RUST=1).');
    log('  --allow-stale-wasm Continue with checked-in Wasm even when Rust sources have newer local edits (or set DEVKIT_ALLOW_STALE_WASM=1).');
    return { help: true, rebuilt: false, stale: [] };
  }
  if (options.rebuild) {
    checkRustToolchain(rootDir, exec);
    log('Rebuilding shipped Rust/Wasm modules...');
    exec(process.execPath, [path.join(rootDir, 'scripts', 'build-rust.mjs')], { cwd: rootDir, stdio: 'inherit', windowsHide: true });
    return { help: false, rebuilt: true, stale: [] };
  }
  const stale = findStaleRustModules(rootDir, dirtyPaths);
  if (!stale.length) {
    return { help: false, rebuilt: false, stale: [] };
  }
  const missing = stale.filter(item => item.reason === 'missing');
  if (missing.length) {
    const details = missing.map(item => `${item.name} (${item.files.join(', ')})`).join('; ');
    throw new Error(`Missing shipped Rust/Wasm artifacts: ${details}. Restore them from Git or re-run with --rebuild-rust (or DEVKIT_REBUILD_RUST=1).`);
  }
  const details = stale.map(item => `${item.name} (${item.files.join(', ')})`).join('; ');
  if (options.allowStale) {
    warn(`Warning: local Rust edits are newer than checked-in Wasm for ${details}. Continuing with checked-in Wasm because --allow-stale-wasm / DEVKIT_ALLOW_STALE_WASM=1 was set.`);
    return { help: false, rebuilt: false, stale, allowed: true };
  }
  throw new Error(
    `Local Rust changes are newer than the checked-in Wasm artifacts: ${details}. `
    + 'Re-run with --rebuild-rust (or DEVKIT_REBUILD_RUST=1 / npm run build:rust) to preview your Rust changes, '
    + 'or pass --allow-stale-wasm (or DEVKIT_ALLOW_STALE_WASM=1) to preview with the checked-in Wasm.',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    preparePreviewRust();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
