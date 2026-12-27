import { reportTable } from './report-model';
import type { Opt } from './tabular';
export type CookieTarget = 'origin' | 'url' | 'page' | 'at' | 'setAt' | 'input';
export function cookieChecks(report: string, source: string, o: Opt) {
  const raw = source.split(/\r?\n/);
  return reportTable(report).rows.map(([name, status, domain, path, secure, mode, other, number, reqSite, pageSite]) => {
    const line = Number(number);
    const input = raw[line - 1] ?? '';
    const fields = input
      .split(';')
      .slice(1)
      .map((s) => s.trim().split('=')[0].toLowerCase());
    const errors: { message: string; target: CookieTarget }[] = [];
    const invalid = status === '格式错误';
    if (invalid) errors.push({ message: other, target: 'input' });
    if (domain.endsWith(' ×')) errors.push({ message: '请求或设置地址不属于 ' + domain.slice(0, -2), target: 'url' });
    if (path.endsWith(' ×')) errors.push({ message: '请求路径不匹配 ' + path.slice(0, -2), target: 'url' });
    if (secure === '需要 HTTPS')
      errors.push({ message: 'Secure 要求使用 HTTPS', target: /^https:/i.test(o.origin) ? 'url' : 'origin' });
    if (mode.endsWith(' ×'))
      errors.push(
        mode === 'none ×'
          ? { message: 'SameSite=None 要求 Secure', target: 'input' }
          : { message: 'SameSite 限制跨站发送', target: 'page' },
      );
    if (!invalid && other.includes('已过期')) errors.push({ message: '已过期', target: 'at' });
    if (status === '未过期时发送') errors.push({ message: '需提供设置时间以核对 Max-Age', target: 'setAt' });
    const reason = errors.length
      ? ''
      : [
          '域名匹配',
          path === '/ ✓' ? '根路径匹配' : '路径匹配 ' + path.slice(0, -2),
          fields.includes('secure') ? '使用 HTTPS' : '',
          reqSite === pageSite ? '同站请求' : mode === 'none ✓' ? '允许跨站' : '允许本次顶层导航',
        ]
          .filter(Boolean)
          .join('，');
    return { name, status, domain, path, secure, mode, other, line, reqSite, pageSite, errors, reason, fields };
  });
}
export type Verdict = ReturnType<typeof cookieChecks>[number];
