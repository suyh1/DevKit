import { reportTable } from '../analysis/report-model';
import { editorPositions } from '../editor-positions';
import { lineIndex } from './source-range';

const aliases: Record<string, string> = {
  'U+FEFF': 'BOM',
  'U+00A0': 'NBSP',
  'U+202F': 'NNBSP',
  'U+0009': 'TAB',
  'U+200C': 'ZWNJ',
  'U+200D': 'ZWJ',
  'U+2060': 'WJ',
  'U+00AD': 'SHY',
  'U+200E': 'LRM',
  'U+200F': 'RLM',
};

export function controlLocations(input: string, output: string) {
  const { doc } = editorPositions(input);
  return reportTable(output).rows.map(([line, column, raw, name, code, context], index) => {
    const offset = Number(raw),
      from = doc(offset);
    const label = aliases[code] || (name === '控制字符' || name === '方向控制符' ? code : name);
    return { index, line: +line, column: +column, offset, from, to: from + 1, name, label, code, context };
  });
}

export function lintLocations(input: string, output: string) {
  const lines = lineIndex(input),
    positions = editorPositions(input);
  return reportTable(output).rows.map(([source, problem, detail], order) => {
    const line = Number(source),
      start = lines.starts[line - 1] ?? 0;
    const raw = input.slice(start, lines.starts[line]).replace(/\r?\n$|[\r]$/, '');
    const group = problem.includes('标题')
      ? '标题'
      : problem.includes('锚点')
        ? '锚点'
        : problem.includes('列数')
          ? '表格'
          : '代码围栏';
    const level = problem === '标题跳级' ? Number(/^H(\d)/.exec(detail)?.[1]) : 0;
    const example = level ? raw.replace(/^( {0,3})#{1,6}(?=\s)/, '$1' + '#'.repeat(level + 1)) : undefined;
    const suggestion = level
      ? '建议改为 H' + (level + 1)
      : problem === '重复标题'
        ? '使用不同的标题，便于区分页内链接。'
        : group === '锚点'
          ? '核对目标标题并更新链接中的锚点。'
          : group === '表格'
            ? '将列数与分隔行对齐。单元格内的竖线请写为 \\|。'
            : '检查代码块末尾是否缺少配对的 ' + detail + '。';
    return {
      line,
      from: positions.doc(start),
      raw,
      order,
      group,
      problem,
      detail,
      example,
      suggestion,
      key: line + '-' + order,
    };
  });
}

export type LintIssue = ReturnType<typeof lintLocations>[number];

export function orderedLint(problems: LintIssue[], group: string, order: string) {
  const rows = problems.filter((row) => !group || row.group === group);
  if (order === 'report') return rows;
  if (order === 'group') return rows.sort((a, b) => a.group.localeCompare(b.group, 'zh-CN') || a.line - b.line);
  return rows.sort((a, b) => (order === 'asc' ? a.line - b.line : b.line - a.line));
}
