import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));

export async function buildTodoPlugin(outDir) {
  await mkdir(outDir, { recursive: true });
  // The entry is an ES module factory. Its closure shares React and application
  // contexts with the calling renderer, including confirmations and permissions.
  await build({
    root,
    configFile: false,
    publicDir: false,
    mode: 'production',
    oxc: { jsx: { development: false } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      target: 'es2022', outDir, emptyOutDir: false,
      lib: { entry: path.join(root, 'src/TodoLists.tsx'), name: 'TodoWorkspace', formats: ['iife'], fileName: () => 'ui.js', cssFileName: 'ui' },
      rolldownOptions: {
        external: ['react', 'react/jsx-runtime', './todo-plugin-api'],
        output: {
          exports: 'default', codeSplitting: false,
          globals: id => id.endsWith('todo-plugin-api') ? 'host' : id === 'react' ? 'React' : 'jsxRuntime',
        },
      },
    },
  });
  const entry = path.join(outDir, 'ui.js');
  const built = await readFile(entry, 'utf8');
  await writeFile(entry, 'export function createWorkspace(React, jsxRuntime, host) {\n' + built + '\nreturn TodoWorkspace;\n}\n');
  for (const file of ['server/todo-lists.mjs', 'server/config-layout.mjs', 'server/atomic-file.mjs', 'shared/todo-text.mjs']) {
    const dest = path.join(outDir, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(path.join(root, file), dest);
  }
}
