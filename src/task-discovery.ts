import type { DesktopEntry } from './desktop-entries';
import { aliases, workspaceModules, type WorkspaceModuleId } from './catalog';
import { tools, type Options, type ToolId } from './tools';
import type { Suggestion } from './detection';
import { trainTaskSentenceModel } from './task-sentence-model';
import {
  asksConversion, asksPortOwner, asksTcpConnectivity, compareRequest, frontendLanguage, imageObject, isTaskQuery,
  makeQr, qrObject, readQr, requestedPort, requestedText, tableDelimiter, tcpCheckTarget,
} from './task-language';

export { isTaskQuery } from './task-language';

type Destination =
  | { kind: 'tool'; id: ToolId; options?: Options }
  | { kind: 'workspace'; id: WorkspaceModuleId; resourceId?: string };

export type TaskAction = {
  title: string;
  destination: Destination;
  examples: readonly string[];
  accepts?: (query: string) => boolean;
  matches?: (query: string) => boolean;
  resolve?: (query: string) => Destination;
};

const tool = (id: ToolId, title: string, examples: string[], options?: Options): TaskAction =>
  ({ title, destination: { kind: 'tool', id, options }, examples });
const workspace = (id: WorkspaceModuleId, title: string, examples: string[]): TaskAction =>
  ({ title, destination: { kind: 'workspace', id }, examples });

const json = /\bjson\b/;
const certObject = /证书|\b(?:ssl|tls|cert(?:ificate)?)\b/;
const inspectExpiry = /过期|作废|有效期|失效|到期|还(?:能用|剩)|剩余|expires?|expiration|valid for/;
const shrinkImage = /瘦(?:个?身)|减肥|压(?:小|缩)|缩(?:小|减)|变小|体积.{0,5}小|弄小|太(?:大|沉).{0,8}(?:传不|发不)|\b(?:shrink|compress|smaller|reduce)\b/;
const colorObject = /颜色|色值|色号|像素|吸色|取色|什么色|\b(?:color|colour|shade|pixel)\b/;
const timeObject = /时间戳|\b(?:epoch|unix|timestamps?)\b/;
const changesPort = /(?:改|配置|设置|替换|转发|映射).{0,16}端口|端口.{0,8}(?:映射|转发|改成)|\bport (?:mapping|forwarding)\b/;
const csvToJson = asksConversion('table', 'json'), jsonToCsv = asksConversion('json', 'table');
const yamlToJson = asksConversion('yaml', 'json'), jsonToYaml = asksConversion('json', 'yaml');

export function normalizeActionQuery(query: string) {
  return query.normalize('NFKC').toLowerCase().trim();
}

function archiveFormat(query: string) {
  if (/(?<![a-z0-9])(?:rar|7z|tar|tgz|gzip|gz|bzip2|xz)(?![a-z0-9])/i.test(query)) return false;
  return !/解压|解包|\bunzip\b/.test(query) || /不解压|无需解压|比较|对比|比对/.test(query);
}

const portAction: TaskAction = {
  ...workspace('net-diag', '排查端口占用', [
    '哪个程序占着 8080', '查一下端口被什么进程占用', '查找监听这个端口的进程',
    '端口让哪个程序用了', '服务端口被占了怎么查看', '查绑定某个端口的进程', 'which process is using port 8080',
  ]),
  accepts: asksPortOwner,
  matches: asksPortOwner,
  resolve(query) {
    const port = requestedPort(query);
    return { kind: 'workspace', id: 'net-diag', resourceId: port === undefined ? 'ports' : 'ports:' + port };
  },
};

export const archiveActions = {
  list: {
    ...tool('zip-inventory', '查看压缩包里的文件', ['查看压缩包中的文件名', '压缩包里有什么', '不解压怎么查看文件清单', '列出 JAR 文件里的条目']),
    accepts: archiveFormat,
    matches: (query: string) => /归档|压缩包|\b(?:zip|jar)\b/.test(query) && /内部|清单|(?:里的|里面|内部)文件|有哪些文件|文件目录/.test(query) && !compareRequest.test(query),
  },
  compare: {
    ...tool('zip-inventory', '对比两个压缩包', ['两个 ZIP 里哪些文件不一样', '比较两个压缩包内容', '看看两个归档里新增了什么']),
    accepts: archiveFormat,
    matches: (query: string) => /归档|压缩包|\b(?:zip|jar)\b/.test(query) && compareRequest.test(query),
  },
};

const authoredActions: readonly TaskAction[] = [
  archiveActions.list,
  archiveActions.compare,
  portAction,
  {
    ...tool('cert-inspect', '查看证书还剩多久到期', [
      '这个证书还能用几天', '查看证书的到期时间', '看看证书还有多久过期', '检查 TLS 证书是否快过期',
      'when does my SSL certificate expire',
    ]),
    accepts: query => certObject.test(query),
    matches: query => inspectExpiry.test(query),
  },
  { ...tool('pixel-diff', '对比两张截图', [
    '两次截图哪里变了', '截图找不同', '找出两张截图有变化的地方', '比较两张屏幕截图的差别',
  ]), accepts: query => imageObject.test(query) && !/对比度|contrast/.test(query), matches: query => compareRequest.test(query) },
  { ...tool('image-compress', '压小图片文件', [
    '把照片文件弄小一点', '图片体积太大想缩小', '缩减图片的体积', '压缩图片大小',
  ]), accepts: query => imageObject.test(query), matches: query => shrinkImage.test(query) },
  {
    ...tool('diff', '对比两份 JSON', ['看看两个 JSON 的字段差异', '对比两个 JSON 文件哪里有变化', '比较两份 JSON 配置'], { mode: 'json' }),
    accepts: query => json.test(query),
  },
  {
    ...tool('diff', '逐行对比两段文本', ['两版文本哪些行有改动', '对照两份文字内容', '对比两个文本文件有什么不同'], { mode: 'text' }),
    accepts: query => /文本|文字|逐行|\btext\b/.test(query) && !json.test(query),
  },
  {
    ...tool('json-csv', '把 JSON 转成表格', ['JSON 数据导成 CSV 表格', '把 JSON 变成表格', '把对象数组变成表格', '把 JSON 数据转换成 CSV']),
    accepts: jsonToCsv,
    matches: () => true,
    resolve: query => ({ kind: 'tool', id: 'json-csv', options: { delimiter: tableDelimiter(query) } }),
  },
  {
    ...tool('csv-json', '把表格转成 JSON', ['怎么把 CSV 转为 JSON', 'CSV 表格转换成 JSON', '把 TSV 表格变成 JSON 数组']),
    accepts: csvToJson,
    matches: () => true,
    resolve: query => ({ kind: 'tool', id: 'csv-json', options: { delimiter: tableDelimiter(query) } }),
  },
  {
    ...tool('json', '压缩 JSON 格式', ['把 JSON 压成一行', '去掉 JSON 里的空行缩进', '缩小 JSON 文本体积'], { mode: 'compact' }),
    accepts: query => json.test(query),
  },
  tool('text', '删除文本里的重复行', ['每行只保留一份', '文本逐行去重', '清理重复的文本行'], { mode: 'dedupe' }),
  {
    ...tool('yaml', '把 YAML 配置转成 JSON', ['YML 转 JSON', '把 YAML 配置变成 JSON'], { mode: 'yaml-json' }),
    accepts: yamlToJson, matches: () => true,
  },
  {
    ...tool('yaml', '把 JSON 配置转成 YAML', ['JSON 转 YML', '把 JSON 配置变成 YAML'], { mode: 'json-yaml' }),
    accepts: jsonToYaml, matches: () => true,
  },
  tool('mybatis-sql', '从 MyBatis 日志还原 SQL', [
    '把 MyBatis 日志的 SQL 和参数合起来', '从日志里还原带占位符的 SQL', '把 SQL 日志里的问号换成实际参数',
  ]),
  { ...tool('har-waterfall', '查看接口慢在哪个阶段', ['这个接口慢在哪里', '排查请求的耗时瓶颈', '查看 HAR 各阶段用了多久']),
    matches: query => /请求|接口|网址|响应|\bhar\b/.test(query) && /耗时|时间.{0,8}(?:花在|在哪|哪一?步)|慢在/.test(query) },
  { ...tool('qr-code', '识别截图里的二维码', ['从截图里读到二维码链接', '扫描图片中的二维码', '读取图片里面的二维码'], { view: 'scan' }),
    accepts: query => qrObject.test(query) && !makeQr.test(query), matches: query => readQr.test(query) },
  { ...tool('qr-code', '把链接生成二维码', ['给网站生成二维码', '把网址做成一个二维码', '为这段文字制作二维码'], { view: 'generate' }),
    accepts: query => qrObject.test(query) && !readQr.test(query), matches: query => makeQr.test(query) },
  { ...tool('timestamp', '把时间戳转成日期', ['时间戳是什么日期', '把 Unix 秒数变成时间', '毫秒时间戳对应哪天']),
    matches: query => timeObject.test(query) && /哪(?:一)?天|几号|几点|日期|换算|\bdate\b/.test(query),
    resolve: query => ({ kind: 'tool', id: 'timestamp', options: /毫秒|\b(?:ms|milliseconds?)\b/.test(query) ? { unit: 'ms' } : undefined }) },
  {
    ...tool('cron', '查看定时任务下次运行时间', ['Cron 什么时候触发', '定时表达式下次几点跑', '推算 crontab 执行时间']),
    accepts: query => /定时|调度|表达式|\b(?:cron|crontab)\b/.test(query),
  },
  tool('hash', '核对两个目录的文件变化', ['两个文件夹的文件哪些改了', '比对目录文件是否一样', '查看两份目录的文件差异']),
  { ...tool('password', '生成随机密码', ['生成几个安全的随机密码', '给我一组随机口令', '制作高强度密码']),
    matches: query => /密码|口令|pass(?:word|phrase)/.test(query) && /难猜|随机|高强度|生成|generate|random/.test(query) },
  { ...tool('color-picker', '从图片里取颜色', ['吸取截图中的颜色', '找出图片一个像素的色值', '获取图片上的颜色编码']),
    accepts: query => colorObject.test(query), matches: query => imageObject.test(query) && /取色|吸色|什么色|颜色是|哪种颜色|什么颜色/.test(query) },
  tool('color-contrast', '检查文字和背景的对比度', ['字在这个背景上看得清吗', '检查文字和底色的颜色对比度', '核对颜色的无障碍对比度']),
  workspace('project-archive', '把项目文件打包', ['项目文件打包', '把代码目录打成压缩包', '选个项目压缩成 ZIP']),
  workspace('transfer', '把文件传给另一台设备', ['怎么把文件发到手机', '两台电脑之间传文件', '同一个局域网传文件']),
  { ...workspace('http', '发送接口请求', ['测试一下这个 HTTP 接口', '用请求体调 API', '调试请求头和响应']),
    accepts: query => !changesPort.test(query) },
  { ...workspace('monitor', '持续监测网站是否可用', ['网站挂了自动提醒', '定期检查接口是否可用', '监控网页打不开']),
    matches: query => /网站|网页|站点|网址|\bwebsite\b/.test(query) && /提醒|通知|持续监|定期检|告警/.test(query) },
  workspace('protocol-lab', '调试 WebSocket 连接', ['发 WebSocket 消息看看返回', '测试 WebSocket 服务端', '调试网络协议连接']),
  {
    ...workspace('monitor', '检测 TCP 端口连通性', ['端口能不能连上', '怎么测试 TCP 端口通不通', '测试目标主机和端口能否连接', 'check tcp port connectivity']),
    accepts: asksTcpConnectivity, matches: () => true,
    resolve: query => ({ kind: 'workspace', id: 'monitor', resourceId: tcpCheckTarget(query) }),
  },
];

function catalogExamples(description: string, english?: string) {
  const summary = description.split('。')[0].split(/[，；;]/)
    .filter(part => !/不支持|不处理|无法|不能|暂不|不是|不会/.test(part)).join('，');
  return [summary, english].filter((value): value is string => !!value);
}

function catalogOptions(id: ToolId, input: string): Options | undefined {
  if (id === 'proto-diff') {
    if (/解码|反序列化|\bdecode\b/.test(input)) return { mode: 'decode' };
    if (/编码|序列化|\bencode\b/.test(input)) return { mode: 'encode' };
  }
  if (id === 'code-format') {
    const language = input.split(/\W+/).map(frontendLanguage).find(Boolean);
    if (language) return { language };
  }
  if (['base64', 'url', 'html', 'unicode'].includes(id)) {
    if (/解码|反转义|还原|恢复(?:成|为|原文|字符|中文|汉字)|decode|unescape/.test(input)) return { mode: 'decode' };
    if (/编码|转义|encode|escape/.test(input)) return { mode: 'encode' };
  }
  if (id === 'gzip') {
    if (/解压|还原|decompress|gunzip/.test(input)) return { mode: 'decompress' };
    if (/压缩|compress/.test(input)) return { mode: 'compress' };
  }
  if (id === 'json-code' || id === 'type-json') {
    if (/\bjava\b|实体类/.test(input)) return { language: 'java' };
    if (/\b(?:typescript|ts|interface)\b/.test(input)) return { language: 'ts' };
  }
  if (id === 'sql-dialect') return dialectDirection(input);
}

const authoredTools = new Set(authoredActions.filter(action => action.destination.kind === 'tool').map(action => action.destination.id));
const authoredWorkspaces = new Set(authoredActions.filter(action => action.destination.kind === 'workspace').map(action => action.destination.id));
const catalogActions: TaskAction[] = [
  ...tools.filter(entry => !authoredTools.has(entry.id))
    .map(entry => ({
      ...tool(entry.id, entry.name, catalogExamples(entry.description, entry.english)),
      resolve: (input: string): Destination => ({ kind: 'tool', id: entry.id, options: catalogOptions(entry.id, input) }),
    })),
  ...workspaceModules.filter(entry => !authoredWorkspaces.has(entry.id))
    .map(entry => workspace(entry.id, entry.name, catalogExamples(entry.description))),
];
export let taskActions: readonly TaskAction[] = [...authoredActions, ...catalogActions];

function catalogTerms(text: string) {
  const terms = new Set<string>();
  for (const [part] of text.toLowerCase().matchAll(/[a-z][a-z0-9+#.-]*|[\p{Script=Han}]{2,}/gu)) {
    if (/^[a-z]/.test(part)) terms.add(part);
    else for (let i = 1; i < part.length; i++) terms.add(part.slice(i - 1, i + 1));
  }
  return terms;
}

const catalogEvidence = new Map<TaskAction, Set<string>>();
const properNames = new Map<string, TaskAction[]>();
const termFrequency = new Map<string, number>();
function indexAction(action: TaskAction) {
  const { destination } = action;
  const alias = destination.kind === 'tool' ? aliases[destination.id] : '';
  const terms = catalogTerms([action.title, ...action.examples, alias].join(' '));
  catalogEvidence.set(action, terms);
  for (const term of terms) termFrequency.set(term, (termFrequency.get(term) ?? 0) + 1);
  for (const [name] of action.title.toLowerCase().matchAll(/[a-z][a-z0-9+#.-]{2,}/g)) {
    const entries = properNames.get(name) ?? [];
    entries.push(action);
    properNames.set(name, entries);
  }
}

for (const action of catalogActions) indexAction(action);

function matchesCatalogSubject(action: TaskAction, input: string) {
  const terms = catalogEvidence.get(action);
  // A rare catalog term supplies independent evidence of the subject of the request.
  return !!terms && [...catalogTerms(input)].some(term => terms.has(term) && termFrequency.get(term)! <= 6);
}

const dataEngines = /\b(?:postgres(?:ql)?|mysql|sqlite|oracle|kingbase(?:es)?|dm8)\b|达梦|人大金仓/gi;
function dialectDirection(input: string) {
  const names = [...input.matchAll(dataEngines)];
  const normalizeName = (name: string) => ({ postgres: 'postgresql', kingbasees: 'kingbase', '人大金仓': 'kingbase', '达梦': 'dm8' })[name] ?? name;
  const unique = new Set(names.map(match => normalizeName(match[0])));
  if (unique.size !== 2) return;
  const namedTarget = names.find(match => /(?:改成|改为|移植到|迁移到|适配|兼容|转到|转成|转换为|运行在|能在|在|\bto)\s*$/i.test(input.slice(0, match.index)));
  const from = names.find(match => /(?:源(?:方言)?|来自|\bfrom)\s*(?:是|为|:)?\s*$/i.test(input.slice(0, match.index)));
  if (!namedTarget && !from) return;
  const [first, second] = unique;
  const targetDialect = namedTarget ? normalizeName(namedTarget[0]) : normalizeName(from![0]) === first ? second : first;
  return { source: targetDialect === first ? second : first, targetDialect };
}

const catalogTasks: Partial<Record<ToolId | WorkspaceModuleId, (input: string) => boolean>> = {
  'proto-diff': input => /\b(?:protobuf|proto[23]?)\b/.test(input) && !!catalogOptions('proto-diff', input),
  'code-format': input => /格式化|美化|整理|排版/.test(input) && !!catalogOptions('code-format', input),
  'trace-stitch': input => /\b(?:traceid|requestid)\b/.test(input) && /日志|调用|服务|链路/.test(input),
  'sql-dialect': input => !!dialectDirection(input) && /兼容|语句|方言|移植|迁移|跑|转换/.test(input),
  'color-palette': input => /主色|配色|调色板/.test(input) && /色阶|一组|由浅到深|方案/.test(input),
  'csv-health': input => /\b(?:csv|tsv)\b|表格/.test(input) && /缺(?:了|少|失)?.{0,3}(?:字段|列|值)|(?:字段|列|值).{0,3}缺|列数异常|重复记录/.test(input),
  mock: input => /模拟|mock/.test(input) && /接口|响应|\bapi\b/.test(input),
};

function catalogRequest(input: string): TaskAction[] {
  const specific = catalogActions.filter(action => catalogTasks[action.destination.id]?.(input));
  if (specific.length) return specific;
  // A named format plus a request to inspect it, or an explicitly supported mode,
  // remains useful even when the embedding confuses SQLite with a database console.
  const inspection = /看看|查看|看下|查询|读出|展开|列出|提取|有哪|哪些|几(?:行|列|张表)|多少|是什么|\b(?:inspect|list|show|read|view)\b/.test(input);
  if (/(?:写入|插入|删除|加密|解密|签发|签名|压缩|生成|改写|修改)|\b(?:write|delete|encrypt|decrypt|sign|compress|create)\b/.test(input)) return [];
  const named = new Set<TaskAction>();
  for (const term of catalogTerms(input)) {
    const entries = properNames.get(term);
    if (entries?.length !== 1) continue;
    const action = entries[0];
    if (inspection || action.destination.kind === 'tool' && catalogOptions(action.destination.id, input)) named.add(action);
  }
  return [...named];
}

const toolNames = new Map(tools.map(entry => [entry.id, entry.name]));
const workspaceNames = new Map(workspaceModules.map(entry => [entry.id, entry.name]));

export function actionSuggestion(action: TaskAction, query = ''): Suggestion {
  const destination = action.resolve?.(query) ?? action.destination;
  const port = destination.kind === 'workspace' && destination.id === 'net-diag'
    ? /^ports:(\d+)$/.exec(destination.resourceId ?? '') : undefined;
  const reason = port ? '查看 ' + port[1] + ' 端口由哪个进程占用' : action.title;
  return destination.kind === 'tool'
    ? { ...destination, name: toolNames.get(destination.id)!, reason, taskAction: true }
    : { ...destination, name: workspaceNames.get(destination.id)!, reason, taskAction: true };
}

const titles = new Map(taskActions.map(action => [normalizeActionQuery(action.title).replace(/\s+/g, ''), action]));
let declared: DesktopEntry[] = [];
export function setDesktopActions(entries: DesktopEntry[]) {
  declared = entries;
  recognize = undefined;
  toolNames.clear();
  workspaceNames.clear();
  for (const item of tools) toolNames.set(item.id, item.name);
  for (const item of workspaceModules) workspaceNames.set(item.id, item.name);
  const extra: TaskAction[] = [];
  for (const entry of entries) {
    const kind = entry.group === 'tools' ? 'tool' : 'workspace';
    const existing = [...authoredActions, ...catalogActions].find(a =>
      a.destination.kind === kind && a.destination.id === entry.id);
    if (existing && !entry.declared) continue;
    const examples = entry.examples ?? [entry.description];
    extra.push(kind === 'tool' ? tool(entry.id as ToolId, entry.name, examples)
      : workspace(entry.id as WorkspaceModuleId, entry.name, examples));
  }
  taskActions = [...authoredActions, ...catalogActions, ...extra];
  catalogEvidence.clear();
  properNames.clear();
  termFrequency.clear();
  titles.clear();
  for (const action of taskActions) {
    const key = normalizeActionQuery(action.title).replace(/\s+/g, '');
    if (!titles.has(key)) titles.set(key, action);
  }
  for (const action of [...catalogActions, ...extra]) indexAction(action);
}

// Phrases are data, never executable patterns. The selected plugin interprets
// its own command and parameters. Do not normalize path casing or punctuation.
export function desktopCommand(input: string): Suggestion | undefined {
  const text = input.trim();
  if (!text || text.length > 4224 || /[\r\n]/.test(text)) return;
  for (const entry of declared) {
    const command = entry.commands?.find(prefix => text.startsWith(prefix + ' ') || text.startsWith(prefix + '\t'));
    if (!command && !entry.examples?.includes(text)) continue;
    const reason = command || entry.name;
    return entry.group === 'tools'
      ? { kind: 'tool', id: entry.id as ToolId, name: entry.name, reason, input: command ? text.slice(command.length).trim() : undefined }
      : { kind: 'workspace', id: entry.id as WorkspaceModuleId, name: entry.name, reason, workspaceInput: command ? text : undefined };
  }
}
let recognize: ReturnType<typeof trainTaskSentenceModel> | undefined;

// Older search workers return raw scores. New workers select a catalog index
// themselves and cannot provide executable actions or parameters.
export type SemanticResult = readonly number[] | { selected: number };
export function semanticActions() {
  return taskActions.map(({ destination }, i) => ({ id: destination.id, authored: i < authoredActions.length,
    alias: destination.kind === 'tool' ? aliases[destination.id] : undefined }));
}

export function rankTaskActions(query: string, semanticScores?: SemanticResult): { action: TaskAction; score: number }[] {
  const input = requestedText(normalizeActionQuery(query));
  if (!isTaskQuery(query) || !isTaskQuery(input)) return [];
  const exact = titles.get(input.replace(/\s+/g, ''));
  if (exact) return [{ action: exact, score: 3 }];
  const accepted = authoredActions.map(action => action.accepts?.(input) ?? true);
  const explicit = authoredActions.filter((action, index) => accepted[index] && action.matches?.(input));
  if (explicit.length > 0) return explicit.map(action => ({ action, score: 2 }));
  const catalog = catalogRequest(input);
  if (catalog.length > 0) return catalog.map(action => ({ action, score: 2 }));
  if (input.length < 5) return [];
  recognize ??= trainTaskSentenceModel(authoredActions.map(item =>
    [item.title, ...item.examples].map(normalizeActionQuery)));
  const lexical = recognize(input, index => accepted[index]);
  const ordered = authoredActions.map((action, index) => ({ action, score: lexical[index] }))
    .sort((a, b) => b.score - a.score);
  const candidates = [];
  if (ordered[0].score >= 0.38 && ordered[0].score - ordered[1].score >= 0.055) {
    candidates.push({ ...ordered[0], score: 1 + ordered[0].score });
  }
  if (semanticScores && 'selected' in semanticScores) {
    const index = semanticScores.selected;
    const action = taskActions[index];
    if (Number.isInteger(index) && action && accepted[index] !== false && action !== candidates[0]?.action)
      candidates.push({ action, score: 1 });
  } else if (semanticScores?.length === taskActions.length && semanticScores.every(Number.isFinite)) {
    const [first, second] = taskActions.map((action, index) => ({ action, index, score: semanticScores[index] }))
      .sort((a, b) => b.score - a.score);
    const isCatalog = first.index >= authoredActions.length;
    const subjectMatches = isCatalog ? matchesCatalogSubject(first.action, input)
      : accepted[first.index] && [...catalogTerms(input)].some(term =>
        [first.action.title, ...first.action.examples].some(phrase => phrase.toLowerCase().includes(term)));
    if (subjectMatches && first.score >= (isCatalog ? 0.72 : 0.68) && first.score - second.score >= 0.06
        && first.action !== candidates[0]?.action) {
      candidates.push({ action: first.action, score: first.score });
    }
  }
  // A close labelled sentence takes precedence over a semantic-only neighbour.
  return candidates;
}

export function findTaskAction(query: string, semanticScores?: SemanticResult): Suggestion | undefined {
  const command = desktopCommand(query);
  if (command) return command;
  const [first, second] = rankTaskActions(query, semanticScores);
  if (first && first.score !== second?.score) return actionSuggestion(first.action, requestedText(normalizeActionQuery(query)));
}

export function supportsArchiveIntake(files: readonly File[]) {
  return files.length > 0 && files.length <= 2 && files.every(file => /\.(?:zip|jar)$/i.test(file.name));
}
