import { tools, type Options, type ToolId } from './tools';
import { workspaceModules, type WorkspaceModuleId } from './catalog';
import { hexColor, parseColor } from './colors';
import { parseCsv } from './practical';
import { timestampDate } from './time-conversion';
import { ipv4 } from './extended';
import { sessionSeed } from './lan-protocols';
import { parseWorkspaceLink } from './workspace-link-format';
import { findTaskAction, normalizeActionQuery } from './task-discovery';
import { frontendLanguage, requestedText } from './task-language';
import type { PluginIntent, PluginView } from './official-plugins';
import { normalizePluginLibraryAddress } from '../shared/plugin-library-address.mjs';
import { findCatalogCorrection } from './discovery';
import { parseHttpConfig, type HttpDraft } from './http-model';
import { byAnalysis } from './analysis/catalog';

export type ServiceDraft = { kind: 'jar' | 'npm' | 'program' | 'script'; jar?: string; program?: string; script?: string; name?: string; jvm?: string; args?: string };

export type Suggestion = { taskAction?: true } & (
  | { kind: 'tool'; id: ToolId; name: string; reason: string; input?: string; options?: Options }
  | { kind: 'workspace'; feature?: string; protocol?: string; id: WorkspaceModuleId; name: string; reason: string; service?: ServiceDraft; hostDraft?: Partial<import('./lan-api').HostDraft>; resourceId?: string; archivePath?: string; archiveLevel?: number; gitMode?: import('./git-api').GitMode;gitSeed?:import('./git-api').GitSeed; httpDraft?: HttpDraft; workspaceInput?: string; options?: never });
export const DETECTION_LIMIT = 200_000;

// Desktop actions stay outside the tool and shared-workspace registries.
export type PluginSuggestion = { kind: 'plugin'; id: 'official-plugins'; view: PluginView; intent?: PluginIntent; name: string; reason: string };
export type ConfigSuggestion = { kind:'config'; id:'config-storage'; name:string; reason:string };
export function configSuggestion(input: string): ConfigSuggestion | undefined {
  if (input.length > 160 || /[\r\n]/.test(input)) return;
  const query = requestedText(normalizeActionQuery(input)).replace(/\s+/g, '').replace(/^(?:我想要?|我要|请?帮我|请|怎么|如何)/, '');
  if (/^(?:(?:恢复|导入|导出|备份|下载|迁移)(?:devkit)?(?:configs(?:zip)?|工作台配置|插件配置|配置备份)|(?:核对|查看|补齐)(?:恢复后|备份中|迁移后)(?:的)?(?:缺少的)?插件(?:清单)?)$/i.test(query))
    return {kind:'config', id:'config-storage', name:'配置文件', reason:'备份或恢复 configs ZIP，核对需要补齐的插件'};
}
export const offlinePlugins: PluginSuggestion = {
  kind: 'plugin', id: 'official-plugins', view: 'offline', name: '离线安装插件', reason: '选择插件包所在的文件夹，核对后安装',
};
const pluginRequest = /^(?:我想要?|我要|请?帮我|请|怎么|如何)\s*/;

function lanPluginSuggestion(text: string, query: string): PluginSuggestion | undefined {
  // Read the original address before text normalization can remove whitespace or URL punctuation.
  const action = text.replace(pluginRequest, '');
  const source = /^(?:从|通过|使用|用)\s*(?:(?:局域网|内网)?插件库\s*)?(\S+?)\s*(?:安装|下载)(?:官方)?插件(?:包)?$/.exec(action)
    ?? /^(?:连接到?|访问|打开|使用)?\s*(?:局域网|内网|LAN|HTTP|共享)?\s*(?:官方)?插件库(?:地址)?\s*[:：]?\s*(\S+)$/i.exec(action);
  const address = normalizePluginLibraryAddress(source?.[1]);
  const connect = /^(?:打开|连接到?|访问|使用|切换到)?(?:局域网|内网|lan|http)(?:官方)?插件库$|^(?:连接到?|访问|使用)共享插件库$/.test(query);
  const install = /^(?:从|通过|在)?(?:局域网|内网|lan)(?:插件库)?安装(?:官方)?插件$|^(?:官方)?插件局域网安装$/.test(query);
  if (address || connect || install) {
    return {
      kind: 'plugin', id: 'official-plugins', view: 'lan', name: '局域网安装插件',
      reason: address ? '带入插件库地址，确认后连接' : '填写插件库地址，确认后连接',
      ...(address && { intent: { address } }),
    };
  }
  if (/^(?:在?(?:局域网|内网))?(?:开启|开始|停止)?共享(?:本机)?(?:离线)?插件库$/.test(query)
    || /^(?:开启|开始|停止)?(?:局域网|离线)?插件库共享$|^(?:把|将)?(?:离线)?插件库共享到(?:局域网|内网)$/.test(query))
    return { ...offlinePlugins, intent: { share: true }, name: '共享离线插件库', reason: '在离线安装页查看共享设置' };
}

export function pluginSuggestion(input: string): PluginSuggestion | undefined {
  if (input.length > 2048 || /[\r\n]/.test(input)) return;
  const text = input.trim().replace(/^"(.+)"$/, '$1');
  if (/\.devkit-plugin$/i.test(text)) {
    if (/^(?:我?不|别|无需|do not\b|don't\b|git |npm |curl )/i.test(text)) return;
    if (/^(?:[a-z]:[\\/])?[^:=<>|"*?]+\.devkit-plugin$/i.test(text)) return offlinePlugins;
    return;
  }
  if (text.length > 160) return;
  const query = requestedText(normalizeActionQuery(text)).replace(/\s+/g, '').replace(pluginRequest, '');
  const lan = lanPluginSuggestion(text, query);
  if (lan) return lan;
  if (/^(?:一键|批量)?(?:下载(?:全部|所有)(?:官方)?插件(?:包)?|(?:下载|导出)(?:官方)?离线插件库)$/.test(query))
    return { kind: 'plugin', id: 'official-plugins', view: 'catalog', name: '下载离线插件库', reason: '进入官方插件在线库，选择保存位置后下载全部插件' };
  if (/^(?:离线安装(?:官方)?插件|(?:官方)?插件离线安装|从(?:本地)?文件夹安装插件|(?:设置|选择|指定|更换)?(?:离线)?插件(?:文件夹|目录)|(?:打开|查看|切换到|选择)?离线插件库)$/.test(query)) return offlinePlugins;
  if (/^(?:打开|管理|查看)?(?:devkit)?(?:官方插件(?:管理)?|插件管理)$/.test(query))
    return { kind: 'plugin', id: 'official-plugins', view: 'catalog', name: '官方插件', reason: '查找、安装和管理插件' };
}

export function matchingFileTools(name: string) {
  return detectTools(name).filter(match => match.kind === 'tool' && match.input === undefined && byAnalysis.get(match.id)?.ext === 'file');
}

const toolNames = new Map(tools.map(t => [t.id, t.name]));
const workspaceNames = new Map(workspaceModules.map(w => [w.id, w.name]));
const intents: Partial<Record<ToolId, string[]>> = {
  password: ['生成密码', '随机密码'], hash: ['计算哈希', '计算摘要'], uuid: ['生成 uuid', '生成uuid'],
  'css-flex': ['弹性布局'], hmac: ['计算 hmac'],
  'css-motion-shadow': ['动效曲线', '贝塞尔曲线', '阴影生成', 'box-shadow'],
  snowflake: ['雪花 id', '雪花id', '生成雪花 id'],
  'otp-debug': ['totp', 'hotp', '动态口令', '2fa'],
  'secret-scan': ['敏感信息扫描', '密钥扫描', '扫描密钥'],
  'coord-convert': ['坐标系转换', '火星坐标', '百度坐标'],
  'binary-struct': ['二进制解析', '二进制解剖', '位域解析', 'hex 解析', 'modbus 解析'],
  'ddl-impact': ['ddl 评估', '锁表评估', '变更风险'],
  'repro-anonymize': ['保形脱敏', '可逆脱敏', '复现脱敏', 'sql 脱敏'],
  'state-rbac-verify': ['状态机验证', '权限策略验证', 'rbac 验证'],
  'trace-stitch': ['调用链分析', '链路拼装', '因果链路', '多源日志'],
  'vision-sim': ['色盲模拟', '色盲仿真', '视觉无障碍'],
  'har-waterfall': ['har 瀑布', 'har 耗时'],
  pseudonym: ['稳定替名脱敏', '替名脱敏'],
  invisible: ['隐形字符', '不可见字符'],
  'http-raw': ['http 拆解', 'multipart 拆解', 'sse 拆解'],
  'sql-dialect': ['国产 sql 转换', '达梦 sql', '金仓 sql'],
  'proto-diff': ['protobuf', 'protobuf 对比'],
  'mock-data': ['mock 数据', 'mock数据', 'mock 数据与接口'],
  'zip-inventory': ['ZIP 清单与比较', '压缩包对比', '对比压缩包'],
};

type Rules = {
  tool: (id: ToolId, reason: string, options?: Options, input?: string) => void;
  workspace: (id: WorkspaceModuleId, reason: string, service?: ServiceDraft, resourceId?: string, httpDraft?: HttpDraft) => void;
  open: (id: ToolId, reason: string, options?: Options) => void;
  paste: (id: WorkspaceModuleId, reason: string, input: string) => void;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function cssShadowOptions(text: string): Options | undefined {
  const value = /\bbox-shadow\s*:\s*([^;}]+)/i.exec(text)?.[1].trim();
  if (!value) return;
  const layers = value === 'none' ? [] : value.split(/,(?![^()]*\))/);
  if (layers.length > 6) return;
  try {
    const parsed = layers.map((layer, index) => {
      const tokens: string[] = layer.trim().match(/[\w-]+\([^)]*\)|\S+/g) || [];
      const inset = tokens.includes('inset');
      const dimensions = tokens.filter(token => /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)px$|^0$/i.test(token));
      const paint = tokens.filter(token => token !== 'inset' && !dimensions.includes(token));
      const [x, y, blur = 0, spread = 0] = dimensions.map(token => Number.parseFloat(token));
      if (dimensions.length < 2 || dimensions.length > 4 || paint.length > 1 || blur < 0) throw new Error();
      const color = parseColor(paint[0] || '#000');
      return { id: 'layer-' + index, inset, x, y, blur, spread, color: hexColor(color, false), alpha: color.a };
    });
    return { mode: 'shadow', layers: JSON.stringify(parsed) };
  } catch { return; }
}

function flexOptions(text: string): Options {
  const options: Options = {};
  const declarations = { 'flex-direction': 'direction', 'flex-wrap': 'wrap', 'justify-content': 'justify', 'align-items': 'align', gap: 'gap', width: 'width' };
  for (const [property, key] of Object.entries(declarations)) {
    const value = new RegExp('(?:^|[;{\\s])' + property + '\\s*:\\s*([^;}]+)', 'i').exec(text)?.[1].trim();
    if (!value) continue;
    if (key === 'width' || key === 'gap') {
      const pixels = /^(\d+)px$/.exec(value)?.[1] || (value === '0' ? '0' : '');
      if (pixels && Number(pixels) >= (key === 'width' ? 120 : 0) && Number(pixels) <= (key === 'width' ? 1200 : 100)) options[key] = pixels;
    } else if (({
      direction: ['row', 'row-reverse', 'column', 'column-reverse'],
      wrap: ['nowrap', 'wrap', 'wrap-reverse'],
      justify: ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'],
      align: ['stretch', 'flex-start', 'center', 'flex-end'],
    }[key] || []).includes(value)) options[key] = value;
  }
  return options;
}

function secretMaterial(text: string) {
  return /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|AKIA[0-9A-Z]{16}|LTAI[a-zA-Z0-9]{12,}|(?:postgres(?:ql)?|mysql|redis|rediss|mongodb):\/\/[^:\s/@]+:[^@\s]+@|"(?:password|secret|token|api[_-]?key)"\s*:\s*"[^"]+")/i.test(text);
}

function contract(r: Rules, comparable: boolean) {
  if (comparable) r.tool('openapi-diff', '核对两份 OpenAPI 契约', { target: '' });
  r.workspace('http', '可在 HTTP 调试中导入接口定义');
  r.workspace('mock', '可根据接口定义配置模拟响应');
}

export function suggestedRecordPath(data: unknown) {
  const isRows = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(record);
  if (isRows(data)) return '$[*]';
  if (!record(data)) return '$';
  const fields = Object.entries(data).filter(([, value]) => isRows(value));
  if (fields.length !== 1) return '$';
  const key = fields[0][0];
  const path = '$[' + JSON.stringify(key) + '][*]';
  return path.length <= 2000 ? path : '$';
}

function jsonRules(data: unknown, text: string, r: Rules) {
  const { tool, workspace } = r;
  const first = Array.isArray(data) ? data[0] : data;
  const rows = Array.isArray(data) && data.length > 0 && data.every(record);
  if (record(data) && Array.isArray(data.rules) && data.rules.some(rule => record(rule) && ['allow', 'deny'].includes(String(rule.effect)))) {
    tool('state-rbac-verify', '检测 RBAC 权限规则冲突并模拟命中链路', { mode: 'rbac' });
  }
  const hasSecret = secretMaterial(text);
  if (hasSecret) tool('secret-scan', '检测到疑似密钥或凭据，建议扫描并脱敏');
  if (record(first) && record(first.Plan) && typeof first.Plan['Node Type'] === 'string')
    tool('pg-plan', '识别到 PostgreSQL 执行计划');
  if (record(data)) {
    if (data.openapi && record(data.paths)) contract(r, true);
    else if (data.swagger && record(data.paths)) contract(r, false);
    if (data.lockfileVersion && (record(data.packages) || record(data.dependencies)))
      tool('npm-lock-diff', '识别到 npm 锁文件，请补充另一个版本', { target: '' });
    if (data.bomFormat === 'CycloneDX') tool('sbom-diff', '识别到 CycloneDX 组件清单', { target: '' });
    if (record(data.log) && Array.isArray(data.log.entries)) tool('har-waterfall', '识别到 HAR 请求记录');
    if (data.version === 3 && Array.isArray(data.sources) && typeof data.mappings === 'string')
      tool('source-map', '识别到 Source Map，请补充异常堆栈', { target: '' });
    if (Array.isArray(data.nodes) && Array.isArray(data.samples) && Array.isArray(data.timeDeltas))
      tool('cpu-profile', '识别到 V8 CPU 采样');
    const webpack = (items: unknown) => Array.isArray(items) && items.some(item => record(item) && typeof item.name === 'string' && typeof item.size === 'number');
    const esbuild = record(data.outputs) && Object.values(data.outputs).some(item => record(item) && typeof item.bytes === 'number');
    const modules = webpack(data.modules);
    if (esbuild || modules || webpack(data.assets))
      tool('bundle-size', '识别到构建体积统计，请补充新版统计', { target: '', mode: esbuild || modules ? 'package' : 'output' });
    if (typeof data.type === 'string' && /^(?:Feature(?:Collection)?|GeometryCollection|(?:Multi)?(?:Point|LineString|Polygon))$/.test(data.type)
      && ('coordinates' in data || 'geometry' in data || 'features' in data || 'geometries' in data))
      tool('geojson-map', '识别到 GeoJSON 几何或要素');
    if (/"\$value"\s*:/.test(text)) tool('tokens', '识别到带 $value 的设计令牌');
    if (/:\s*"[^"\n]*\{[\w.-]+[,}]/.test(text)) tool('i18n-diff', '发现翻译消息占位符', { target: '' });
    if (typeof data.url === 'string' && /^https?:\/\//i.test(data.url)) {
      tool('http-code', '从请求配置生成客户端代码');
      const draft = requestDraft(text);
      if (draft) workspace('http', '带入 HTTP 请求配置', undefined, undefined, draft);
    }
    if (data.$schema || (data.type === 'object' && record(data.properties)) || (data.type === 'array' && record(data.items))) {
      tool('mock-data', '按 Schema 生成示例记录', { source: 'schema' });
      workspace('mock', '可按 Schema 配置接口响应');
    }
    if (data.format === 'devkit-project-center') workspace('projects', '识别到项目中心导出文件');
  }
  // Field names such as "name" also occur in Webpack metadata and JSON Schema.
  if (hasSecret || /"(?:name|user|email|phone|mobile|address|secret|token|password|api[_-]?key|姓名|手机|地址)"\s*:/i.test(text))
    tool('repro-anonymize', '保形脱敏 JSON 敏感字段并生成可逆字典');
  tool('json', '识别到 JSON 对象或数组');
  tool('json-code', '从 JSON 样本生成类型');
  if (rows) tool('json-csv', '对象数组可导出为表格');
  tool('yaml', '将 JSON 转为 YAML', { mode: 'json-yaml' });
  if (Array.isArray(data)) tool('json-lines', '将数组拆为逐行记录', { mode: 'lines' });
  const path = suggestedRecordPath(data);
  tool('json-path', path === '$' ? '按路径提取字段' : '提取记录 ' + path, { path });
  tool('json-schema', '从样本推断 JSON Schema');
  if (!Array.isArray(data) || data.length) tool('mock-data', '从样本生成测试记录', { source: 'example' });
  if (record(data) || rows) {
    tool('json-map', '按映射重组 JSON 字段');
    tool('pseudonym', '选择 JSON 字段做稳定替名');
  }
  tool('diff', '与另一份 JSON 比较', { mode: 'json', target: '' });
}

function tableRules(text: string, firstLine: string, r: Rules) {
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  if (!firstLine.includes(delimiter)) return;
  try {
    const [header, ...rows] = parseCsv(text, delimiter);
    if (!rows.length || header.length < 2 || !rows.some(row => row.length > 1)) return;
    const options = { delimiter: delimiter === '\t' ? 'tab' : 'comma' };
    r.tool('csv-json', '将分隔表格导入为 JSON', options);
    r.tool('csv-health', '检查表格的空值、重复和列数');
    r.tool('markdown-table', '将表格转为 Markdown', options);
    r.tool('reconcile', '选择业务键并补充第二张表', { keys: header[0], target: '' });
    r.tool('pivot', '按字段分组汇总', { keys: header[0], aggregate: 'count' });
    r.tool('pseudonym', '选择表格列做稳定替名', { keys: header[0] });
  } catch { /* Quoted prose or source code can contain commas too. */ }
}

function fileRules(text: string, r: Rules) {
  if (text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
  if (text.length > 2048 || /[\r\n<>"|?*]/.test(text) || /^\w+:\/\//.test(text)) return;
  const path = /^(?:[a-z]:[\\/]|\\\\[^\\]+\\|\/[^/])\S/i.test(text);
  const extension = /(?:^|[\\/])[^\\/:=]+\.([a-z][a-z0-9]{0,11})$/i.exec(text)?.[1].toLowerCase();
  if (path) r.workspace('file-shares', '可在本机选择此路径建立文件共享');
  if (path || extension) r.workspace('transfer', '可选择文件进行局域网传输');
  if (!extension) return;
  const language = frontendLanguage(extension);
  if (language) r.open('code-format', '导入源文件整理代码', { language });
  if (extension === 'svg') r.open('svg-optimize', '导入 SVG 文件精简图形源码');
  if (extension === 'map') r.open('source-map', '导入 Source Map 并补充异常堆栈');
  if (extension === 'cpuprofile') r.open('cpu-profile', '导入 V8 CPU 采样');
  if (extension === 'proto') r.open('proto-diff', '导入 Protobuf 消息定义');
  if (extension === 'md' || extension === 'markdown') {
    r.open('markdown-lint', '选择 Markdown 文件检查文档结构');
    r.workspace('knowledge', '可在知识库中编辑 Markdown 文档');
  }
  if (extension === 'geojson') r.open('geojson-map', '导入 GeoJSON 文件查看地图与几何信息');
  if (/^(png|jpe?g|webp|bmp|svg)$/i.test(extension)) {
    r.open('image-compress', '选择原图比较压缩结果');
    r.open('pixel-diff', '选择两张图片核对像素');
    r.open('vision-sim', '仿真色盲、低视力与强光屏下的界面效果');
    r.open('favicon-kit', '从母图制作站点图标');
    r.open('color-picker', '选择图片并从像素取色');
    r.workspace('whiteboard', '可将图片导入画板协作标注');
  }
  if (/^(bin|elf|so|dll|exe|dylib|o|hex|pcap|raw)$/i.test(extension)) {
    r.open('binary-struct', '按 ELF / PE / Mach-O / 位域模板解剖二进制结构');
  }
  if (extension === 'xlsx') r.open('excel-inspect', '选择 Excel 工作簿查看工作表');
  if (extension === 'mmd' || extension === 'mermaid') r.open('mermaid-diagram', '选择 Mermaid 源文件绘制图表');
  if (/^(sqlite3?|db3?)$/.test(extension)) {
    r.open('sqlite-inspect', '离线浏览 SQLite 表结构与分页数据');
    r.workspace('db-workbench', '在数据库工作台中登记并查询 SQLite');
  }
  if (/^(ttf|otf|woff2?|ttc)$/.test(extension)) r.open('font-inspect', '检查字体元数据、字符覆盖与实时预览');
  if (/(?:^|[\\/])(?:docker-)?compose\.ya?ml$/i.test(text)) r.workspace('containers', '登记并管理 Docker Compose 编排');
  if (/^(parquet|pq)$/.test(extension)) r.open('parquet-view', '选择 Parquet 文件查看字段和数据');
  if (/^(pem|der|crt|cer)$/.test(extension)) r.open('cert-inspect', '选择证书文件检查有效期和域名');
  if (/^(zip|jar)$/.test(extension)) r.open('zip-inventory', '选择压缩包查看文件清单，也可导入第二个压缩包进行对比');
  if (/^(jar|war|zip)$/.test(extension)) r.open('jar-inspect', '选择归档文件检查 Java 资源');
  if (extension === 'jar') r.workspace('jar', '可在服务管理中配置 JAR 服务', { kind: 'jar', jar: text });
  if (extension === 'exe') r.workspace('jar', '登记可执行程序', { kind: 'program', program: text });
  if (['py', 'js', 'cjs', 'mjs'].includes(extension)) r.workspace('jar', '登记解释器脚本', { kind: 'script', script: text });
  if (/^(txt|csv|tsv|log|md|properties)$/.test(extension)) r.open('encoding-repair', '选择原文件检查字节和文本编码');
  r.open('file-signature', '选择原文件核对签名与扩展名');
}

function colorRules(text: string, r: Rules) {
  if (text.length > 256 || /^\d{3,4}$/.test(text)) return;
  const color = /^(?:--[\w-]+|(?:background-|border-)?color)\s*:\s*(.+?)\s*;?$/i.exec(text)?.[1] ?? text;
  try { parseColor(color); } catch { return; }
  r.tool('color-convert', '转换色值并查看透明度', undefined, color);
  r.tool('color-picker', '将色值带入取色器', undefined, color);
  r.tool('color-palette', '以此颜色生成调色板', undefined, color);
  r.tool('color-contrast', '以此颜色检查文字对比度', undefined, color);
  r.tool('color-gradient', '以此颜色作为渐变起点', undefined, color);
  r.tool('color-mix', '以此颜色作为第一种混合色', undefined, color);
}

function requestDraft(config: string): HttpDraft | undefined {
  try {
    parseHttpConfig(config);
    return { config, name: '从总览带入的请求' };
  } catch { return undefined; }
}

function webAddressRules(text: string, { tool, workspace }: Rules) {
  if (/^https?:\/\/\S+$/i.test(text)) {
    try {
      const url = new URL(text);
      const resource = parseWorkspaceLink(url.hash);
      const linked = resource && workspaceModules.find(w => w.id === resource.page);
      if (linked) workspace(linked.id, '链接指向' + linked.name, undefined, resource.id);
      tool('url-inspect', '拆解地址与查询参数');
      tool('qr-code', '为链接生成二维码');
      tool('url', '对完整地址进行百分号编码');
      const draft = requestDraft(JSON.stringify({ method: 'GET', url: text }, null, 2));
      if (draft) workspace('http', '将此地址带入快速请求', undefined, undefined, draft);
      workspace('monitor', '可设置 HTTP 可用性检测');
      workspace('projects', '可将链接设为项目入口');
      workspace('transfer', '可通过快传分享链接');
      return true;
    } catch { /* Malformed URL. */ }
  }
  return false;
}

function scalarRules(text: string, lines: string[], { tool, workspace, paste }: Rules) {
  const first = lines[0];
  if (/^eyJ[\w-]*\.[\w-]+\.[\w-]*$/.test(text)) tool('jwt', '识别到 JWT，可查看载荷');
  if (/^H4sI[A-Za-z0-9+/=\s]*$/.test(text)) tool('gzip', '疑似 GZip Base64', { mode: 'decompress' });
  else if (text.length >= 4 && text.length % 4 === 0 && /^[\w+/]+={0,2}$/.test(text) && /[A-Z+/=]/.test(text)) {
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(text), c => c.charCodeAt(0)));
      if (decoded && !/[\x00-\x08\x0e-\x1f]/.test(decoded)) tool('base64', 'Base64 可解为 UTF-8 文本', { mode: 'decode' });
    } catch { /* Binary or malformed input. */ }
  }
  if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(text)) tool('ulid', '解析 ULID 时间字段', { mode: 'parse' });
  if (/^-?\d{10}(?:\d{3})?$/.test(text)) tool('timestamp', '识别到 Unix 时间戳', { unit: text.replace('-', '').length === 13 ? 'ms' : 's' });
  else if (/^\d{4}-\d\d-\d\dT/.test(text)) {
    try { timestampDate(text); tool('timestamp', '识别到带时区的日期时间'); } catch { /* Possibly an interval. */ }
  }
  if (/^\d{4}-\d\d-\d\dT\S+\s*\/\s*\d{4}-\d\d-\d\dT/.test(first)) tool('intervals', '识别到 ISO 起止时刻', { target: '' });
  if (/^RRULE:FREQ=/im.test(text)) tool('rrule', '识别到 iCalendar 重复规则');
  if (/^[1-5]\d\d$/.test(text)) tool('http-status', '查询三位 HTTP 状态码');
  if (/^[0-7]{3,4}$/.test(text) || /^[-dlcbps]?[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(text)) tool('chmod', '疑似 Unix 文件权限');
  const radix = /^[+-]?0x[\da-f]+$/i.test(text) ? '16' : /^[+-]?0b[01]+$/i.test(text) ? '2' : /^[+-]?0o[0-7]+$/i.test(text) ? '8' : /^[+-]?\d+$/.test(text) ? '10' : '';
  if (radix) tool('radix', '转换整数的进制', { from: radix, to: radix === '10' ? '16' : '10' });
  if (/^[\d./]+$/.test(text) && text.includes('.')) {
    const cidr = text.includes('/') ? text : text + '/32';
    try {
      ipv4(cidr);
      tool('ipv4', '计算 IPv4 子网范围' + (text.includes('/') ? '' : '（单主机 /32）'), {}, cidr);
      if (!text.includes('/')) workspace('lan-hosts', '识别到 IPv4 主机地址');
    } catch { /* Version numbers can resemble an address. */ }
  }
  if (/^(?:Host\s+\S+[\r\n]+\s*HostName\s+|ssh[ \t]+-[iFJLo][ \t]+\S+)/i.test(text)) workspace('lan-hosts', '识别到 SSH 主机信息');
  if (/^tcp:\/\/[\w.[\]:-]+:\d+$/i.test(text)) workspace('monitor', '可配置 TCP 端口检测');
  if (/^otpauth:\/\/(?:totp|hotp)\//i.test(text)) tool('otp-debug', '解析 otpauth 链接并计算动态口令');
  if (/^\d{17,19}$/.test(text) && BigInt(text) > 4_000_000_000_000_000n) tool('snowflake', '解析 64 位雪花 ID 的时间与节点', { mode: 'parse' });
  if (/^(?:POINT|LINESTRING|POLYGON)\s*\(/i.test(text)) tool('coord-convert', '转换 WKT 坐标系或转为 GeoJSON', { format: 'wkt' });
  if (/^(?:[\d*/,-]+\s+){4,5}[\d*/,-]+$/.test(text) && !text.includes('\n')) {
    if (text.split(/\s+/).length === 5) tool('cron', '识别到五字段 Cron 表达式');
    paste('cron-jobs', '带入 Cron 表达式创建调度草稿', text);
  }
  if (lines.every(line => /^v?\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(line.trim()))) tool('semver', '检查语义版本和范围');
  const pairRe = /^([+-]?\d+(?:\.\d+)?)\s*[,，]\s*([+-]?\d+(?:\.\d+)?)$/;
  const pair = pairRe.exec(text);
  if (pair && Math.abs(Number(pair[1])) <= 180 && Math.abs(Number(pair[2])) <= 90) {
    tool('geo-coordinates', '转换经度与纬度', { lon: pair[1], lat: pair[2] });
    tool('coord-convert', '在 WGS84 / GCJ-02 / BD-09 间转换坐标系');
  } else if (lines.length > 1 && lines.every(line => {
    const m = pairRe.exec(line.trim());
    return !!m && Math.abs(Number(m[1])) <= 180 && Math.abs(Number(m[2])) <= 90;
  })) {
    tool('coord-convert', '批量转换 WGS84 / GCJ-02 / BD-09 坐标系');
  }
  else if (/[东西南北经纬NSEW]/i.test(text) && /\d[°度]/.test(text) && /[′'分]/.test(text))
    tool('geo-coordinates', '从文本提取度分秒坐标', { mode: 'extract' });
  const unit = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s*(px|rem|em|vw)$/.exec(first);
  if (unit && lines.every(line => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)\s*(px|rem|em|vw)$/.exec(line.trim())?.[1] === unit[1]))
    tool('css-unit', '换算同一单位的 CSS 数值', { from: unit[1], to: unit[1] === 'px' ? 'rem' : 'px' });
}

function hasTypeAnnotations(text: string, exportedClass: boolean) {
  if (/\b(?:const|let|var)\s+[\w$]+\s*:|\bimport\s+type\b/.test(text)) return true;
  // Limit the lookback within a parameter list. An object literal alone is valid JS.
  if (/\((?:[^(){}]{1,200},)?\s*(?:[\w$]+|\{[^{}()]{1,200}\})\??\s*:/.test(text)) return true;
  if (/\)\s*:\s*[\w$]+[^{;\n]{0,100}(?:=>|\{)/.test(text)) return true;
  return exportedClass && /(?:\bclass\b[^{;]{0,200}\{|;)\s*(?:(?:public|private|protected|readonly|static)\s+){0,3}[\w$]+[?!]?\s*:/.test(text);
}

function codeRules(text: string, lines: string[], r: Rules) {
  const { tool } = r;
  const first = lines[0];
  if (/^(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)/i.test(text)) tool('svg-optimize', '识别到 SVG 根元素');
  if (/^<[?\w!]/.test(text) && text.endsWith('>')) tool('xml', '识别到标记文档，可检查 XML 结构');
  const jsx = /^<>|^<[a-zA-Z][^<>]{0,200}(?:\bclassName\s*=|=\s*\{)/.test(text);
  const html = !jsx && /^<(?:!doctype\s+html|html|head|body|div|p|span|a|section|article|header|footer|nav|button|main|input|form|ul|table|h[1-6]|script|style|template|img)[\s>/]/i.test(text);
  if (html) tool('html', '转义 HTML 标记');
  else if (/&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/i.test(text)) tool('html', '解码 HTML 实体', { mode: 'decode' });
  if (/%[\da-f]{2}/i.test(text)) tool('url', '解码百分号转义', { mode: 'decode' });
  if (/\\u(?:[\da-f]{4}|\{[\da-f]{1,6}\})/i.test(text)) tool('unicode', '解码 Unicode 转义', { mode: 'decode' });
  if (/^(?:export\s+)?[A-Z_][A-Z_\d]*=/m.test(text)) {
    tool('env', '识别到环境变量赋值');
    r.paste('env-vault', '带入环境变量创建配置集草稿', text);
  }
  if (/^[\w-]+(?:\.[\w-]+)+\s*[=:]/m.test(text)) tool('properties', '识别到点分配置键');
  if (/^\??[\w.%~-]+=[^\s&]*(?:&[\w.%~-]+=[^\s&]*)*$/.test(text)) tool('query-string', '识别到查询参数串');
  if (/^(?:openapi|swagger):\s*\S+/m.test(text) && /^paths:\s*/m.test(text)) contract(r, /^openapi:/m.test(text));
  if (/^(?:spring|server|management):\s*$/m.test(text)) tool('spring-config', '识别到 Spring YAML 配置', { target: '', env: '' });
  if (/^services:\s*$/m.test(text) && /^\s+(?:image|build):\s*\S+/m.test(text)) r.paste('containers', '带入 Docker Compose 编排草稿', text);
  if (/^(?:SELECT\b|INSERT\s+INTO\b|UPDATE\s+\S+\s+SET\b|DELETE\s+FROM\b|CREATE\s+(?:TABLE|(?:UNIQUE\s+)?INDEX|VIEW)\b|ALTER\s+TABLE\b|DROP\s+TABLE\b|TRUNCATE\b|WITH\s+\w+\s+AS\b)/i.test(text)) {
    tool('sql', '整理 SQL 语句');
    tool('sql-dialect', '转换 MySQL / PG / Oracle / 达梦 / 金仓方言');
    if (/(?:^|;)\s*(?:ALTER\s+TABLE|CREATE\s+(?:UNIQUE\s+)?INDEX|DROP\s+TABLE|TRUNCATE)\b/i.test(text)) {
      tool('ddl-impact', '评估 DDL 锁表与截断风险并生成回滚草案', { target: '', outputMode: 'report' });
    }
    tool('repro-anonymize', '保形脱敏表名与敏感字段并生成可逆字典');
    r.paste('db-workbench', '带入数据库工作台的查询编辑器', text);
  }
  if (/^\s*(?:initial|start)\s*[:=]/im.test(text) && /->/.test(text)) {
    tool('state-rbac-verify', '验证状态机死胡同、不可达态与环路', { mode: 'fsm' });
  }
  if (/^\s*\{[\s\S]*"rules"\s*:\s*\[[\s\S]*"effect"\s*:\s*"(?:allow|deny)"/i.test(text)) {
    tool('state-rbac-verify', '检测 RBAC 权限规则冲突并模拟命中链路', { mode: 'rbac' });
  }
  if (/(?:traceId|trace_id|requestId|req_id)[=:"']\s*[\w-]{3,}/i.test(text) && /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(text)) {
    tool('trace-stitch', '按 TraceId 拼装多服务因果链路与时钟诊断');
  }
  const bezier = /cubic-bezier\(\s*([^)]+)\)/i.exec(text)?.[1].split(',').map(Number);
  const shadow = cssShadowOptions(text);
  if (shadow) tool('css-motion-shadow', '带入多层阴影参数', shadow);
  else if (bezier?.length === 4 && bezier.every(Number.isFinite) && [bezier[0], bezier[2]].every(x => x >= 0 && x <= 1))
    tool('css-motion-shadow', '带入贝塞尔曲线参数', { mode: 'motion', points: bezier.join(',') });
  if (/\{\{[#/\s]?[\w.@ ]+\}\}/.test(text)) tool('template-render', '识别到模板占位符，可批量渲染数据', { target: text }, '');

  // The HTML formatter accepts a whole document, even if its scripts contain JS declarations.
  const ts = !html && /^(?:export\s+)?(?:interface|type)\s+\w+/m.test(text);
  const exportedClass = !html && /^export\s+(?:default\s+)?class\b/m.test(text);
  if (ts) tool('type-json', '识别到 TypeScript 类型声明', { language: 'ts' });
  else if (!html && !exportedClass && /\b(?:class|record)\s+\w+\s*(?:[<{(]|extends\b|implements\b)/.test(text)) tool('type-json', '疑似 Java 类或 Record', { language: 'java' });
  const js = !html && (jsx || exportedClass || /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function)\s+\S|^export\s+default\s+|^console\.\w+\(/m.test(text)
    || /^import\b\s*(?:["'{*]|type\s|[\w$]+\s*(?:,|from\b))/m.test(text));
  const typed = js && hasTypeAnnotations(text, exportedClass);
  const style = text.replace(/^\/\*[\s\S]*?\*\/\s*/, '');
  const css = /^[.#:@\w-][^{}\n]{0,200}\{\s*(?:[\w-]+\s*:|@include\b)|^@(?:media|supports|keyframes)\b[^{]{0,200}\{/.test(style);
  const scss = /^\$[\w-]+\s*:|^@(?:mixin|include|use|forward|function)\b/.test(style) || css && /\$[\w-]+|@include\b/.test(style);
  const language = ts || typed ? 'typescript' : js ? 'babel' : html ? 'html' : scss ? 'scss' : css ? 'css' : undefined;
  if (language) tool('code-format', '整理识别到的前端代码', { language });
  if (ts || js) tool('ast-search', '按语法模板检索 JS / TS');
  if (/\bdisplay:\s*(?:inline-)?flex\b/i.test(text)) tool('css-flex', '带入 Flex 布局参数', flexOptions(text));
  const gridRow = /^[a-zA-Z_.][\w.-]*(?: +[a-zA-Z_.][\w.-]*)+$/;
  const gridWidth = first.split(/ +/).length;
  if (lines.length > 1 && lines.every(line => gridRow.test(line) && line.split(/ +/).length === gridWidth))
    tool('css-grid', '按区域名预览网格');
  if (/^(?:(?:flowchart|graph)\s+(?:TD|TB|BT|LR|RL)|sequenceDiagram|erDiagram|stateDiagram(?:-v2)?)\b/.test(text)) tool('mermaid-diagram', '识别到 Mermaid 图定义');
  if (/^(?:syntax\s*=\s*["']proto[23]["']|message\s+\w+\s*\{)/m.test(text)) tool('proto-diff', '核对 Protobuf 字段兼容性', { mode: 'diff', target: '' });
  if (/^(?:[a-f0-9]{7,40}\s+)?(?:feat|fix|docs|refactor|perf|test|chore|build|ci|style|revert)(?:\([^)\n]+\))?!?:\s+\S/m.test(text)) tool('changelog', '整理规范化提交标题');
  if (/^[ \t]*(?:\*\.|!\S)/m.test(text)) tool('git-ignore', '识别到 Git 忽略规则', { target: '' });
  if (/(?:\+-|\\-)\s+[\w.-]+:[\w.-]+:[\w.-]+:/.test(text)) tool('maven-path', '识别到 Maven 依赖树');
}

function serviceRules(text: string, first: string, { tool, workspace, paste }: Rules) {
  if (/Preparing:\s*\S/.test(text) && /Parameters:/.test(text)) {
    tool('mybatis-sql', '配对 SQL 预编译语句与参数');
    workspace('logs', '可在日志中心追踪服务输出');
  }
  if (/java\.lang\.Thread\.State:/.test(text)) {
    tool('thread-dump', '识别到 Java 线程状态');
    workspace('logs', '可查看对应服务日志');
  }
  if (/\bGC\(\d+\)\s+Pause\b|\[(?:Full )?GC\b/.test(text)) {
    tool('gc-pauses', '识别到 JVM GC 停顿');
    workspace('logs', '可追踪服务 GC 日志');
  }
  if (/(?:^|\s|\[)(?:INFO|WARN|ERROR|DEBUG|TRACE)(?:\s|\])/.test(text)) workspace('logs', '识别到日志级别');
  if (/^(?:Cache-Control|Age|ETag|Last-Modified|Expires):/im.test(text)) tool('http-cache', '检查 HTTP 缓存响应头');
  if (/^Set-Cookie:/im.test(text)) tool('cookie-context', '检查 Cookie 发送条件');
  if (/^Content-Security-Policy(?:-Report-Only)?:/im.test(text) || /\b(?:default-src|script-src|frame-ancestors)\s+[^;\n]+/i.test(text)) tool('cors-csp', '审计 Content-Security-Policy 指令风险', { mode: 'csp' });
  if (/^Access-Control-Allow-/im.test(text)) tool('cors-csp', '模拟浏览器 CORS 预检放行', { mode: 'cors' });
  if (/^(?:(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+\s+HTTP\/[\d.]+|HTTP\/[\d.]+\s+\d{3})/i.test(text)) tool('http-raw', '拆解原始 HTTP 请求/响应报文', { mode: 'http' });
  if (/^--[\w-]{4,}\r?\nContent-Disposition:/i.test(text)) tool('http-raw', '拆解 Multipart 分段载荷', { mode: 'multipart' });
  if (/^(?:event|data|id):/m.test(text) && /^data:/m.test(text)) tool('http-raw', '拆解 SSE (text/event-stream) 事件流', { mode: 'sse' });
  if (/^\d{1,3}(?:\.\d{1,3}){3}\s+\S+\s+\S+\s+\[[^\]]+\]\s+"[A-Z]+\s+\S+\s+HTTP\//m.test(text)) {
    tool('log-analyze', '统计 Nginx/Apache 访问日志接口与耗时');
    workspace('logs', '可在日志中心查看实时输出');
  }
  if (/^location\s+(?:=|\^~|~\*|~|\/)/m.test(text)) tool('route-match', '测试 Nginx location 匹配优先级', { mode: 'nginx' });
  if (/^\/[\w/-]*:[a-zA-Z_]\w*/m.test(text) && !/\s/.test(first)) tool('route-match', '测试 Express 路由参数匹配', { mode: 'route' });
  if (secretMaterial(text)) {
    tool('secret-scan', '检测到疑似密钥或凭据，建议扫描并脱敏');
  }
  if (/^(?:postgres(?:ql)?|mysql|redis|rediss):\/\/\S+$/i.test(text)) paste('db-workbench', '带入数据库连接配置', text);
  if (/^(?:docker|podman)\s+(?:compose|ps|logs)(?:\s|$)/i.test(text)) workspace('containers', '管理本机容器与 Compose 项目');
  if (/^(?:127\.0\.0\.1|::1|\d{1,3}(?:\.\d{1,3}){3})\s+[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}(?:\s|$)/im.test(text)) paste('net-diag', '带入 Hosts 方案草稿', text);
  if (/^(?:wss?:\/\/|udp:\/\/)\S+$/i.test(text)) paste('protocol-lab', '带入连接地址创建协议端点草稿', text);
  if (/^(?:curl\s|(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\S+)/i.test(text)) {
    workspace('http', '识别到 HTTP 请求');
    workspace('traffic-proxy', '可通过 HTTP 代理与故障注入抓包或注入混沌故障');
  }
  if (/(?:^|[\s;{])(?:server\s*\{|upstream\s+[\w.-]+\s*\{|proxy_pass\s+\S+)/m.test(text)) workspace('nginx', '识别到 Nginx 配置指令');
  if (text === first) {
    const args = first.match(/"[^"]*"|'[^']*'|[^\s"']+/g)?.map(token => token.replace(/^(["'])(.*)\1$/, '$2')) || [];
    const [runtime, entry, ...rest] = args;
    if (/^java$/i.test(runtime) && args.includes('-jar')) {
      const index = args.indexOf('-jar');
      if (args[index + 1]) workspace('jar', '登记 Java 服务', { kind: 'jar', jar: args[index + 1], jvm: args.slice(1, index).join('\n'), args: args.slice(index + 2).join('\n') });
    } else if (runtime === 'npm' && (entry === 'start' || (entry === 'run' && rest[0]))) {
      const extra = entry === 'start' ? rest : rest.slice(1);
      workspace('jar', '登记 npm 服务', { kind: 'npm', script: entry === 'start' ? 'start' : rest[0], args: (extra[0] === '--' ? extra.slice(1) : extra).join('\n') });
    } else if (/^(?:python(?:3(?:\.\d+)?)?|node)(?:\.exe)?$/i.test(runtime) && entry && /\.(?:py|[cm]?js)$/i.test(entry)) {
      workspace('jar', '登记解释器脚本', { kind: 'script', script: entry, args: rest.join('\n') });
    }
  }
}

function documentRules(text: string, lines: string[], r: Rules, input: string) {
  const { tool, workspace } = r;
  const todo = /^[ \t]*(?:[-*]\s+\[[ xX]\]|[☐✔✘])\s+/m.test(text);
  if (todo) r.paste('project-todos', '用这些任务新建待办清单', input);
  const mdTable = lines.some(line => /^\|?[ \t]*:?-{3,}:?[ \t]*\|[ \t]*:?-{3,}/.test(line.trimStart()));
  if (mdTable) tool('markdown-table', '将 Markdown 表格转为分隔文本', { mode: 'delimited' });
  if (todo || mdTable || /^(?:#{1,6}\s+\S|\x60{3}|~~~)/m.test(text)) {
    tool('markdown-lint', '检查 Markdown 文档结构');
    workspace('knowledge', '可在知识库中编辑 Markdown 文档');
  }
  const regex = /^\/([^\r\n]+)\/([dgimsuy]*)$/.exec(text);
  if (regex) tool('regex', '带入正则表达式，填写测试文本', { pattern: regex[1], flags: regex[2] }, '');
  if (/^\s*\[[\w.-]+\]\s*\r?\n[ \t]*[\w.-]+\s*=/.test(text)) tool('yaml', '将 TOML 配置转为 YAML', { mode: 'toml-yaml' });
  if (/^(?:[\w.-]+:(?:[ \t]|$)|- \S)/m.test(text)) tool('yaml', '将 YAML 转为 JSON', { mode: 'yaml-json' });

  if (lines.length > 1) {
    if (lines.every(line => {
      if (!line.trim()) return true;
      if (!/^\s*[[{]/.test(line)) return false;
      try { JSON.parse(line); return true; } catch { return false; }
    })) tool('json-lines', '将逐行 JSON 记录合为数组');
    tableRules(text, lines[0], r);
  } else if (/^[a-zA-Z][\w-]*$/.test(text) && (/[_-]\w/.test(text) || /^[a-z]+[A-Z]/.test(text))) {
    tool('text', '识别到可转换的命名格式');
  }
}

// Only inspect the explicitly supplied string. File and workspace matches are navigation.
export function inspectContent(input: string, fileName?: string): { suggestions: Suggestion[]; plainText?: boolean } {
  if (input.length > DETECTION_LIMIT) throw new Error('内容识别最多支持 200,000 字符，请直接导入目标工具处理更大的内容。');
  const text = input.trim().replace(/^[\u202a\u202b\u202d\u202e\u2066-\u2068]+|[\u202c\u2069]+$/g, '').trim();
  if (!text && !/[\ufeff\u00a0]/.test(input)) return { suggestions: [] };
  const matches = new Map<string, Suggestion>();
  const add = (s: Suggestion) => { if (!matches.has(s.id)) matches.set(s.id, s); };
  const extension = (id: WorkspaceModuleId, reason: string, context: { feature?: string; protocol?: string; resourceId?: string }) =>
    add({ ...context, kind: 'workspace', id, name: workspaceNames.get(id)!, reason });
  const rules: Rules = {
    tool: (id, reason, options, source = input) => add({ kind: 'tool', id, name: toolNames.get(id)!, reason, options, input: source }),
    open: (id, reason, options) => add({ kind: 'tool', id, name: toolNames.get(id)!, reason, options }),
    workspace: (id, reason, service, resourceId, httpDraft) => add({ kind: 'workspace', id, name: workspaceNames.get(id)!, reason, ...(service && { service }), ...(resourceId && { resourceId }), ...(httpDraft && { httpDraft }), ...(id === 'lan-hosts' && /^[\d.]+$/.test(text) && { hostDraft: { mode: 'ssh', address: text, port: 22 } }) }),
    paste: (id, reason, workspaceInput) => add({ kind: 'workspace', id, name: workspaceNames.get(id)!, reason, workspaceInput }),
  };
  const archive = /^(?:代码项目打包|打包代码项目|项目打包|打包项目|(?<level>仅打包|极速压缩|快速压缩|普通压缩|极限压缩)(?:代码)?项目)[ \t]+(["']?)((?:\/|[a-z]:[\\/]|\\\\)[^\r\n]*)\2$/i.exec(text);
  if (archive) {
    const levels: Record<string, number> = { 仅打包: 0, 极速压缩: 1, 快速压缩: 3, 普通压缩: 6, 极限压缩: 9 };
    const level = archive.groups?.level;
    add({ kind: 'workspace', id: 'project-archive', name: '代码项目打包', archivePath: archive[3],
      reason: level ? '带入项目目录 · ' + level : '带入项目目录', ...(level && { archiveLevel: levels[level] }) });
  }
  if (text.length <= 100) {
    const key = text.toLowerCase();
    for (const t of tools) {
      if ([t.name, t.english, t.id, ...(intents[t.id] ?? [])].some(name => name.toLowerCase() === key))
        rules.open(t.id, '打开' + t.name);
    }
    for (const w of workspaceModules) if (w.name === text || w.id === key || (w.id === 'jar' && ['后端管理', '替换服务文件', '替换 JAR', '恢复服务备份', '恢复 JAR 备份'].includes(text))) rules.workspace(w.id, '进入' + w.name);
    if (/^(?:项目打包|打包代码项目)$/.test(text)) rules.workspace('project-archive', '选择项目目录进行打包');
    if (text === '知识库' || text === '团队知识库与开发文档') rules.workspace('knowledge', '进入团队知识库');
    if (text === '开发文档' || text === '团队知识库与开发文档') rules.workspace('dev-docs', '进入开发文档管理');
    if (text === '白板') rules.workspace('whiteboard', '进入截图协作白板');
    if (/^(?:mock\s*(?:接口|数据与接口)|接口模拟)$/i.test(text)) rules.workspace('mock', '进入接口模拟服务');
    if (/^(?:redis(?:\s*客户端)?|数据库连接|数据库与缓存|数据库工作台|查库|sqlite\s*工作台)$/i.test(text)) rules.workspace('db-workbench', '进入数据库与缓存工作台');
    if (/^(?:docker|compose|容器管理|容器编排|容器与\s*compose)$/i.test(text)) rules.workspace('containers', '进入容器与 Compose 管理');
    if (/^(?:定时任务|任务调度|cron\s*调度|批处理)$/i.test(text)) rules.workspace('cron-jobs', '进入定时任务调度中心');
    if (/^(?:环境配置|环境密钥|密钥中心|配置中心|env\s*中心)$/i.test(text)) rules.workspace('env-vault', '进入团队环境配置与密钥中心');
    if (/^(?:运维脚本库?|运维手册|runbook|排障脚本)$/i.test(text)) rules.workspace('runbooks', '进入运维脚本库与参数化手册');
    if (/^(?:发布单|操作审计|审计日志|发布审计)$/i.test(text)) rules.workspace('audit-release', '进入发布单与操作审计中心');
    if (/^(?:端口占用|端口排查)$/i.test(text)) rules.workspace('net-diag', '排查端口占用', undefined, 'ports');
    if (/^(?:hosts|hosts\s*切换|网络诊断|网络与本机环境诊断)$/i.test(text)) rules.workspace('net-diag', '进入 Hosts 与端口进程管理');
    if (/^(?:http\s*代理|流量时光机|流量代理|抓包代理|多代理抓包|联调抓包|共享抓包|混沌注入|故障代理|故障注入|chaos\s*proxy)$/i.test(text)) rules.workspace('traffic-proxy', '进入 HTTP 代理与故障注入');
    if (/^(?:故障黑匣子|黑匣子|现场快照|故障快照|故障复盘|incident)$/i.test(text)) rules.workspace('incident-blackbox', '进入故障快照与复盘');
    if (/^串口\s*调试$/.test(text)) extension('protocol-lab', '进入网络与串口协议调试', { protocol: 'serial' });
    if (/^(?:协议工坊|(?:网络)?协议调试|(?:websocket|sse|tcp|udp)\s*调试|protocol\s*lab)$/i.test(text)) rules.workspace('protocol-lab', '进入网络与串口协议调试');
    if (/^(?:漂移雷达|环境漂移|多机巡检|多机基线|环境基线|基线比对|fleet\s*radar)$/i.test(text)) rules.workspace('fleet-radar', '进入多机环境基线比对');
    if (/^(?:局域网主机|主机清单|ssh\s*终端|远程终端)$/i.test(text)) rules.workspace('lan-hosts', '进入远程主机与终端');
    if (/^(?:远程桌面|vnc\s*与\s*rdp\s*远程桌面)$/i.test(text)) extension('lan-hosts', '进入远程主机与终端', { protocol: 'rdp' });
    if (/^ftp\s*与\s*ftps$/i.test(text)) extension('lan-hosts', '进入远程主机与终端', { protocol: 'ftp' });
    if (text === '高级终端') extension('lan-hosts', '打开终端会话后，在高级终端中查找或保存历史输出', { feature: 'terminal-tools' });
    if (/^(?:跨网互联|跨网路由|跨网隧道|wireguard\s*隧道)$/i.test(text)) rules.workspace('relay', '进入跨网路由与隧道');
    if (/^linux\s*命令(?:大全|手册)$/i.test(text)) extension('dev-docs', '查阅 Linux 命令分类文档', { resourceId: 'folder:Linux 命令大全', feature: 'linux-manual' });
    if (text === '快速链接设置' || text === '快传链接设置') rules.workspace('transfer', '进入局域网快传管理快速链接');
    if (matches.size) return { suggestions: [...matches.values()] };
  }
  if (/^(?:跨网转发|服务转发|检测\s*A\s*的能力)$/i.test(text)) rules.workspace('relay', '检测单机部署可用的转发方式', undefined, 'services');
  if (/^(?:一键接入(?:网段|局域网)|取消网段部署|网段互联|子网互通|跨网段互通|局域网互通|经\s*A\s*访问局域网|[BC]\s*(?:经|通过)\s*A\s*(?:访问|连接)\s*(?:[BC]|对方网段)|访问\s*A\s*(?:能访问|可达)的(?:所有)?(?:网段|IP(?:和服务)?))$/i.test(text))
    rules.workspace('relay', '经 A 访问局域网中的主机和服务', undefined, 'gateway');
  const hubIp = /^(?:A\s*[:=：]\s*|(?:跳板机\s*A?|网段互联|跨网互联|跨网路由)\s+)([\d.]+)$/i.exec(text)?.[1];
  const usableRelayIp = (ip:string) => /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip) &&
    ip.split('.').every(n => Number(n) <= 255) && !/^(0|127)\./.test(ip) && Number(ip.split('.')[0]) < 224;
  if (hubIp && usableRelayIp(hubIp)) rules.workspace('relay', '带入 A 的地址并读取网段', undefined, 'gateway/' + hubIp);
  if (/^(?:原\s*IP\s*(?:双向)?(?:整机)?互通|(?:跨网互联|跨网路由)\s*(?:补录|补全)\s*SSH\s*(?:管理)?档案|B\s*经\s*A\s*补录\s*C|C\s*经\s*A\s*补录\s*B|检测双向互通|双向路由|整机互通|B\s*(?:与|和|、|↔)\s*C\s*(?:(?:双向|双方)?互通|(?:想)?互相访问))$/i.test(text))
    rules.workspace('relay', '按原 IPv4 配置两端路由', undefined, 'routing');
  const triple = /^A\s*[:=：]\s*([\d.]+)[,，\s]+B\s*[:=：]\s*([\d.]+)[,，\s]+C\s*[:=：]\s*([\d.]+)$/i.exec(text)?.slice(1);
  if (triple && new Set(triple).size === 3 && triple.every(usableRelayIp))
    rules.workspace('relay', '带入三台设备并识别 A 的接口', undefined, 'routing/new/' + triple.join('/'));
  const relayTarget = /^(?:跨网互联|跨网路由|跨网转发|服务转发|转发)\s+([a-z\d][\w.-]{0,200}):(\d{1,5})$/i.exec(text);
  if (relayTarget && Number(relayTarget[2]) > 0 && Number(relayTarget[2]) <= 65535)
    rules.workspace('relay', '带入目标服务并选择安装位置', undefined, 'new/' + relayTarget[1] + '/' + relayTarget[2]);
  if (/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\u00a0]/.test(input)) rules.tool('invisible', '检测不可见字符与方向控制符');
  if (/^[[{]/.test(text)) {
    let data: unknown;
    try { data = JSON.parse(text); } catch { /* Possibly NDJSON or a different format. */ }
    if (Array.isArray(data) || record(data)) {
      jsonRules(data, text, rules);
      return { suggestions: [...matches.values()] };
    }
  }
  const gitCommand = /^git\s+(status|diff|add|restore|reset|commit|log|show|branch|switch|tag|fetch|pull|push|stash|clone|merge)(?:\s|$)/i.exec(text);
  if (gitCommand || /^(?:diff --git |On branch [^\n]+\r?\n|commit [a-f\d]{40}(?:\s|$))/i.test(text)) {
    const command = gitCommand?.[1].toLowerCase();
    const gitMode = command === 'stash' ? 'stash' : ['log', 'show'].includes(command || '') || /^commit /i.test(text) ? 'history'
      : ['branch', 'switch', 'tag', 'fetch', 'pull', 'merge'].includes(command || '') ? 'refs' : 'changes';
    const argument=text.replace(/^git\s+\S+\s*/i,'').trim();
    const unquote=(s:string)=>s.replace(/^(["'])(.*)\1$/,'$2');
    const historyPath = command === 'log' ? /(?:^|\s)--\s+(.+)$/.exec(argument)?.[1] : undefined;
    const resetPath = command === 'reset' && /^(?:HEAD(?:\s+|$))?--(?:\s+|$)/.test(argument);
    const fileCommand = command === 'add' || command === 'diff' || command === 'restore' || resetPath;
    // Match a single literal path. Options or multiple pathspecs still open the appropriate group.
    const stageFlag = command === 'restore' ? /^(?:--staged|-S)(?:\s+|$)/ : /^(?:--staged|--cached)(?:\s+|$)/;
    const staged = resetPath || ((command === 'restore' || command === 'diff') && stageFlag.test(argument));
    const operand = resetPath ? argument.replace(/^HEAD\s+/, '') : staged ? argument.replace(stageFlag, '') :
      command === 'restore' ? argument.replace(/^(?:--worktree|-W)\s+/, '') : argument;
    const afterSeparator = /^--\s+/.test(operand);
    const single = operand.replace(/^--\s+/, '');
    const file = fileCommand && (afterSeparator || (command !== 'diff' && !single.startsWith('-'))) && /^(?:"[^"\n]+"|'[^'\n]+'|[^\s"']+)$/.test(single)
      && single !== '.' && !/[*?]/.test(single) ? unquote(single) : undefined;
    const gitSeed = {
      mode: gitMode as import('./git-api').GitMode,
      ...(command === 'clone' && { clone: argument.startsWith('-') ? '' : unquote(argument) }),
      ...(command === 'push' && { push: true }),
      ...(command === 'merge' && argument && !argument.startsWith('-') && { branch: argument }),
      ...(historyPath && { path: unquote(historyPath) }),
      ...((staged || command === 'commit') && { staged: true }),
      ...(command === 'commit' && { compose: true }),
      ...(command === 'commit' && /^(?:--amend)(?:\s|$)/.test(argument) && { amend: true }),
      ...(file && { path: file }),
    };
    add({ kind: 'workspace', id: 'git', name: workspaceNames.get('git')!, reason: '进入对应的 Git 仓库视图', gitMode,gitSeed });
  }
  const hostDraft = sessionSeed(text);
  if (hostDraft) add({ kind: 'workspace', id: 'lan-hosts', name: workspaceNames.get('lan-hosts')!, hostDraft, reason: '带入协议和主机地址创建会话' });
  if (webAddressRules(text, rules)) return { suggestions: [...matches.values()] };
  // A socket error such as "listen EADDRINUSE: address already in use :::9020"
  // also resembles a YAML mapping. Keep the actual structured data checks above.
  if (!matches.size && /^(?:error:\s*)?(?:listen\s+)?(?:EADDRINUSE\b|address already in use\b)/i.test(text)) {
    const action = findTaskAction(text);
    if (action) return { suggestions: [action] };
  }
  const lines = text.split(/\r?\n/);
  // Source files may use only syntax shared between JS/TS or CSS/SCSS.
  const language = frontendLanguage(fileName?.match(/\.([a-z]+)$/i)?.[1] ?? '');
  if (language) rules.tool('code-format', '按源文件类型整理代码', { language });
  scalarRules(text, lines, rules);
  colorRules(text, rules);
  codeRules(text, lines, rules);
  serviceRules(text, lines[0], rules);
  documentRules(text, lines, rules, input);
  const commandHelp = /^(?:sudo[ \t]+)?(ls|pwd|cat|tail|wc|which|df|du|find|grep|awk|sed|tar|chmod|chown|systemctl|journalctl|free|lsblk|lsusb|lscpu|uname|uptime|vmstat|top|ps|ss|ip|man)(?:[ \t]+[^\r\n]+)?$/.exec(text);
  if (commandHelp) extension('dev-docs', '查阅命令的中文用法和示例', { resourceId: 'search:' + commandHelp[1], feature: 'linux-manual' });
  if (matches.size === 1 && matches.has('base64') && /^[a-z]{4,8}$/i.test(text)) {
    const correction = findCatalogCorrection(text);
    if (correction) return { suggestions: [correction, ...matches.values()] };
  }
  if (!matches.size || matches.size === 1 && matches.has('invisible')) fileRules(text, rules);
  const plainText = !matches.size || matches.size === 1 && matches.has('invisible');
  if (plainText) {
    const action = findTaskAction(text) ?? findCatalogCorrection(text);
    if (action) return { suggestions: [action] };
    rules.tool('text-stats', '查看文本、字节和行数统计');
    if (input.length <= 500) rules.tool('qr-code', '将这段文字做成二维码');
    rules.tool('hash', '为原文计算摘要');
    rules.tool('hmac', '输入密钥后为原文签名');
  }
  if (text.includes('\n')) {
    rules.tool('diff', '与另一段多行文本比对', { target: '' });
    rules.tool('text', '逐行清理、去重或排序');
  }
  return { suggestions: [...matches.values()], plainText };
}

export function detectTools(input: string): Suggestion[] {
  return inspectContent(input).suggestions;
}
