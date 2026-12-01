import { csv, type Opt } from './tabular';
import type { FileReport } from './file-analysis';

export async function inspectSqlite(bytes: ArrayBuffer, options: Opt): Promise<FileReport> {
  const { sqliteReport } = await import('../wasm/reports');
  return sqliteReport(bytes, options);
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
