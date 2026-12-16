import { describe, expect, it } from 'vitest';
import { allowed, decodeRecipe, encodeRecipe, outputName, runFileBatch, schema } from './recipe-exchange';
import { defaultOptions } from './tools';

describe('可移植流程', () => {
  const steps = [{ tool: 'json', options: { mode: 'compact', indent: '2' } }];
  it('round trips every supported tool without accepting arbitrary fields', () => {
    for (const tool of allowed) {
      const source = { tool, options: defaultOptions[tool] };
      expect(decodeRecipe(encodeRecipe([source]))).toEqual([source]);
    }
    expect(encodeRecipe([{ ...steps[0], options: { ...steps[0].options, key: 'NEVER_EXPORT' } }])).not.toContain('NEVER_EXPORT');
    for (const payload of [{ schema: 'v2', steps }, { schema, steps, input: 'secret' }, { schema, steps: Array(13).fill(steps[0]) },
      { schema, steps: [{ tool: 'hmac', options: {} }] }, { schema, steps: [{ tool: 'json', options: { mode:'script' } }] },
      { schema, steps: [{ tool:'json', options:{ key:'secret' } }] }])
      expect(() => decodeRecipe(JSON.stringify(payload))).toThrow();
  });
  it('isolates failures and filenames, and stops before the next file', async () => {
    const files = Array.from({length:10}, () => ({ name:'../../same.csv', size:20 } as File));
    let index = 0;
    const reports = await runFileBatch(files, steps, async () => ++index === 3 ? 'bad' : '{}',
      async (_, text) => JSON.stringify(JSON.parse(text)), () => false, () => {});
    expect(reports.filter(item => item.output)).toHaveLength(9);
    expect(reports[2]).toMatchObject({ stage:1, error:expect.any(String) });
    const reads: File[] = [];
    let gates = 0;
    const retry = await runFileBatch(files, steps, async file => { reads.push(file); return '{}'; },
      async (_, text) => text, () => false, () => {}, { previous: reports, retryIndex: 2, beforeFile: async () => { gates++; } });
    expect(retry.filter(item => item.output)).toHaveLength(10);
    expect(retry[0]).toBe(reports[0]);
    expect(reads).toEqual([files[2]]);
    expect(gates).toBe(1);
    const names = reports.map(item => outputName(item.index, item.filename));
    expect(new Set(names).size).toBe(10);
    expect(names.join('')).not.toMatch(/[\\/]/);
    let stopped = false;
    const partial = await runFileBatch(files, steps, async () => 'ok', async (_,v) => v, () => stopped, () => {stopped=true;});
    expect(partial).toHaveLength(1);
    await expect(runFileBatch([{name:'too-big',size:17000000} as File], steps, async () => 'ok', async (_,v) => v, () => false, () => {})).rejects.toThrow();
  });
});
