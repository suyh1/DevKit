import { expect, test } from 'vitest';
import { createLogFilter } from './log-filter';

test('incremental filtering matches a full scan through split records, clipping and reset', () => {
  for (const options of [
    { query: '', regex: false, level: 'all', redact: true },
    { query: 'ERROR|warn', regex: true, level: 'error', redact: true },
    { query: 'warn', regex: false, level: 'warn', redact: false },
  ]) {
    const filter = createLogFilter();
    let text = 'INFO begin\n', result = filter({ ...options, text }).text;
    for (const chunk of ['WARN one\nERROR secre', 't=private\nDEBUG disabled\n', 'ERROR Bearer ', 'sensitive', '\n', 'WARN done\n']) {
      const drop = Math.max(0, text.length + chunk.length - 40);
      text = text.slice(drop) + chunk;
      const next = filter({ ...options, text: chunk, drop });
      result = next.append ? result + next.text : next.text;
      expect(result).toEqual(createLogFilter()({ ...options, text }).text);
      expect(result).not.toContain('sensitive');
    }
    expect(filter({ ...options, text: 'rotated' }).append).toBe(false);
  }
});

test('split tokens stay masked and a bad regexp is rejected', () => {
  const filter = createLogFilter();
  const options = { regex: false, level: 'all', redact: true, query: '' };
  filter({ ...options, text: 'password=star' });
  expect(filter({ ...options, text: 'ted\n', drop: 0 })).toEqual({ append: true, text: '\n' });
  expect(() => filter({ ...options, text: 'log', query: '[', regex: true })).toThrow();
});
