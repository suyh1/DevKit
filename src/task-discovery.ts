import { workspaceModules, type WorkspaceModuleId } from './catalog';
import { tools, type Options, type ToolId } from './tools';
import type { Suggestion } from './detection';
import { trainTaskSentenceModel } from './task-sentence-model';

type Destination =
  | { kind: 'tool'; id: ToolId; options?: Options }
  | { kind: 'workspace'; id: WorkspaceModuleId; resourceId?: string };

export type TaskAction = {
  title: string;
  destination: Destination;
  examples: readonly string[];
  accepts?: (query: string) => boolean;
  resolve?: (query: string) => Destination;
};

const tool = (id: ToolId, title: string, examples: string[], options?: Options): TaskAction =>
  ({ title, destination: { kind: 'tool', id, options }, examples });
const workspace = (id: WorkspaceModuleId, title: string, examples: string[]): TaskAction =>
  ({ title, destination: { kind: 'workspace', id }, examples });

const json = /\bjson\b/;
const table = /表格|\b(?:csv|tsv)\b/;
const yaml = /\bya?ml\b/;

function direction(from: RegExp, to: RegExp) {
  return (query: string) => {
    const source = from.exec(query), destination = to.exec(query);
    return !!source && !!destination && source.index < destination.index;
  };
}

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
  accepts: query => /端口|\bport\b|\d{1,5}/.test(query) && /占|进程|程序|监听|\b(?:process|using|listening)\b/.test(query),
  resolve(query) {
    const port = query.match(/(?<![\w.])\d{1,5}(?![\w.])/g)?.filter(value => Number(value) > 0 && Number(value) <= 65535);
    return { kind: 'workspace', id: 'net-diag', resourceId: port?.length === 1 ? 'ports:' + Number(port[0]) : 'ports' };
  },
};

export const archiveActions = {
  list: {
    ...tool('zip-inventory', '查看压缩包里的文件', ['查看压缩包中的文件名', '压缩包里有什么', '不解压怎么查看文件清单', '列出 JAR 文件里的条目']),
    accepts: archiveFormat,
  },
  compare: {
    ...tool('zip-inventory', '对比两个压缩包', ['两个 ZIP 里哪些文件不一样', '比较两个压缩包内容', '看看两个归档里新增了什么']),
    accepts: archiveFormat,
  },
};

export const taskActions: readonly TaskAction[] = [
  archiveActions.list,
  archiveActions.compare,
  portAction,
  {
    ...tool('cert-inspect', '查看证书还剩多久到期', [
      '这个证书还能用几天', '查看证书的到期时间', '看看证书还有多久过期', '检查 TLS 证书是否快过期',
      'when does my SSL certificate expire',
    ]),
    accepts: query => /证书|\b(?:ssl|tls|certificate)\b/.test(query),
  },
  tool('pixel-diff', '对比两张截图', [
    '两次截图哪里变了', '截图找不同', '找出两张截图有变化的地方', '比较两张屏幕截图的差别',
  ]),
  tool('image-compress', '压小图片文件', [
    '把照片文件弄小一点', '图片体积太大想缩小', '缩减图片的体积', '压缩图片大小',
  ]),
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
    accepts: direction(/对象数组|\bjson\b/, table),
    resolve: query => ({ kind: 'tool', id: 'json-csv', options: { delimiter: /\btsv\b/.test(query) ? 'tab' : 'comma' } }),
  },
  {
    ...tool('csv-json', '把表格转成 JSON', ['怎么把 CSV 转为 JSON', 'CSV 表格转换成 JSON', '把 TSV 表格变成 JSON 数组']),
    accepts: direction(table, json),
    resolve: query => ({ kind: 'tool', id: 'csv-json', options: { delimiter: /\btsv\b/.test(query) ? 'tab' : 'comma' } }),
  },
  {
    ...tool('json', '压缩 JSON 格式', ['把 JSON 压成一行', '去掉 JSON 里的空行缩进', '缩小 JSON 文本体积'], { mode: 'compact' }),
    accepts: query => json.test(query),
  },
  tool('text', '删除文本里的重复行', ['每行只保留一份', '文本逐行去重', '清理重复的文本行'], { mode: 'dedupe' }),
  {
    ...tool('yaml', '把 YAML 配置转成 JSON', ['YML 转 JSON', '把 YAML 配置变成 JSON'], { mode: 'yaml-json' }),
    accepts: direction(yaml, json),
  },
  {
    ...tool('yaml', '把 JSON 配置转成 YAML', ['JSON 转 YML', '把 JSON 配置变成 YAML'], { mode: 'json-yaml' }),
    accepts: direction(json, yaml),
  },
  tool('mybatis-sql', '从 MyBatis 日志还原 SQL', [
    '把 MyBatis 日志的 SQL 和参数合起来', '从日志里还原带占位符的 SQL', '把 SQL 日志里的问号换成实际参数',
  ]),
  tool('har-waterfall', '查看接口慢在哪个阶段', ['这个接口慢在哪里', '排查请求的耗时瓶颈', '查看 HAR 各阶段用了多久']),
  tool('qr-code', '识别截图里的二维码', ['从截图里读到二维码链接', '扫描图片中的二维码', '读取图片里面的二维码'], { view: 'scan' }),
  tool('qr-code', '把链接生成二维码', ['给网站生成二维码', '把网址做成一个二维码', '为这段文字制作二维码'], { view: 'generate' }),
  tool('timestamp', '把时间戳转成日期', ['时间戳是什么日期', '把 Unix 秒数变成时间', '毫秒时间戳对应哪天']),
  {
    ...tool('cron', '查看定时任务下次运行时间', ['Cron 什么时候触发', '定时表达式下次几点跑', '推算 crontab 执行时间']),
    accepts: query => /定时|调度|表达式|\b(?:cron|crontab)\b/.test(query),
  },
  tool('hash', '核对两个目录的文件变化', ['两个文件夹的文件哪些改了', '比对目录文件是否一样', '查看两份目录的文件差异']),
  tool('password', '生成随机密码', ['生成几个安全的随机密码', '给我一组随机口令', '制作高强度密码']),
  tool('color-picker', '从图片里取颜色', ['吸取截图中的颜色', '找出图片一个像素的色值', '获取图片上的颜色编码']),
  tool('color-contrast', '检查文字和背景的对比度', ['字在这个背景上看得清吗', '检查文字和底色的颜色对比度', '核对颜色的无障碍对比度']),
  workspace('project-archive', '把项目文件打包', ['项目文件打包', '把代码目录打成压缩包', '选个项目压缩成 ZIP']),
  workspace('transfer', '把文件传给另一台设备', ['怎么把文件发到手机', '两台电脑之间传文件', '同一个局域网传文件']),
  workspace('http', '发送接口请求', ['测试一下这个 HTTP 接口', '用请求体调 API', '调试请求头和响应']),
  workspace('monitor', '持续监测网站是否可用', ['网站挂了自动提醒', '定期检查接口是否可用', '监控网页打不开']),
  workspace('protocol-lab', '调试 WebSocket 连接', ['发 WebSocket 消息看看返回', '测试 WebSocket 服务端', '调试网络协议连接']),
];

const toolNames = new Map(tools.map(entry => [entry.id, entry.name]));
const workspaceNames = new Map(workspaceModules.map(entry => [entry.id, entry.name]));

export function actionSuggestion(action: TaskAction, query = ''): Suggestion {
  const destination = action.resolve?.(query) ?? action.destination;
  const reason = action.title;
  return destination.kind === 'tool'
    ? { ...destination, name: toolNames.get(destination.id)!, reason }
    : { ...destination, name: workspaceNames.get(destination.id)!, reason };
}

const titles = new Map(taskActions.map(action => [normalizeActionQuery(action.title).replace(/\s+/g, ''), action]));
let recognize: ReturnType<typeof trainTaskSentenceModel> | undefined;

export function findTaskAction(query: string): Suggestion | undefined {
  const input = normalizeActionQuery(query);
  if (input.length < 3 || input.length > 160 || /[\r\n<>{}\[\]]/.test(input)) return;
  const action = titles.get(input.replace(/\s+/g, ''));
  if (action && (action.accepts?.(input) ?? true)) return actionSuggestion(action, input);
  if (input.length < 5 || !/[\p{Script=Han}\s]/u.test(input)) return;
  recognize ??= trainTaskSentenceModel(taskActions.map(item =>
    [item.title, ...item.examples].map(normalizeActionQuery)));
  const predicted = recognize(input, index => taskActions[index].accepts?.(input) ?? true);
  if (predicted !== undefined) return actionSuggestion(taskActions[predicted], input);
}

export function supportsArchiveIntake(files: readonly File[]) {
  return files.length > 0 && files.length <= 2 && files.every(file => /\.(?:zip|jar)$/i.test(file.name));
}
