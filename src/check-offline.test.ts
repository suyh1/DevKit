import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSample } from './schema-sample';
import { contract } from './analysis/network';
import { locale } from './analysis/content';

function invoke(args: string[], code: number, input = '') {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['scripts/check-offline.mjs', ...args],
    { input, encoding: 'utf8', timeout: 15000, windowsHide: true });
  expect(stderr).toBe('');
  expect(status).toBe(code);
  expect(stdout).not.toContain('PRIVATE_EXAMPLE');
  return JSON.parse(stdout);
}
describe('Node 24 离线检查', () => {
  it('shares the desktop checks and returns counts without data', async () => {
    const ids = invoke(['list'], 0).checks;
    expect(ids).toEqual(['schema', 'i18n-diff', 'openapi-diff']);
    for (const id of ids) {
      const example = invoke(['example', id], 0);
      expect(invoke(['check', id, '-'], 0, JSON.stringify(example))).toMatchObject({ status:'pass', count:0 });
      if (id === 'schema') {
        example.sample = 'PRIVATE_EXAMPLE';
        expect(validateSample(JSON.stringify(example.schema), JSON.stringify(example.sample))).toContain('样本不合规');
      } else {
        example.target = id === 'i18n-diff' ? { title:'PRIVATE_EXAMPLE' } : { openapi:'3.0.3', paths:{} };
        const report = await (id === 'i18n-diff' ? locale : contract)(JSON.stringify(example.source), { target: JSON.stringify(example.target) });
        expect(report).toContain(id === 'i18n-diff' ? 'ICU 参数不一致' : '移除操作');
      }
      expect(invoke(['check', id], 1, JSON.stringify(example))).toMatchObject({ status:'fail', count:1 });
    }
  }, 25000);
  it('reads local UTF-8 names, rejects excess bytes, unknown checks and malformed input', () => {
    const dir = mkdtempSync(join(tmpdir(), 'DevKit CLI '));
    const file = join(dir, '带 空格.json');
    try {
      writeFileSync(file, JSON.stringify({schema:true, sample:'内容'}));
      expect(invoke(['check','schema',file],0).version).toBe(1);
      writeFileSync(file, Buffer.of(0xff));
      invoke(['check','schema',file],2);
      writeFileSync(file, Buffer.alloc(1024 * 1024 + 1));
      invoke(['check','schema',file],2);
      invoke(['check','unknown'], 2);
      invoke(['check','i18n-diff'],2,'{');
      invoke(['check','schema','https://example.org'],2);
    } finally { rmSync(dir, { recursive:true, force:true }); }
  }, 18000);
});
