import { it, expect } from 'vitest';
import { runAnalysis, type AnalysisDetails } from '../analysis/run';
import { byAnalysis } from '../analysis/catalog';
import { riskReport } from './risk-report';

it('only returns group labels as display metadata and keeps the existing masked CSV', async () => {
  const data = byAnalysis.get('secret-scan')!.sample;
  const scope = { mode: 'report', pii: 'on' };
  const details: AnalysisDetails = {};
  const text = await runAnalysis('secret-scan', data, scope, details);
  expect(await runAnalysis('secret-scan', data, scope)).toBe(text);
  expect(details).toEqual({ riskTypes: ['credential', 'credential', 'pii'] });
  const rows = riskReport(text, details.riskTypes);
  expect(rows[2]).toMatchObject({ mask: '138***000', line: 3, col: 7, pii: true });
  expect(text).not.toContain('00138');
  expect(riskReport(await runAnalysis('secret-scan', 'PORT=443', scope))).toEqual([]);
  const output = await runAnalysis('secret-scan', data, { mode: 'redact', pii: 'off' });
  expect(output.endsWith(data.split('\n').at(-1)!)).toBe(true);
  expect(output).not.toContain('脱敏预览');
});
