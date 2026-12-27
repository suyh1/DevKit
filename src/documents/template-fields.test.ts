import { it, expect } from 'vitest';
import { runAnalysis, type AnalysisDetails } from '../analysis/run';
import { templateData, templateFields, previewCell } from './template-fields';

it('tracks record boundaries without splitting embedded delimiters or dropping empty renders', async () => {
  const input = JSON.stringify([{ key: 'A\n\nB' }, { key: '' }, { key: '中文😀' }]);
  for (const [separator, join] of Object.entries({ newline: '\n', blank: '\n\n', comma: ',\n', none: '' })) {
    const details: AnalysisDetails = {};
    const full = await runAnalysis('template-render', input, { target: '{{key}}', separator }, details);
    expect(full).toBe(['A\n\nB', '', '中文😀'].join(join));
    expect(details.ranges?.map(({ from, to }) => full.slice(from, to))).toEqual(['A\n\nB', '', '中文😀']);
  }
});
it('inserts usable fields in nested objects and respects the original parser for CSV and TSV', () => {
  const { records, columns } = templateData('[{"a":{"b":2},"key space":"foo"},{"d":null}]');
  expect(templateFields(records[0], columns)).toEqual(['a', 'a.b', 'd']);
  expect(previewCell(records[0], 'toString')).toBe('—');
  expect(previewCell(records[1], 'd')).toBe('null');
  expect(templateData('env\tport\nprod\t9090').records[0]).toEqual({ env: 'prod', port: '9090' });
  expect(templateData('name,name\n1,2').records).toEqual([]);
});
