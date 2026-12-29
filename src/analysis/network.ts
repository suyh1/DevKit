import {isOperation, contractSource, type ContractSummary,type ContractIssue} from './contract-source';
import { csv } from './csv';
import type { Opt } from './tabular';
type HarEntry = {
  request: { url: string; method?: string };
  response: { status: number; bodySize: number; _transferSize?: number };
  startedDateTime: string;
  time: number;
  timings: Record<string, number>;
};
export function har(input: string, o: Opt) {
  const entries: HarEntry[] = JSON.parse(input).log?.entries;
  if (!Array.isArray(entries)) throw Error('需要 HAR log.entries 列表');
  const points = entries.map((e, index) => {
    const url = e?.request?.url ?? '';
    let host = '未知域名';
    try { host = new URL(url).hostname || host; } catch { /* Retain the rest of the entry. */ }
    const transfer = e?.response?._transferSize;
    const bytes = transfer != null && transfer >= 0 ? transfer : e?.response?.bodySize;
    return {
      index: index + 1, url: url || `第 ${index + 1} 条缺少请求地址`, method: e?.request?.method ?? '', host,
      start: Date.parse(e?.startedDateTime), time: Number.isFinite(e?.time) && e.time >= 0 ? e.time : -1,
      bytes: Number.isFinite(bytes) && bytes >= 0 ? bytes : -1,
      status: e?.response?.status ?? '', t: e?.timings ?? {},
    };
  });
  if (o.sort === 'domain') {
    const groups = new Map<string, number[]>();
    for (const p of points) {
      const b = groups.get(p.host) ?? [0, 0, 0, 0, 0];
      b[0]++;
      if (p.bytes < 0) b[3]++; else b[1] += p.bytes;
      if (p.time < 0) b[4]++; else b[2] += p.time;
      groups.set(p.host, b);
    }
    return csv([
      ['域名', '请求数', '传输字节', '累计请求毫秒', '字节未知数', '用时未知数'],
      ...[...groups].sort((a, b) => b[1][1] - a[1][1]).map(([k, v]) => [k, ...v]),
    ]);
  }
  const start = points.reduce((min, p) => Number.isFinite(p.start) ? Math.min(min, p.start) : min, Infinity);
  points.sort((a, b) =>
    o.sort === 'slow' ? b.time - a.time : o.sort === 'large' ? b.bytes - a.bytes : (Number.isFinite(a.start) ? a.start : Infinity) - (Number.isFinite(b.start) ? b.start : Infinity),
  );
  return csv([
    [
      'URL',
      '方法',
      '状态',
      '起点 ms',
      '总计 ms',
      '字节',
      '阻塞',
      'DNS',
      '连接（含 TLS）',
      '发送',
      '等待首字节',
      '下载',
      '原序号',
    ],
    ...points.map((p) => [
      p.url,
      p.method,
      p.status,
      Number.isFinite(p.start) ? p.start - start : '',
      p.time < 0 ? '' : p.time,
      p.bytes < 0 ? '' : p.bytes,
      ...['blocked', 'dns', 'connect', 'send', 'wait', 'receive'].map((k) => (p.t[k] >= 0 ? p.t[k] : '')),
      p.index,
    ]),
  ]);
}
export function cache(input: string, o: Opt) {
  const headers = new Map<string, string>();
  for (const line of input.trim().split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('HTTP/')) continue;
    const at = line.indexOf(':');
    if (at < 1) throw Error('无效响应头：' + line);
    const name = line.slice(0, at).trim().toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name)) throw Error('响应头名称包含无效字符');
    const value = line.slice(at + 1).trim();
    headers.set(name, headers.has(name) ? headers.get(name) + ', ' + value : value);
  }
  const directives = new Map(
    (headers.get('cache-control') ?? '').split(',').map((s) => {
      const [k, v] = s.trim().split('=');
      return [k.toLowerCase(), v?.replace(/"/g, '') ?? ''];
    }),
  );
  const received = Date.parse(o.received),
    now = Date.parse(o.at);
  if (!Number.isFinite(received) || !Number.isFinite(now) || now < received)
    throw Error('观察时间必须有效并晚于或等于接收时间');
  const parsedDate = Date.parse(headers.get('date') ?? '');
  const date = Number.isFinite(parsedDate) ? parsedDate : received,
    shared = o.cache === 'shared';
  const rawAge = headers.get('age') ?? '0';
  const validAge = /^\d+$/.test(rawAge) && Number.isSafeInteger(Number(rawAge));
  const age =
    Math.max(0, (received - date) / 1000, validAge ? Number(rawAge) : 0) + (now - received) / 1000;
  const directive = shared && directives.has('s-maxage') ? 's-maxage' : 'max-age';
  const expires = Date.parse(headers.get('expires') ?? '');
  const configuredAge = directives.get(directive);
  const validMax = configuredAge !== undefined && /^\d+$/.test(configuredAge) && Number.isSafeInteger(Number(configuredAge));
  const lifetime = validMax
    ? Number(configuredAge)
    : Number.isFinite(expires)
      ? Math.max(0, (expires - date) / 1000)
      : null;
  const state =
    directives.has('no-store') || (shared && directives.has('private'))
      ? '禁止存储'
      : directives.has('no-cache')
        ? '使用前必须验证'
        : lifetime === null
          ? '无显式新鲜期'
          : age < lifetime
            ? '新鲜'
            : '已过期';
  return csv([
    ['检查项', '结果'],
    ['结论', state],
    ['新鲜期依据', validMax ? directive : Number.isFinite(expires) ? 'Expires' : '未指定'],
    ['观察间隔（秒）', (now - received) / 1000],
    ...(!validAge ? [['提示','Age 无效，按 0 秒处理']] : []),
    ...(headers.has('date') && !Number.isFinite(parsedDate) ? [['提示','Date 无效，使用接收时间']] : []),
    ...(configuredAge !== undefined && !validMax ? [['提示', directive + ' 无效，尝试使用 Expires']] : []),
    ...(headers.has('expires') && !Number.isFinite(expires) ? [['提示','Expires 无效，已忽略']] : []),
    ['当前年龄（秒）', age],
    ['显式新鲜期（秒）', lifetime ?? '未指定'],
    ['剩余秒数', lifetime === null ? '' : Math.max(0, lifetime - age)],
    ['If-None-Match', headers.get('etag')],
    ['If-Modified-Since', headers.get('last-modified')],
  ]);
}
export async function cookie(input: string, o: Opt) {
  const { getDomain } = await import('tldts');
  const address = (value: string, label: string) => {
    try {
      const url = new URL(value);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url;
    } catch { /* Use the same field label as the form. */ }
    throw Error('请为「' + label + '」填写完整的 HTTP 或 HTTPS 地址。');
  };
  const origin = address(o.origin, '设置来源'),
    req = address(o.url, '请求地址'),
    page = address(o.page, '顶层页面');
  const site = (u: URL) =>
    u.protocol + '//' + (getDomain(u.hostname, { allowPrivateDomains: true }) ?? u.hostname);
  const reqSite = site(req), pageSite = site(page), same = reqSite === pageSite;
  const now = o.at?.trim() ? Date.parse(o.at) : Date.now();
  const setAt = o.setAt?.trim() ? Date.parse(o.setAt) : null;
  if (!Number.isFinite(now) || (setAt !== null && (!Number.isFinite(setAt) || now < setAt)))
    throw Error('请检查设置和观察时间，观察时间不能早于设置时间。');
  const rows: unknown[][] = [['Cookie', '结论', '域名', '路径', 'Secure', 'SameSite', '其他条件', '行号', '请求站点', '页面站点']];
  for (const [index, rawLine] of input.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line) continue;
    const [first, ...parts] = line.replace(/^Set-Cookie:\s*/i, '').split(';');
    const at = first.indexOf('=');
    if (at < 1 || !first.slice(0, at).trim()) {
      rows.push(['', '格式错误', '', '', '', '', '首项应为 Cookie 名称和值', index + 1, reqSite, pageSite]);
      continue;
    }
    const attrs = new Map(
      parts.map((s) => {
        const [k, ...v] = s.trim().split('=');
        return [k.toLowerCase(), v.join('=')];
      }),
    );
    const domain = (attrs.get('domain') ?? origin.hostname).replace(/^\./, '').toLowerCase();
    const matches = (h: string) => h === domain || h.endsWith('.' + domain);
    const domainOK = attrs.has('domain')
      ? matches(req.hostname) &&
        matches(origin.hostname) &&
        (domain === origin.hostname || !!getDomain(domain, { allowPrivateDomains: true }))
      : req.hostname === origin.hostname;
    const raw = attrs.get('path'),
      path = raw?.startsWith('/') ? raw : origin.pathname.slice(0, origin.pathname.lastIndexOf('/')) || '/';
    const pathOK = req.pathname === path || req.pathname.startsWith(path.endsWith('/') ? path : path + '/');
    const secureOK = !attrs.has('secure') || (origin.protocol === 'https:' && req.protocol === 'https:');
    const mode = (attrs.get('samesite') ?? 'lax').toLowerCase();
    const siteOK =
      mode === 'none'
        ? attrs.has('secure')
        : same || (mode !== 'strict' && o.context === 'nav' && /^(GET|HEAD|OPTIONS|TRACE)$/i.test(o.method));
    const max = attrs.get('max-age'),
      expired =
        max !== undefined && /^-?\d+$/.test(max)
          ? Number(max) <= 0 || (setAt !== null && (now - setAt) / 1000 >= Number(max))
          : Date.parse(attrs.get('expires') ?? '') <= now;
    const uncertain = setAt === null && max !== undefined && /^\d+$/.test(max) && Number(max) > 0;
    rows.push([
      first.slice(0, at),
      domainOK && pathOK && secureOK && siteOK && !expired ? uncertain ? '未过期时发送' : '发送' : '不发送',
      domain + (domainOK ? ' ✓' : ' ×'),
      path + (pathOK ? ' ✓' : ' ×'),
      secureOK ? '通过' : '需要 HTTPS',
      mode + (siteOK ? ' ✓' : ' ×'),
      [expired ? '已过期' : uncertain ? '需提供设置时间以核对 Max-Age' : '', attrs.has('httponly') ? 'HttpOnly' : ''].filter(Boolean).join(' · '),
      index + 1, reqSite, pageSite,
    ]);
  }
  return csv(rows);
}
type Schema = {
  type?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  items?: Schema;
  required?: string[];
  allOf?: Schema[];
  oneOf?: Schema[];
  anyOf?: Schema[];
  $ref?: string;
};
type Parameter = { name: string; in: string; required?: boolean; schema?: Schema };
type Media = { content?: Record<string, { schema?: Schema }> };
type Operation = {
  parameters?: Parameter[];
  requestBody?: Media & { required?: boolean };
  responses?: Record<string, Media>;
};
type Spec = {
  openapi: string;
  paths: Record<string, Record<string, Operation> & { parameters?: Parameter[] }>;
};
export async function contract(input: string, o: Opt, summarize?:(result:ContractSummary)=>void) {
  const blocks = await contractBlocks(input, o, summarize);
  return (
    '# OpenAPI 兼容性报告\n\n' +
    (blocks.join('\n\n') || '本次检查未发现操作、请求参数或响应字段的不兼容变化。')
  );
}
export async function contractBlocks(input:string, o:Opt, summarize?:(result:ContractSummary)=>void) {
  const {parseDocument,LineCounter}=await import('yaml')
  function read(source:string) {
   const lines=new LineCounter()
   const doc=parseDocument(source,{lineCounter:lines})
   if(doc.errors.length)throw doc.errors[0]
   return {doc,lines,data:doc.toJS() as Spec}
  }
  const before=read(input),after=read(o.target)
  const a=before.data,b=after.data
  const changes:ContractIssue[]=[]
  let line=3
  if (!a?.openapi || !b?.openapi || !a.paths || !b.paths) throw Error('请提供两份 OpenAPI 3 JSON 或 YAML');
  const external = new Set<string>();
  for (const [label, spec] of [['原版', a], ['新版', b]] as const) {
    const seen = new Set<object>();
    const inspect = (node: unknown, path: string) => {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      for (const [k, val] of Object.entries(node)) {
        if (k === '$ref' && typeof val === 'string' && !val.startsWith('#/'))
          external.add(label + ' ' + path + ' → ' + val);
        else if (!['example', 'examples'].includes(k)) inspect(val, path + '/' + k);
      }
    };
    inspect(spec, '');
  }
  if (external.size) throw Error('兼容性比较只支持文档内部引用，未读取以下外部引用：\n' + [...external].join('\n'));
  function deref<T>(v: T, root: Spec): T {
    let cur: unknown = v;
    const seen = new Set<string>();
    while (cur && typeof cur === 'object' && '$ref' in cur && typeof cur.$ref === 'string') {
      const ref = cur.$ref;
      if (seen.has(ref)) break;
      if (!ref.startsWith('#/')) throw Error('兼容性比较只支持文档内部引用：' + ref);
      seen.add(ref);
      cur = root;
      for (const part of ref.slice(2).split('/')) {
        const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
        cur =
          cur && typeof cur === 'object' && Object.hasOwn(cur, key)
            ? (cur as Record<string, unknown>)[key]
            : undefined;
      }
      if (!cur || typeof cur !== 'object') throw Error('OpenAPI 引用无法解析：' + ref);
    }
    return cur as T;
  }
  const blocks: string[] = [];
  for (const [path, item] of Object.entries(a.paths))
    for (const method of Object.keys(item).filter(isOperation)) {
      const left = deref(item[method], a),
        next = b.paths[path],
        right = deref(next?.[method], b),
        issues: string[] = [];
      function compare(
        x: Schema | undefined,
        y: Schema | undefined,
        location: string,
        request: boolean,
        seen = new Set<Schema>(),
      ) {
        x = deref(x, a);
        y = deref(y, b);
        if (!x || !y || seen.has(x)) return;
        const trail = new Set([...seen, x]);
        for (const key of ['allOf', 'oneOf', 'anyOf'] as const) {
          if (x[key] || y[key]) issues.push('检查不完整：' + location + ' 含 ' + key + ' 组合，请核对各分支');
        }
        if (x.type && y.type && JSON.stringify(x.type) !== JSON.stringify(y.type))
          issues.push((request ? '请求' : '响应') + '字段类型变更 ' + location + '：' + x.type + ' → ' + y.type);
        if (request)
          for (const k of y.required ?? [])
            if (!x.required?.includes(k)) issues.push('请求新增必填字段 ' + location + '.' + k);
        if (request && y.enum && (!x.enum || x.enum.some((v) => !y!.enum!.includes(v))))
          issues.push('请求枚举收窄 ' + location + ' → ' + JSON.stringify(y.enum));
        for (const [key, sub] of Object.entries(x.properties ?? {})) {
          const dest = y.properties?.[key];
          if (!request && !dest) issues.push('响应移除字段 ' + location + '.' + key);
          else compare(sub, dest, location + '.' + key, request, trail);
        }
        if (x.items && y.items) compare(x.items, y.items, location + '[]', request, trail);
      }
      if (!right) issues.push('移除操作，原有调用将失效');
      else {
        const params = (list: Parameter[], root: Spec) =>
          new Map(
            list.map((p) => {
              const v = deref(p, root);
              return [v.in + '.' + v.name, v];
            }),
          );
        const old = params([...(item.parameters ?? []), ...(left.parameters ?? [])], a),
          updated = params([...(next.parameters ?? []), ...(right.parameters ?? [])], b);
        for (const [key, p] of updated) {
          if (p.required && !old.get(key)?.required) issues.push('新增必填参数 ' + key);
          compare(old.get(key)?.schema, p.schema, key, true);
        }
        const lb = deref(left.requestBody, a),
          rb = deref(right.requestBody, b);
        if (rb?.required && !lb?.required) issues.push('请求体变为必填');
        for (const [type, media] of Object.entries(lb?.content ?? {})) {
          const dest = rb?.content?.[type];
          if (!dest) issues.push('请求类型移除 ' + type);
          else compare(media.schema, dest.schema, 'body', true);
        }
        for (const [status, resp] of Object.entries(left.responses ?? {})) {
          const r = deref(right.responses?.[status], b);
          if (!r) {
            issues.push('响应状态移除 ' + status);
            continue;
          }
          for (const [type, media] of Object.entries(deref(resp, a)?.content ?? {})) {
            const updated = r.content?.[type];
            if (!updated) issues.push('响应类型移除 ' + status + ' ' + type);
            else compare(media.schema, updated.schema, '响应 ' + status, false);
          }
        }
      }
      if (issues.length) {
        const title=method.toUpperCase()+' '+path
        const block='## '+title+'\n\n'+issues.map(i=>'- '+i).join('\n')
        blocks.push(block)
        if(summarize){
          changes.push({title,path,removed:!right,issues,line})
          line+=block.split('\n').length+1
        }
      }
    }
  if(summarize){
    const left=await contractSource(input,before.doc,before.lines,a)
    const right=await contractSource(o.target,after.doc,after.lines,b)
    const oldNames=new Set(left.names)
    summarize({left:left.summary,right:right.summary,changes,added:right.names.filter(name=>!oldNames.has(name))})
  }
  return blocks;
}
