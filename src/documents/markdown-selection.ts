import { markdownCells } from '../record-tools';
import { parseCsv } from '../practical';
import type { Options } from '../tools';
import { delimitedRows, type RowLines } from './sheet-preview';
import { lineIndex } from './source-range';

export function tableSelection(input: string, output: string, options: Options) {
  const reverse = options.mode === 'delimited';
  const markdown = reverse ? input : output;
  const flat = reverse ? output : input;
  const sheet = delimitedRows(flat, options, reverse);
  const source = markdown.trim().split(/\r?\n/).slice(2);
  const first = 3 + lineIndex(markdown).line(markdown.length - markdown.trimStart().length) - 1;
  const escape = source.findIndex((s) => s.includes('\\|'));
  return { sheet, source, first, escape };
}

export function currentCells(text: string, range: RowLines, mode: string, delimiter: string) {
  const result: { from: number; to: number }[] = [];
  const { starts } = lineIndex(text);
  const row = text
    .slice(starts[range.first - 1], starts[range.last] ?? text.length)
    .replace(/(?:\r\n?|\n)$/, '')
    .replace(/\r\n?/g, '\n');
  const mark = (from: number, to: number) => {
    result.push({ from, to });
  };
  if (mode === 'delimited') markdownCells(row, mark);
  else parseCsv(row, delimiter === 'tab' ? '\t' : ',', true, 1, undefined, mark);
  return result;
}
