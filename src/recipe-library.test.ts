import { describe, expect, it } from 'vitest';
import { decodeRecipe, encodeRecipe } from './recipe-exchange';
import { defaultOptions } from './tools';
import { encodeLocalRecipe, identifyStep, readLocalRecipe, recipeConflict, recipeCopyName,
  reviseSteps, targetIndex, type RecipeCase } from './recipe-library';

const rawSteps = ['text', 'json', 'base64'].map(tool => ({ tool, options: defaultOptions[tool] }));
const sample = { input: 'hello', expected: 'HELLO' };
const legacy = JSON.stringify({ version: 2, steps: rawSteps, cases: [
  { ...sample, step: 2 }, { ...sample, step: 3 }, sample, { ...sample, step: 4 },
] });
describe('流程回归样例的验证目标', () => {
  it('migrates legacy positional targets, keeping final and unbound states distinct', () => {
    expect(readLocalRecipe(JSON.stringify(rawSteps)).cases).toEqual([]);
    const { steps, cases } = readLocalRecipe(legacy);
    const next = steps.slice(1);
    const first = reviseSteps(steps, next, cases);
    expect(first.updated.map(item => targetIndex(next, item))).toEqual([0, 1, 1, -1]);
    expect(first.updated[0].stepId).toBe(steps[1].id);
    expect(first.updated[2].stepId).toBeUndefined();
    const second = reviseSteps(next, next.slice(1), first.updated);
    expect(second.unbound).toEqual([0]);
    const saved = readLocalRecipe(encodeLocalRecipe(next.slice(1), second.updated));
    const appended = [...saved.steps, ...rawSteps.map(identifyStep)];
    expect(saved.cases.map(item => targetIndex(appended, item))).toEqual([-1, 0, 3, -1]);
    expect(saved.cases[0]).toEqual({ ...sample, stepId: null });
    expect(saved.cases[1].stepId).toBe(steps[2].id);
  });
  it('invalidates only changed prefixes, including replacing a tool at the same position', () => {
    const steps = rawSteps.map(identifyStep);
    const cases: RecipeCase[] = [{ ...sample, stepId: steps[0].id }, { ...sample, stepId: steps[1].id }, sample];
    expect(reviseSteps(steps, [steps[0], { ...steps[1], options: {} }, steps[2]], cases)).toMatchObject({
      unbound: [], affected: [1, 2],
    });
    expect(reviseSteps(steps, [steps[0], identifyStep(steps[2]), steps[2]], cases)).toMatchObject({
      unbound: [1], affected: [1, 2],
    });
    expect(reviseSteps(steps, [...steps, identifyStep(steps[2])], cases).affected).toEqual([2]);
    const only = reviseSteps(steps, steps.slice(1), [cases[1]]);
    expect(only.updated[0].stepId).toBe(steps[1].id);
  });
  it('preserves 30 bindings at 12 steps across edits and reload, without leaking local data on export', () => {
    const steps = Array.from({ length: 12 }, (_, i) => identifyStep(rawSteps[i % 3]));
    const cases = Array.from({ length: 30 }, (_, i) => ({ ...sample, stepId: steps[i % 12].id }));
    const removed = steps.filter((_, i) => i !== 5);
    const revision = reviseSteps(steps, removed, cases);
    expect(revision.unbound).toEqual([5, 17, 29]);
    const saved = readLocalRecipe(encodeLocalRecipe(removed, revision.updated));
    const appended = [...saved.steps, identifyStep(steps[5])];
    for (const [i, item] of saved.cases.entries()) {
      expect(item.stepId).toBe(i % 12 === 5 ? null : cases[i].stepId);
      if (i % 12 === 5) expect(targetIndex(appended, item)).toBe(-1);
    }
    const portable = encodeRecipe(steps);
    expect(portable).not.toContain(steps[0].id);
    expect(portable).not.toContain(sample.expected);
    expect(decodeRecipe(portable)).toHaveLength(12);
    expect(() => readLocalRecipe(encodeLocalRecipe([steps[0], steps[0]], []))).toThrow('重复');
  });
  it('round-trips only known table options in portable recipes', () => {
    const steps = [
      { tool: 'json-csv', options: { ...defaultOptions['json-csv'], columns: 'id,total', missingMarker: '-', nullMarker: '*' } },
      { tool: 'csv-json', options: { ...defaultOptions['csv-json'], types: 'infer', keepColumns: '1，3' } },
      { tool: 'markdown-table', options: { ...defaultOptions['markdown-table'], mode: 'delimited', excelSafe: 'on' } },
    ];
    expect(decodeRecipe(encodeRecipe(steps))).toEqual(steps);
    expect(() => encodeRecipe([{ tool: 'json-csv', options: { columns: 'bad\ncolumn' } }])).toThrow('参数');
  });
});

it('distinguishes a same-name collision from a concurrent edit and allocates a non-conflicting copy', () => {
  const previous = { name: 'A', raw: legacy, ...readLocalRecipe(legacy) };
  expect(recipeConflict('A', legacy, previous)).toBeUndefined();
  expect(recipeConflict('A', 'newer', previous)).toBe('changed');
  expect(recipeConflict('A', null, previous)).toBe('changed');
  expect(recipeConflict('B', legacy, previous)).toBe('exists');
  expect(recipeConflict('C', null, previous)).toBeUndefined();
  expect(recipeCopyName('A', key => ['A', 'A 副本'].includes(key))).toBe('A 副本 2');
  expect(recipeCopyName('A'.repeat(80), key => key.endsWith('A'))).toHaveLength(80);
});
