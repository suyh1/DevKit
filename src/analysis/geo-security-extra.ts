import { hmac } from '@noble/hashes/hmac.js';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { csv, type Opt } from './tabular';

// ── 7. 多坐标系离线转换（WGS84 / GCJ-02 / BD-09 / WKT / Polyline） ─────────

const PI = Math.PI;
const X_PI = (PI * 3000.0) / 180.0;
const A = 6378245.0;
const EE = 0.00669342162296594323;

function outOfChina(lng: number, lat: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

export function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  if (outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return [lng + dLng, lat + dLat];
}

// Iterative inverse achieves sub-millimeter round-trip precision
export function gcj02ToWgs84(lng: number, lat: number): [number, number] {
  if (outOfChina(lng, lat)) return [lng, lat];
  let wLng = lng;
  let wLat = lat;
  for (let i = 0; i < 12; i++) {
    const [gLng, gLat] = wgs84ToGcj02(wLng, wLat);
    const dLng = gLng - lng;
    const dLat = gLat - lat;
    wLng -= dLng;
    wLat -= dLat;
    if (Math.abs(dLng) < 1e-10 && Math.abs(dLat) < 1e-10) break;
  }
  return [wLng, wLat];
}

export function gcj02ToBd09(lng: number, lat: number): [number, number] {
  const z = Math.sqrt(lng * lng + lat * lat) + 0.00002 * Math.sin(lat * X_PI);
  const theta = Math.atan2(lat, lng) + 0.000003 * Math.cos(lng * X_PI);
  return [z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006];
}

export function bd09ToGcj02(lng: number, lat: number): [number, number] {
  const x = lng - 0.0065;
  const y = lat - 0.006;
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
  return [z * Math.cos(theta), z * Math.sin(theta)];
}

export function convertCoord(lng: number, lat: number, from: string, to: string): [number, number] {
  if (from === to) return [lng, lat];
  const [gLng, gLat] = from === 'wgs84' ? wgs84ToGcj02(lng, lat) : from === 'bd09' ? bd09ToGcj02(lng, lat) : [lng, lat];
  return to === 'wgs84' ? gcj02ToWgs84(gLng, gLat) : to === 'bd09' ? gcj02ToBd09(gLng, gLat) : [gLng, gLat];
}

function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const rad = PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function decodePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  const read = () => {
    let result = 0;
    for (let shift = 0; shift <= 30 && index < encoded.length; shift += 5) {
      const byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) break;
      result += (byte & 31) * 2 ** shift;
      if (byte < 32) return result % 2 ? -(result + 1) / 2 : result / 2;
    }
    throw Error('折线路径编码无效或不完整');
  };
  while (index < encoded.length) {
    lat += read();
    lng += read();
    if (Math.abs(lat) > 9_000_000 || Math.abs(lng) > 18_000_000) throw Error('折线路径中的经纬度超出范围');
    points.push([lng / 1e5, lat / 1e5]);
  }
  return points;
}

function encodePolyline(points: [number, number][]): string {
  let prevLat = 0, prevLng = 0, out = '';
  const encodeVal = (v: number) => {
    let s = v < 0 ? ~(v << 1) : v << 1;
    while (s >= 0x20) { out += String.fromCharCode((0x20 | (s & 0x1f)) + 63); s >>= 5; }
    out += String.fromCharCode(s + 63);
  };
  for (const [lng, lat] of points) {
    const iLat = Math.round(lat * 1e5), iLng = Math.round(lng * 1e5);
    encodeVal(iLat - prevLat); encodeVal(iLng - prevLng);
    prevLat = iLat; prevLng = iLng;
  }
  return out;
}

export function coordConvert(input: string, o: Opt): string {
  const text = input.trim();
  if (!text) throw Error('请输入坐标对、WKT、GeoJSON 或 Polyline');
  const from = o.from || 'wgs84';
  const to = o.to || 'gcj02';
  const format = o.format || 'auto';

  // WKT -> GeoJSON or transformed WKT
  const wktMatch = /^(POINT|LINESTRING|POLYGON)\s*\(([\s\S]+)\)$/i.exec(text);
  if (format === 'wkt' || (format === 'auto' && wktMatch)) {
    if (!wktMatch) throw Error('不支持的 WKT 格式（支持 POINT / LINESTRING / POLYGON）');
    const type = wktMatch[1].toUpperCase();
    const parseRing = (s: string) => s.split(',').map((pair) => {
      const [x, y] = pair.trim().split(/\s+/).map(Number);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error(`无效坐标：${pair}`);
      return convertCoord(x, y, from, to).map((n) => Number(n.toFixed(7))) as [number, number];
    });
    if (type === 'POINT') {
      const [pt] = parseRing(wktMatch[2]);
      return JSON.stringify({ type: 'Point', coordinates: pt, wkt: `POINT (${pt[0]} ${pt[1]})` }, null, 2);
    }
    if (type === 'LINESTRING') {
      const coords = parseRing(wktMatch[2]);
      return JSON.stringify({ type: 'LineString', coordinates: coords, wkt: `LINESTRING (${coords.map((c) => c.join(' ')).join(', ')})` }, null, 2);
    }
    const rings = wktMatch[2].replace(/^\s*\(|\)\s*$/g, '').split(/\)\s*,\s*\(/).map(parseRing);
    return JSON.stringify({ type: 'Polygon', coordinates: rings, wkt: `POLYGON (${rings.map((r) => `(${r.map((c) => c.join(' ')).join(', ')})`).join(', ')})` }, null, 2);
  }

  // Polyline decode
  if (format === 'polyline-decode') {
    const pts = decodePolyline(text);
    const rows: unknown[][] = [['序号', '源经度', '源纬度', `目标经度 (${to.toUpperCase()})`, `目标纬度 (${to.toUpperCase()})`, '偏移米']];
    pts.forEach(([lng, lat], i) => {
      const [tLng, tLat] = convertCoord(lng, lat, from, to);
      rows.push([i + 1, lng.toFixed(6), lat.toFixed(6), tLng.toFixed(6), tLat.toFixed(6), haversineMeters(lng, lat, tLng, tLat).toFixed(2)]);
    });
    return csv(rows);
  }

  // Batch coordinate pairs (also supports polyline-encode)
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const converted: [number, number][] = [];
  const rows: unknown[][] = [['行号', `源经度 (${from.toUpperCase()})`, `源纬度 (${from.toUpperCase()})`, `目标经度 (${to.toUpperCase()})`, `目标纬度 (${to.toUpperCase()})`, '偏移距离 m']];
  lines.forEach((line, idx) => {
    const parts = line.split(/[,，\t\s]+/).map(Number);
    if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
      throw Error(`第 ${idx + 1} 行坐标格式无效（应为 经度,纬度）`);
    }
    const [lng, lat] = o.order === 'latlng' ? [parts[1], parts[0]] : [parts[0], parts[1]];
    if (Math.abs(lng) > 180 || Math.abs(lat) > 90) throw Error(`第 ${idx + 1} 行经纬度超出范围`);
    const [tLng, tLat] = convertCoord(lng, lat, from, to);
    converted.push([tLng, tLat]);
    rows.push([idx + 1, lng.toFixed(7), lat.toFixed(7), tLng.toFixed(7), tLat.toFixed(7), haversineMeters(lng, lat, tLng, tLat).toFixed(2)]);
  });
  if (format === 'polyline-encode') {
    return JSON.stringify({ count: converted.length, targetCrs: to.toUpperCase(), polyline: encodePolyline(converted) }, null, 2);
  }
  return csv(rows);
}

// ── 8. 雪花 ID（Snowflake）解析与生成 ────────────────────────────────────────

type SnowflakeLayout = { epoch: bigint; dcBits: bigint; workerBits: bigint; seqBits: bigint; unitMs: bigint; seqBeforeWorker?: boolean };

function snowflakeLayout(o: Opt): SnowflakeLayout {
  const preset = o.preset || 'twitter';
  if (preset === 'discord') return { epoch: 1420070400000n, dcBits: 5n, workerBits: 5n, seqBits: 12n, unitMs: 1n };
  // Official Sonyflake: 39-bit time (10ms) | 8-bit sequence | 16-bit machine ID
  if (preset === 'sonyflake') return { epoch: 1409529600000n, dcBits: 0n, workerBits: 16n, seqBits: 8n, unitMs: 10n, seqBeforeWorker: true };
  if (preset === 'custom') {
    const epoch = BigInt(o.epoch || '1288834974657');
    const dcBits = BigInt(o.dcBits || '5');
    const workerBits = BigInt(o.workerBits || '5');
    const seqBits = BigInt(o.seqBits || '12');
    if (dcBits < 0n || workerBits < 0n || seqBits < 0n || dcBits + workerBits + seqBits > 26n) throw Error('自定义位宽之和不能超过 26 位');
    return { epoch, dcBits, workerBits, seqBits, unitMs: 1n };
  }
  return { epoch: 1288834974657n, dcBits: 5n, workerBits: 5n, seqBits: 12n, unitMs: 1n };
}

function formatSnowflakeBinary(id: bigint, layout: SnowflakeLayout): string {
  const bin = id.toString(2).padStart(64, '0');
  const tailBits = Number(layout.dcBits + layout.workerBits + layout.seqBits);
  const timeEnd = 64 - tailBits;
  const parts = [bin.slice(0, 1), bin.slice(1, timeEnd)];
  let pos = timeEnd;
  if (layout.seqBeforeWorker) {
    if (layout.seqBits > 0n) { parts.push(bin.slice(pos, pos + Number(layout.seqBits))); pos += Number(layout.seqBits); }
    if (layout.workerBits > 0n) { parts.push(bin.slice(pos, pos + Number(layout.workerBits))); pos += Number(layout.workerBits); }
  } else {
    if (layout.dcBits > 0n) { parts.push(bin.slice(pos, pos + Number(layout.dcBits))); pos += Number(layout.dcBits); }
    if (layout.workerBits > 0n) { parts.push(bin.slice(pos, pos + Number(layout.workerBits))); pos += Number(layout.workerBits); }
    if (layout.seqBits > 0n) { parts.push(bin.slice(pos, pos + Number(layout.seqBits))); }
  }
  return parts.join(' ');
}

export function snowflakeTool(input: string, o: Opt): string {
  const mode = o.mode || 'parse';
  const layout = snowflakeLayout(o);
  const { epoch, dcBits, workerBits, seqBits, unitMs } = layout;

  if (mode === 'generate') {
    const count = Number.parseInt(input.trim() || '5', 10);
    if (!Number.isInteger(count) || count < 1 || count > 1000) throw Error('生成数量需为 1 到 1,000 之间的整数');
    const dc = dcBits === 0n ? 0n : BigInt(Number.parseInt(o.datacenter || '1', 10) || 0);
    const worker = BigInt(Number.parseInt(o.worker || '1', 10) || 0);
    const maxDc = (1n << dcBits) - 1n;
    const maxWorker = (1n << workerBits) - 1n;
    const maxSeq = (1n << seqBits) - 1n;
    if (dc < 0n || dc > maxDc) throw Error(`数据中心 ID 范围为 0–${maxDc}`);
    if (worker < 0n || worker > maxWorker) throw Error(`机器 ID 范围为 0–${maxWorker}`);
    const now = BigInt(Date.now());
    const baseDelta = (now - epoch) / unitMs;
    if (baseDelta < 0n) throw Error('当前时间早于所选起始纪元');
    const rows: unknown[][] = [['序号', 'Snowflake ID', 'UTC 时间', '数据中心', '机器 ID', '序列号']];
    for (let i = 0; i < count; i++) {
      const seq = BigInt(i) & maxSeq;
      const tickOffset = BigInt(i) >> seqBits;
      const delta = baseDelta + tickOffset;
      const id = layout.seqBeforeWorker
        ? (delta << (workerBits + seqBits)) | (seq << workerBits) | worker
        : (delta << (dcBits + workerBits + seqBits)) | (dc << (workerBits + seqBits)) | (worker << seqBits) | seq;
      const ts = Number(epoch + delta * unitMs);
      rows.push([i + 1, id.toString(), new Date(ts).toISOString(), dc.toString(), worker.toString(), seq.toString()]);
    }
    return csv(rows);
  }

  const lines = input.split(/[\r\n,\s]+/).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) throw Error('请输入一个或多个 64 位雪花 ID');
  const seqMask = (1n << seqBits) - 1n;
  const workerMask = (1n << workerBits) - 1n;
  const dcMask = (1n << dcBits) - 1n;
  const rows: unknown[][] = [['Snowflake ID', 'UTC 时间', '本地时间', '毫秒时间戳', '数据中心 ID', '机器 ID', '序列号', '64 位二进制']];
  for (const raw of lines) {
    if (!/^\d+$/.test(raw)) throw Error(`无效的雪花 ID：${raw}`);
    const id = BigInt(raw);
    if (id < 0n || id > 0xffffffffffffffffn) throw Error(`超出 64 位无符号整数范围：${raw}`);
    const seq = layout.seqBeforeWorker ? (id >> workerBits) & seqMask : id & seqMask;
    const worker = layout.seqBeforeWorker ? id & workerMask : (id >> seqBits) & workerMask;
    const dc = layout.seqBeforeWorker ? 0n : (id >> (seqBits + workerBits)) & dcMask;
    const delta = id >> (seqBits + workerBits + dcBits);
    const ms = Number(epoch + delta * unitMs);
    const date = new Date(ms);
    rows.push([
      raw,
      Number.isNaN(date.getTime()) ? '时间越界' : date.toISOString(),
      Number.isNaN(date.getTime()) ? '时间越界' : date.toLocaleString('zh-CN', { hour12: false }),
      ms,
      dcBits > 0n ? dc.toString() : '-',
      worker.toString(),
      seq.toString(),
      formatSnowflakeBinary(id, layout),
    ]);
  }
  return csv(rows);
}

// ── 9. CORS / CSP 安全策略检查与模拟 ────────────────────────────────────────

function matchCspSource(source: string, targetUrl: URL, pageOrigin: string): boolean {
  if (source === "'none'") return false;
  if (source === '*') return ['http:', 'https:', 'ws:', 'wss:'].includes(targetUrl.protocol);
  if (source === "'self'") return targetUrl.origin === pageOrigin;
  if (source.endsWith(':')) return targetUrl.protocol === source;
  try {
    if (source.includes('://')) {
      const normalized = source.replace('*.', 'wildcard-sub.');
      const u = new URL(normalized);
      if (u.protocol !== targetUrl.protocol) return false;
      const sourcePath = source.replace(/^[a-z]+:\/\/[^/]+/i, '');
      const parts = sourcePath.split('/');
      const targetParts = targetUrl.pathname.split('/');
      const directory = parts.at(-1) === '';
      if (directory) parts.pop();
      if (sourcePath && ((!directory && parts.length !== targetParts.length) ||
        parts.length > targetParts.length || parts.some((part, index) => decodeURIComponent(part) !== decodeURIComponent(targetParts[index])))) return false;
      if (source.includes('*.')) {
        const suffix = u.hostname.replace(/^wildcard-sub/, '');
        return u.port === targetUrl.port && targetUrl.hostname.endsWith(suffix) && targetUrl.hostname.length > suffix.length;
      }
      return u.host === targetUrl.host;
    }
    if (source.startsWith('*.')) {
      const suffix = source.slice(1);
      return targetUrl.hostname.endsWith(suffix) && targetUrl.hostname.length > suffix.length;
    }
    return targetUrl.host === source || targetUrl.hostname === source;
  } catch {
    return false;
  }
}

export function corsCsp(input: string, o: Opt): string {
  const mode = o.mode || 'csp';
  if (!input.trim()) throw Error(mode === 'csp' ? '请输入 Content-Security-Policy 头内容' : '请输入服务端响应头（Access-Control-Allow-*）');

  if (mode === 'csp') {
    const raw = input.replace(/^Content-Security-Policy(?:-Report-Only)?\s*:\s*/i, '').trim();
    const directives = new Map<string, string[]>();
    for (const part of raw.split(';')) {
      const tokens = part.trim().split(/\s+/).filter(Boolean);
      if (!tokens.length) continue;
      const name = tokens[0].toLowerCase();
      if (!directives.has(name)) directives.set(name, tokens.slice(1));
    }
    const rows: unknown[][] = [['指令 / 检查项', '来源列表 / 状态', '风险等级', '说明']];
    for (const [name, sources] of directives) {
      const issues: string[] = [];
      let risk = '正常';
      if (sources.includes("'unsafe-inline'") && ['default-src', 'script-src'].includes(name)) { risk = '高'; issues.push("允许 'unsafe-inline'，无法防御内联 XSS"); }
      if (sources.includes("'unsafe-eval'")) { risk = '高'; issues.push("允许 'unsafe-eval'，存在动态代码执行风险"); }
      if (sources.includes('*') && ['default-src', 'script-src', 'object-src'].includes(name)) { risk = '高'; issues.push('通配符 * 放行任意外域'); }
      if (sources.includes('data:') && ['default-src', 'script-src'].includes(name)) { risk = '高'; issues.push('script 允许 data: URI，可能被绕过'); }
      if (sources.some((s) => s.startsWith('http:'))) { risk = risk === '高' ? '高' : '中'; issues.push('包含明文 http: 来源，存在中间人篡改风险'); }
      rows.push([name, sources.join(' ') || '(无参数)', risk, issues.join('；') || '配置符合常见安全基线']);
    }
    for (const [req, reason] of [
      ['default-src', '缺少兜底指令 default-src'],
      ['object-src', "建议显式设置 object-src 'none' 禁用插件"],
      ['base-uri', "建议设置 base-uri 'self' 或 'none' 防止 <base> 劫持"],
      ['frame-ancestors', "建议设置 frame-ancestors 'none' 或白名单防点击劫持"],
    ]) {
      if (!directives.has(req)) rows.push([`[缺失] ${req}`, '未配置', '中', reason]);
    }
    const testUrl = (o.testUrl || '').trim();
    if (testUrl) {
      const target = new URL(testUrl);
      const resType = (o.resource || 'script-src').toLowerCase();
      const pageOrigin = (o.origin || 'https://app.example.com').trim();
      const effective = directives.get(resType) ?? directives.get('default-src');
      const allowed = !effective || effective.some((s) => matchCspSource(s, target, pageOrigin));
      rows.push([`[模拟] ${resType}`, allowed ? '允许加载' : '被 CSP 拦截', allowed ? '正常' : '拦截', `目标 ${testUrl}（页面来源 ${pageOrigin}，生效规则：${effective ? effective.join(' ') : '无限制'}）`]);
    }
    return csv(rows);
  }

  // CORS Simulation
  const headers = new Map<string, string>();
  for (const line of input.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) headers.set(line.slice(0, idx).trim().toLowerCase(), line.slice(idx + 1).trim());
  }
  const origin = (o.origin || 'https://web.example.com').trim();
  let reqOrigin = origin;
  if (origin !== 'null') {
    try { reqOrigin = new URL(origin).origin; }
    catch { throw Error('请输入有效的页面来源地址。'); }
  }
  const method = (o.method || 'POST').trim().toUpperCase();
  const reqHeaders = (o.reqHeaders ?? 'Content-Type, Authorization').split(',').map((h) => h.trim()).filter(Boolean);
  const creds = (o.credentials || 'off') === 'on';
  const simpleMethods = new Set(['GET', 'HEAD', 'POST']);
  const simpleContentTypes = new Set(['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']);
  const simpleHeaders = new Set(['accept', 'accept-language', 'content-language']);
  const isSafelistedHeader = (raw: string) => {
    const colon = raw.indexOf(':');
    const name = (colon >= 0 ? raw.slice(0, colon) : raw).trim().toLowerCase();
    const val = colon >= 0 ? raw.slice(colon + 1).trim().toLowerCase().split(';')[0].trim() : '';
    if (simpleHeaders.has(name)) return true;
    // Per Fetch spec, Content-Type is only safelisted for the three simple MIME types.
    if (name === 'content-type') return val !== '' && simpleContentTypes.has(val);
    return false;
  };
  const headerNames = reqHeaders.map((raw) => {
    const colon = raw.indexOf(':');
    return (colon >= 0 ? raw.slice(0, colon) : raw).trim();
  });
  const needsPreflight = !simpleMethods.has(method) || reqHeaders.some((h) => !isSafelistedHeader(h));

  const allowOrigin = headers.get('access-control-allow-origin') || '';
  const allowCreds = (headers.get('access-control-allow-credentials') || '').toLowerCase() === 'true';
  const allowMethods = (headers.get('access-control-allow-methods') || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const allowHeaders = (headers.get('access-control-allow-headers') || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

  const checks: [string, boolean, string][] = [];
  const originOk = allowOrigin === reqOrigin || (allowOrigin === '*' && !creds);
  checks.push(['Access-Control-Allow-Origin', originOk, allowOrigin === '*' && creds ? '携带凭据时禁止使用通配符 *，必须返回精确 Origin' : originOk ? `匹配请求来源 ${reqOrigin}` : `响应值为 "${allowOrigin || '(缺失)'}"，不匹配 ${reqOrigin}`]);
  if (creds) checks.push(['Access-Control-Allow-Credentials', allowCreds, allowCreds ? '已返回 true，允许携带 Cookie/凭据' : '请求开启 credentials，但服务端未返回 true']);
  if (needsPreflight) {
    const methodOk = allowMethods.includes(method) || (allowMethods.includes('*') && !creds) || simpleMethods.has(method);
    checks.push(['预检方法 (Allow-Methods)', methodOk, methodOk ? `允许方法 ${method}` : `未包含 ${method}（当前：${allowMethods.join(', ') || '缺失'}）`]);
    const customHeaders = headerNames.filter((_, idx) => !isSafelistedHeader(reqHeaders[idx]));
    const missing = customHeaders.filter((h) => {
      const lower = h.toLowerCase();
      if (allowHeaders.includes(lower)) return false;
      // Per Fetch spec, wildcard '*' does NOT match Authorization.
      if (lower === 'authorization') return true;
      return !(allowHeaders.includes('*') && !creds);
    });
    const authWildcardHint = missing.some((h) => h.toLowerCase() === 'authorization') && allowHeaders.includes('*')
      ? '（规范要求 Authorization 必须显式列出，不能用 * 通配）' : '';
    checks.push(['预检请求头 (Allow-Headers)', missing.length === 0, missing.length === 0 ? '全部自定义请求头已放行' : `以下请求头未放行：${missing.join(', ')}${authWildcardHint}`]);
  }
  const passed = checks.every((c) => c[1]);
  return csv([
    ['检查项', '结果', '说明'],
    ['综合结论', passed ? '放行' : '浏览器拦截', `${needsPreflight ? '触发 OPTIONS 预检请求' : '简单请求（无需预检）'} · Origin=${reqOrigin} · Method=${method}`],
    ...checks.map(([name, ok, detail]) => [name, ok ? '通过' : '失败', detail]),
  ]);
}

// ── 10. TOTP / HOTP 动态口令调试 ────────────────────────────────────────────

const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[\s=-]+/g, '');
  if (!clean) throw Error('请输入 Base32 密钥或 otpauth:// 链接');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = base32Alphabet.indexOf(ch);
    if (idx < 0) throw Error(`密钥包含非 Base32 字符：${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function hotpCode(secret: Uint8Array, counter: bigint, digits: number, algo: string): string {
  const buf = new Uint8Array(8);
  const view = new DataView(buf.buffer);
  view.setBigUint64(0, counter, false);
  const hashFn = algo === 'SHA256' ? sha256 : algo === 'SHA512' ? sha512 : sha1;
  const digest = hmac(hashFn, secret, buf);
  const offset = digest[digest.length - 1] & 0x0f;
  const bin = ((digest[offset] & 0x7f) << 24) | ((digest[offset + 1] & 0xff) << 16) | ((digest[offset + 2] & 0xff) << 8) | (digest[offset + 3] & 0xff);
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export function otpDebug(input: string, o: Opt): string {
  const raw = input.trim();
  if (!raw) throw Error('请输入 Base32 Secret 或 otpauth:// URI');
  let mode = (o.mode || 'totp').toLowerCase();
  let secretText = raw;
  let algorithm = (o.algorithm || 'SHA1').toUpperCase();
  let digits = Number.parseInt(o.digits || '6', 10) || 6;
  let period = Number.parseInt(o.period || '30', 10) || 30;
  let counter = BigInt(Number.parseInt(o.counter || '0', 10) || 0);
  let issuer = o.issuer || 'DevKit';
  let account = o.account || 'demo@example.com';

  if (raw.toLowerCase().startsWith('otpauth://')) {
    const url = new URL(raw);
    mode = url.hostname.toLowerCase() === 'hotp' ? 'hotp' : 'totp';
    const label = decodeURIComponent(url.pathname.replace(/^\//, ''));
    if (label.includes(':')) [issuer, account] = label.split(':', 2);
    else if (label) account = label;
    secretText = url.searchParams.get('secret') || '';
    if (url.searchParams.get('issuer')) issuer = url.searchParams.get('issuer')!;
    if (url.searchParams.get('algorithm')) algorithm = url.searchParams.get('algorithm')!.toUpperCase();
    if (url.searchParams.get('digits')) digits = Number.parseInt(url.searchParams.get('digits')!, 10) || 6;
    if (url.searchParams.get('period')) period = Number.parseInt(url.searchParams.get('period')!, 10) || 30;
    if (url.searchParams.get('counter')) counter = BigInt(url.searchParams.get('counter')!);
  }

  algorithm = algorithm.replace(/^SHA-(1|256|512)$/, 'SHA$1');
  if (!['SHA1', 'SHA256', 'SHA512'].includes(algorithm)) throw Error('动态口令算法仅支持 SHA-1、SHA-256 和 SHA-512。');
  if (![6, 7, 8].includes(digits)) throw Error('口令位数仅支持 6、7 或 8 位');
  if (period < 5 || period > 300) throw Error('TOTP 步长周期需在 5–300 秒之间');
  const secretBytes = decodeBase32(secretText);
  const cleanSecret = secretText.toUpperCase().replace(/[\s-]+/g, '');
  const verify = (o.verify || '').trim();

  if (mode === 'hotp') {
    const codes = [-1n, 0n, 1n, 2n].filter((d) => counter + d >= 0n).map((d) => ({
      step: (counter + d).toString(),
      code: hotpCode(secretBytes, counter + d, digits, algorithm),
      label: d === 0n ? '当前计数' : d > 0n ? `+${d}` : `${d}`,
    }));
    const hit = verify ? codes.find((c) => c.code === verify) : undefined;
    const uri = `otpauth://hotp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${cleanSecret}&issuer=${encodeURIComponent(issuer)}&algorithm=${algorithm}&digits=${digits}&counter=${counter}`;
    return csv([
      ['项目', '值', '说明'],
      ['模式 / 算法', `HOTP · HMAC-${algorithm} · ${digits} 位`, `密钥长度 ${secretBytes.length} 字节`],
      ...codes.map((c) => [`计数 ${c.step} (${c.label})`, c.code, verify && c.code === verify ? '与待校验口令一致' : '']),
      ['核对结果', verify ? (hit ? `通过（匹配计数 ${hit.step}）` : '不匹配') : '未输入待核对口令', ''],
      ['otpauth URI', uri, '可用于二维码导入身份验证器'],
    ]);
  }

  const nowSec = o.timestamp?.trim() ? Number.parseInt(o.timestamp.trim(), 10) : Math.floor(Date.now() / 1000);
  if (!Number.isFinite(nowSec) || nowSec < 0) throw Error('自定义 Unix 秒时间戳无效');
  const step = BigInt(Math.floor(nowSec / period));
  const remaining = period - (nowSec % period);
  const windows = [-1n, 0n, 1n].map((d) => ({
    offset: Number(d),
    code: hotpCode(secretBytes, step + d, digits, algorithm),
    at: new Date(Number(step + d) * period * 1000).toISOString(),
  }));
  const hit = verify ? windows.find((w) => w.code === verify) : undefined;
  const uri = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${cleanSecret}&issuer=${encodeURIComponent(issuer)}&algorithm=${algorithm}&digits=${digits}&period=${period}`;
  return csv([
    ['项目', '值', '说明'],
    ['当前动态口令', windows[1].code, `剩余有效期约 ${remaining} 秒（周期 ${period}s · HMAC-${algorithm}）`],
    ['上一窗口 (-1)', windows[0].code, `窗口起点 ${windows[0].at}`],
    ['下一窗口 (+1)', windows[2].code, `窗口起点 ${windows[2].at}`],
    ['核对结果', verify ? (hit ? `通过（偏移 ${hit.offset === 0 ? '当前窗口' : hit.offset > 0 ? '+1' : '-1'}）` : '不匹配（已检查 ±1 窗口）') : '未输入待核对口令', '密钥仅存内存，工作区默认排除'],
    ['otpauth URI', uri, '可用于二维码生成并扫码绑定'],
  ]);
}
