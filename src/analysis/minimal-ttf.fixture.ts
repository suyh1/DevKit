export function buildMinimalTtf(): ArrayBuffer {
  // Minimal valid SFNT TTF containing head, hhea, maxp, OS/2, name, post, cmap (format 4)
  const makeHead = () => {
    const b = new Uint8Array(54);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x00010000);
    v.setUint16(18, 1000); // unitsPerEm
    return b;
  };
  const makeHhea = () => {
    const b = new Uint8Array(36);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x00010000);
    v.setInt16(4, 800);
    v.setInt16(6, -200);
    v.setInt16(8, 0);
    return b;
  };
  const makeMaxp = () => {
    const b = new Uint8Array(6);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x00005000);
    v.setUint16(4, 128); // numGlyphs
    return b;
  };
  const makeOs2 = () => {
    const b = new Uint8Array(78);
    const v = new DataView(b.buffer);
    v.setUint16(4, 500); // Medium
    v.setUint16(6, 5); // Normal width
    return b;
  };
  const makePost = () => {
    const b = new Uint8Array(32);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x00030000);
    v.setUint32(12, 1); // monospace
    return b;
  };
  const makeName = () => {
    const text = 'DevKitSans';
    const utf16 = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) utf16[i * 2 + 1] = text.charCodeAt(i);
    const b = new Uint8Array(6 + 12 + utf16.length);
    const v = new DataView(b.buffer);
    v.setUint16(2, 1); // count
    v.setUint16(4, 18); // stringOffset
    v.setUint16(6, 3); // platform Windows
    v.setUint16(8, 1); // Unicode BMP
    v.setUint16(10, 0x0409);
    v.setUint16(12, 1); // family name
    v.setUint16(14, utf16.length);
    v.setUint16(16, 0);
    b.set(utf16, 18);
    return b;
  };
  const makeCmap = () => {
    // cmap header (4) + 1 subtable record (8) + format 4 subtable covering 0x0041..0x005A and 0x4E00..0x4E09
    const b = new Uint8Array(12 + 14 + 6 + 2 + 6);
    const v = new DataView(b.buffer);
    v.setUint16(2, 1); // numTables
    v.setUint32(8, 12); // subtable offset
    v.setUint16(12, 4); // format 4
    v.setUint16(18, 6); // segCountX2 = 3 segments
    // endCodes: 0x005A, 0x4E09, 0xFFFF
    v.setUint16(26, 0x005a);
    v.setUint16(28, 0x4e09);
    v.setUint16(30, 0xffff);
    // startCodes: 0x0041, 0x4E00, 0xFFFF
    v.setUint16(34, 0x0041);
    v.setUint16(36, 0x4e00);
    v.setUint16(38, 0xffff);
    return b;
  };

  const tables: [string, Uint8Array][] = [
    ['OS/2', makeOs2()],
    ['cmap', makeCmap()],
    ['head', makeHead()],
    ['hhea', makeHhea()],
    ['maxp', makeMaxp()],
    ['name', makeName()],
    ['post', makePost()],
  ];
  const headerSize = 12 + tables.length * 16;
  let total = headerSize;
  const offsets: number[] = [];
  for (const [, data] of tables) {
    offsets.push(total);
    total += (data.length + 3) & ~3;
  }
  const buf = new ArrayBuffer(total);
  const out = new Uint8Array(buf);
  const view = new DataView(buf);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tables.length);
  tables.forEach(([tag, data], i) => {
    const rec = 12 + i * 16;
    for (let j = 0; j < 4; j++) out[rec + j] = tag.charCodeAt(j);
    view.setUint32(rec + 8, offsets[i]);
    view.setUint32(rec + 12, data.length);
    out.set(data, offsets[i]);
  });
  return buf;
}
