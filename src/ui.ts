import { Scan, ShieldCheck, Braces, Binary, Link, Clock3, Fingerprint, KeyRound, Regex, Code2, FileCode2, Table2, FileKey2, CaseSensitive, Hash, Code, Pipette, Palette, Contrast, Blend, Paintbrush, SlidersHorizontal, FileJson2, FileSpreadsheet, Database, FileDiff, ScanLine, LockKeyhole, MapPin, Activity, ScrollText, ServerCog, Server, FolderOpen, Send, Terminal } from 'lucide-react';
import { categories, type workspaceModules } from './catalog';
import { GitBranch, QrCode, PanelsTopLeft, ListOrdered, BookOpen, ClipboardList, FolderUp, ArrowLeftRight, Workflow, Presentation, Container, CalendarClock, KeySquare, TerminalSquare, ClipboardCheck, Radar, Cable, ScanSearch } from 'lucide-react';

import { CalendarDays, ChartNoAxesColumn, ChartGantt, FileArchive, Images, Scroll, GitCompareArrows, BookKey, Workflow as FlowIcon, Grid2X2, FileType2, MapPinned, Timer, ListTree, AppWindowMac, Cookie, CalendarRange, GitCommitHorizontal, Languages, Network, ShieldAlert, Compass, Snowflake, Sparkles, Type, FileText, Route, Radio, Cpu, ShieldCheck as VerifyIcon, Eye, Replace } from 'lucide-react';
import type {AnalysisId} from './analysis/catalog';
const pluginIcons = new Map(Object.entries({FileSpreadsheet, Type, MapPin, Activity, ChartNoAxesColumn, Compass, MapPinned, Images, AppWindowMac, ListTree, FileArchive, Network, FlowIcon, Table2, FileDiff, Database, GitCompareArrows, Paintbrush, Code2, FileJson2, ClipboardCheck, Container, CalendarClock, BookOpen, KeySquare, ScanSearch, GitBranch, ShieldAlert, Workflow, ClipboardList, Cable, TerminalSquare, Radio, Presentation}));
export const pluginIcon = (key?:string) => pluginIcons.get(key ?? '') ?? Code2;
const analysisIcons = {
  reconcile: GitCompareArrows, 'csv-health': FileSpreadsheet, pivot: Table2, 'json-map': FlowIcon, pseudonym: LockKeyhole,
  invisible: ScanLine, intervals: CalendarRange,
  'git-ignore': FileCode2, 'npm-lock-diff': GitCompareArrows, changelog: GitCommitHorizontal, 'sbom-diff': ClipboardList,
  rrule: CalendarDays, tokens: Palette, 'i18n-diff': Languages, 'markdown-lint': BookOpen,
  'ast-search': Code2, 'spring-config': SlidersHorizontal,
  'har-waterfall': ChartGantt, 'openapi-diff': FileDiff,
  'http-cache': Timer, 'cookie-context': Cookie, 'css-grid': Grid2X2,
  'encoding-repair': Languages,
  'cert-inspect': BookKey,
  'file-signature': FileType2, 'zip-inventory': FileArchive,
  'http-raw': Radio, 'template-render': FileText,
  'log-analyze': ScrollText, 'route-match': Route, 'secret-scan': ShieldAlert,
  snowflake: Snowflake, 'cors-csp': ShieldAlert, 'otp-debug': KeyRound,
  'binary-struct': Cpu, 'repro-anonymize': Replace,
  'state-rbac-verify': VerifyIcon, 'trace-stitch': ChartGantt, 'vision-sim': Eye,
} satisfies Record<AnalysisId, typeof Scroll>;
export const toolIcons: Record<string, typeof Code2> = { ...analysisIcons, 'json-lines': Braces, 'markdown-table': Table2, 'screen-capture': Scan, 'qr-code': QrCode, semver: ListOrdered, 'css-flex': PanelsTopLeft, 'css-motion-shadow': Sparkles, xml: FileCode2, gzip: Binary, ipv4: Link, chmod: LockKeyhole, ulid: KeyRound, 'text-stats': CaseSensitive, 'json-path': ScanLine, 'json-schema': FileJson2, 'query-string': Link, 'http-code': FileCode2, cron: Clock3, env: SlidersHorizontal, properties: FileCode2, hmac: FileKey2, unicode: Binary, 'css-unit': SlidersHorizontal, 'http-status': ScanLine, yaml: FileJson2, 'csv-json': FileSpreadsheet, sql: Database, diff: FileDiff, 'url-inspect': ScanLine, password: LockKeyhole, json: Braces, 'json-code': FileCode2, 'type-json': FileJson2, 'json-csv': Table2, base64: Binary, url: Link, html: Code, timestamp: Clock3, hash: Fingerprint, uuid: KeyRound, regex: Regex, jwt: FileKey2, radix: Hash, text: CaseSensitive, 'color-picker': Pipette, 'color-convert': SlidersHorizontal, 'color-palette': Palette, 'color-gradient': Paintbrush, 'color-contrast': Contrast, 'color-mix': Blend };
export const categoryIcons = { data: Braces, code: Code2, encode: Binary, text: CaseSensitive, utility: Clock3, security: ShieldCheck, color: Palette };
export const categoryMeta: Record<string, { key: string; description: string }> = Object.fromEntries(categories.map(category => [category.name, category]));
export const categoryOrder = categories.map(category => category.name);

export const workspaceModuleNav: Record<typeof workspaceModules[number]['id'], { Icon: typeof Send; hint:string }> = {
  http: { Icon: Send, hint: '接口设计与调试' },
  projects: { Icon: FolderOpen, hint: '项目入口与环境档案' },
  'file-shares': { Icon: FolderUp, hint: '在浏览器下载本机文件' },
  transfer: { Icon: ArrowLeftRight, hint: '文件与文字互传' },
  nginx: { Icon: Server, hint: '配置与实例管理' },
  jar: { Icon: ServerCog, hint: '应用服务启停与控制台' },
  monitor: { Icon: Activity, hint: '可用率与故障记录' },
  logs: { Icon: ScrollText, hint: '实时日志多窗对照' },
  'lan-hosts': { Icon: Terminal, hint: 'SSH、文件传输与扩展会话' },
  'net-diag': { Icon: Radar, hint: 'Hosts 方案切换与端口占用诊断' },
};


