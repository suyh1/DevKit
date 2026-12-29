import { allowed, type Step } from './recipe-exchange';
import { validCases } from './analysis/Cases';

export const recipePrefix = 'devkit:recipe:';
export type RecipeStep = Step & { id: string };
// undefined follows the final output, null requires an explicit new target.
export type RecipeCase = { input: string; expected: string; stepId?: string | null };
export function identifyStep({ tool, options }: Step): RecipeStep {
  return { id: crypto.randomUUID(), tool, options };
}

export function targetIndex(steps: RecipeStep[], item: RecipeCase) {
  return item.stepId === undefined ? steps.length - 1 : steps.findIndex(step => step.id === item.stepId);
}
export function reviseSteps(steps: RecipeStep[], next: RecipeStep[], cases: RecipeCase[]) {
  const unbound: number[] = [], affected: number[] = [];
  const updated = cases.map((item, i) => {
    const index = targetIndex(steps, item), after = targetIndex(next, item);
    if (after < 0) {
      if (index >= 0) unbound.push(i);
      affected.push(i);
      return { ...item, stepId: null };
    }
    // Every input to the assertion matters, including an earlier step's options.
    if (index !== after || steps.slice(0, index + 1).some((step, position) => step !== next[position])) affected.push(i);
    return item;
  });
  return { updated, unbound, affected };
}
export function encodeLocalRecipe(steps: RecipeStep[], cases: RecipeCase[]) {
  return JSON.stringify({
    version: 3, steps,
    cases: cases.map(item => {
      // Keep old clients from treating an unbound assertion as final. There are at most 12 steps.
      const position = targetIndex(steps, item);
      return { ...item, step: item.stepId === undefined ? undefined : position < 0 ? 13 : position + 1 };
    }),
  });
}
export function readLocalRecipe(raw: string) {
  const saved = JSON.parse(raw);
  const data: RecipeStep[] = Array.isArray(saved) ? saved : saved?.steps;
  const checks: unknown = Array.isArray(saved) ? [] : saved?.cases;
  if (!validCases(checks)) throw Error('流程样例无效。');
  const current = saved?.version === 3;
  if (!Array.isArray(data) || !data.length || data.length > 12 ||
      (saved?.version !== undefined && ![1, 2, 3].includes(saved.version)) ||
      data.some(step => !allowed.includes(step?.tool) || !step.options || typeof step.options !== 'object'
        || Array.isArray(step.options) || Object.values(step.options).some(value => typeof value !== 'string')))
    throw Error('已存流程无效。');
  const steps = current ? data : data.map(identifyStep);
  const ids = new Set(steps.map(step => step.id));
  if (ids.size !== steps.length || steps.some(step => typeof step.id !== 'string' || !step.id || step.id.length > 80))
    throw Error('已存流程的步骤标识无效或重复。');
  const cases: RecipeCase[] = checks.map(item => {
    const { input, expected, step } = item;
    if (current) {
      const id = (item as RecipeCase).stepId;
      if (id === undefined && step === undefined) return { input, expected };
      return { input, expected, stepId: id && ids.has(id) ? id : null };
    }
    return { input, expected, stepId: step === undefined ? undefined : steps[step - 1]?.id ?? null };
  });
  return { steps, cases };
}

export type SavedRecipe = { name: string; raw: string | null; steps: RecipeStep[]; cases: RecipeCase[] };
export function recipeConflict(key: string, current: string | null, previous: SavedRecipe) {
  if (key === previous.name) return current !== previous.raw ? 'changed' : undefined;
  return current !== null ? 'exists' : undefined;
}
export function recipeCopyName(name: string, exists: (key: string) => boolean) {
  const base = name.trim() || '未命名流程';
  if (!exists(base)) return base;
  for (let i = 1; ; i++) {
    const suffix = ' 副本' + (i === 1 ? '' : ' ' + i);
    const key = base.slice(0, 80 - suffix.length).trimEnd() + suffix;
    if (!exists(key)) return key;
  }
}
