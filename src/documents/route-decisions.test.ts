import { it, expect } from 'vitest';
import { runAnalysis, type AnalysisDetails } from '../analysis/run';
import { routeDecisions } from './route-decisions';

async function check(input: string, target: string, mode: string) {
  const details: AnalysisDetails = {};
  const options = { target, mode };
  const output = await runAnalysis('route-match', input, options, details);
  expect(output).toBe(await runAnalysis('route-match', input, options));
  return routeDecisions(output, mode, target, details.rules);
}

it('shows only visited prefixes when a priority location skips regex checks', async () => {
  const result = await check(
    '# comment\nlocation /\nlocation ^~ /static/\nlocation ~* \\.(png|jpg)$\nlocation = /health',
    '/health\n\n/static/a.png\n/file/b.JPG',
    'nginx',
  );
  expect(result).toMatchObject([
    { line: 5, label: '精确', other: [], params: '' },
    { line: 3, pathLine: 3, label: '优先前缀', other: [2], params: '' },
    { line: 4, label: '正则 · 忽略大小写', other: [2], params: '$1=JPG' },
  ]);
});

it('uses the last matching glob and first matching route', async () => {
  const [glob] = await check('/**\n/a/**\n!**/*.tmp', '/a/item.tmp', 'glob');
  expect(glob).toMatchObject({ state: '已排除', line: 3, other: [1, 2] });
  const [named, optional] = await check('/u/:id?\n/u/**', '/u/42?tab=1\n/u', 'route');
  expect(named).toMatchObject({ line: 1, params: '{"id":"42"}' });
  expect(optional.params).toBe('');
});
