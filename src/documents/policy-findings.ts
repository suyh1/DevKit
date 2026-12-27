import { parseCsv } from '../practical';
import { matchCspSource, type PolicyLine } from '../analysis/policy-lines';
import type { Options } from '../tools';
export type Finding = { title: string; text: string; status: string; line?: PolicyLine };
const headerNames: Record<string, string> = {
  '预检方法 (Allow-Methods)': 'access-control-allow-methods',
  '预检请求头 (Allow-Headers)': 'access-control-allow-headers',
};
export function policyFindings(output: string, lines: PolicyLine[], options: Options) {
  const rows = parseCsv(output, ',', true, Number.MAX_SAFE_INTEGER).slice(1);
  const cors = options.mode === 'cors';
  const rules = new Map<string, PolicyLine>();
  for (const line of lines) {
    if (cors || !rules.has(line.name)) rules.set(line.name, line);
  }
  const main: Finding[] = [],
    extra: Finding[] = [];
  if (cors) {
    const [[, result, reason], ...checks] = rows;
    for (const [title, status, text] of checks) {
      const line = rules.get(headerNames[title] || title.toLowerCase());
      main.push({ title, text, status, line });
    }
    const match = main.find((item) => item.status === '失败') ?? main[0];
    return { main, extra, result, reason, match: match?.line, rule: match?.title };
  }
  const requested = (options.resource || 'script-src').toLowerCase();
  const match = rules.get(requested) ?? rules.get('default-src');
  let result = '';
  let duplicate = 0;
  const repeats = lines.filter((line) => line !== rules.get(line.name));
  for (const [title, source, status, text] of rows) {
    if (title === '[模拟] ' + requested) result = source;
    else if (status !== '正常') {
      const line = status === '提示' ? repeats[duplicate++] : rules.get(title);
      (status === '高' || (status === '中' && line) ? main : extra).push({ title, text, status, line });
    }
  }
  const rule = match?.name;
  let source = '';
  if (result === '允许加载' && match) {
    const target = new URL(options.testUrl.trim());
    const origin = new URL(options.origin?.trim() || 'https://app.example.com').origin;
    source = match.sources.find((token) => matchCspSource(token, target, origin)) ?? '';
  }
  const reason = !result
    ? '未设置测试资源地址'
    : !match
      ? '没有对应指令或默认限制'
      : (rule !== requested ? requested + ' 回退到 ' + rule + ' · ' : '') +
        (source === "'self'" ? '同源匹配' : source ? '匹配 ' + source : '未匹配任何允许来源');
  return { main, extra, result, reason, match, rule };
}
