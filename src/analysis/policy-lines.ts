/** Offsets always address the unmodified header, including its prefix and CRLFs. */
export interface PolicyLine {
  index: number;
  from: number;
  to: number;
  name: string;
  sources: string[];
}
export function policyLines(input: string, cors: boolean) {
  const offset = cors ? 0 : (/^Content-Security-Policy(?:-Report-Only)?\s*:\s*/i.exec(input)?.[0].length ?? 0);
  const lines: PolicyLine[] = [];
  const raw = input.slice(offset);
  let index = 0;
  for (const match of raw.matchAll(cors ? /[^\n]*(?:\n|$)/g : /[^;]*(?:;|$)/g)) {
    const text = match[0].trimEnd();
    const from = offset + match.index! + (text.length - text.trimStart().length);
    const to = offset + match.index! + text.length;
    const value = (cors ? text : text.replace(/;$/, '')).trim();
    const at = value.indexOf(':');
    const [key, ...sources] = cors
      ? at > 0
        ? [value.slice(0, at).trim(), value.slice(at + 1).trim()]
        : ['', value]
      : value.split(/\s+/);
    if (value) lines.push({ index, from, to, name: key.toLowerCase(), sources });
    index++;
  }
  return lines;
}

export function matchCspSource(source: string, targetUrl: URL, pageOrigin: string): boolean {
  if (source === "'none'") return false;
  if (source === '*') return ['http:', 'https:', 'ws:', 'wss:'].includes(targetUrl.protocol);
  if (source === "'self'") return targetUrl.origin === pageOrigin;
  if (source.endsWith(':')) return targetUrl.protocol === source;
  try {
    if (source.includes('://')) {
      const normalized = source.replace('*.', 'wildcard-sub.');
      const u = new URL(normalized);
      if (u.protocol !== targetUrl.protocol) return false;
      const sourcePath = source.replace(/^[a-z]+:\/\/[^/]+/i, '');
      const parts = sourcePath.split('/');
      const targetParts = targetUrl.pathname.split('/');
      const directory = parts.at(-1) === '';
      if (directory) parts.pop();
      if (
        sourcePath &&
        ((!directory && parts.length !== targetParts.length) ||
          parts.length > targetParts.length ||
          parts.some((part, index) => decodeURIComponent(part) !== decodeURIComponent(targetParts[index])))
      )
        return false;
      if (source.includes('*.')) {
        const suffix = u.hostname.replace(/^wildcard-sub/, '');
        return (
          u.port === targetUrl.port &&
          targetUrl.hostname.endsWith(suffix) &&
          targetUrl.hostname.length > suffix.length
        );
      }
      return u.host === targetUrl.host;
    }
    if (source.startsWith('*.')) {
      const suffix = source.slice(1);
      return targetUrl.hostname.endsWith(suffix) && targetUrl.hostname.length > suffix.length;
    }
    return targetUrl.host === source || targetUrl.hostname === source;
  } catch {
    return false;
  }
}
