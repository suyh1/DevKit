import { logDetails, type LogDetails } from './log-details';
import {messageLocations,type MessageLocations} from './message-locations';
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
  reconcile,
  'csv-health': health,
  pivot,
  'json-map': jsonMap,
  pseudonym,
  invisible,
  intervals,
};
// These ranges are local renderer hints. Saved task snapshots and CSV exports keep their public formats.
export type AnalysisDetails = {
  tokens?: import('./content').DesignToken[];
  state?: import('./state-definition').StateReport;
  logs?: LogDetails;
  diff?: [number | null, number | null][];
  trace?: import('./creative-tools').TraceReport;
  intervals?: import('./diagnostics').IntervalReport;
  cluster?: { value:string; points:number; units:number };
  riskTypes?: string[];
  rules?: import('./route-report').RuleTrace[];
  replacements?: {from:number;to:number}[];
  ranges?: import('./template-data').RenderRange[];
  definitions?:import('../generators').GeneratedType[];
  fields?:import('../type-samples').SampleField[];
  message?:MessageLocations;
  versions?:import('../record-tools').VersionReport;
  contract?:import('./contract-source').ContractSummary;
  syntax?:import('./content').SyntaxMatch[];
};
export function runAnalysis(id: string, input: string, options: Opt, details?: AnalysisDetails) {
  if (details && id === 'tokens') return tokens(input, options, details.tokens = []);
  if (details && id === 'state-rbac-verify') return stateRbacVerify(input,options,report=>{details.state=report});
  if (details && id === 'log-analyze') return logAnalyze(input, options, details.logs ??= logDetails());
  if (details && id === 'intervals') return intervals(input,options,report=>{details.intervals=report});
  if (details && id === 'trace-stitch') return traceStitch(input,options, report=>{details.trace=report});
  if (details && id === 'secret-scan' && options.mode !== 'redact') return secretScan(input, options, details.riskTypes=[]);
  if (details && id === 'route-match') return routeMatch(input, options, details.rules=[]);
  if (details && id === 'template-render') return templateRender(input, options, details.ranges=[]);
  if(details&&id==='http-raw')return httpRaw(input,options, details.message=messageLocations());
  if (details && id === 'ast-search') return astSearch(input, options, details.syntax=[]);
  if (details && id === 'openapi-diff') return contract(input,options,summary=>{details.contract=summary});
  const handler = handlers[id];
  if (!handler) {
    if (byAnalysis.get(id)?.ext === 'file') throw Error('请在工具中选择本地文件');
    throw Error('此分析工具由官方插件执行。');
  }
  return handler(input, options);
}
