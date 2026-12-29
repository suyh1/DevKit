import type { ApiEnvironment, ApiProject } from '../shared/api-workspace.mjs';
import { apiServer, apiVariables } from './api-request';
import type { CaseRow, Summary } from './regression-model';

export type RegressionStep = { stepId: string; id: string; status: string; pointer: string; variable: string };
export function regressionPlan(project: ApiProject, environment: ApiEnvironment | undefined,
  steps: RegressionStep[], cases: CaseRow[], draft?: string, last?: Summary) {
  const endpoints = new Map(project.endpoints.map(endpoint => [endpoint.id, endpoint]));
  const extracted = new Set<string>();
  const passed = new Set(last?.rows.filter(row => row.status === 'pass').map(row => row.caseKey + ':' + row.step));
  const base = apiVariables(project, environment);
  return steps.map((step, index) => {
    const endpoint = endpoints.get(step.id);
    const write = !!endpoint && !['GET', 'HEAD', 'OPTIONS'].includes(endpoint.method);
    const destinations = new Map<number, string>();
    let repeated = 0;
    for (const row of cases) {
      if (write && passed.has(row.key + ':' + step.stepId)) repeated++;
      if (!endpoint) continue;
      const values = new Map(base);
      for (const [key, value] of row.fields) values.set(key, value);
      for (const name of extracted) values.delete(name);
      try { destinations.set(row.index, new URL(apiServer(endpoint, values)).origin); }
      catch { /* A previous response may supply this address. Confirm it separately before dispatch. */ }
    }
    const hosts = [...new Set(destinations.values())];
    if (destinations.size < cases.length) hosts.push('目标未确定，解析后需另行确认');
    if (step.variable) extracted.add(step.variable);
    return {
      number: index + 1, title: endpoint ? endpoint.method + ' · ' + endpoint.name : '接口已移除',
      write, dirty: !!draft && draft === step.id, hosts, destinations, repeated,
    };
  });
}
