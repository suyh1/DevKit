import { health, jsonMap, pivot, pseudonym, reconcile, type Opt } from './tabular';
import { byAnalysis } from './catalog';
import { intervals, invisible } from './diagnostics';
import { ignorePaths, npmDiff, changelog, sbom, recurrence } from './dependencies';
import { tokens, locale, markdown, astSearch } from './content';
import { spring } from './runtime';
import { har, cache, cookie, contract } from './network';
import { grid } from './visual';
import { httpRaw, templateRender, logAnalyze, routeMatch, secretScan } from './dev-tools-extra';
import { snowflakeTool, corsCsp, otpDebug } from './geo-security-extra';
import { reproAnonymize, stateRbacVerify, traceStitch } from './creative-tools';
const handlers: Record<string, (input: string, options: Opt) => Promise<string> | string> = {
  'repro-anonymize': reproAnonymize,
  'state-rbac-verify': stateRbacVerify,
  'trace-stitch': traceStitch,
  'http-raw': httpRaw,
  'template-render': templateRender,
  'log-analyze': logAnalyze,
  'route-match': routeMatch,
  'secret-scan': secretScan,
  snowflake: snowflakeTool,
  'cors-csp': corsCsp,
  'otp-debug': otpDebug,
  'git-ignore': ignorePaths,
  'npm-lock-diff': npmDiff,
  changelog,
  'sbom-diff': sbom,
  rrule: recurrence,
  tokens,
  'i18n-diff': locale,
  'markdown-lint': markdown,
  'ast-search': astSearch,
  'spring-config': spring,
  'har-waterfall': har,
  'openapi-diff': contract,
  'http-cache': cache,
  'cookie-context': cookie,
  'css-grid': grid,
  'mermaid-diagram': async (input) => (await import('./mermaid')).renderDiagram(input),
  reconcile,
  'csv-health': health,
  pivot,
  'json-map': jsonMap,
  pseudonym,
  invisible,
  intervals,
};
export function runAnalysis(id: string, input: string, options: Opt) {
  const handler = handlers[id];
  if (!handler) {
    if (byAnalysis.get(id)?.ext === 'file') throw Error('请在工具中选择本地文件');
    throw Error('请在 DevKit 桌面端安装或启用对应的官方插件。');
  }
  return handler(input, options);
}
