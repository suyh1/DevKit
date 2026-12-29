import { describe, expect, it } from 'vitest';
import { newApiEndpoint, type ApiProject } from '../shared/api-workspace.mjs';
import { exportHttpCollection, readHttpCollection, type HttpEntry } from './http-model';
import { regressionPlan } from './regression-plan';
import { parseCases, regressionReceipt, singleCase, summary, type ResultRow } from './regression-model';

const project: ApiProject = {
  id: 'orders', name: '订单', version: '1', description: '', groups: [], baseUrl: 'https://prod.test/orders',
  environments: [{ id: 'dev', name: '预发', baseUrl: 'https://dev.test:8080/api', variables: [] }],
  endpoints: ['POST', 'GET', 'DELETE'].map((method, index) => ({
    ...newApiEndpoint('ep' + index), name: ['创建', '查询', '清理'][index], method,
  })),
};
const steps = project.endpoints.map(endpoint => ({ id: endpoint.id, stepId: 's-' + endpoint.id, variable: '', pointer: '', status: '' }));
const rows = (statuses: ResultRow['status'][]): ResultRow[] =>
  statuses.map((status, i) => ({ status, step: steps[i].stepId, rule: '', caseKey: singleCase.key, ms: 4 }));

describe('集合回归预检', () => {
  it('uses the same saved endpoints and write classification for single and imported cases', () => {
    for (const cases of [[singleCase], parseCases('id\n1\n2', 'csv')]) {
      const plan = regressionPlan(project, project.environments[0], steps, cases, 'ep0');
      expect(plan.map(step => step.write)).toEqual([true, false, true]);
      expect(plan.map(step => step.dirty)).toEqual([true, false, false]);
      expect(plan[0].hosts).toEqual(['https://dev.test:8080']);
      expect(plan[1].destinations.size).toBe(cases.length);
    }
  });
  it('shows the target origins only and requires confirmation for targets derived from earlier responses', () => {
    const current = structuredClone(project);
    current.endpoints[2].server = 'https://{{region}}.example.test/private-path';
    const cases = parseCases('region\nfirst\nsecond', 'csv');
    expect(regressionPlan(current, undefined, steps, cases)[2].hosts).toEqual(['https://first.example.test', 'https://second.example.test']);
    const dynamic = regressionPlan(current, undefined, [{ ...steps[0], variable: 'region' }, ...steps.slice(1)], cases);
    expect(dynamic[2].destinations.size).toBe(0);
    expect(dynamic[2].hosts[0]).toContain('另行确认');
  });
  it('separates skipped steps from unsent or cancelled steps and flags previously successful writes', () => {
    expect(regressionReceipt(rows(['fail', 'skip', 'skip']), 1, false)).toContain('3 步中已请求 1 步 · 通过 0 · 失败 1 · 跳过 2');
    expect(regressionReceipt(rows(['pass', 'cancelled', 'pending']), 2, true)).toContain('已停止 1 · 未运行步骤 1 个');
    const previous = summary(project.id, 'default', rows(['pass', 'fail', 'skip']));
    expect(regressionPlan(project, undefined, steps, [singleCase], undefined, previous).map(item => item.repeated)).toEqual([1, 0, 0]);
  });
});

it('can remove sensitive fields, request bodies and multipart values when exporting without changing the original collection', () => {
  const entry: HttpEntry = {
    id: 'saved', name: '确认订单', timeout: 3000, sensitive: true,
    config: JSON.stringify({ method: 'POST', url: 'https://example.test/items?token=PRIVATE&sort=name',
      headers: { Authorization: 'PRIVATE', Accept: 'text/plain' }, body: 'PRIVATE' }),
    multipart: [{ name: 'message', kind: 'text', value: 'PRIVATE' }],
  };
  const clean = exportHttpCollection([entry], true);
  expect(clean).not.toContain('PRIVATE');
  expect(clean).toContain('sort=name');
  expect(clean).toContain('text/plain');
  expect(readHttpCollection(clean)[0].sensitive).toBe(false);
  expect(exportHttpCollection([entry], false)).toContain('PRIVATE');
});
