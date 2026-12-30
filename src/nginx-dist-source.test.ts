import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlobWriter, ZipWriter, TextReader } from '@zip.js/zip.js';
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
