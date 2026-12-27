import { expect, it } from 'vitest';
import { byAnalysis } from '../analysis/catalog';
import { type AnalysisDetails, runAnalysis } from '../analysis/run';
import { stateGraph } from './state-graph';
import { taskExample } from '../task-example';
import { createTask } from '../workbench';

const id = 'state-rbac-verify';
const sample = byAnalysis.get(id)!.sample;
async function analyze(text: string, outputPart = 'report') {
  const details: AnalysisDetails = {};
  const output = await runAnalysis(id, text, { mode: 'fsm', outputPart }, details);
  return { output, model: stateGraph(details.state!) };
}
it('maps three findings to two source states, preserving the same diagnostics for Mermaid', async () => {
  const { model } = await analyze(sample);
  expect(model.count).toBe(3);
  expect(model.issues.get('orphan')?.line).toBe(8);
  expect(model.issues.get('review_stuck')?.issues).toHaveLength(2);
  expect(model.lanes.flat()).toHaveLength(6);
  const mmd = await analyze(sample, 'mermaid');
  expect(mmd.output).toContain('stateDiagram-v2');
  expect(mmd.model.issues).toEqual(model.issues);
  expect(mmd.output).toBe(await runAnalysis(id, sample, { mode: 'fsm', outputPart: 'mermaid' }));
});
it('retains CRLF source locations and groups conflicts by the original state', async () => {
  const text = '\r\n# header\r\ninitial: a\r\nfinals: b c z\r\na -> b: tap\r\na -> c: tap';
  const { model } = await analyze(text);
  expect(model.issues.get('a')?.line).toBe(5);
  expect(model.isolated).toEqual(['z']);
  expect(model.issues.get('z')?.line).toBe(4);
});
it('uses JSON token ranges for locations and clears all groups on a passing definition', async () => {
  const text = JSON.stringify(
    {
      initial: 'a',
      finals: ['b'],
      transitions: [
        { from: 'a', to: 'b' },
        { from: '孤立', to: 'b' },
      ],
    },
    null,
    2,
  );
  const { model } = await analyze(text);
  const line = model.issues.get('孤立')?.line;
  expect(text.split('\n')[line! - 1]).toContain('"from": "孤立"');
  expect((await analyze('initial: a\nfinal: b\na -> b: done')).model.issues.size).toBe(0);
});
it('omits example requests until asked and never exports a diagram for a policy', async () => {
  const task = createTask(id);
  expect(task.options.target).toBe('');
  task.options.mode = 'rbac';
  const sample = taskExample(task);
  const details: AnalysisDetails = {};
  const output = await runAnalysis(
    id,
    sample.input!,
    { ...sample.options, mode: 'rbac', outputPart: 'mermaid' },
    details,
  );
  expect(output).toContain('显式 Deny 优先');
  expect(output).toContain('放行');
  expect(output).not.toContain('stateDiagram-v2');
  expect(details.state).toBeUndefined();
});
