import { reportTable } from '../analysis/report-model';
import type { RuleTrace } from '../analysis/route-report';

function kind(mode: string, source: string) {
  if (!source) return '未命中';
  if (mode === 'glob') return source.startsWith('!') ? '排除' : '通配';
  if (mode === 'route') return source.includes(':') ? '参数路由' : source.includes('*') ? '通配' : '精确';
  const modifier = source.replace(/^location\s+/i, '').split(/\s+/)[0];
  return modifier === '='
    ? '精确'
    : modifier === '^~'
      ? '优先前缀'
      : modifier === '~*'
        ? '正则 · 忽略大小写'
        : modifier === '~'
          ? '正则'
          : '前缀';
}
export function routeDecisions(report: string, mode: string, paths: string, traces: RuleTrace[] = []) {
  const positions = paths
    .split(/\r?\n/)
    .map((value, index) => (value.trim() ? index + 1 : 0))
    .filter(Boolean);
  return reportTable(report).rows.map(([path, state, record, reason, params], index) => {
    const prefix = /^#(\d+)\s/.exec(record);
    const line = prefix ? Number(prefix[1]) : undefined;
    const raw = prefix ? record.slice(prefix[0].length) : '';
    const trace = traces[index];
    const other = trace?.alternatives.filter((n) => n !== line) ?? [];
    const label = kind(mode, raw);
    return {
      index,
      path,
      pathLine: positions[index],
      state,
      line,
      raw,
      reason,
      params,
      label,
      other,
      count: trace?.count ?? 0,
    };
  });
}
export const routeHints: Record<string, string> = {
  nginx: '= 精确匹配，^~ 优先前缀，~ 与 ~* 正则。普通前缀选最长项。',
  route: ':id 捕获路径参数，:id? 允许省略，** 匹配剩余路径。按声明顺序取首项。',
  glob: '* 匹配段内字符，** 可跨目录，! 排除。以最后命中的规则为准。',
};
