import { csv, type Opt } from './tabular';
import type { FileReport } from './file-analysis';

// ── SQLite 3 Pure-TS B-tree Reader ──────────────────────────────────────────
// Parses SQLite 3 database files (format spec: https://www.sqlite.org/fileformat.html)
// offline without native addons or WASM.

type SqliteValue = null | number | bigint | string | Uint8Array;

function readVarint(data: Uint8Array, offset: number): [number, number] {
  let value = 0;
  let pos = offset;
  for (let i = 0; i < 8; i++) {
    if (pos >= data.length) throw Error('SQLite 变长整数超出页面边界');
    const byte = data[pos++];
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) return [value, pos];
  }
  if (pos >= data.length) throw Error('SQLite 变长整数超出页面边界');
  const last = data[pos++];
  value = value * 256 + last;
  return [value, pos];
}

function readRowId(data: Uint8Array, offset: number): [bigint, number] {
  let value = 0n;
  for (let i = 0; i < 9 && offset < data.length; i++) {
    const byte = data[offset++];
    const last = i === 8;
    value = (value << (last ? 8n : 7n)) | BigInt(last ? byte : byte & 127);
    if (last || byte < 128) return [BigInt.asIntN(64, value), offset];
  }
  throw Error('SQLite 行号超出页面边界');
}

function readSignedInt(view: DataView, offset: number, bytes: number): number | bigint {
  if (bytes === 1) return view.getInt8(offset);
  if (bytes === 2) return view.getInt16(offset, false);
  if (bytes === 3) {
    const raw = (view.getUint8(offset) << 16) | (view.getUint8(offset + 1) << 8) | view.getUint8(offset + 2);
    return raw & 0x800000 ? raw | ~0xffffff : raw;
  }
  if (bytes === 4) return view.getInt32(offset, false);
  if (bytes === 6) {
    const hi = view.getInt16(offset, false);
    const lo = view.getUint32(offset + 2, false);
    return hi * 4294967296 + lo;
  }
  if (bytes === 8) return view.getBigInt64(offset, false);
  return 0;
}

function decodeSqliteText(bytes: Uint8Array, encoding: number): string {
  const label = encoding === 2 ? 'utf-16le' : encoding === 3 ? 'utf-16be' : 'utf-8';
  return new TextDecoder(label).decode(bytes);
}

function formatSqliteValue(v: SqliteValue): string {
  if (v === null) return '';
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Uint8Array) {
    const preview = Array.from(v.subarray(0, 24), (b) => b.toString(16).padStart(2, '0')).join('');
    return `BLOB(${v.length}B: 0x${preview}${v.length > 24 ? '…' : ''})`;
  }
  return String(v);
}

function extractColumnMetaFromDdl(sql: string): { names: string[]; integerPkIndex: number; storageOrder: number[] } {
  const start = sql.indexOf('(');
  const end = sql.lastIndexOf(')');
  if (start < 0 || end <= start) return { names: [], integerPkIndex: -1, storageOrder: [] };
  const body = sql.slice(start + 1, end);
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let chunk = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      chunk += ch;
      if (ch === quote && body[i - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`' || ch === '[') {
      quote = ch === '[' ? ']' : ch;
      chunk += ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(chunk.trim());
      chunk = '';
      continue;
    }
    chunk += ch;
  }
  if (chunk.trim()) parts.push(chunk.trim());
  const cols: string[] = [];
  let integerPkIndex = -1;
  const primaryColumns: string[] = [];
  const definitions: string[] = [];
  const withoutRowid = /\bWITHOUT\s+ROWID\b/i.test(sql);
  const column = /^(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([\p{L}_][\p{L}\p{N}_$]*))/u;
  const tableConstraint = /^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY)\b/i;
  for (const part of parts) {
    const clean = part.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (!clean) continue;
    const primary = /^(?:CONSTRAINT\s+(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|\S+)\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(clean);
    if (primary) {
      for (const item of primary[1].split(',')) {
        const key = column.exec(item.trim());
        if (key) primaryColumns.push(key.slice(1).find(Boolean)!.toLowerCase());
      }
    }
    if (tableConstraint.test(clean)) continue;
    const m = column.exec(clean);
    if (m) {
      const idx = cols.length;
      const name = m[1] || m[2] || m[3] || m[4];
      const definition = clean.slice(m[0].length).trim();
      cols.push(name);
      definitions.push(definition);
      if (/\bPRIMARY\s+KEY\b/i.test(definition)) {
        primaryColumns.push(name.toLowerCase());
        if (!withoutRowid && /^INTEGER\s+PRIMARY\s+KEY\b(?!\s+DESC\b)/i.test(definition)) integerPkIndex = idx;
      }
    }
  }
  const preferred = primaryColumns.map(name => cols.findIndex(col => col.toLowerCase() === name)).filter(index => index >= 0);
  if (!withoutRowid && integerPkIndex < 0 && preferred.length === 1 &&
      /^INTEGER(?:\s|$)/i.test(definitions[preferred[0]]) &&
      !/\bPRIMARY\s+KEY\s+DESC\b/i.test(definitions[preferred[0]])) integerPkIndex = preferred[0];
  const order = cols.map((_, i) => i);
  const storageOrder = withoutRowid ? [...new Set(preferred), ...order.filter(i => !preferred.includes(i))] : order;
  return { names: cols, integerPkIndex, storageOrder };
}

function extractColumnsFromDdl(sql: string): string[] {
  return extractColumnMetaFromDdl(sql).names;
}

export function inspectSqlite(bytes: ArrayBuffer, o: Opt): FileReport {
  const raw = new Uint8Array(bytes);
  if (raw.length < 100) throw Error('文件过小，不是有效的 SQLite 3 数据库');
  const magic = new TextDecoder('ascii').decode(raw.subarray(0, 16));
  if (magic !== 'SQLite format 3\0') throw Error('文件头不是 SQLite format 3');
  const view = new DataView(bytes);
  const rawPageSize = view.getUint16(16, false);
  const pageSize = rawPageSize === 1 ? 65536 : rawPageSize;
  if (pageSize < 512 || (pageSize & (pageSize - 1)) !== 0) throw Error(`SQLite 页面大小无效：${pageSize}`);
  const reserved = raw[20];
  const usableSize = pageSize - reserved;
  const pageCount = view.getUint32(28, false) || Math.floor(raw.length / pageSize);
  const freelistCount = view.getUint32(36, false);
  const schemaCookie = view.getUint32(40, false);
  const encoding = view.getUint32(56, false) || 1;
  const userVersion = view.getUint32(60, false);
  const appId = view.getUint32(68, false);
  const sqliteVersion = view.getUint32(96, false);
  const verStr = `${Math.floor(sqliteVersion / 1_000_000)}.${Math.floor((sqliteVersion % 1_000_000) / 1000)}.${sqliteVersion % 1000}`;
  const encodingName = encoding === 2 ? 'UTF-16LE' : encoding === 3 ? 'UTF-16BE' : 'UTF-8';

  function readPayload(pageStart: number, pos: number, totalSize: number, isIndex = false): Uint8Array {
    const maxLocal = isIndex ? Math.floor(((usableSize - 12) * 64) / 255) - 23 : usableSize - 35;
    if (!Number.isSafeInteger(totalSize) || totalSize < 0 || totalSize > raw.length ||
        pos < pageStart || pos > pageStart + usableSize) {
      throw Error('SQLite 记录长度超出文件范围');
    }
    if (totalSize <= maxLocal) {
      if (pos + totalSize > pageStart + usableSize) throw Error('SQLite 记录超出页面范围');
      return raw.subarray(pos, pos + totalSize);
    }
    const minLocal = Math.floor(((usableSize - 12) * 32) / 255) - 23;
    const k = minLocal + ((totalSize - minLocal) % (usableSize - 4));
    const localSize = k <= maxLocal ? k : minLocal;
    if (pos + localSize + 4 > pageStart + usableSize) throw Error('SQLite 溢出指针超出页面范围');
    const out = new Uint8Array(totalSize);
    out.set(raw.subarray(pos, pos + localSize), 0);
    let copied = localSize;
    let nextPage = view.getUint32(pos + localSize, false);
    let guard = 0;
    while (copied < totalSize && nextPage > 0 && nextPage <= pageCount && guard++ < 4096) {
      const ovStart = (nextPage - 1) * pageSize;
      if (ovStart + usableSize > raw.length) break;
      nextPage = view.getUint32(ovStart, false);
      const take = Math.min(usableSize - 4, totalSize - copied);
      out.set(raw.subarray(ovStart + 4, ovStart + 4 + take), copied);
      copied += take;
    }
    if (copied !== totalSize) throw Error('SQLite 记录的溢出页面不完整');
    return out;
  }

  function decodeRecord(payload: Uint8Array): SqliteValue[] {
    const [headerSize, headerPosStart] = readVarint(payload, 0);
    let pos = headerPosStart;
    const types: number[] = [];
    while (pos < headerSize && pos < payload.length) {
      const [serial, next] = readVarint(payload, pos);
      types.push(serial);
      pos = next;
    }
    let dataPos = headerSize;
    const pv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const values: SqliteValue[] = [];
    for (const serial of types) {
      if (serial === 0) values.push(null);
      else if (serial === 1) { values.push(readSignedInt(pv, dataPos, 1)); dataPos += 1; }
      else if (serial === 2) { values.push(readSignedInt(pv, dataPos, 2)); dataPos += 2; }
      else if (serial === 3) { values.push(readSignedInt(pv, dataPos, 3)); dataPos += 3; }
      else if (serial === 4) { values.push(readSignedInt(pv, dataPos, 4)); dataPos += 4; }
      else if (serial === 5) { values.push(readSignedInt(pv, dataPos, 6)); dataPos += 6; }
      else if (serial === 6) { values.push(readSignedInt(pv, dataPos, 8)); dataPos += 8; }
      else if (serial === 7) { values.push(pv.getFloat64(dataPos, false)); dataPos += 8; }
      else if (serial === 8) values.push(0);
      else if (serial === 9) values.push(1);
      else if (serial >= 12 && serial % 2 === 0) {
        const len = (serial - 12) / 2;
        values.push(payload.slice(dataPos, dataPos + len));
        dataPos += len;
      } else if (serial >= 13 && serial % 2 === 1) {
        const len = (serial - 13) / 2;
        values.push(decodeSqliteText(payload.subarray(dataPos, dataPos + len), encoding));
        dataPos += len;
      } else {
        values.push(null);
      }
    }
    return values;
  }

  function scanTable(rootPage: number, maxRows = 50000): { rowid: number | bigint; values: SqliteValue[] }[] {
    const records: { rowid: number | bigint; values: SqliteValue[] }[] = [];
    const visited = new Set<number>();
    function walk(pageNum: number) {
      if (records.length >= maxRows || pageNum < 1 || pageNum > pageCount || visited.has(pageNum)) return;
      visited.add(pageNum);
      const pageStart = (pageNum - 1) * pageSize;
      const hdrOffset = pageNum === 1 ? 100 : 0;
      if (pageStart + hdrOffset + 8 > raw.length) return;
      const pageType = raw[pageStart + hdrOffset];
      const cellCount = view.getUint16(pageStart + hdrOffset + 3, false);
      if (pageType === 0x05) {
        // Interior table b-tree
        const rightMost = view.getUint32(pageStart + hdrOffset + 8, false);
        const ptrBase = pageStart + hdrOffset + 12;
        for (let i = 0; i < cellCount; i++) {
          if (records.length >= maxRows) return;
          const cellOffset = view.getUint16(ptrBase + i * 2, false);
          const childPage = view.getUint32(pageStart + cellOffset, false);
          walk(childPage);
        }
        walk(rightMost);
      } else if (pageType === 0x02) {
        // Interior index b-tree (used by WITHOUT ROWID tables)
        const rightMost = view.getUint32(pageStart + hdrOffset + 8, false);
        const ptrBase = pageStart + hdrOffset + 12;
        for (let i = 0; i < cellCount; i++) {
          if (records.length >= maxRows) return;
          const cellOffset = view.getUint16(ptrBase + i * 2, false);
          const childPage = view.getUint32(pageStart + cellOffset, false);
          walk(childPage);
          if (records.length >= maxRows) return;
          const [payloadSize, p1] = readVarint(raw, pageStart + cellOffset + 4);
          const payload = readPayload(pageStart, p1, payloadSize, true);
          records.push({ rowid: records.length + 1, values: decodeRecord(payload) });
        }
        walk(rightMost);
      } else if (pageType === 0x0a) {
        // Leaf index b-tree (used by WITHOUT ROWID tables)
        const ptrBase = pageStart + hdrOffset + 8;
        for (let i = 0; i < cellCount; i++) {
          if (records.length >= maxRows) return;
          const cellOffset = view.getUint16(ptrBase + i * 2, false);
          const [payloadSize, p1] = readVarint(raw, pageStart + cellOffset);
          const payload = readPayload(pageStart, p1, payloadSize, true);
          records.push({ rowid: records.length + 1, values: decodeRecord(payload) });
        }
      } else if (pageType === 0x0d) {
        // Leaf table b-tree
        const ptrBase = pageStart + hdrOffset + 8;
        for (let i = 0; i < cellCount; i++) {
          if (records.length >= maxRows) return;
          const cellOffset = view.getUint16(ptrBase + i * 2, false);
          let pos = pageStart + cellOffset;
          const [payloadSize, p1] = readVarint(raw, pos);
          const [rowid, p2] = readRowId(raw, p1);
          const payload = readPayload(pageStart, p2, payloadSize);
          records.push({ rowid, values: decodeRecord(payload) });
        }
      }
    }
    walk(rootPage);
    return records;
  }

  const masterRows = scanTable(1, 5000);
  const objects = masterRows.map((r) => ({
    type: String(r.values[0] ?? ''),
    name: String(r.values[1] ?? ''),
    tblName: String(r.values[2] ?? ''),
    rootpage: Number(r.values[3] ?? 0),
    sql: String(r.values[4] ?? ''),
  }));
  const tables = objects.filter((item) => item.type === 'table' && item.rootpage > 0);
  const schemaRows: unknown[][] = [
    ['类型', '名称', '所属表', '根页', '列数', 'DDL 定义'],
    ...objects.map((item) => [
      item.type,
      item.name,
      item.tblName,
      item.rootpage,
      item.type === 'table' ? extractColumnsFromDdl(item.sql).length : '',
      item.sql.replace(/\s+/g, ' ').trim(),
    ]),
  ];

  const chosenName = o.sheet && tables.some((t) => t.name === o.sheet) ? o.sheet : tables[0]?.name ?? '';
  const chosenTable = tables.find((t) => t.name === chosenName);
  const offset = Math.max(0, Number.parseInt(o.offset || '0', 10) || 0);
  const limit = Math.min(5000, Math.max(1, Number.parseInt(o.limit || '500', 10) || 500));
  const filter = (o.query || '').trim().toLowerCase();

  let tableDataCsv = '';
  let tableCountInfo = '';
  if (chosenTable) {
    const { names: cols, integerPkIndex, storageOrder } = extractColumnMetaFromDdl(chosenTable.sql);
    const allRows = scanTable(chosenTable.rootpage, 50001);
    const limited = allRows.length > 50000;
    if (limited) allRows.pop();
    const logical = new Map(storageOrder.map((column, position) => [column, position]));
    const colCount = Math.max(cols.length, allRows[0]?.values.length ?? 0);
    const headers = Array.from({ length: colCount }, (_, i) => cols[i] || `col_${i + 1}`);
    const formatted = allRows.map((r) => {
      const cells = Array.from({ length: colCount }, (_, i) => {
        const val = r.values[logical.get(i) ?? i];
        if (val === null && i === integerPkIndex) return String(r.rowid);
        return formatSqliteValue(val ?? null);
      });
      return cells;
    });
    const matched = filter ? formatted.filter((cells) => cells.some((c) => c.toLowerCase().includes(filter))) : formatted;
    const sliced = matched.slice(offset, offset + limit);
    tableDataCsv = csv([headers, ...sliced]);
    tableCountInfo = `当前表 ${chosenTable.name}：${limited ? '仅扫描前 ' : '共 '}${allRows.length} 行${filter ? `（筛选命中 ${matched.length} 行）` : ''}，${sliced.length ? `导出第 ${offset + 1}–${offset + sliced.length} 行` : '当前范围无数据'}`;
  }

  return {
    summary: [
      `SQLite ${verStr} · ${encodingName} · 页大小 ${pageSize} B · 共 ${pageCount} 页（空闲页 ${freelistCount}）`,
      `表 ${tables.length} 张 · 索引 ${objects.filter((x) => x.type === 'index').length} 个 · 视图 ${objects.filter((x) => x.type === 'view').length} 个 · 触发器 ${objects.filter((x) => x.type === 'trigger').length} 个 · user_version=${userVersion} · app_id=${appId} · schema=${schemaCookie}`,
      tableCountInfo,
    ].filter(Boolean).join('\n'),
    choices: tables.map((t) => t.name),
    rows: csv(schemaRows),
    data: tableDataCsv || undefined,
    ext: 'csv',
  };
}

// ── Font File Inspector (TTF / OTF / WOFF / WOFF2) ──────────────────────────

function tag4(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

async function inflateZlib(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw Error('当前运行环境不支持 WOFF zlib 解压');
  }
  const stream = new Blob([new Uint8Array(compressed)]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const nameIdLabels: Record<number, string> = {
  0: '版权声明',
  1: '字体家族 (Family)',
  2: '字重/样式 (Subfamily)',
  3: '唯一标识',
  4: '完整名称 (Full Name)',
  5: '版本号',
  6: 'PostScript 名称',
  7: '商标',
  8: '厂商',
  9: '设计师',
  10: '描述',
  11: '厂商链接',
  12: '设计师链接',
  13: '许可证',
  14: '许可证链接',
  16: '首选家族名',
  17: '首选样式名',
};

const weightLabels: Record<number, string> = {
  100: 'Thin (100)', 200: 'ExtraLight (200)', 300: 'Light (300)', 400: 'Regular (400)',
  500: 'Medium (500)', 600: 'SemiBold (600)', 700: 'Bold (700)', 800: 'ExtraBold (800)', 900: 'Black (900)',
};

function parseNameTable(table: Uint8Array): Map<number, string> {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2, false);
  const stringOffset = view.getUint16(4, false);
  const map = new Map<number, string>();
  const score = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const rec = 6 + i * 12;
    if (rec + 12 > table.length) break;
    const platformId = view.getUint16(rec, false);
    const encodingId = view.getUint16(rec + 2, false);
    const langId = view.getUint16(rec + 4, false);
    const nameId = view.getUint16(rec + 6, false);
    const length = view.getUint16(rec + 8, false);
    const offset = stringOffset + view.getUint16(rec + 10, false);
    if (offset + length > table.length) continue;
    const slice = table.subarray(offset, offset + length);
    let text = '';
    let priority = 1;
    if (platformId === 3 || platformId === 0) {
      text = new TextDecoder('utf-16be').decode(slice);
      priority = langId === 0x0804 ? 5 : langId === 0x0409 ? 4 : encodingId === 1 || encodingId === 10 ? 3 : 2;
    } else if (platformId === 1 && encodingId === 0) {
      text = new TextDecoder('latin1').decode(slice);
      priority = langId === 0 ? 2 : 1;
    } else continue;
    text = text.replace(/\0/g, '').trim();
    if (text && priority > (score.get(nameId) ?? 0)) {
      map.set(nameId, text);
      score.set(nameId, priority);
    }
  }
  return map;
}

function parseCmapCoverage(table: Uint8Array) {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const numTables = view.getUint16(2, false);
  let bestOffset = -1;
  let bestFormat = 0;
  for (let i = 0; i < numTables; i++) {
    const rec = 4 + i * 8;
    if (rec + 8 > table.length) break;
    const off = view.getUint32(rec + 4, false);
    if (off + 2 > table.length) continue;
    const fmt = view.getUint16(off, false);
    if (fmt === 12) { bestOffset = off; bestFormat = 12; break; }
    if (fmt === 4 && bestFormat !== 12) { bestOffset = off; bestFormat = 4; }
  }
  const ranges: [number, number][] = [];
  if (bestFormat === 12 && bestOffset >= 0 && bestOffset + 16 <= table.length) {
    const numGroups = view.getUint32(bestOffset + 12, false);
    for (let i = 0; i < numGroups; i++) {
      const off = bestOffset + 16 + i * 12;
      if (off + 12 > table.length) break;
      ranges.push([view.getUint32(off, false), view.getUint32(off + 4, false)]);
    }
  } else if (bestFormat === 4 && bestOffset >= 0 && bestOffset + 14 <= table.length) {
    const segCount = view.getUint16(bestOffset + 6, false) / 2;
    const endBase = bestOffset + 14;
    const startBase = endBase + segCount * 2 + 2;
    for (let i = 0; i < segCount; i++) {
      if (startBase + i * 2 + 2 > table.length) break;
      const start = view.getUint16(startBase + i * 2, false);
      const end = view.getUint16(endBase + i * 2, false);
      if (start === 0xffff && end === 0xffff) break;
      ranges.push([start, end]);
    }
  }
  const countIn = (lo: number, hi: number) => {
    let total = 0;
    for (const [a, b] of ranges) {
      const s = Math.max(a, lo);
      const e = Math.min(b, hi);
      if (e >= s) total += e - s + 1;
    }
    return total;
  };
  const totalCodepoints = ranges.reduce((sum, [a, b]) => sum + Math.max(0, b - a + 1), 0);
  return {
    totalCodepoints,
    blocks: [
      ['基础拉丁文 (ASCII)', countIn(0x0020, 0x007e), 95],
      ['拉丁扩展 (Latin-1/Ext)', countIn(0x00a0, 0x024f), 384],
      ['常用汉字 (CJK 基本区)', countIn(0x4e00, 0x9fff), 20992],
      ['汉字扩展 A (CJK Ext-A)', countIn(0x3400, 0x4dbf), 6592],
      ['中文标点与符号', countIn(0x3000, 0x303f), 64],
      ['平假名 / 片假名', countIn(0x3040, 0x30ff), 192],
      ['希腊与西里尔字母', countIn(0x0370, 0x04ff), 400],
      ['数学与制表符号', countIn(0x2200, 0x25ff), 1024],
      ['Emoji 符号', countIn(0x1f300, 0x1faff), 2048],
    ] as [string, number, number][],
  };
}

function parseFeatureTags(table: Uint8Array): string[] {
  if (table.length < 10) return [];
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const featureListOffset = view.getUint16(6, false);
  if (featureListOffset + 2 > table.length) return [];
  const count = view.getUint16(featureListOffset, false);
  const tags = new Set<string>();
  for (let i = 0; i < count; i++) {
    const rec = featureListOffset + 2 + i * 6;
    if (rec + 6 > table.length) break;
    tags.add(tag4(table, rec));
  }
  return [...tags].sort();
}

export async function inspectFont(bytes: ArrayBuffer, filename: string): Promise<FileReport> {
  const raw = new Uint8Array(bytes);
  if (raw.length < 12) throw Error('文件过小，不是有效的字体文件');
  const view = new DataView(bytes);
  const sig = tag4(raw, 0);
  const sigNum = view.getUint32(0, false);

  if (sig === 'wOF2') {
    const flavorNum = view.getUint32(4, false);
    const flavor = flavorNum === 0x00010000 ? 'TrueType (WOFF2)' : tag4(raw, 4) === 'OTTO' ? 'OpenType CFF (WOFF2)' : `0x${flavorNum.toString(16)}`;
    const length = view.getUint32(8, false);
    const numTables = view.getUint16(12, false);
    const totalSfntSize = view.getUint32(16, false);
    const totalCompressedSize = view.getUint32(20, false);
    const major = view.getUint16(24, false);
    const minor = view.getUint16(26, false);
    const metaLength = view.getUint32(32, false);
    return {
      summary: `${filename} · ${flavor} · 版本 ${major}.${minor} · ${numTables} 张表 · 压缩 ${(raw.length / 1024).toFixed(1)} KiB → 展开 ${(totalSfntSize / 1024).toFixed(1)} KiB（压缩率 ${((1 - raw.length / Math.max(1, totalSfntSize)) * 100).toFixed(1)}%）`,
      rows: csv([
        ['分类', '字段', '值'],
        ['容器', '格式', flavor],
        ['容器', '文件大小', `${length.toLocaleString()} B`],
        ['容器', '展开 SFNT 大小', `${totalSfntSize.toLocaleString()} B`],
        ['容器', '压缩表流大小', `${totalCompressedSize.toLocaleString()} B`],
        ['容器', '表数量', numTables],
        ['容器', 'WOFF2 版本', `${major}.${minor}`],
        ['容器', '扩展元数据', metaLength > 0 ? `${metaLength} B` : '无'],
        ['说明', '字形与表详情', 'WOFF2 使用 Brotli 压缩，可直接使用右侧实时预览核对渲染效果；如需完整 cmap 字符覆盖统计，请同时检视对应 TTF/OTF/WOFF 母版。'],
      ]),
    };
  }

  const tables = new Map<string, Uint8Array>();
  let formatLabel = '';

  if (sig === 'wOFF') {
    const flavorNum = view.getUint32(4, false);
    formatLabel = flavorNum === 0x00010000 ? 'TrueType (WOFF)' : tag4(raw, 4) === 'OTTO' ? 'OpenType CFF (WOFF)' : 'WOFF';
    const numTables = view.getUint16(12, false);
    for (let i = 0; i < numTables; i++) {
      const rec = 44 + i * 20;
      if (rec + 20 > raw.length) break;
      const t = tag4(raw, rec);
      const offset = view.getUint32(rec + 4, false);
      const compLen = view.getUint32(rec + 8, false);
      const origLen = view.getUint32(rec + 12, false);
      if (offset + compLen > raw.length) continue;
      const slice = raw.subarray(offset, offset + compLen);
      if (['head', 'hhea', 'maxp', 'OS/2', 'name', 'post', 'cmap', 'GSUB', 'GPOS'].includes(t)) {
        tables.set(t, compLen < origLen ? await inflateZlib(slice) : slice);
      } else {
        tables.set(t, new Uint8Array(0));
      }
    }
  } else {
    let sfntOffset = 0;
    if (sig === 'ttcf') {
      const numFonts = view.getUint32(8, false);
      if (numFonts < 1) throw Error('TTC 字体集不包含任何字体');
      sfntOffset = view.getUint32(12, false);
      formatLabel = `TrueType Collection (含 ${numFonts} 款，当前第 1 款)`;
    } else if (sigNum === 0x00010000 || sig === 'true') {
      formatLabel = 'TrueType (TTF)';
    } else if (sig === 'OTTO') {
      formatLabel = 'OpenType CFF (OTF)';
    } else {
      throw Error(`无法识别的字体格式头：${sig}`);
    }
    const numTables = view.getUint16(sfntOffset + 4, false);
    for (let i = 0; i < numTables; i++) {
      const rec = sfntOffset + 12 + i * 16;
      if (rec + 16 > raw.length) break;
      const t = tag4(raw, rec);
      const offset = view.getUint32(rec + 8, false);
      const length = view.getUint32(rec + 12, false);
      if (offset + length <= raw.length) tables.set(t, raw.subarray(offset, offset + length));
    }
  }

  const rows: unknown[][] = [['分类', '字段', '值']];
  const names = tables.has('name') ? parseNameTable(tables.get('name')!) : new Map<number, string>();
  const family = names.get(16) || names.get(1) || filename;
  const subfamily = names.get(17) || names.get(2) || '';

  const head = tables.get('head');
  const unitsPerEm = head && head.length >= 20 ? new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(18, false) : 0;
  const maxp = tables.get('maxp');
  const numGlyphs = maxp && maxp.length >= 6 ? new DataView(maxp.buffer, maxp.byteOffset, maxp.byteLength).getUint16(4, false) : 0;
  const hhea = tables.get('hhea');
  const hheaView = hhea && hhea.length >= 10 ? new DataView(hhea.buffer, hhea.byteOffset, hhea.byteLength) : null;
  const os2 = tables.get('OS/2');
  const os2View = os2 && os2.length >= 8 ? new DataView(os2.buffer, os2.byteOffset, os2.byteLength) : null;
  const weightClass = os2View ? os2View.getUint16(4, false) : 0;
  const widthClass = os2View ? os2View.getUint16(6, false) : 0;
  const post = tables.get('post');
  const postView = post && post.length >= 16 ? new DataView(post.buffer, post.byteOffset, post.byteLength) : null;
  const isFixedPitch = postView ? postView.getUint32(12, false) !== 0 : false;
  const italicAngle = postView ? postView.getInt32(4, false) / 65536 : 0;

  rows.push(['概览', '格式', formatLabel]);
  rows.push(['概览', '文件大小', `${raw.length.toLocaleString()} B (${(raw.length / 1024).toFixed(1)} KiB)`]);
  rows.push(['概览', '字形总数 (numGlyphs)', numGlyphs]);
  rows.push(['概览', 'UPM (unitsPerEm)', unitsPerEm]);
  rows.push(['概览', '字重 (OS/2 Weight)', weightLabels[weightClass] || (weightClass ? String(weightClass) : '未知')]);
  rows.push(['概览', '字宽等级 (Width)', widthClass || '未知']);
  rows.push(['概览', '等宽字体', isFixedPitch ? '是 (Monospace)' : '否']);
  rows.push(['概览', '倾斜角', `${italicAngle.toFixed(1)}°`]);
  if (hheaView) {
    rows.push(['度量', 'Ascender / Descender / LineGap', `${hheaView.getInt16(4, false)} / ${hheaView.getInt16(6, false)} / ${hheaView.getInt16(8, false)}`]);
  }
  rows.push(['结构', `包含表 (${tables.size})`, [...tables.keys()].sort().join(', ')]);

  for (const [id, label] of Object.entries(nameIdLabels)) {
    const val = names.get(Number(id));
    if (val) rows.push(['元数据', label, val]);
  }

  const features = [
    ...(tables.has('GSUB') ? parseFeatureTags(tables.get('GSUB')!) : []),
    ...(tables.has('GPOS') ? parseFeatureTags(tables.get('GPOS')!) : []),
  ];
  const uniqueFeatures = [...new Set(features)].sort();
  rows.push(['OpenType', `特性标签 (${uniqueFeatures.length})`, uniqueFeatures.join(', ') || '无']);

  let codepoints = 0;
  if (tables.has('cmap')) {
    const cov = parseCmapCoverage(tables.get('cmap')!);
    codepoints = cov.totalCodepoints;
    rows.push(['字符覆盖', '映射 Unicode 码点总数', codepoints]);
    for (const [label, hit, total] of cov.blocks) {
      rows.push(['字符覆盖', label, `${hit.toLocaleString()} / ${total.toLocaleString()} (${((hit / total) * 100).toFixed(1)}%)`]);
    }
  }

  return {
    summary: `${family}${subfamily ? ' · ' + subfamily : ''} · ${formatLabel} · ${numGlyphs.toLocaleString()} 字形 · ${codepoints.toLocaleString()} Unicode 码点 · ${(raw.length / 1024).toFixed(1)} KiB`,
    rows: csv(rows),
  };
}
