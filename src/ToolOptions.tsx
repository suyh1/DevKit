import { installedFields } from './desktop-entries';
import { TextArea, TextInput } from './TextControl';
import { mapAnalysis } from './analysis/catalog';
import { useId, useState } from 'react';
import SegmentedControl from './SegmentedControl';
import NumberStepper from './NumberStepper';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import { ShortDetail } from './SurfaceEffects';
import type { Options, ToolId } from './tools';

type Field = { area?:'input'|'output'|'toolbar'; key: string; label: string; entries?: [string, string][]; min?: number; max?: number; placeholder?: string; secret?: boolean };
const analysisOptionLabels: Record<string, string> = {
  aggregate: '汇总方式', sort: '排序或分组', mode: '视图', format: '输出格式',
  cache: '缓存范围', context: '请求场景',
  source: '源方言', targetDialect: '目标方言', separator: '分隔方式', view: '结果视图',
  pii: '个人信息扫描', from: '源坐标系', to: '目标坐标系', order: '坐标顺序',
  preset: '预设', credentials: '携带凭据', algorithm: '算法', digits: '动态口令位数',
  dialect: '数据库方言', outputMode: '结果类型', outputPart: '输出内容',
};
const fields: Partial<Record<ToolId, Field[]>> = {
  ...mapAnalysis(s => Object.entries(s.labels).map(([key, value]) => typeof value === 'string'
    ? { key, label: value }
    : { key, label: s.id === 'log-analyze' && key === 'format' ? '输入日志格式' : analysisOptionLabels[key] ?? key, entries: value })),
  'json-schema': [{ key: 'mode', label: '处理方式', entries: [['infer', '推断 Schema'], ['validate', '校验样本']] }],
  'json-lines': [{ key: 'mode', label: '转换方向', entries: [['array', '记录 → 数组'], ['lines', '数组 → 记录']] }, { key: 'blank', label: '空行', entries: [['skip', '跳过'], ['error', '报错']] }],
  'markdown-table': [{ key: 'mode', label: '转换方向', entries: [['markdown', '转 Markdown'], ['delimited', '转 CSV / TSV']] }, { key: 'delimiter', label: '分隔符', entries: [['comma', 'CSV'], ['tab', 'TSV']] }],
  semver: [{ key: 'range', label: 'npm 版本范围', placeholder: '^1.2.3' }],
  'qr-code': [{ key: 'level', label: '纠错级别', entries: [['L','L'],['M','M'],['Q','Q'],['H','H']] }, { key: 'size', label: '图片尺寸（px）', entries: [['256','256'],['384','384'],['512','512'],['1024','1024']] }],
  'css-flex': [
    { key: 'width', label: '容器宽度（px）', min: 120, max: 1200 }, { key: 'gap', label: '间距（px）', min: 0, max: 100 },
    { key: 'direction', label: '主轴方向', entries: [['row','横向'],['row-reverse','横向反转'],['column','纵向'],['column-reverse','纵向反转']] },
    { key: 'wrap', label: '换行', entries: [['nowrap','单行'],['wrap','换行'],['wrap-reverse','反向换行']] },
    { key: 'justify', label: '主轴对齐', entries: [['flex-start','起点'],['center','居中'],['flex-end','终点'],['space-between','两端'],['space-around','环绕'],['space-evenly','等距']] },
    { key: 'align', label: '交叉轴对齐', entries: [['stretch','拉伸'],['flex-start','起点'],['center','居中'],['flex-end','终点']] },
  ],
  xml: [{ key: 'mode', label: '处理方式', entries: [['format', '格式化'], ['compact', '压缩']] }, { key: 'indent', label: '缩进', entries: [['2', '2 空格'], ['4', '4 空格']] }],
  gzip: [{ key: 'mode', label: '转换方向', entries: [['compress', '文本 → GZip Base64'], ['decompress', 'GZip Base64 → 文本']] }],
  ulid: [{ key: 'mode', label: '处理方式', entries: [['generate', '生成（输入数量）'], ['parse', '解析（每行一个）']] }],
  'json-path': [{ key: 'path', label: '路径', placeholder: '$.users[*].name' }],
  'query-string': [{ key: 'mode', label: '转换方向', entries: [['decode', 'Query → JSON'], ['encode', 'JSON → Query'], ['pairs', '按原顺序查看键值对']] }],
  'http-code': [{ key: 'style', label: '代码风格', entries: [['fetch', 'Fetch'], ['axios', 'Axios'], ['curl', 'cURL (POSIX shell)']] }, { key: 'maskHeaders', label: '常用认证头', entries: [['off', '保留原值'], ['on', '遮盖（不含网址和正文）']] }],
  cron: [{ key: 'start', label: '起始 ISO 时间', placeholder: '留空使用当前时间' }, { key: 'count', label: '预览数量', min: 1, max: 50 }],
  env: [{ key: 'mode', label: '转换方向', entries: [['decode', '.env → JSON'], ['encode', 'JSON → .env'], ['compare', '按键比较']] }],
  properties: [{ key: 'mode', label: '转换方向', entries: [['decode', 'Properties → JSON'], ['encode', 'JSON → Properties']] }],
  hmac: [{ key: 'key', label: 'UTF-8 密钥', placeholder: '输入密钥', secret: true }, { key: 'algorithm', label: '算法', entries: [['SHA-256', 'SHA-256'], ['SHA-384', 'SHA-384'], ['SHA-512', 'SHA-512']] }, { key: 'format', label: '输出', entries: [['hex', 'HEX'], ['base64', 'Base64']] }],
  unicode: [{ key: 'mode', label: '转换方向', entries: [['encode', '文本 → Unicode'], ['decode', 'Unicode → 文本']] }],
  'css-unit': [
    { key: 'from', label: '输入单位', entries: [['px', 'px'], ['rem', 'rem'], ['em', 'em'], ['vw', 'vw']] },
    { key: 'to', label: '输出单位', entries: [['rem', 'rem'], ['px', 'px'], ['em', 'em'], ['vw', 'vw']] },
    { key: 'base', label: '字体基准 px', placeholder: '16' }, { key: 'viewport', label: '视口宽度 px', placeholder: '1440' },
  ],
  yaml: [{ key: 'mode', label: '转换方向', entries: [['yaml-json', 'YAML → JSON'], ['json-yaml', 'JSON → YAML'], ['yaml-toml', 'YAML → TOML'], ['toml-yaml', 'TOML → YAML']] }],
  'csv-json': [
    { key: 'delimiter', label: '分隔符', entries: [['comma', '逗号 CSV'], ['tab', '制表符 TSV']] },
    { key: 'headers', label: '首行', entries: [['first', '作为表头'], ['none', '无表头（数组）']] },
    { key: 'types', label: '字段类型', entries: [['strings', '保留字符串'], ['infer', '推断数字 / 布尔值']] },
  ],
  sql: [
    { key: 'dialect', label: '数据库', entries: [['sql', '标准 SQL'], ['mysql', 'MySQL'], ['postgresql', 'PostgreSQL'], ['sqlite', 'SQLite'], ['transactsql', 'SQL Server'], ['plsql', 'Oracle']] },
    { key: 'keywordCase', label: '关键字', entries: [['upper', '大写'], ['lower', '小写'], ['preserve', '保留原样']] },
    { key: 'indent', label: '缩进', entries: [['2', '2 空格'], ['4', '4 空格']] },
  ],
  diff: [{ key: 'mode', label: '对比方式', entries: [['text', '文本逐行'], ['json', 'JSON 结构']] }, { key: 'ignorePaths', label: '忽略路径（分号分隔）', placeholder: '$.requestId; $.updatedAt' }, { key: 'arrayKey', label: '对象数组标识字段', placeholder: '留空按位置，如 id' }, { key: 'ignoreWhitespace', label: '行首尾空白', entries: [['off', '参与对比'], ['on', '忽略差异']] }],
  password: [
    { key: 'length', label: '长度', min: 4, max: 256 }, { key: 'count', label: '数量', min: 1, max: 100 },
    { key: 'charset', label: '字符集', entries: [['all', '字母 + 数字 + 符号'], ['alnum', '字母 + 数字'], ['hex', '十六进制'], ['digits', '纯数字']] },
    { key: 'ambiguous', label: '易混淆字符', entries: [['exclude', '排除 Il1O0o'], ['keep', '保留']] },
  ],
  json: [{ key: 'mode', label: '处理方式', entries: [['format', '格式化'], ['compact', '压缩'], ['parse', '字符串 → JSON'], ['stringify', 'JSON → 字符串']] }, { key: 'indent', label: '缩进', entries: [['2', '2 空格'], ['4', '4 空格']] }],
  'json-code': [{ key: 'language', label: '目标语言', entries: [['ts', 'TypeScript'], ['java', 'Java']] }, { key: 'rootName', label: '根类型名', placeholder: 'Root' }],
  'type-json': [{ key: 'language', label: '输入语言', entries: [['ts', 'TypeScript'], ['java', 'Java']] }, { key: 'rootName', label: '根类型名', placeholder: '留空选择首个类型' }, { key: 'arrayLength', label: '数组元素', min: 0, max: 5 }],
  'json-csv': [
    { key: 'columns', label: '导出列', placeholder: '留空全选，多个列名以逗号分隔' },
    { key: 'missingMarker', label: '缺失字段标记', placeholder: '留空输出空格子' },
    { key: 'nullMarker', label: 'null 标记', placeholder: '留空输出空格子' },
    { key: 'delimiter', label: '分隔符', entries: [['comma', '逗号 CSV'], ['tab', '制表符 TSV']] }, { key: 'excelSafe', label: '公式转义', entries: [['on', '开启'], ['off', '关闭（保留原文）']] }],
  html: [{ key: 'mode', label: '处理方式', entries: [['encode', '转义'], ['decode', '解码']] }],
  base64: [{ key: 'mode', label: '处理方式', entries: [['encode', '编码'], ['decode', '解码']] }],
  url: [{ key: 'mode', label: '处理方式', entries: [['encode', '编码'], ['decode', '解码']] }],
  radix: [{ key: 'from', label: '输入进制', entries: [['2', '二进制'], ['8', '八进制'], ['10', '十进制'], ['16', '十六进制']] }, { key: 'to', label: '输出进制', entries: [['2', '二进制'], ['8', '八进制'], ['10', '十进制'], ['16', '十六进制']] }],
  text: [{ key: 'mode', label: '转换方式', entries: [['camel', 'camelCase 小驼峰'], ['pascal', 'PascalCase 大驼峰'], ['snake', 'snake_case 下划线'], ['kebab', 'kebab-case 连字符'], ['upper', '全部大写'], ['lower', '全部小写'], ['dedupe', '逐行去重'], ['sort', '逐行自然排序'], ['trim', '清理空白与空行']] }],
  timestamp: [{ key: 'mode', label: '处理方式', entries: [['single','单值'],['batch','批量']] }, { key: 'unit', label: '时间戳单位', entries: [['s', '秒 (s)'], ['ms', '毫秒 (ms)']] }],
  hash: [{ key: 'algorithm', label: '算法', entries: [['SHA-256', 'SHA-256'], ['SHA-384', 'SHA-384'], ['SHA-512', 'SHA-512'], ['SHA-1', 'SHA-1（兼容用途）']] }],
  regex: [{ key: 'mode', label: '处理方式', entries: [['match', '匹配'], ['replace', '替换']] }, { key: 'pattern', label: '表达式', placeholder: '输入 JavaScript 正则' }, { key: 'flags', label: '标志', placeholder: 'gim' }],
};

export const recipeOptionFields = (id: ToolId) => fields[id] ?? [];

// Place options beside the document they describe. Modes that switch the layout stay accessible in the toolbar.
const inputFields: Partial<Record<ToolId, string[]>> = {
  json: ['indent'],
  xml: ['indent'],
  'cookie-context': ['origin', 'page', 'setAt'], 'spring-config': ['env'], 'http-cache': ['received', 'at'],
  'csv-json': ['delimiter', 'headers', 'types', 'keepColumns'], sql: ['keywordCase', 'indent'],
  'type-json': ['language', 'rootName'], 'json-code': ['language', 'rootName'],
  'ast-search': ['pattern'], 'route-match': ['mode'],
  radix: ['from'], 'log-analyze': ['format'], semver: ['range'],
};
const outputFields: Partial<Record<ToolId, string[]>> = {
  'cookie-context': ['url', 'method', 'context', 'at'], 'http-cache': ['cache'],
  'http-code': ['style', 'maskHeaders'], 'json-csv': ['delimiter', 'excelSafe'],
  'har-waterfall': ['sort'], 'type-json': ['arrayLength', 'optional'], radix: ['to'],
  'hmac': ['algorithm', 'format'], 'rrule': ['zone', 'count'],
};
export function hasPanelOptions(id: ToolId, area: 'input' | 'output') {
  if (installedFields.has(id)) return installedFields.get(id)?.some(field=>field.area===area) ?? false;
  return !!(area === 'input' ? inputFields : outputFields)[id];
}

const parameterNotes: Record<string, [string, string]> = {
  'json-map': ['查看数组映射示例', '把目标字段 detail.skus 映射到 items[].sku，可依次取出每个商品的 sku。'],
  'json-path': ['查看路径示例', '用 $.users[*].name 读取所有用户名。键名中含点号时可用 $["user.name"]。'],
  'csv-json': ['如何保留前导零', '编号、邮编等字段建议保留字符串。使用类型推断时，可在保留列中填写列号，从 1 开始，用逗号分隔。'],
  properties: ['转义与续行规则', '行尾有奇数个反斜杠时，下一行会接在本行后面。路径里的反斜杠需要写成两个。'],
  'template-render': ['查看字段示例', '模板中的 {{host}} 和 {{port}} 对应数据中的同名字段。用 {{host}}:{{port}} 可按行生成地址。'],
  rrule: ['组合规则示例', '按月重复时，先用 BYDAY=MO,TU,WE,TH,FR 筛选周一至周五，再用 BYSETPOS=-1 选择当月最后一个符合条件的日期。'],
  'type-json': ['根类型怎么填', '输入多份类型声明时，填写要生成示例的类名或接口名。请核对示例字段和可选字段。'],
  'repro-anonymize': ['原文与字典的用途', '脱敏时输入 SQL、JSON 或日志。还原时使用脱敏文本和配套字典。字典含原值，请分开保管。'],
  cron: ['五字段如何解读', '从左到右依次是分钟、小时、日、月、星期。示例 0 9 * * 1-5 表示每周一至周五 UTC 09:00。'],
};

function ParameterHelp({ note }: { note: [string, string] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className="parameter-help">
    <button className="text-button" type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      {note[0]}<ChevronDown size={13} aria-hidden="true" />
    </button>
    <div id={id}><ShortDetail open={open}><p>{note[1]}</p></ShortDetail></div>
  </div>;
}

export default function ToolOptions({ toolId, options, busy, onChange, area = 'all' }: {
  toolId: ToolId; options: Options; busy: boolean; onChange: (key: string, value: string) => void;
  area?: 'all' | 'input' | 'output' | 'toolbar';
}) {
  const zoneList = useId();
  const [showSecret, setShowSecret] = useState(false);
  const noteArea = toolId === 'csv-json' || toolId === 'type-json' ? 'input' : 'toolbar';
  const note = area === noteArea && Object.hasOwn(parameterNotes, toolId) && parameterNotes[toolId];
  const visibleFields: Field[] = [...(installedFields.get(toolId)?.filter(f=>!f.hideWhen || options[f.hideWhen.key]!==f.hideWhen.value) ?? fields[toolId] ?? []), ...(toolId === 'regex' && options.mode === 'replace' ? [{ key: 'replacement', label: '替换模板', placeholder: '留空删除匹配文本' }] : []), ...(toolId === 'ulid' && options.mode !== 'parse' ? [{ key: 'timestamp', label: '毫秒时间戳', placeholder: '留空使用当前时间' } as Field] : []), ...(toolId === 'json-code' ? options.language === 'java' ? [
    { key: 'javaStyle', label: '生成风格', entries: [['pojo', 'POJO'], ['record', 'Record (Java 16+)']] } as Field,
    { key: 'annotations', label: '字段映射', entries: [['none', '无依赖'], ['jackson', 'Jackson 注解']] } as Field,
  ] : [
    { key: 'tsStyle', label: '类型风格', entries: [['interface', 'interface'], ['type', 'type']] } as Field,
    { key: 'value', label: '输出内容', entries: [['include', '类型 + TS 对象'], ['none', '仅类型定义']] } as Field,
  ] : toolId === 'type-json' && options.language !== 'java' ? [{ key: 'optional', label: '可选字段', entries: [['include', '包含示例'], ['exclude', '忽略']] } as Field] : [])];
  if (toolId === 'ulid' && options.mode === 'parse') visibleFields.push({ key: 'invalid', label: '遇到无效行', entries: [['stop', '停止并提示'], ['report', '逐行报告并继续']] });
  if (toolId === 'csv-json' && options.types === 'infer') visibleFields.push({ key: 'keepColumns', label: '仍保留字符串的列号', placeholder: '如 1,3（从 1 开始）' });
  if (toolId === 'markdown-table' && options.mode === 'delimited') visibleFields.push({ key: 'excelSafe', label: '公式前缀', entries: [['off', '保持原值'], ['on', '加单引号防止执行']] });
  const showIndent = toolId !== 'json' || !['stringify', 'compact'].includes(options.mode);
  const notice = toolId === 'url' && options.mode === 'decode' ? '此处保留加号，表单参数请使用 Query 参数转换' : toolId === 'type-json' ? '生成示例值 · 不执行源码或还原真实数据' : toolId === 'hmac' ? '密钥仅在内存，默认不保存工作区' : toolId === 'http-code' ? '只生成代码，不发送请求' : toolId === 'cron' ? 'UTC · 五字段 Unix Cron' : toolId === 'jwt' ? '仅解码，不验证签名或可信性' : toolId === 'url-inspect' ? '保留重复参数，不访问地址' : toolId === 'uuid' ? '安全随机 UUID v4 · 最多 1,000 个' : '';
  const applicable = visibleFields.filter(field => {
    const location = field.area ?? (inputFields[toolId]?.includes(field.key) ? 'input' :
      outputFields[toolId]?.includes(field.key) ? 'output' : 'toolbar');
    if (area !== 'all' && area !== location) return false;
    if (toolId === 'css-unit' && field.key === 'viewport') return [options.from, options.to].includes('vw');
    if (toolId === 'css-unit' && field.key === 'base') return [options.from, options.to].some(unit => unit === 'em' || unit === 'rem');
    if (toolId === 'cors-csp' && ['resource', 'testUrl'].includes(field.key)) return options.mode === 'csp';
    if (toolId === 'cors-csp' && ['method', 'reqHeaders', 'credentials'].includes(field.key)) return options.mode === 'cors';
    if (toolId === 'pivot' && field.key === 'value') return options.aggregate !== 'count';
    if (toolId === 'otp-debug' && field.key === 'counter') return options.mode === 'hotp';
    if (toolId === 'otp-debug' && ['period', 'timestamp'].includes(field.key)) return options.mode !== 'hotp';
    if (toolId === 'snowflake' && ['epoch', 'dcBits', 'workerBits', 'seqBits'].includes(field.key)) return options.preset === 'custom';
    if (toolId === 'snowflake' && ['datacenter', 'worker'].includes(field.key)) return options.mode === 'generate';
    if (toolId === 'repro-anonymize' && ['namespace', 'terms', 'outputPart'].includes(field.key)) return options.mode !== 'restore';
    if (toolId === 'state-rbac-verify' && field.key === 'outputPart') return options.mode !== 'rbac';
    return true;
  });
  return <div className="options">{applicable.filter(field => field.key !== 'blank' || options.mode !== 'lines').filter(field => showIndent || field.key !== 'indent').filter(field => toolId !== 'diff' || (!['arrayKey', 'ignorePaths'].includes(field.key) || options.mode === 'json') && (field.key !== 'ignoreWhitespace' || options.mode !== 'json')).map(field => {
    if (toolId === 'spring-config' && field.key === 'env') return <label key={field.key} className="option field-env">
      <span>环境变量覆盖</span><TextArea rows={2} aria-label={field.label} value={options.env} disabled={busy}
        onChange={e => onChange('env', e.target.value)} placeholder="每行一个 KEY=value" /></label>;
    if (field.secret) return <div key={field.key} className={`option field-${field.key}`}>
      <label htmlFor={zoneList + field.key}>{field.label}</label>
      <TextInput id={zoneList + field.key} disabled={busy} type={showSecret ? 'text' : 'password'} autoComplete="off" spellCheck={false}
        value={options[field.key] ?? ''} placeholder={field.placeholder} onChange={event => onChange(field.key, event.target.value)} />
      {toolId === 'hmac' && options[field.key] && options[field.key].trim() !== options[field.key] && <small>首尾空白将原样参与计算</small>}
      <button type="button" className="text-button" aria-pressed={showSecret} onClick={() => setShowSecret(!showSecret)}>{showSecret ? '隐藏密钥' : '显示密钥'}</button>
    </div>;
    if (field.min !== undefined) return <NumberStepper key={field.key} className={`option field-${field.key}`}
      label={field.label} min={field.min} max={field.max} disabled={busy} value={options[field.key] ?? ''}
      onChange={value => onChange(field.key, value)} />;
    if (field.entries && field.entries.length <= 4 && !(toolId === 'json' && field.key === 'mode')) {
      return <div className={`option field-${field.key}`} key={field.key}>
        <span>{field.label}</span>
        <SegmentedControl label={field.label} disabled={busy} value={options[field.key] ?? field.entries[0]?.[0] ?? ''}
          options={field.entries.map(([value, label]) => ({ value, label }))}
          onChange={value => onChange(field.key, value)} />
      </div>;
    }
    return <label className={`option field-${field.key}`} key={field.key}><span>{field.label}</span>{field.entries ? <select disabled={busy} value={options[field.key]} onChange={event => onChange(field.key, event.target.value)}>{field.entries.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select> : <TextInput disabled={busy} type={field.secret ? 'password' : 'text'} autoComplete={field.secret ? 'off' : undefined} spellCheck={field.secret ? false : undefined} value={options[field.key] ?? ''} placeholder={field.placeholder} onChange={event => onChange(field.key, event.target.value)} />}</label>;
  })}{(area === 'all' || area === 'toolbar') && toolId === 'timestamp' && options.mode === 'batch' && <label className="option"><span>目标 IANA 时区</span><TextInput list={zoneList} disabled={busy} value={options.zone ?? 'UTC'} onChange={e => onChange('zone', e.target.value)} /><datalist id={zoneList}>{['UTC','Asia/Shanghai','Asia/Tokyo','Europe/London','Europe/Berlin','America/New_York','America/Los_Angeles'].map(zone => <option key={zone}>{zone}</option>)}</datalist></label>}{notice && (area === 'toolbar' || area === 'all') && <span className="toolbar-hint"><ShieldCheck size={14} />{notice}</span>}{note && <ParameterHelp key={toolId} note={note} />}</div>;
}



