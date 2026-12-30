import { describe, expect, it } from 'vitest';
import { BlobWriter, ZipWriter, TextReader } from '@zip.js/zip.js';
import { distSource, manifest, selectedFiles, zipSource } from './nginx-dist-source';

const signal = new AbortController().signal;
const noop = () => {};
async function zip(name: string, mode?: number) {
  const zip = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
  await zip.add(name, new TextReader('<script src="app.js"></script>'), { unixMode: mode });
  await zip.add('releases/dist/dist/app.js', new TextReader('42'));
  return new File([await zip.close()], 'dist.zip');
}
describe('Nginx frontend deployment sources', () => {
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
