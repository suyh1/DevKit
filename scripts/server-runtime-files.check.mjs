import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { copyServerRuntime, root } from './desktop-files.mjs';

test('desktop staging retains the zip.js entry points, license and codecs without browser bundles', async t => {
  const stage = await mkdtemp(path.join(tmpdir(), 'devkit-zip-runtime-'));
  t.after(() => rm(stage, { recursive: true, force: true, maxRetries: 3 }));
  await copyServerRuntime(stage);
  const relative = 'node_modules/@zip.js/zip.js';
  const packaged = path.join(stage, relative);
  assert.deepEqual((await readdir(packaged)).sort(), ['LICENSE', 'dist', 'index.cjs', 'index.js', 'lib', 'package.json']);
  const workers = ['zip-module.wasm', 'zip-web-worker-native.js', 'zip-web-worker.js'];
  assert.deepEqual((await readdir(path.join(packaged, 'dist'))).sort(), workers);
  for (const file of ['LICENSE', 'package.json', 'index.js', 'index.cjs', ...workers.map(name => 'dist/' + name)]) {
    const expected = await readFile(path.join(root, relative, file));
    assert.ok(expected.equals(await readFile(path.join(packaged, file))), file);
  }

  // Resolve the package from the staged app, never from this test's node_modules.
  const probe = path.join(stage, 'zip-probe.mjs');
  assert.equal(typeof createRequire(probe)('@zip.js/zip.js').ZipReader, 'function');
  await writeFile(probe, "export * from '@zip.js/zip.js';\n");
  const { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } = await import(pathToFileURL(probe));
  const data = new TextEncoder().encode('配置备份 🗂\n'.repeat(4096));
  for (const useCompressionStream of [true, false]) {
    const options = { useWebWorkers: false, useCompressionStream };
    const writer = new ZipWriter(new Uint8ArrayWriter(), options);
    await writer.add('configs/项目.json', new Uint8ArrayReader(data), { level: 6 });
    const reader = new ZipReader(new Uint8ArrayReader(await writer.close()), options);
    try {
      const [entry] = await reader.getEntries();
      assert.equal(entry.filename, 'configs/项目.json');
      assert.ok(entry.compressedSize < data.length);
      assert.deepEqual(await entry.getData(new Uint8ArrayWriter(), { checkCrc32: true }), data);
    } finally {
      await reader.close();
    }
  }
});
