import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlobWriter, ZipWriter, TextReader, Uint8ArrayReader } from '@zip.js/zip.js';
import { distBase, distLimits, distPath, isDistConfig } from '../shared/nginx-dist.mjs';
import { distSource, droppedSource, manifest, pickedSource, selectedFiles, zipSource } from './nginx-dist-source';

const signal = new AbortController().signal;
const noop = () => {};
afterEach(() => vi.unstubAllGlobals());
async function zip(name: string, mode?: number) {
  const zip = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
  await zip.add(name, new TextReader('<script src="app.js"></script>'), { unixMode: mode });
  await zip.add('releases/dist/dist/app.js', new TextReader('42'));
  return new File([await zip.close()], 'dist.zip');
}

// Simulate a browser that returns directory entries in small pages. Each entry
// has a single component as its name, even for nested dot directories.
function droppedTree(files: File[]) {
  function directory(name: string, prefix: string) {
    return {
      name, isDirectory: true,
      createReader() {
        const entries: unknown[] = [], seen = new Set<string>();
        for (const file of files) {
          if (!file.webkitRelativePath.startsWith(prefix)) continue;
          const relative = file.webkitRelativePath.slice(prefix.length);
          const [first] = relative.split('/');
          if (relative === first) {
            entries.push({ name: first, isFile: true, file: (accept: (file: File) => void) => accept(file) });
          } else if (!seen.has(first)) {
            seen.add(first);
            entries.push(directory(first, prefix + first + '/'));
          }
        }
        return { readEntries: (accept: (items: unknown[]) => void) => accept(entries.splice(0, 3)) };
      },
    };
  }
  return droppedSource({
    items: [{ kind: 'file', webkitGetAsEntry: () => directory('dist', 'dist/') }], files: [],
  } as unknown as DataTransfer, signal, noop);
}

type SourceValues = Record<string, string | Uint8Array<ArrayBuffer>>;

async function sourceReaders(items: SourceValues) {
  const archive = new ZipWriter(new BlobWriter(), { useWebWorkers: false, level: 0 });
  const folder: File[] = [];
  for (const [name, content] of Object.entries(items)) {
    const file = new File([content], name.split('/').at(-1)!);
    Object.defineProperty(file, 'webkitRelativePath', { value: 'dist/' + name });
    folder.push(file);
    await archive.add('release/dist/dist/' + name, typeof content === 'string' ? new TextReader(content) : new Uint8ArrayReader(content));
  }
  const zipFile = new File([await archive.close()], 'dist.zip');
  return [
    () => pickedSource(folder, signal, noop),
    () => pickedSource([zipFile], signal, noop),
    () => droppedTree(folder),
    () => droppedSource({ items: [{ kind: 'file' }], files: [zipFile] } as unknown as DataTransfer, signal, noop),
  ];
}

async function buildSources(items: SourceValues) {
  const [folder, archive] = await sourceReaders(items);
  return [await folder(), await archive()];
}

describe('Nginx frontend deployment sources', () => {
  it('previews dropped and selected directories on LAN HTTP without SubtleCrypto or a worker', async () => {
    vi.stubGlobal('crypto', {});
    vi.stubGlobal('Worker', undefined);
    const html = '<script src="app.js"></script>';
    const script = new Uint8Array(1024 * 1024 + 3).fill(231);
    const files = [new File([html], 'index.html'), new File([script], 'app.js'), new File([], 'empty.css')];
    const pages = files.map((blob) => {
      Object.defineProperty(blob, 'webkitRelativePath', { value: 'dist/' + blob.name });
      return [{ name: blob.name, isFile: true, file: (ok: (file: File) => void) => ok(blob) }];
    });
    const directory = {
      name: 'dist', isDirectory: true,
      createReader: () => ({ readEntries: (ok: (entries: unknown[]) => void) => ok(pages.shift() || []) }),
    };
    const transfer = {
      items: [{ kind: 'string' }, { kind: 'file', webkitGetAsEntry: () => directory }],
      files: [],
    } as unknown as DataTransfer;
    const selected = await pickedSource(files, signal, noop);
    const dropped = await droppedSource(transfer, signal, noop);
    for (const source of [selected, dropped]) {
      expect(source.entries).toEqual(['dist/']);
      const preview = await manifest(selectedFiles(source, 'dist/'), '/shop/', signal, noop);
      expect(preview).toEqual([html, script, ''].map((value, i) => ({
        name: files[i].name, size: files[i].size, hash: createHash('sha256').update(value).digest('hex'),
      })));
    }
    const stop = new AbortController();
    await expect(manifest(selectedFiles(dropped, 'dist/'), '/', stop.signal, () => stop.abort())).rejects.toThrow();
  });
  it('supports ZIP drops without entry APIs on HTTP and rejects missing or multiple sources', async () => {
    const archive = await zip('releases/dist/dist/index.html');
    vi.stubGlobal('crypto', {});
    const drop = (files: File[]) => droppedSource({
      items: files.map(() => ({ kind: 'file' })), files,
    } as unknown as DataTransfer, signal, noop);
    for (const source of [await drop([archive]), await pickedSource([archive], signal, noop)]) {
      const preview = await manifest(selectedFiles(source, 'releases/dist/dist/'), '/', signal, noop);
      expect(preview[1].hash).toBe(createHash('sha256').update('42').digest('hex'));
    }
    await expect(drop([])).rejects.toThrow(/选择文件夹/);
    await expect(drop([archive, archive])).rejects.toThrow(/一个/);
    await expect(pickedSource([archive, archive], signal, noop)).rejects.toThrow(/一个/);
  });
  it('validates the whole archive before unwrapping nested dist folders', async () => {
    const result = await zipSource(await zip('releases/dist/dist/index.html'), signal, noop);
    expect(result.entries).toEqual(['releases/dist/dist/']);
    const files = selectedFiles(result, result.entries[0]);
    expect(files.map((x) => x.name)).toEqual(['index.html', 'app.js']);
    expect((await manifest(files, '/shop/', signal, noop))[1].hash).toHaveLength(64);
  });

  it('accepts frontend configs and single precompressed assets from a directory or nested ZIP without inflating them', async () => {
    const js = 'window.mapConfig = { title: "地图" }';
    const items = {
      'index.html': '<script src="./mapConfig.js"></script>',
      'mapConfig.js': js,
      'mapConfig.js.gz': new Uint8Array(gzipSync(js)),
      'mapConfig.js.br': new Uint8Array(brotliCompressSync(js)),
      'config.js': 'window.cfg={}',
      'runtime-config.js': 'window.runtime={}',
      'config/site.json': '{}',
      'assets/configs/地图.mjs': 'export default {}',
      'assets/env.production.js': 'window.env={}',
      'assets/app.settings.json': '{}',
      'assets/main.css': 'a{color:red}',
      'assets/main.css.gz': new Uint8Array(gzipSync('a{color:red}')),
    };
    for (const source of await buildSources(items)) {
      const result = await manifest(selectedFiles(source, source.entries[0]), '/', signal, noop);
      expect(result.map(f => f.name)).toEqual(Object.keys(items));
      for (const [index, [name, data]] of Object.entries(items).entries()) {
        expect(result[index].hash).toEqual(createHash('sha256').update(data).digest('hex'));
        expect(isDistConfig(name)).toBe(name !== 'index.html' && !name.startsWith('assets/main'));
      }
    }
    expect(distBase('assets/地图.js.br')).toBe('assets/地图.js');
    for (const name of ['a.js.gz.br', 'b.css.br.gz', 'app.js.GZ', 'd.svg.BR', 'a.js.gz.gz', '.gz', '.br', 'data/.gz']) {
      expect(distPath(name)).toBe(name);
      expect(distBase(name)).toBe(name);
    }
    expect(isDistConfig('assets/preconfigured.js')).toBe(false);
    for (const ext of ['html', 'js', 'mjs', 'css', 'svg', 'webp', 'woff2', 'json', 'wasm', 'pdf', 'map']) {
      for (const suffix of ['', '.br', '.gz']) {
        const name = 'static/app.' + ext + suffix;
        expect(distPath(name)).toBe(name);
        expect(isDistConfig(name)).toBe(false);
      }
    }
  });

  it('rejects inconsistent base path casing across variants in folders and ZIPs regardless of input order', async () => {
    for (const [first, other] of [
      ['App.js', 'app.js.gz'],
      ['mapConfig.js.br', 'mapconfig.js'],
      ['static/main.css.br', 'Static/main.css.gz'],
      ['config/site.JSON.gz', 'config/site.json.br'],
      ['index.html', 'Index.html.br'],
    ]) {
      for (const source of await buildSources({ 'index.html': 'home', [first]: 'one', [other]: 'two' })) {
        expect(() => selectedFiles(source, source.entries[0])).toThrow('大小写不一致，请统一后重新选择：' + first + '、' + other);
      }
    }
  });

  it('preserves arbitrary names and binary bytes in picked and dropped directories and ZIPs', async () => {
    const binary = Uint8Array.of(0, 255, 127, 10, 0, 215, 238);
    const items: SourceValues = {
      'index.html': '<script src="./uploads/app.js"></script><link href="conf/theme.css">' +
        '<script src="config/.hidden.js"></script><script src="data/100%25ready.js"></script>',
      'test.sml': 'fixture',
      '90%.sml': 'plain percent',
      '.gz': binary,
      'data/.br': binary,
      'a.js.gz.br': binary,
      'no-extension': 'extensionless',
      'assets/unknown.xb3': binary,
      '.well-known/acme-challenge/token': 'example',
      '.hidden': 'fixture',
      '.env': 'fixture',
      'data/100%ready.js': 'fixture',
      'uploads/app.js': 'fixture',
      'uploads/empty': '',
      'config/.hidden.js': 'fixture',
      'config/credentials.json': '{}',
      'config/keys/id.json': '{}',
      'config/nginx.conf': 'fixture',
      'conf/theme.css': 'a{}',
      'private/.cache/中文 50%.sml': binary,
      'secrets/sample': 'fixture',
      'storage/payload': binary,
      'appsettings.Production.json': '{}',
      'logs/example.log': 'fixture',
      'env.txt': 'fixture',
      'server.exe': binary,
      'file.php': 'fixture',
      'file.php.gz': new Uint8Array(gzipSync('fixture')),
      'test.sml.br': new Uint8Array(brotliCompressSync('fixture')),
    };
    const expected = Object.entries(items).map(([name, value]) => ({
      name, size: typeof value === 'string' ? new TextEncoder().encode(value).length : value.byteLength,
      hash: createHash('sha256').update(value).digest('hex'),
    }));
    for (const read of await sourceReaders(items)) {
      const source = await read();
      expect(source.entries).toHaveLength(1);
      const files = selectedFiles(source, source.entries[0]);
      const missing: string[] = [], references: string[] = [];
      const preview = await manifest(files, '/shop/', signal, noop, missing, references);
      expect(preview).toHaveLength(expected.length);
      expect(preview).toEqual(expect.arrayContaining(expected));
      expect(missing).toEqual([]);
      expect(references).toEqual(['uploads/app.js', 'conf/theme.css', 'config/.hidden.js', 'data/100%ready.js']);
    }
  });

  it('keeps structural and deployment lock protections independent of resource type', async () => {
    for (const name of [
      '.', '..', './test.sml', 'configs/ok/../error.js', 'uploads/./asset', 'folder//file', 'folder/',
      'C:/config/c.js', '/abs/no-extension', 'config\\a.js', 'unsafe\0name', 'payload:stream',
      'CON.js', 'private/NUL', 'COM1.sml', 'data/aux.jpg', 'lpt2', '.devkit-deploy-lock',
      '.devkit-deploy-lock/owner', '.DEVKIT-DEPLOY-LOCK/marker', '%2e%2e/config.js', 'data/%2E%2E/test.sml',
    ]) expect(() => distPath(name), name).toThrow();
    for (const read of await sourceReaders({ 'index.html': 'home', '.devkit-deploy-lock/marker': 'invalid' }))
      await expect(read().then(source => selectedFiles(source, source.entries[0]))).rejects.toThrow();
    await expect(zipSource(await zip('releases/dist/dist/config/mapConfig.js.br', 0o120777), signal, noop)).rejects.toThrow(/符号链接/);
    await expect(zipSource(await zip('releases/dist/dist/test.sml', 0o010777), signal, noop)).rejects.toThrow(/特殊条目/);
  });

  it('still requires a nonempty index.html and rejects conflicting names in permissive folders', async () => {
    for (const items of [
      { 'uploads/test.sml': 'missing home' },
      { 'index.html': '', 'test.sml': 'empty home' },
      { 'index.html': 'home', 'data/file': 'one', 'Data/FILE': 'two' },
      { 'index.html': 'home', 'config': 'file', 'config/sub.sml': 'child' },
    ] as SourceValues[]) {
      for (const read of await sourceReaders(items))
        await expect(read().then(source => selectedFiles(source, source.entries[0]))).rejects.toThrow();
    }
  });

  it('returns unique local references and only defers absence to the host when requested', async () => {
    const html = [
      '<script src="./mapConfig.js?ver=2"></script>',
      '<script src="/shop/config/live.mjs"></script>',
      '<link rel="stylesheet" href="/shop/assets/%E5%9C%B0%E5%9B%BE.css?build=1">',
      '<link rel="modulepreload" href="config/live.mjs#again">',
      '<script src="mapConfig.js"></script>',
      '<script src="https://cdn.example/app.js"></script><link href="//cdn.example/reset.css">',
      '<script src="assets/lazy.js"></script>',
    ].join('');
    for (const source of await buildSources({
      'index.html': html, 'mapConfig.js': 'ok', 'assets/地图.css': 'a{}',
      'assets/lazy.js.gz': new Uint8Array(gzipSync('only compressed')),
    })) {
      const files = selectedFiles(source, source.entries[0]);
      await expect(manifest(files, '/shop/', signal, noop)).rejects.toThrow(/引用缺失/);
      await expect(manifest(files, '/shop/', signal, noop, undefined, [])).rejects.toThrow(/引用缺失/);
      const missing: string[] = ['config/live.mjs'], references: string[] = [];
      const preview = await manifest(files, '/shop/', signal, noop, missing, references);
      expect(preview).toHaveLength(4);
      expect(missing).toEqual(['config/live.mjs', 'assets/lazy.js']);
      expect(references).toEqual(['mapConfig.js', 'config/live.mjs', 'assets/地图.css', 'assets/lazy.js']);
      await manifest(files, '/shop/', signal, noop, missing, references);
      expect(missing).toHaveLength(2);
      expect(references).toHaveLength(4);
    }
  });

  it('never submits an unsafe or mismatched reference as a deferred host lookup', async () => {
    for (const path of ['/elsewhere/app.js', '/shopper/app.js', '../app.js', '/shop/%2e%2e/app.js',
      'sub/../app.js', '.devkit-deploy-lock/file.js', 'data/../app.js',
      'x%2Fy.js', 'assets\\app.js', '%ZZ.js', 'uploads/NUL.js']) {
      const missing: string[] = [], references: string[] = [];
      const blob = new Blob(['<link href="valid.css"><script src="' + path + '"></script>']);
      await expect(manifest([{ name: 'index.html', blob }], '/shop/', signal, noop, missing, references)).rejects.toThrow();
      expect({ missing, references }).toEqual({ missing: [], references: [] });
    }
  });

  it('checks a full directory and deduplicates a large set of homepage references within the entry limit', async () => {
    const blob = new Blob(['x']);
    const names = Array.from({ length: distLimits.entries - 1 }, (_, i) => 'assets/module-' + i + '.js');
    const items = [{ name: 'dist/index.html', blob }, ...names.map(name => ({ name: 'dist/' + name, blob }))];
    const selected = selectedFiles(distSource('dist', items), 'dist/');
    expect(selected).toHaveLength(distLimits.entries);
    expect(selected.at(-1)?.name).toBe(names.at(-1));
    expect(() => distSource('dist', [...items, { name: 'dist/extra.js', blob }])).toThrow(/20,000/);
    const html = names.map(name => '<script src="' + name + '"></script>').join('');
    const missing: string[] = [], references: string[] = [];
    await manifest([{ name: 'index.html', blob: new Blob([html, html]) }], '/', signal, noop, missing, references);
    expect(missing).toEqual(names);
    expect(references).toEqual(names);
    const over = new Blob([html, '<link href="more.css"><script src="last.js"></script>']);
    await expect(manifest([{ name: 'index.html', blob: over }], '/', signal, noop, [])).rejects.toThrow(/20,000/);
  }, 30_000);
  it('rejects unsafe or incomplete selections', async () => {
    await expect(zipSource(await zip('releases/dist/dist/index.html', 0o120777), signal, noop)).rejects.toThrow();
    const blob = new Blob(['<link href="/admin/app.css">']);
    for (const name of [
      '../index.html',
      'sub/../../index.html',
      'C:/index.html',
      '/abs/index.html',
      'dist\\index.html',
    ])
      expect(() => distSource('dist', [{ name, blob }])).toThrow();
    const files = distSource('mixed', [
      { name: 'a/index.html', blob },
      { name: 'b/index.html', blob },
    ]);
    expect(files.entries).toEqual(['a/', 'b/']);
    expect(() => selectedFiles(files, '')).toThrow();
    await expect(manifest(selectedFiles(files, 'a/'), '/shop/', signal, noop)).rejects.toThrow(/引用/);
  });
});
