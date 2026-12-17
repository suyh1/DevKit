// Presentation only. Modes can change inside an open task without replacing
// its editor, options, running worker, or saved document.
const families = {
  convert: ['json-map', 'repro-anonymize', 'json', 'yaml', 'xml', 'properties', 'json-lines', 'markdown-table', 'sql', 'base64', 'gzip', 'url', 'html', 'query-string', 'unicode', 'text', 'timestamp', 'radix', 'tokens', 'css-unit'],
  compare: ['reconcile', 'i18n-diff', 'zip-inventory', 'env', 'npm-lock-diff', 'sbom-diff', 'openapi-diff', 'diff'],
  inspect: ['spring-config', 'json-path', 'http-cache', 'http-status', 'encoding-repair', 'file-signature', 'http-raw', 'binary-struct', 'url-inspect', 'invisible', 'text-stats', 'cron', 'ipv4', 'cert-inspect', 'snowflake', 'jwt'],
  visual: ['screen-capture', 'har-waterfall', 'qr-code', 'trace-stitch', 'intervals', 'chmod', 'css-grid', 'vision-sim', 'color-picker', 'color-convert', 'color-palette', 'color-gradient', 'color-contrast', 'color-mix', 'css-flex', 'css-motion-shadow'],
  generate: ['changelog', 'json-code', 'type-json', 'http-code', 'template-render', 'password', 'uuid', 'ulid'],
  table: ['csv-health', 'pivot', 'pseudonym', 'csv-json', 'json-csv', 'semver', 'log-analyze', 'rrule'],
  test: ['json-schema', 'git-ignore', 'ast-search', 'cookie-context', 'markdown-lint', 'route-match', 'secret-scan', 'regex', 'cors-csp', 'otp-debug', 'state-rbac-verify', 'hash', 'hmac'],
} as const;
type Family = keyof typeof families;
export const toolFamilies = new Map<string, Family>(Object.entries(families)
  .flatMap(([family, ids]) => ids.map(id => [id, family as Family] as const)));

export function toolFamily(id: string, mode?: string) {
  if (id === 'env' && mode !== 'compare') return 'convert';
  if (id === 'ulid' && mode === 'parse') return 'inspect';
  if (id === 'snowflake' && mode === 'generate') return 'generate';
  return toolFamilies.get(id);
}

export function editorSplit(width: number, ratio: number) {
  // The 12px handle is a separate grid track. Each editor retains 420px.
  const minimum = Math.min(50, Math.max(25, Math.ceil(42000 / (width || 1))));
  const maximum = Math.max(minimum, Math.min(75, Math.floor(100 - 43200 / (width || 1))));
  return { available: width >= 900, minimum, maximum, ratio: Math.max(minimum, Math.min(maximum, ratio)) };
}
