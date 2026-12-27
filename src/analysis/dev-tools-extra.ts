import { newTrace, visitRule, type RuleTrace } from './route-report';
import {logError, traceLog, type ParsedLog, type LogDetails} from './log-details';
import { bodyPosition, messageFields, type ChunkSpan,type MessageLocations } from './message-locations';
import {lineIndex} from '../documents/source-range';
import { csv, type Opt } from './tabular';
import {templatePath, templateRecords, type RenderRange} from './template-data';

// ── 2. HTTP 原始报文解析 ───────────────────────────────

function decodeChunked(body: string,spans?:ChunkSpan[]): string {
  const raw = new TextEncoder().encode(body);
  // Decode in place. The write cursor always trails the next chunk header.
  let written = 0;
  let pos = 0;
  while (pos < raw.length) {
    let sep = -1;
    let sepLen = 1;
    for (let i = pos; i < raw.length; i++) {
      if (raw[i] === 0x0d && raw[i + 1] === 0x0a) { sep = i; sepLen = 2; break; }
      if (raw[i] === 0x0a) { sep = i; sepLen = 1; break; }
    }
    if (sep < 0) throw Error('分块长度行截断，字节偏移 ' + pos);
    const sizeHex = new TextDecoder().decode(raw.subarray(pos, sep)).split(';')[0].trim();
    const size = Number.parseInt(sizeHex, 16);
    if (!/^[a-f0-9]+$/i.test(sizeHex) || !Number.isSafeInteger(size)) throw Error('无效分块长度，字节偏移 ' + pos);
    if (size === 0) return new TextDecoder().decode(raw.subarray(0, written));
    pos = sep + sepLen;
    if (pos + size > raw.length) throw Error('分块数据截断，需 ' + size + ' 字节，剩余 ' + (raw.length - pos));
    spans?.push({offset:written,source:pos,size});
    raw.copyWithin(written, pos, pos + size);
    written += size;
    pos += size;
    if (raw[pos] === 0x0d && raw[pos + 1] === 0x0a) pos += 2;
    else if (raw[pos] === 0x0a) pos += 1;
    else throw Error('分块结尾缺少换行，字节偏移 ' + pos);
  }
  throw Error('分块数据缺少终止块');
}

function parseMultipart(raw: string, explicitBoundary?: string, mark?:(at:number)=>void) {
  let boundary = explicitBoundary || '';
  if (!boundary) {
    const first = raw.trimStart().split(/\r?\n/, 1)[0];
    if (first.startsWith('--') && first.length > 4) boundary = first.slice(2).replace(/--$/, '').trim();
  }
  if (!boundary) throw Error('未检测到 multipart 边界（请以 --boundary 开头或提供 Content-Type）');
  const delimiter = `--${boundary}`;
  const parts: Record<string, unknown>[] = [];
  let start = -1, closed = false;
  for (const line of raw.matchAll(/^--[^\r\n]*$/gm)) {
    const label = line[0].trimEnd();
    if (label !== delimiter && label !== delimiter + '--') continue;
    const partStart=start;
    const segment = start < 0 ? '' : raw.slice(start, line.index);
    closed = label === delimiter + '--';
    start = line.index + line[0].length;
    if (!segment) { if (closed) break; continue; }
    const trimmed = segment.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    const splitIdx = trimmed.search(/\r?\n\r?\n/);
    if (splitIdx < 0) continue;
    const headerBlock = trimmed.slice(0, splitIdx);
    const content = trimmed.slice(splitIdx).replace(/^\r?\n\r?\n/, '');
    const headers: Record<string, string> = Object.create(null);
    for (const line of headerBlock.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx > 0) headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
    const disp = headers['Content-Disposition'] || headers['content-disposition'] || '';
    const name = /name="([^"]*)"/.exec(disp)?.[1] ?? '';
    const filename = /filename="([^"]*)"/.exec(disp)?.[1];
    mark?.(partStart+(segment.startsWith("\r\n")?2:segment.startsWith("\n")?1:0));
    parts.push({
      name,
      ...(filename !== undefined ? { filename } : {}),
      contentType: headers['Content-Type'] || headers['content-type'] || 'text/plain',
      bytes: new TextEncoder().encode(content).length,
      headers,
      preview: content.length > 2000 ? content.slice(0, 2000) + '…' : content,
    });
    if (closed) break;
  }
  if (!closed) throw Error('未检测到 multipart 结束边界');
  return { kind: 'multipart', boundary, partCount: parts.length, parts };
}

function parseSse(raw: string,mark?:(at:number)=>void) {
  const source=raw.replace(/\r\n/g,'\n');
  const blocks = source.split(/\n\n+/);
  const real=mark?lineIndex(raw).starts:[];
  const lines=mark?lineIndex(source):undefined;
  let cursor=0;
  const events: Record<string, unknown>[] = [];
  for (const block of blocks) {
    const start=source.indexOf(block,cursor);
    cursor=start+block.length;
    if (!block.trim()) continue;
    let id: string | undefined;
    let event = 'message';
    let retry: number | undefined;
    const dataLines: string[] = [];
    const comments: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) { comments.push(line.slice(1).trim()); continue; }
      const colon = line.indexOf(':');
      const field = colon >= 0 ? line.slice(0, colon) : line;
      const value = colon >= 0 ? line.slice(colon + 1).replace(/^ /, '') : '';
      if (field === 'id') id = value;
      else if (field === 'event') event = value;
      else if (field === 'retry' && /^\d+$/.test(value)) retry = Number(value);
      else if (field === 'data') dataLines.push(value);
    }
    if (!dataLines.length && !id && retry === undefined && !comments.length) continue;
    const data = dataLines.join('\n');
    let parsed: unknown;
    try { parsed = JSON.parse(data); } catch { /* plain text */ }
    if (lines&&mark) mark(real[lines.line(start)-1]??0);
    events.push({
      index: events.length + 1,
      event,
      ...(id !== undefined ? { id } : {}),
      ...(retry !== undefined ? { retry } : {}),
      ...(comments.length ? { comments } : {}),
      data: parsed !== undefined ? parsed : data,
      isJson: parsed !== undefined,
    });
  }
  return { kind: 'sse', eventCount: events.length, events };
}

export function httpRaw(input: string, o: Opt,location?:MessageLocations): string {
  const text = input.trim();
  if (!text) throw Error('请输入 HTTP 原始报文、Multipart 内容或 SSE 事件流');
  let mode = o.mode || 'auto';
  if (mode === 'auto') {
    if (/^(?:data|event|id|retry):/m.test(text) && !/^(?:GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS|HTTP\/)/i.test(text)) mode = 'sse';
    else if (text.startsWith('--') && /Content-Disposition:/i.test(text)) mode = 'multipart';
    else mode = 'http';
  }
  const lines=location?lineIndex(input):undefined;
  const mark=location&&lines?(at:number)=>location.sections.push(lines.line(at)):undefined;
  if (mode === 'sse') return JSON.stringify(parseSse(input,mark), null, 2);
  if (mode === 'multipart') return JSON.stringify(parseMultipart(input,undefined,mark), null, 2);

  const split = /\r?\n\r?\n/.exec(input);
  const headText = split ? input.slice(0, split.index) : input;
  let bodyText = split ? input.slice(split.index + split[0].length) : '';
  const headLines = headText.split(/\r?\n/).filter((l, i) => i === 0 || l.trim() !== '');
  const startLine = headLines[0]?.trim() || '';
  const reqMatch = /^([A-Z]+)\s+(\S+)\s+(HTTP\/[\d.]+)$/i.exec(startLine);
  const resMatch = /^(HTTP\/[\d.]+)\s+(\d{3})(?:\s+(.*))?$/i.exec(startLine);
  if (!reqMatch && !resMatch) throw Error('首行不是有效的 HTTP 请求行或响应状态行');

  const headers: { name: string; value: string }[] = [];
  const headerMap = new Map<string, string>();
  for (const line of headLines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    headers.push({ name, value });
    headerMap.set(name.toLowerCase(), value);
  }

  if (location) {
    const rows=headText.split(/\r?\n/);
    location.headEnd=rows.length;
    location.headerLines=rows.flatMap((row,index)=>index&&row.indexOf(':')>0?[index+1]:[]);
    if(split&&bodyText)location.bodyLine=rows.length+2;
  }
  const te = headerMap.get('transfer-encoding') || '';
  const chunked = /chunked/i.test(te);
  const spans:ChunkSpan[]=[];
  const rawBody=bodyText;
  if (chunked) bodyText = decodeChunked(bodyText,location?spans:undefined);
  const locate=location?bodyPosition(rawBody,bodyText,location.bodyLine??1,spans,location):undefined;
  const part=location&&locate?(offset:number)=>location.sections.push(locate(offset)):undefined;
  if(location)location.body=bodyText;

  const ct = headerMap.get('content-type') || '';
  let parsedBody: unknown = bodyText;
  let bodyFormat = 'text';
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(ct);
  if (boundaryMatch && bodyText.trim()) {
    parsedBody = parseMultipart(bodyText, boundaryMatch[1] || boundaryMatch[2], part);
    bodyFormat = 'multipart';
  } else if (/text\/event-stream/i.test(ct) && bodyText.trim()) {
    parsedBody = parseSse(bodyText,part);
    bodyFormat = 'sse';
  } else if (/json/i.test(ct) || /^\s*[\[{]/.test(bodyText)) {
    try { parsedBody = JSON.parse(bodyText); bodyFormat = 'json'; } catch { /* keep text */ }
  }

  const result: Record<string, unknown> = reqMatch
    ? { kind: 'http-request', method: reqMatch[1].toUpperCase(), target: reqMatch[2], version: reqMatch[3] }
    : { kind: 'http-response', version: resMatch![1], status: Number(resMatch![2]), reason: resMatch![3] || '' };

  if (reqMatch && reqMatch[2].includes('?')) {
    const query = reqMatch[2].slice(reqMatch[2].indexOf('?') + 1);
    const params: Record<string, string[]> = Object.create(null);
    new URLSearchParams(query).forEach((v, k) => { (params[k] ??= []).push(v); });
    result.query = params;
  }
  result.headers = headers;
  result.headerCount = headers.length;
  result.bodyBytes = new TextEncoder().encode(bodyText).length;
  result.chunkedDecoded = chunked;
  result.bodyFormat = bodyFormat;
  if(location&&locate&&bodyFormat==='json')location.fields=messageFields(bodyText,locate);
  result.body = parsedBody;
  return JSON.stringify(result, null, 2);
}

// ── 3. 模板批量渲染生成器 ───────────────────────────────────────────────────

function resolvePath(ctx: Record<string, unknown>, key: string): unknown {
  if (key === '.' || key === 'this') return Object.hasOwn(ctx, '.') ? ctx['.'] : ctx;
  const parts = key.split('.');
  let cur: unknown = ctx;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object' || !Object.hasOwn(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function applyHelper(fn: string, val: unknown): string {
  const s = val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
  switch (fn) {
    case 'upper': return s.toUpperCase();
    case 'lower': return s.toLowerCase();
    case 'trim': return s.trim();
    case 'json': return JSON.stringify(val ?? null);
    case 'camel': return s.toLowerCase().replace(/[-_\s]+([a-z0-9])/g, (_, c) => c.toUpperCase());
    case 'snake': return s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[-\s]+/g, '_').toLowerCase();
    case 'kebab': return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[_\s]+/g, '-').toLowerCase();
    default: return s;
  }
}

type RenderNode = string | { key: string; helper?: string } | {
  block: 'each' | 'if' | 'unless'; key: string; yes: RenderNode[]; no: RenderNode[];
};

function parseTemplate(template: string): RenderNode[] {
  const pattern = /\{\{\s*([^{}]+?)\s*\}\}/gu;
  const path = templatePath;
  const helpers = new Set(['upper', 'lower', 'trim', 'json', 'camel', 'snake', 'kebab']);
  const root: RenderNode[] = [];
  const stack: { block: Extract<RenderNode, { block: string }>; parent: RenderNode[] }[] = [];
  let nodes = root;
  let offset = 0;
  for (const match of template.matchAll(pattern)) {
    nodes.push(template.slice(offset, match.index));
    offset = match.index + match[0].length;
    const [tag, key, extra] = match[1].split(/\s+/u);
    if (!extra && key && path.test(key) && (tag === '#each' || tag === '#if' || tag === '#unless')) {
      if (stack.length >= 12) throw Error('模板嵌套超过 12 层');
      const block = { block: tag.slice(1) as 'each' | 'if' | 'unless', key, yes: [], no: [] };
      stack.push({ block, parent: nodes });
      nodes.push(block);
      nodes = block.yes;
    } else if (tag === 'else' && !key) {
      const current = stack.at(-1);
      if (!current || nodes === current.block.no) throw Error('模板中的 else 缺少对应分支');
      nodes = current.block.no;
    } else if (tag === '/each' || tag === '/if' || tag === '/unless') {
      const current = stack.pop();
      if (!current || current.block.block !== tag.slice(1) || key) throw Error('模板的结束标签与开始标签不匹配');
      nodes = current.parent;
    } else if (!key && path.test(tag)) {
      nodes.push({ key: tag });
    } else if (!extra && key && helpers.has(tag) && path.test(key)) {
      nodes.push({ key, helper: tag });
    } else {
      nodes.push(match[0]);
    }
  }
  if (stack.length) throw Error('模板缺少结束标签');
  root.push(template.slice(offset));
  return root;
}

function renderRecords(records: Record<string, unknown>[], template: RenderNode[], separator: string, ranges?: RenderRange[]) {
  // Limits apply across records and nested loops, including empty-output loops.
  const chunks: string[] = [];
  const limit=4_000_000;
  let remaining = limit, steps = 500_000, record = 0;
  function emit(text: string) {
    if ((remaining -= text.length) < 0) throw Error('渲染结果超过 4,000,000 字符，请减少记录或循环。');
    if (text) chunks.push(text);
  }
  function render(nodes: RenderNode[], ctx: Record<string, unknown>) {
    for (const node of nodes) {
      if (--steps < 0) throw Error('模板展开超过 500,000 步，请减少嵌套循环。');
      if (typeof node === 'string') { emit(node); continue; }
      const value = resolvePath(ctx, node.key);
      if (!('block' in node)) {
        if (value === undefined) throw Error('第 ' + record + ' 条记录缺少字段：' + node.key + '，可用 #if 处理可选字段。');
        emit(node.helper ? applyHelper(node.helper, value) : value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));
      } else if (node.block === 'each') {
        if (!Array.isArray(value) || !value.length) render(node.no, ctx);
        else value.forEach((item, index) => render(node.yes, {
          ...ctx, ...(item && typeof item === 'object' && !Array.isArray(item) ? item : {}),
          '.': item, '@index': index, '@index1': index + 1,
        }));
      } else {
        const truthy = Array.isArray(value) ? value.length > 0 : Boolean(value) && value !== 'false' && value !== '0';
        render((node.block === 'if' ? truthy : !truthy) ? node.yes : node.no, ctx);
      }
    }
  }
  records.forEach((row, index) => {
    record = index + 1;
    if (index) emit(separator);
    const from = limit - remaining;
    render(template, { ...row, '@index': index, '@index1': record, '@total': records.length });
    ranges?.push({ from, to: limit - remaining });
  });
  return chunks.join('');
}

export function templateRender(input: string, o: Opt, ranges?: RenderRange[]): string {
  const tpl = o.target ?? '';
  if (!input.trim()) throw Error('请输入 CSV、TSV 或 JSON 数据');
  if (!tpl.trim()) throw Error('请输入渲染模板（使用 {{字段名}} 引用字段）');
  const records=templateRecords(input);
  const sepMap: Record<string, string> = { newline: '\n', blank: '\n\n', comma: ',\n', none: '' };
  const sep = sepMap[o.separator || 'newline'] ?? '\n';
  return renderRecords(records, parseTemplate(tpl), sep, ranges);
}

// ── 4. 离线日志文件结构化分析 ───────────────────────────────────────────────

function normalizeLogPath(p: string): string {
  return p.split('?')[0].replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:uuid').replace(/\/\d+/g, '/:id');
}

function parseLogLine(line: string, format: string): ParsedLog | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  // JSONL
  if ((format === 'auto' || format === 'jsonl') && trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const status = Number(obj.status ?? obj.statusCode ?? obj.code ?? 0) || 0;
      const latRaw = obj.latencyMs ?? obj.durationMs ?? obj.latency ?? obj.duration ?? obj.request_time;
      const lat = latRaw !== undefined && Number.isFinite(Number(latRaw)) ? Number(latRaw) : null;
      return {
        kind: 'jsonl', time: String(obj.time ?? obj.timestamp ?? obj['@timestamp'] ?? obj.ts ?? ''),
        level: String(obj.level ?? obj.severity ?? (status >= 500 ? 'ERROR' : status >= 400 ? 'WARN' : 'INFO')).toUpperCase(),
        ip: String(obj.ip ?? obj.remote_addr ?? obj.clientIp ?? ''),
        method: String(obj.method ?? ''),
        path: String(obj.path ?? obj.url ?? obj.uri ?? ''),
        status,
        latencyMs: lat,
        message: String(obj.msg ?? obj.message ?? obj.error ?? ''),
      };
    } catch { /* fall through */ }
  }
  // Nginx / Apache Access Log
  if (format === 'auto' || format === 'nginx') {
    const m = /^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"([A-Z]+)\s+(\S+)\s+HTTP\/[\d.]+"\s+(\d{3})\s+(\d+|-)([\s\S]*)$/.exec(trimmed);
    if (m) {
      const status = Number(m[5]);
      const suffix = m[7].replace(/"(?:\\.|[^"\\])*"/g, ' ');
      const timing = /(?:^|\s)(?:rt|request_time)=(\d+(?:\.\d+)?)(?=\s|$)/.exec(suffix) ||
        /^\s+(\d+\.\d+)\s*$/.exec(suffix);
      const sec = timing ? Number(timing[1]) : null;
      return {
        kind: 'nginx', time: m[2],
        level: status >= 500 ? 'ERROR' : status >= 400 ? 'WARN' : 'INFO',
        ip: m[1],
        method: m[3],
        path: m[4],
        status,
        latencyMs: sec !== null ? Math.round(sec * 1000 * 100) / 100 : null,
        message: `${m[3]} ${m[4]} -> ${status}`,
      };
    }
  }
  // Logfmt
  if ((format === 'auto' || format === 'logfmt') && /(?:^|\s)[a-zA-Z_][\w.-]*=/.test(trimmed)) {
    const kv: Record<string, string> = {};
    const re = /([a-zA-Z_][\w.-]*)=(?:"([^"]*)"|(\S+))/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(trimmed))) kv[m[1].toLowerCase()] = m[2] ?? m[3];
    if (Object.keys(kv).length >= 2) {
      const status = Number(kv.status || kv.code || 0) || 0;
      const lat = kv.latency_ms || kv.duration_ms || kv.ms || kv.latency || kv.duration;
      const latNum = lat ? Number.parseFloat(lat) : Number.NaN;
      return {
        kind: 'logfmt', time: kv.time || kv.ts || kv.timestamp || '',
        level: (kv.level || kv.lvl || (status >= 500 ? 'ERROR' : status >= 400 ? 'WARN' : 'INFO')).toUpperCase(),
        ip: kv.ip || kv.remote || kv.client || '',
        method: kv.method || '',
        path: kv.path || kv.url || kv.uri || '',
        status,
        latencyMs: Number.isFinite(latNum) ? latNum : null,
        message: kv.msg || kv.message || kv.err || '',
      };
    }
  }
  // Standard Java / Syslog / App log
  const app = /^(\d{4}[-/]\d{2}[-/]\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+\[?([A-Z]{4,5})\]?\s+(.*)$/.exec(trimmed);
  if (app && (format === 'auto' || format === 'syslog')) {
    const latM = /(\d+(?:\.\d+)?)\s*ms\b/i.exec(app[3]);
    return {
      kind: 'syslog', time: app[1],
      level: app[2],
      ip: '',
      method: '',
      path: '',
      status: 0,
      latencyMs: latM ? Number(latM[1]) : null,
      message: app[3],
    };
  }
  return null;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

export function logAnalyze(input: string, o: Opt, trace?:LogDetails): string {
  const lines = input.split(/\r?\n/);
  if (!input.trim()) throw Error('请输入日志文本');
  const format = o.format || 'auto';
  const view = o.view || 'paths';
  const parsed: ParsedLog[] = [];
  let unparsed = 0, total = 0;
  const rejected: unknown[][] = [['原始行号', '未识别内容']];
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    total++;
    const item = parseLogLine(line, format);
    if(trace)traceLog(trace,index+1,item,line,view);
    if (!item) {
      unparsed++;
      if (view === 'unparsed') rejected.push([index + 1, line]);
    } else if (view !== 'unparsed') parsed.push(item);
  }
  if (view === 'unparsed') return csv(rejected);
  if (!parsed.length) throw Error('未能识别日志格式（支持 Nginx Access、JSONL、Logfmt 及带级别时间戳日志）');

  if (view === 'records') {
    return csv([
      ['时间', '级别', '来源 IP', '方法', '路径', '状态码', '耗时 ms', '消息'],
      ...parsed.map((r) => [r.time, r.level, r.ip, r.method, r.path, r.status || '', r.latencyMs ?? '', r.message]),
    ]);
  }
  if (view === 'errors') {
    const errs = parsed.filter(logError);
    return csv([
      ['时间', '级别', '状态码', '来源 IP', '路径', '耗时 ms', '消息'],
      ...errs.map((r) => [r.time, r.level, r.status || '', r.ip, r.path, r.latencyMs ?? '', r.message]),
    ]);
  }
  if (view === 'summary') {
    const levels = new Map<string, number>();
    const statuses = new Map<string, number>();
    const ips = new Map<string, number>();
    const latencies: number[] = [];
    for (const r of parsed) {
      levels.set(r.level, (levels.get(r.level) ?? 0) + 1);
      if (r.status) {
        const bucket = `${Math.floor(r.status / 100)}xx (${r.status})`;
        statuses.set(bucket, (statuses.get(bucket) ?? 0) + 1);
      }
      if (r.ip) ips.set(r.ip, (ips.get(r.ip) ?? 0) + 1);
      if (r.latencyMs !== null) latencies.push(r.latencyMs);
    }
    latencies.sort((a, b) => a - b);
    const rows: unknown[][] = [
      ['维度', '项', '计数 / 值', '占比'],
      ['总览', '非空行数 / 已解析 / 未识别', `${total} / ${parsed.length} / ${unparsed}`, `${((parsed.length / total) * 100).toFixed(1)}%`],
      ...(latencies.length ? [['耗时', 'P50 / P95 / P99 / Max (ms)', `${percentile(latencies, 50)} / ${percentile(latencies, 95)} / ${percentile(latencies, 99)} / ${latencies[latencies.length - 1]}`, `${latencies.length} 条含耗时`]] : []),
      ...[...levels.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ['日志级别', k, v, `${((v / parsed.length) * 100).toFixed(1)}%`]),
      ...[...statuses.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ['HTTP 状态', k, v, `${((v / parsed.length) * 100).toFixed(1)}%`]),
      ...[...ips.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => ['Top 来源 IP', k, v, `${((v / parsed.length) * 100).toFixed(1)}%`]),
    ];
    return csv(rows);
  }

  // Default: group by normalized path (or message prefix if no path)
  const groups = new Map<string, { count: number; errors: number; latencies: number[] }>();
  for (const r of parsed) {
    const key = r.path ? `${r.method ? r.method + ' ' : ''}${normalizeLogPath(r.path)}` : `[${r.level}] ${r.message.slice(0, 80)}`;
    const g = groups.get(key) ?? { count: 0, errors: 0, latencies: [] };
    g.count++;
    if (logError(r)) g.errors++;
    if (r.latencyMs !== null) g.latencies.push(r.latencyMs);
    groups.set(key, g);
  }
  const rows: unknown[][] = [['接口 / 消息归组', '请求数', '错误数', '错误率', 'P50 ms', 'P95 ms', '最大 ms']];
  for (const [key, g] of [...groups.entries()].sort((a, b) => b[1].count - a[1].count)) {
    g.latencies.sort((a, b) => a - b);
    rows.push([
      key,
      g.count,
      g.errors,
      `${((g.errors / g.count) * 100).toFixed(1)}%`,
      g.latencies.length ? percentile(g.latencies, 50) : '',
      g.latencies.length ? percentile(g.latencies, 95) : '',
      g.latencies.length ? g.latencies[g.latencies.length - 1] : '',
    ]);
  }
  return csv(rows);
}

// ── 5. 路由与通配符匹配测试 ─────────────────────────────────────────────────

function globToRegex(pattern: string): RegExp {
  let out = '^';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') { out += '(?:.*/)?'; i += 2; }
      else { out += '.*'; i += 1; }
    } else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else if (c === '{') {
      const end = pattern.indexOf('}', i);
      if (end > i) {
        const alts = pattern.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$|()\\[\]]/g, '\\$&'));
        out += `(?:${alts.join('|')})`;
        i = end;
      } else out += '\\{';
    } else if (/[.+^$|()\\[\]]/.test(c)) out += '\\' + c;
    else out += c;
  }
  return new RegExp(out + '$');
}

function matchExpressRoute(pattern: string, path: string): Record<string, string> | null {
  const names: string[] = [];
  const cleanPath = path.split('?')[0];
  let reStr = '^';
  const segments = pattern.split('/');
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (i > 0 && !(seg.startsWith(':') && seg.endsWith('?'))) reStr += '/';
    if (seg === '**' || seg === '*') {
      names.push('splat');
      reStr += seg === '**' ? '(.*)' : '([^/]*)';
    } else if (seg.startsWith(':')) {
      const opt = seg.endsWith('?');
      const name = seg.slice(1, opt ? -1 : undefined);
      names.push(name);
      reStr += opt ? (i ? '(?:/([^/]+))?' : '([^/]+)?') : '([^/]+)';
    } else {
      reStr += seg.replace(/[.+^$|()\\[\]{}?*]/g, '\\$&');
    }
  }
  const m = new RegExp(reStr + '$').exec(cleanPath);
  if (!m) return null;
  const params: Record<string, string> = {};
  names.forEach((n, idx) => { if (m[idx + 1] !== undefined) params[n] = m[idx + 1]; });
  return params;
}

export function routeMatch(input: string, o: Opt, traces?: RuleTrace[]): string {
  const mode = o.mode || 'nginx';
  const rules = input.split(/\r?\n/).map((line, i) => ({ line: i + 1, raw: line.trim() })).filter((r) => r.raw && !r.raw.startsWith('#'));
  const paths = (o.target || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!rules.length) throw Error('请输入至少一条路由或通配规则');
  if (!paths.length) throw Error('请在右侧输入待测试的路径或 URL');

  const rows: unknown[][] = [['待测路径', '命中结果', '命中规则（行号）', '匹配原因', '捕获参数']];

  if (mode === 'nginx') {
    const parsedRules = rules.map((r) => {
      const stripped = r.raw.replace(/^location\s+/i, '').replace(/\s+\{.*$/, '').replace(/\{$/, '').trim();
      const m = /^(=|\^~|~\*|~)\s+(.+)$/.exec(stripped);
      const mod = m?.[1] ?? '', expr = m ? m[2].trim() : stripped;
      try {
        const regex = mod === '~' || mod === '~*' ? new RegExp(expr, mod === '~*' ? 'i' : '') : null;
        return { ...r, mod, expr, regex };
      } catch { throw Error('第 ' + r.line + ' 行 location 正则无效：' + expr); }
    });
    for (const p of paths) {
      const pathname = p.split('?')[0];
      const trace = traces ? newTrace() : undefined;
      if (trace) traces?.push(trace);
      // 1. Exact =
      const exact = parsedRules.find((r) => r.mod === '=' && r.expr === pathname);
      if (exact) { visitRule(trace, exact.line); rows.push([p, '命中', `#${exact.line} ${exact.raw}`, '精确匹配 (=)，最高优先级并立即终止', '']); continue; }
      // 2. Longest prefix (both ^~ and normal)
      let bestPrefix: (typeof parsedRules)[number] | null = null;
      for (const r of parsedRules) {
        if ((r.mod === '' || r.mod === '^~') && pathname.startsWith(r.expr)) {
          visitRule(trace,r.line);
          if (!bestPrefix || r.expr.length > bestPrefix.expr.length) bestPrefix = r;
        }
      }
      if (bestPrefix && bestPrefix.mod === '^~') {
        rows.push([p, '命中', `#${bestPrefix.line} ${bestPrefix.raw}`, '最长前缀匹配 (^~)，跳过正则检查', '']);
        continue;
      }
      // 3. Regex in declaration order
      let regexHit: (typeof parsedRules)[number] | null = null;
      let groups = '';
      for (const r of parsedRules) {
        const m = r.regex?.exec(pathname);
        if (m) {
          visitRule(trace, r.line);
          regexHit = r;
          groups = m.slice(1).map((v, i) => `$${i + 1}=${v ?? ''}`).join(', ');
          break;
        }
      }
      if (regexHit) {
        rows.push([p, '命中', `#${regexHit.line} ${regexHit.raw}`, `正则按声明顺序优先命中 (${regexHit.mod})`, groups]);
      } else if (bestPrefix) {
        rows.push([p, '命中', `#${bestPrefix.line} ${bestPrefix.raw}`, '普通最长前缀匹配', '']);
      } else {
        rows.push([p, '未命中', '', '无匹配 location', '']);
      }
    }
    return csv(rows);
  }

  if (mode === 'route') {
    for (const p of paths) {
      const trace = traces ? newTrace() : undefined;
      if (trace) traces?.push(trace);
      let matched = false;
      for (const r of rules) {
        const params = matchExpressRoute(r.raw, p);
        if (params) {
          visitRule(trace,r.line);
          rows.push([p, '命中', `#${r.line} ${r.raw}`, '路由模板顺序命中', Object.keys(params).length ? JSON.stringify(params) : '']);
          matched = true;
          break;
        }
      }
      if (!matched) rows.push([p, '未命中', '', '无匹配路由模板', '']);
    }
    return csv(rows);
  }

  // Glob mode
  const compiled = rules.map((r) => {
    const negate = r.raw.startsWith('!');
    const expr = negate ? r.raw.slice(1) : r.raw;
    return { ...r, negate, re: globToRegex(expr) };
  });
  for (const p of paths) {
    const trace = traces ? newTrace() : undefined;
    if (trace) traces?.push(trace);
    let hit: (typeof compiled)[number] | null = null;
    for (const r of compiled) {
      if (r.re.test(p)) { visitRule(trace, r.line); hit = r; }
    }
    if (!hit) rows.push([p, '未命中', '', '未匹配任何通配规则', '']);
    else if (hit.negate) rows.push([p, '已排除', `#${hit.line} ${hit.raw}`, '被取反规则排除 (!)', '']);
    else rows.push([p, '命中', `#${hit.line} ${hit.raw}`, '通配符命中', '']);
  }
  return csv(rows);
}

// ── 6. 敏感信息与密钥泄露扫描 ───────────────────────────────────────────────

function validCnId(id: string): boolean {
  if (!/^\d{17}[\dXx]$/.test(id)) return false;
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = '10X98765432';
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id[i]) * weights[i];
  return codes[sum % 11] === id[17].toUpperCase();
}

function validLuhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

type SecretRule = { id: string; label: string; severity: '高' | '中' | '低'; re: RegExp; validate?: (m: string) => boolean; group?: number };

const secretRules: SecretRule[] = [
  { id: 'AWS_AK', label: 'AWS AccessKey', severity: '高', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'ALIYUN_AK', label: '阿里云 AccessKey ID', severity: '高', re: /\bLTAI[a-zA-Z0-9]{12,24}\b/g },
  { id: 'TENCENT_AK', label: '腾讯云 SecretId', severity: '高', re: /\bAKID[a-zA-Z0-9]{28,36}\b/g },
  { id: 'GITHUB_TOKEN', label: 'GitHub 令牌', severity: '高', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g },
  { id: 'GITLAB_TOKEN', label: 'GitLab 令牌', severity: '高', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'WEBHOOK', label: 'IM Webhook 地址', severity: '高', re: /https:\/\/(?:qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=|oapi\.dingtalk\.com\/robot\/send\?access_token=|open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/|hooks\.slack\.com\/services\/)[^\s"'`]+/g },
  { id: 'DB_URI', label: '含密码的连接串', severity: '高', re: /\b(?:jdbc:)?(?:mysql|postgres(?:ql)?|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/[^:\s/@]+:([^@\s"'`]{3,})@[^\s"'`]+/gi },
  { id: 'JWT', label: 'JWT 令牌', severity: '中', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { id: 'AUTH_HEADER', label: 'Authorization 凭据', severity: '高', re: /\b(?:Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{16,})/g, group: 1 },
  { id: 'GENERIC_SECRET', label: '疑似明文密钥/密码赋值', severity: '中', re: /\b(?:password|passwd|pwd|secret(?:[_-]token)?|api[_-]?key|access[_-]?token|private[_-]?key|app[_-]?secret)["']?\s*[:=]\s*["']?([^\s"',;}{]{6,})["']?/gi, group: 1, validate: (v) => !/^(?:null|true|false|your[_-]|example|changeme|\$\{.+|\*+)$/i.test(v) },
  { id: 'CN_ID', label: '中国大陆身份证号', severity: '中', re: /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g, validate: validCnId },
  { id: 'CN_MOBILE', label: '中国大陆手机号', severity: '低', re: /(?<!\d)1[3-9]\d{9}(?!\d)/g },
  { id: 'BANK_CARD', label: '疑似银行卡号 (Luhn)', severity: '中', re: /(?<!\d)(?:4\d{15}|5[1-5]\d{14}|62\d{14,17})(?!\d)/g, validate: validLuhn },
];

function maskSecret(s: string): string {
  if (s.length <= 6) return '***';
  return `${s.slice(0, 3)}***${s.slice(-3)} (${s.length}字符)`;
}

export function secretScan(input: string, o: Opt, types?: string[]): string {
  if (!input) throw Error('请输入需要扫描的文本或配置文件');
  const redact = o.mode === 'redact';
  const piiIds = new Set(['CN_ID', 'CN_MOBILE', 'BANK_CARD']);
  const findings: unknown[][] = [['行号', '列号', '风险等级', '类型', '脱敏预览', '处理建议']];
  const privateKey = /-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?)-----[\s\S]*?(?:-----END \1-----|$)/g;
  let counter = 0;
  const seen = new Map<string, string>();
  function replaceSecret(value: string, kind: string) {
    if (!seen.has(value)) seen.set(value, '[REDACTED:' + kind + '_' + ++counter + ']');
    return seen.get(value)!;
  }
  let scanOffset = 0, lineNo = 1, lineStart = 0;
  const active = secretRules.filter(rule => o.pii !== 'off' || !piiIds.has(rule.id))
    .map(rule => ({ rule, expression: new RegExp(rule.re.source, rule.re.flags + 'd') }));
  const working = input.replace(privateKey, (block, _label, offset: number) => {
    if (redact) return replaceSecret(block, 'PRIVATE_KEY');
    for (; scanOffset < offset; scanOffset++) {
      if (input[scanOffset] === '\n') { lineNo++; lineStart = scanOffset + 1; }
    }
    types?.push('credential');
    findings.push([lineNo, offset - lineStart + 1, '高', '私钥内容块', '***', '立即轮换密钥并移出明文配置']);
    return block.replace(/[^\r\n]/g, ' ');
  });
  const lines = working.split(/(\r?\n)/);
  for (let index = 0; index < lines.length; index += 2) {
    let line = lines[index];
    for (const { rule, expression } of active) {
      const found = line.matchAll(expression);
      for (const match of redact ? Array.from(found).reverse() : found) {
        const [start, end] = match.indices![rule.group ?? 0];
        const value = line.slice(start, end);
        if (rule.validate && !rule.validate(value)) continue;
        if (/^\[REDACTED:/.test(value)) continue;
        if (redact) line = line.slice(0, start) + replaceSecret(value, rule.id) + line.slice(end);
        else {
          types?.push(piiIds.has(rule.id)?'pii':'credential');
          findings.push([index / 2 + 1, start + 1, rule.severity, rule.label, maskSecret(value),
          rule.severity === '高' ? '立即轮换密钥并移出明文配置' : '发送或提交前建议脱敏']);
        }
      }
    }
    lines[index] = line;
  }
  if (redact) return lines.join('');
  if (findings.length === 1) findings.push(['-', '-', '无', '未发现敏感信息', '', '已扫描 ' + Math.ceil(lines.length / 2) + ' 行']);
  return csv(findings);
}
