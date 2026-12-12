/** Work with requests separately from pasted files, commands and arbitrary identifiers. */
export function isTaskQuery(raw: string) {
  const query = raw.normalize('NFKC').trim();
  if (query.length < 2 || query.length > 240 || /[\r\n{}]/.test(query)) return false;
  if (/^(?:<|\[(?![\da-f:%.]+\]:)|#|[a-z][\w+.-]*:\/\/|[A-Z]:[\\/]|\/\S|--|\w+\s*=)/i.test(query)) return false;
  if (portConflict.test(query)) return true;
  if (/^(?:SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|GET|POST|curl|git|docker|ssh|sudo|npm)\s/i.test(query)) return false;
  if (/^(?:.{1,25}\.(?:png|jpe?g|zip|jar|json|ya?ml|csv|tsv|txt|log|pem|crt))$/i.test(query)) return false;
  return (query.match(/\p{Script=Han}/gu)?.length ?? 0) >= 2
    || /\b(?:json|csv|tsv|ya?ml)\b\s*(?:转|→|->|=>)\s*\b(?:json|csv|tsv|ya?ml)\b/i.test(query)
    || /\b(?:how|what|which|who|when|does|can|is|using|uses|listening|in use|compare|convert|from|to|into|check|generate|create|decode|scan|compress|find|show|read|make|get|inspect)\b/i.test(query) && /\s/.test(query);
}

/** Shared by explicit language requests and source file extensions. */
export function frontendLanguage(name: string) {
  if (/^(?:[cm]?js|jsx|javascript)$/i.test(name)) return 'babel';
  if (/^(?:[cm]?ts|tsx|typescript)$/i.test(name)) return 'typescript';
  if (/^html?$/i.test(name)) return 'html';
  if (/^s?css$/i.test(name)) return name.toLowerCase();
}

// Split only at clause boundaries. Keep phrases such as “哪里不一样” and “不解压查看”
// intact, and keep both sides of an ordinary request such as “想要 JSON，手头是 CSV”.
export function requestedText(query: string) {
  const clauses = query.split(/[,，;；。!?！？]+|(?:但是|而是|但我|不过我)|(?=(?:我(?:想要?|要|只想)|只想|改为|我希望|instead\s+(?:i\s+)?(?:want|need)))/i);
  const wanted = clauses.flatMap(clause => {
    const excluded = /(?:并?不想|不要|不用|不需要|不必|无需|别帮我|别再|别去|别(?=生成|识别|压缩|查询|查|测|转|扫|读|终止|打开)|不是(?:想|要)|\b(?:do(?:n't| not)|no need to|instead of|rather than)\b)/i.exec(clause);
    return (excluded ? clause.slice(0, excluded.index) : clause).trim();
  }).filter(Boolean).join(' ');
  // A correction can omit the subject: “不要生成二维码，我要从截图里读出链接”.
  if (qrObject.test(query) && !qrObject.test(wanted) && imageObject.test(wanted) && readQr.test(wanted)
      && /链接|网址|\burl\b/i.test(wanted)) return wanted + ' 二维码';
  return wanted;
}

const portConflict = /\b(?:eaddrinuse|address already in use|port\s+\d+\s+(?:is\s+)?already in use)\b/i;
const portWord = /端口|这个口|该口|\d\s*(?:号口|口)|\b(?:port|tcp|udp)\b/i;
const portOwner = /占[用着了]?|监听|谁.{0,8}(?:用|开着|绑定|占)|(?:归|属于|被).{0,5}(?:谁|哪个|什么)|(?:哪个|哪个后台|什么).{0,6}(?:进程|程序|服务|应用)|(?:进程|程序|服务).{0,8}(?:用|绑定)|\b(?:process|owns?|using|uses|listening|listens|bound|occupied|in use)\b/i;
const otherPortTask = /通不通|能不能(?:连|通)|连不上|连通性|能否(?:连接|连通|访问)|(?:改|修改|设置|更换|转发|开放|放行).{0,8}端口|端口.{0,6}(?:改成|改为|开通|转发|怎么开)|\b(?:forward(?:ing)?|change|reachable|connectivity)\b/i;

export function asksPortOwner(query: string) {
  if (otherPortTask.test(query)) return false;
  if (portConflict.test(query)) return true;
  if (!portOwner.test(query)) return false;
  if (portWord.test(query)) return true;
  if (/进程号|错误码|\b(?:pid|errno|error code)\b/i.test(query)) return false;
  return /(?:程序|进程|服务|谁|who|process).{0,16}(?:占[着用]?|监听|绑定|在用|using|listening).{0,6}\d{1,5}(?:\s*[？?]?|呢|吗)$/i.test(query);
}

const endpointHost = /(?<![a-z\d.-])(\[[\da-f:.]+\]|localhost|(?:[a-z\d-]+\.)+[a-z\d-]+)(?::(\d{1,5})\b)?(?![a-z\d.-])/gi;
const connectRequest = /通不通|连不连得上|能不能(?:连|通)|能否(?:连|通|访问)|连不上|不通|连接不上|连接.{0,4}(?:失败|超时)|能(?:否|够)?连上|连通(?:性)?|(?:测|探测|检测).{0,12}(?:可用|通|连接)|\b(?:reachable|connectivity|refused|timed out|can(?:not|'t) connect)\b/i;
const nonTcpTask = /转发|代理|改(?:成|为|端口)|修改|更换|放行|放开|开放|防火墙|\b(?:udp|forward(?:ing)?|change|firewall)\b/i;

export function asksTcpConnectivity(query: string) {
  return connectRequest.test(query) && !nonTcpTask.test(query) && !portConflict.test(query) &&
    (portWord.test(query) || [...query.matchAll(endpointHost)].some(match => match[2]));
}

export function tcpCheckTarget(query: string) {
  const matches = [...query.matchAll(endpointHost)];
  const paired = matches.filter(match => match[2]);
  const hosts = new Set<string>();
  for (const match of paired.length ? paired : matches) {
    const name = match[1];
    if (name.startsWith('[')) {
      try { new URL('http://' + name); hosts.add(name.slice(1, -1)); } catch { /* Ignore malformed literals. */ }
    } else if (!/^[\d.]+$/.test(name) || (name.split('.').length === 4 && name.split('.').every(octet => Number(octet) <= 255))) hosts.add(name);
  }
  const host = hosts.size === 1 ? [...hosts][0] : '';
  const port = requestedPort(query);
  return host || port ? ['tcp-check', host, port ?? ''].join('/') : 'tcp-check';
}

/** Prefer numbers labelled as ports; PID, error codes and host address octets are unrelated. */
export function requestedPort(query: string): number | undefined {
  const text = query.replace(/\[[\da-f:.%]+\](?=:)/gi, 'host');
  const groups: { end: number; qualified: boolean; values: number[] }[] = [];
  for (const match of text.matchAll(/(?<![\w.])\d+(?!\w|\.\d)/g)) {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    if (/(?:错误码|报错码|状态码|错误代码|进程号|\b(?:error(?: code)?|code|pid|status|errno))\s*(?:为|是|[=:：#])?\s*$/i.test(before)
        || /^\s*(?:个|次|秒|条|分钟|毫秒)/.test(after)) continue;
    const qualified = /(?:端口(?:号)?|\bport)\s*(?:为|是|[=:：#])?\s*$/i.test(before)
      || /^\s*(?:号?\s*端口|号口|\bport\b)/i.test(after) || /:$/u.test(before);
    const value = /(?:^|[^\d])-$/.test(before) ? -Number(match[0]) : Number(match[0]);
    const end = match.index + match[0].length;
    const previous = groups.at(-1);
    if (previous && /^\s*(?:和|与|或|、|及|到|至|\/|[-~]|and|or|\s+)\s*$/i.test(text.slice(previous.end, match.index))) {
      previous.values.push(value);
      previous.qualified ||= qualified;
      previous.end = end;
    } else groups.push({ end, qualified, values: [value] });
  }
  const qualified = groups.filter(group => group.qualified);
  const candidates = new Set((qualified.length ? qualified : groups).flatMap(group => group.values));
  if (candidates.size !== 1) return;
  const [port] = candidates;
  return port > 0 && port <= 65535 ? port : undefined;
}

type DataFormat = 'json' | 'table' | 'yaml';
const formatNames = /\b(?:json|csv|tsv|ya?ml)\b|对象数组|表格|制表符分隔(?:的(?:文件|文本|数据))?|逗号分隔(?:的(?:文件|文本|数据))?/gi;
const sourceBefore = /(?:手(?:里|头)(?:有|上|的)?|现(?:有|在有)|来源|原始(?:文件|数据|格式)?|源(?:文件|数据|格式)?|数据是|给我的|收到的|输入(?:格式)?|我有|from|source(?: format)?|input)\s*(?:文件|数据)?\s*(?:格式)?\s*(?:is|was|是|为|有的是|是一份|是个|是份|a)?\s*[:=]?\s*$/i;
const targetBefore = /(?:转(?:换)?(?:成|为|到)?|导(?:出|成)(?:成|为|到)?|变(?:成|为)|换成|输出(?:格式)?|目标(?:格式)?|想(?:得到|要)|需要|我要|要的|得(?:交|提供)|希望得到|生成|存(?:成|为)|做成|→|->|=>|\b(?:to|into|as|want|need|target|output)(?: format)?)\s*(?:文件|数据)?\s*(?:is|是|为|a|an)?\s*[:=]?\s*$/i;

function formatOf(name: string): DataFormat {
  if (/json|对象数组/i.test(name)) return 'json';
  if (/ya?ml/i.test(name)) return 'yaml';
  return 'table';
}

export function conversionDirection(query: string) {
  if (/\b(?:xml|toml|xlsx?|pdf|parquet)\b|(?:差异|哪里不同|有何区别|有什么区别)|\b(?:compare|versus|diff)\b/i.test(query)) return;
  let source: DataFormat | undefined, target: DataFormat | undefined;
  const formats = new Set<DataFormat>();
  for (const match of query.matchAll(formatNames)) {
    const format = formatOf(match[0]);
    const before = query.slice(0, match.index).replace(/(?:多行|单行|带表头|带列名|一份|一个|的|\s)+$/g, '');
    formats.add(format);
    if (sourceBefore.test(before)) source = format;
    if (targetBefore.test(before)) target = format;
  }
  if (formats.size !== 2 || (!source && !target) || source && target && source === target) return;
  const [first, second] = formats;
  return { from: source ?? (target === first ? second : first), to: target ?? (source === first ? second : first) };
}

export const asksConversion = (from: DataFormat, to: DataFormat) => (query: string) => {
  const direction = conversionDirection(query);
  return direction?.from === from && direction.to === to;
};

export function tableDelimiter(query: string) {
  return /\btsv\b|制表符/i.test(query) ? 'tab' : 'comma';
}

export const imageObject = /图片|图像|截图|截屏|照片|相片|屏幕|[个两这那张幅]图|图太|\b(?:photos?|pictures?|images?|screenshots?)\b/i;
export const compareRequest = /比较|比对|对比|比一比|哪里.{0,4}(?:变|改)|变化|改动|变动|差别|区别|差异|不相?同|不一致|不一样|\b(?:compare|changed|difference|diff)\b/i;
export const qrObject = /二维码|二维码?图|(?:图|照片|截图)(?:片|像)?里(?:面)?的?码|扫(?:个|下|一下)?码|\bqr(?: ?code)?\b/i;
export const readQr = /读|扫|识别|解码|解析|提取|还原|\b(?:scan|read|decode|extract)\b/i;
export const makeQr = /生成|制作|制成|做(?:成|个|一)|转(?:成|为)|编码|\b(?:encode|create|generate|make)\b/i;
