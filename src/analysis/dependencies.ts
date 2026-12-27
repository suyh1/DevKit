import { packages } from './lock-files';
import { csv, type Opt } from './tabular';
import semver from 'semver';
export async function ignorePaths(input: string, o: Opt) {
  const { default: ignore } = await import('ignore'),
    lines = input.split(/\r?\n/);
  const matcher = ignore();
  lines.forEach((pattern, i) => matcher.add({ pattern, mark: String(i + 1) }));
  const exclusions = lines.flatMap((line, i) =>
    line.startsWith('!') && line.length > 1 ? [{ line: i + 1, matcher: ignore().add(line.slice(1)) }] : [],
  );
  const rows: unknown[][] = [['相对路径', '结果', '规则行', '命中规则或说明']];
  const decisions = new Map<string, unknown[]>();
  for (const raw of o.target.split(/\r?\n/).filter(Boolean)) {
    const path = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    const cached = decisions.get(path);
    if (cached) { rows.push([raw, ...cached]); continue; }
    try {
      if (/^(?:\/|[a-z]:\/|\.\.(?:\/|$))/i.test(path)) throw Error('请使用相对于仓库根目录的路径');
      const result = matcher.checkIgnore(path);
      if (result.ignored) rows.push([raw, '忽略', result.rule?.mark, result.rule?.pattern]);
      else {
        let line = 0;
        if (matcher.test(path).unignored)
          for (const rule of exclusions) if (rule.matcher.ignores(path)) line = rule.line;
        rows.push([
          raw,
          line ? '保留（重新包含）' : '保留',
          line || '',
          line ? lines[line - 1] : '没有命中排除规则',
        ]);
      }
    } catch (e) {
      rows.push([raw, '无效路径', '', (e as Error).message]);
    }
    decisions.set(path, rows[rows.length - 1].slice(1));
  }
  return csv(rows);
}
export function npmDiff(input: string, o: Opt) {
  const a = packages(input),
    b = packages(o.target),
    versions = new Map<string, Set<string>>();
  for (const [path, v] of b) {
    const name = path.split('node_modules/').at(-1)!;
    const all = versions.get(name) ?? new Set();
    all.add(v);
    versions.set(name, all);
  }
  const summaries = new Map([...versions].map(([name, set]) => [name, [...set].join(' / ')]));
  const rows: unknown[][] = [['变化', '安装路径', '原版本', '新版本', '新版中的全部版本']];
  for (const path of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(path),
      y = b.get(path),
      name = path.split('node_modules/').at(-1)!, all = versions.get(name);
    if (x === y && (all?.size ?? 0) < 2) continue;
    const change =
      x === undefined
        ? '新增'
        : y === undefined
          ? '移除'
          : x === y
            ? '多版本并存'
            : semver.valid(x) && semver.valid(y)
              ? semver.gt(y, x)
                ? '升级'
                : semver.lt(y, x)
                  ? '降级'
                  : '版本变化'
              : '版本变化';
    rows.push([change, path, x, y, summaries.get(name) ?? '']);
  }
  return csv(rows);
}
export function changelog(input: string, o: Opt = {}) {
  const groups = new Map<string, string[]>();
  for (const raw of input
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)) {
    const line = o.source === 'subject' ? raw : raw.replace(/^[a-f\d]{5,64}\s+/i, ''),
      m = /^(\w+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/.exec(line);
    const type = m?.[1].toLowerCase();
    const group =
      /^BREAKING[ -]CHANGE:/i.test(line) || m?.[3]
        ? '破坏性变更'
        : type === 'feat'
          ? '新增功能'
          : type === 'fix'
            ? '问题修复'
            : type === 'perf'
              ? '性能改进'
              : type === 'docs'
                ? '文档'
                : '其他变更';
    const item = m ? (m[2] ? '**' + m[2] + '** · ' : '') + m[4] : line;
    const list = groups.get(group) ?? [];
    const hash = o.source === 'oneline' ? raw.match(/^([a-f\d]{5,64})\s+/i)?.[1] : undefined;
    list.push('- ' + item + (hash ? ' (' + hash + ')' : ''));
    groups.set(group, list);
  }
  if (!groups.size) throw Error('请输入提交记录');
  return [
    '# 更新说明',
    ...['破坏性变更', '新增功能', '问题修复', '性能改进', '文档', '其他变更']
      .filter((k) => groups.has(k))
      .map((k) => '## ' + k + '\n\n' + groups.get(k)!.join('\n')),
  ].join('\n\n');
}
export { sbom } from './sbom-data';
export async function recurrence(input: string, o: Opt) {
  const lib = await import('rrule'),
    { rrulestr } = lib.default ?? lib;
  const count = Number(o.count);
  if (!Number.isInteger(count) || count < 1 || count > 500) throw Error('次数需为 1 至 500 的整数');
  const format = new Intl.DateTimeFormat('zh-CN', { timeZone: o.zone, dateStyle: 'full', timeStyle: 'long' });
  const rule = rrulestr(input.trim());
  return csv([
    ['序号', 'UTC', o.zone],
    ...rule
      .all((_date: Date, i: number) => i < count)
      .map((date: Date, i: number) => [i + 1, date.toISOString(), format.format(date)]),
  ]);
}
