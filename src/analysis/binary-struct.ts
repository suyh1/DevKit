import { csv, type Opt } from './tabular';
import type { FileReport } from './file-analysis';

// ── Binary Struct Inspector (ELF / PE / Mach-O / PNG / IPv4-TCP / Modbus / RESP / Custom) ──

export type FieldRow = { offset: string; length: number; name: string; hex: string; value: string; note: string };

const toHex = (bytes: Uint8Array, sep = ' ') =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(sep);

const toAscii = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.')).join('');

export function parseHexInput(text: string): Uint8Array {
  const cleaned = text
    .replace(/\/\/[^\n]*/g, '')
    .replace(/#[^\n]*/g, '')
    .replace(/0x/gi, '')
    .replace(/[^0-9a-fA-F]/g, '');
  if (!cleaned || cleaned.length % 2 !== 0) {
    throw Error('十六进制输入无效：请提供偶数位 HEX 字节（可带空格、换行或 0x 前缀）');
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// Standard IEEE 802.3 CRC32 (used by PNG chunks)
const crc32Table = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crc32Table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// CRC-16/MODBUS (poly 0xA001, init 0xFFFF, LSB first)
export function crc16Modbus(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b++) {
      crc = (crc & 1) ? ((crc >>> 1) ^ 0xa001) : (crc >>> 1);
    }
  }
  return crc & 0xffff;
}

function addField(rows: FieldRow[], raw: Uint8Array, offset: number, length: number, name: string, value: string, note = '') {
  const end = Math.min(raw.length, offset + length);
  const slice = raw.subarray(offset, end);
  rows.push({
    offset: `0x${offset.toString(16).padStart(4, '0').toUpperCase()} (${offset})`,
    length: slice.length,
    name,
    hex: toHex(slice.subarray(0, 16)) + (slice.length > 16 ? ' …' : ''),
    value,
    note,
  });
}

function parseElf(raw: Uint8Array, view: DataView): { format: string; fields: FieldRow[] } {
  const fields: FieldRow[] = [];
  if (raw.length < 52) throw Error('ELF 头部不足 52 字节');
  const cls = raw[4];
  const is64 = cls === 2;
  const le = raw[5] !== 2;
  const typeMap: Record<number, string> = { 1: 'ET_REL (可重定位)', 2: 'ET_EXEC (可执行)', 3: 'ET_DYN (共享库/PIE)', 4: 'ET_CORE (核心转储)' };
  const machMap: Record<number, string> = { 0x03: 'x86', 0x28: 'ARM', 0x3e: 'x86-64 (amd64)', 0xb7: 'AArch64 (ARM64)', 0xf3: 'RISC-V' };
  addField(fields, raw, 0, 4, 'e_ident.magic', '\\x7FELF', 'ELF 魔数');
  addField(fields, raw, 4, 1, 'e_ident.class', is64 ? '64-bit (ELF64)' : '32-bit (ELF32)');
  addField(fields, raw, 5, 1, 'e_ident.data', le ? '小端 (Little Endian)' : '大端 (Big Endian)');
  addField(fields, raw, 6, 1, 'e_ident.version', String(raw[6]));
  addField(fields, raw, 7, 1, 'e_ident.osabi', String(raw[7]), raw[7] === 0 ? 'System V' : raw[7] === 3 ? 'Linux' : '其他 ABI');
  const eType = view.getUint16(16, le);
  const eMachine = view.getUint16(18, le);
  addField(fields, raw, 16, 2, 'e_type', `${eType} · ${typeMap[eType] || '未知'}`);
  addField(fields, raw, 18, 2, 'e_machine', `0x${eMachine.toString(16)} · ${machMap[eMachine] || '未知架构'}`);
  addField(fields, raw, 20, 4, 'e_version', String(view.getUint32(20, le)));
  if (is64 && raw.length >= 64) {
    addField(fields, raw, 24, 8, 'e_entry', `0x${view.getBigUint64(24, le).toString(16)}`, '程序入口地址');
    addField(fields, raw, 32, 8, 'e_phoff', String(view.getBigUint64(32, le)), 'Program Header 偏移');
    addField(fields, raw, 40, 8, 'e_shoff', String(view.getBigUint64(40, le)), 'Section Header 偏移');
    addField(fields, raw, 52, 2, 'e_ehsize', `${view.getUint16(52, le)} B`);
    addField(fields, raw, 54, 2, 'e_phentsize / e_phnum', `${view.getUint16(54, le)} B × ${view.getUint16(56, le)}`);
    addField(fields, raw, 58, 2, 'e_shentsize / e_shnum', `${view.getUint16(58, le)} B × ${view.getUint16(60, le)}`);
  } else {
    addField(fields, raw, 24, 4, 'e_entry', `0x${view.getUint32(24, le).toString(16)}`, '程序入口地址');
    addField(fields, raw, 28, 4, 'e_phoff', String(view.getUint32(28, le)));
    addField(fields, raw, 32, 4, 'e_shoff', String(view.getUint32(32, le)));
  }
  return { format: `ELF${is64 ? '64' : '32'} (${machMap[eMachine] || 'unknown'})`, fields };
}

function parsePe(raw: Uint8Array, view: DataView): { format: string; fields: FieldRow[] } {
  const fields: FieldRow[] = [];
  if (raw.length < 64) throw Error('PE/DOS 头部不足 64 字节');
  const peOff = view.getUint32(60, true);
  addField(fields, raw, 0, 2, 'DOS.e_magic', 'MZ', 'DOS 可执行头');
  addField(fields, raw, 60, 4, 'DOS.e_lfanew', `0x${peOff.toString(16)} (${peOff})`, 'PE 签名偏移');
  if (peOff + 24 > raw.length) return { format: 'DOS MZ (无完整 PE 头)', fields };
  const sig = toAscii(raw.subarray(peOff, peOff + 4));
  addField(fields, raw, peOff, 4, 'PE.Signature', sig, sig === 'PE..' ? '有效 PE\\0\\0 签名' : '非标准 PE 签名');
  const machine = view.getUint16(peOff + 4, true);
  const machMap: Record<number, string> = { 0x014c: 'x86 (i386)', 0x8664: 'x64 (AMD64)', 0xaa64: 'ARM64' };
  const sections = view.getUint16(peOff + 6, true);
  const ts = view.getUint32(peOff + 8, true);
  const optSize = view.getUint16(peOff + 20, true);
  const chars = view.getUint16(peOff + 22, true);
  addField(fields, raw, peOff + 4, 2, 'COFF.Machine', `0x${machine.toString(16)} · ${machMap[machine] || '未知'}`);
  addField(fields, raw, peOff + 6, 2, 'COFF.NumberOfSections', String(sections));
  addField(fields, raw, peOff + 8, 4, 'COFF.TimeDateStamp', ts ? new Date(ts * 1000).toISOString() : '0', '编译时间戳');
  addField(fields, raw, peOff + 20, 2, 'COFF.SizeOfOptionalHeader', `${optSize} B`);
  addField(fields, raw, peOff + 22, 2, 'COFF.Characteristics', `0x${chars.toString(16)}`, chars & 0x2000 ? 'DLL 动态库' : 'EXE 可执行文件');
  if (optSize >= 2 && peOff + 26 <= raw.length) {
    const optMagic = view.getUint16(peOff + 24, true);
    addField(fields, raw, peOff + 24, 2, 'Optional.Magic', `0x${optMagic.toString(16)}`, optMagic === 0x20b ? 'PE32+ (64-bit)' : optMagic === 0x10b ? 'PE32 (32-bit)' : '其他');
  }
  return { format: `PE (${machMap[machine] || 'unknown'})`, fields };
}

function parseMachO(raw: Uint8Array, view: DataView): { format: string; fields: FieldRow[] } {
  const fields: FieldRow[] = [];
  if (raw.length < 28) throw Error('Mach-O 头部不足 28 字节');
  const magicBe = view.getUint32(0, false);
  const cpuMap: Record<number, string> = { 0x01000007: 'x86_64', 0x0100000c: 'ARM64 (Apple Silicon)', 0x00000007: 'x86', 0x0000000c: 'ARM' };
  if (magicBe === 0xcafebabe || magicBe === 0xbebafeca) {
    const nfat = view.getUint32(4, false);
    addField(fields, raw, 0, 4, 'fat_header.magic', `0x${magicBe.toString(16)}`, 'Universal Fat Binary');
    addField(fields, raw, 4, 4, 'fat_header.nfat_arch', String(nfat), '包含架构切片数');
    for (let i = 0; i < Math.min(nfat, 8); i++) {
      const off = 8 + i * 20;
      if (off + 20 > raw.length) break;
      const cpu = view.getUint32(off, false);
      const fileOff = view.getUint32(off + 8, false);
      const size = view.getUint32(off + 12, false);
      addField(fields, raw, off, 20, `arch[${i}]`, `${cpuMap[cpu] || `0x${cpu.toString(16)}`} · offset=${fileOff} · size=${size}`);
    }
    return { format: `Mach-O Universal (${nfat} arch)`, fields };
  }
  const le = magicBe === 0xcffaedfe || magicBe === 0xcefaedfe;
  const is64 = magicBe === 0xcffaedfe || magicBe === 0xfeedfacf;
  const cpu = view.getUint32(4, le);
  const filetype = view.getUint32(12, le);
  const ncmds = view.getUint32(16, le);
  const ftMap: Record<number, string> = { 1: 'MH_OBJECT', 2: 'MH_EXECUTE', 6: 'MH_DYLIB', 8: 'MH_BUNDLE' };
  addField(fields, raw, 0, 4, 'magic', `0x${view.getUint32(0, le).toString(16)}`, `${is64 ? '64-bit' : '32-bit'} ${le ? 'LE' : 'BE'}`);
  addField(fields, raw, 4, 4, 'cputype', cpuMap[cpu] || `0x${cpu.toString(16)}`);
  addField(fields, raw, 12, 4, 'filetype', `${filetype} · ${ftMap[filetype] || '其他'}`);
  addField(fields, raw, 16, 4, 'ncmds', String(ncmds), 'Load Commands 数量');
  addField(fields, raw, 20, 4, 'sizeofcmds', `${view.getUint32(20, le)} B`);
  addField(fields, raw, 24, 4, 'flags', `0x${view.getUint32(24, le).toString(16)}`);
  return { format: `Mach-O ${is64 ? '64' : '32'} (${cpuMap[cpu] || 'unknown'})`, fields };
}

function parsePng(raw: Uint8Array, view: DataView): { format: string; fields: FieldRow[] } {
  const fields: FieldRow[] = [];
  if (raw.length < 33) throw Error('PNG 数据过短');
  addField(fields, raw, 0, 8, 'PNG.Signature', toHex(raw.subarray(0, 8)), '有效 PNG 文件头');
  let pos = 8;
  let chunkIdx = 0;
  let dims = '';
  while (pos + 12 <= raw.length && chunkIdx < 64) {
    const len = view.getUint32(pos, false);
    const type = toAscii(raw.subarray(pos + 4, pos + 8));
    if (pos + 12 + len > raw.length) {
      addField(fields, raw, pos, raw.length - pos, `Chunk[${chunkIdx}] ${type}`, `长度声明 ${len} B 超出文件边界`, '数据截断');
      break;
    }
    const storedCrc = view.getUint32(pos + 8 + len, false);
    const actualCrc = crc32(raw.subarray(pos + 4, pos + 8 + len));
    const crcOk = storedCrc === actualCrc;
    let detail = `len=${len} B · CRC=0x${storedCrc.toString(16).padStart(8, '0')}`;
    if (type === 'IHDR' && len >= 13) {
      const w = view.getUint32(pos + 8, false);
      const h = view.getUint32(pos + 12, false);
      const depth = raw[pos + 16];
      const colorType = raw[pos + 17];
      dims = `${w}×${h}`;
      detail = `${w}×${h} · bitDepth=${depth} · colorType=${colorType}`;
    }
    addField(fields, raw, pos, 12 + len, `Chunk[${chunkIdx}] ${type}`, detail, crcOk ? 'CRC32 校验通过' : `CRC32 不匹配 (期望 0x${actualCrc.toString(16).padStart(8, '0')})`);
    pos += 12 + len;
    chunkIdx++;
    if (type === 'IEND') break;
  }
  return { format: `PNG 图像${dims ? ` (${dims})` : ''} · ${chunkIdx} 个块`, fields };
}

function parseIpv4Tcp(raw: Uint8Array, view: DataView): { format: string; fields: FieldRow[] } {
  const fields: FieldRow[] = [];
  if (raw.length < 20) throw Error('IPv4 报文头至少需要 20 字节');
  const ver = raw[0] >>> 4;
  const ihl = (raw[0] & 0x0f) * 4;
  const totalLen = view.getUint16(2, false);
  const ttl = raw[8];
  const proto = raw[9];
  const protoMap: Record<number, string> = { 1: 'ICMP', 6: 'TCP', 17: 'UDP' };
  const srcIp = Array.from(raw.subarray(12, 16)).join('.');
  const dstIp = Array.from(raw.subarray(16, 20)).join('.');
  addField(fields, raw, 0, 1, 'IP.Version / IHL', `IPv${ver} / ${ihl} B`);
  addField(fields, raw, 2, 2, 'IP.TotalLength', `${totalLen} B`);
  addField(fields, raw, 8, 1, 'IP.TTL', String(ttl));
  addField(fields, raw, 9, 1, 'IP.Protocol', `${proto} (${protoMap[proto] || '其他'})`);
  addField(fields, raw, 12, 4, 'IP.SrcAddr', srcIp);
  addField(fields, raw, 16, 4, 'IP.DstAddr', dstIp);
  if (proto === 6 && raw.length >= ihl + 20) {
    const srcPort = view.getUint16(ihl, false);
    const dstPort = view.getUint16(ihl + 2, false);
    const seq = view.getUint32(ihl + 4, false);
    const ack = view.getUint32(ihl + 8, false);
    const dataOff = (raw[ihl + 12] >>> 4) * 4;
    const flags = raw[ihl + 13];
    const flagNames = ['FIN', 'SYN', 'RST', 'PSH', 'ACK', 'URG', 'ECE', 'CWR'].filter((_, idx) => (flags & (1 << idx)) !== 0);
    addField(fields, raw, ihl, 2, 'TCP.SrcPort', String(srcPort));
    addField(fields, raw, ihl + 2, 2, 'TCP.DstPort', String(dstPort));
    addField(fields, raw, ihl + 4, 4, 'TCP.Seq', String(seq));
    addField(fields, raw, ihl + 8, 4, 'TCP.Ack', String(ack));
    addField(fields, raw, ihl + 12, 2, 'TCP.Flags', `0x${flags.toString(16).padStart(2, '0')} [${flagNames.join(',') || 'NONE'}]`, `TCP 头长 ${dataOff} B`);
    if (raw.length > ihl + dataOff) {
      const payload = raw.subarray(ihl + dataOff);
      addField(fields, raw, ihl + dataOff, payload.length, 'TCP.Payload', `${payload.length} B · "${toAscii(payload.subarray(0, 48))}"`);
    }
  } else if (proto === 17 && raw.length >= ihl + 8) {
    addField(fields, raw, ihl, 2, 'UDP.SrcPort', String(view.getUint16(ihl, false)));
    addField(fields, raw, ihl + 2, 2, 'UDP.DstPort', String(view.getUint16(ihl + 2, false)));
    addField(fields, raw, ihl + 4, 2, 'UDP.Length', `${view.getUint16(ihl + 4, false)} B`);
  }
  return { format: `IPv${ver}/${protoMap[proto] || proto} (${srcIp} → ${dstIp})`, fields };
}

function parseModbusRtu(raw: Uint8Array, view: DataView): { format: string; fields: FieldRow[] } {
  const fields: FieldRow[] = [];
  if (raw.length < 4) throw Error('Modbus RTU 帧至少需要 4 字节（地址 + 功能码 + CRC16）');
  const slave = raw[0];
  const fn = raw[1];
  const fnNames: Record<number, string> = {
    1: '读线圈 (0x01)', 2: '读离散输入 (0x02)', 3: '读保持寄存器 (0x03)', 4: '读输入寄存器 (0x04)',
    5: '写单个线圈 (0x05)', 6: '写单个寄存器 (0x06)', 15: '写多个线圈 (0x0F)', 16: '写多个寄存器 (0x10)',
  };
  addField(fields, raw, 0, 1, 'SlaveAddress', String(slave), slave === 0 ? '广播地址' : '从站地址');
  addField(fields, raw, 1, 1, 'FunctionCode', `0x${fn.toString(16).padStart(2, '0')} · ${fn & 0x80 ? '异常响应' : fnNames[fn] || '自定义功能码'}`);
  const bodyLen = raw.length - 4;
  if (bodyLen === 4 && [1, 2, 3, 4, 5, 6].includes(fn)) {
    addField(fields, raw, 2, 2, 'RegisterAddr', `0x${view.getUint16(2, false).toString(16).padStart(4, '0')} (${view.getUint16(2, false)})`);
    addField(fields, raw, 4, 2, fn <= 4 ? 'Quantity' : 'Value', String(view.getUint16(4, false)));
  } else if (bodyLen > 0) {
    addField(fields, raw, 2, bodyLen, 'Data', toHex(raw.subarray(2, 2 + bodyLen)), `${bodyLen} 字节载荷`);
  }
  const actualCrc = crc16Modbus(raw.subarray(0, raw.length - 2));
  const frameCrc = view.getUint16(raw.length - 2, true);
  const ok = actualCrc === frameCrc;
  addField(fields, raw, raw.length - 2, 2, 'CRC16-MODBUS', `0x${frameCrc.toString(16).padStart(4, '0').toUpperCase()}`, ok ? 'CRC16 校验通过' : `CRC16 校验失败（计算值 0x${actualCrc.toString(16).padStart(4, '0').toUpperCase()}）`);
  return { format: `Modbus RTU · 从站 ${slave} · ${ok ? 'CRC 通过' : 'CRC 错误'}`, fields };
}

type CustomSpecField = {
  name: string;
  type: 'u8' | 'i8' | 'u16be' | 'u16le' | 'i16be' | 'i16le' | 'u32be' | 'u32le' | 'i32be' | 'i32le' | 'f32be' | 'f32le' | 'ascii' | 'utf8' | 'bytes' | 'bits' | 'crc16-modbus';
  length?: number;
  bits?: string[];
};

export function parseCustomBinary(raw: Uint8Array, specText: string): { format: string; fields: FieldRow[] } {
  let spec: CustomSpecField[];
  try {
    const parsed = JSON.parse(specText);
    if (!Array.isArray(parsed) || !parsed.length) throw Error('模板必须是非空字段数组');
    spec = parsed;
  } catch (err) {
    throw Error(`自定义位域模板 JSON 无效：${(err as Error).message}`);
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const fields: FieldRow[] = [];
  let offset = 0;
  for (const item of spec) {
    const name = String(item.name || `field_${fields.length}`);
    const type = item.type || 'u8';
    const remaining = raw.length - offset;
    const variable = type === 'bytes' || type === 'utf8' || type === 'ascii';
    const expected = variable ? Number(item.length ?? (remaining || 1)) :
      type === 'crc16-modbus' || /^[iu]16/.test(type) ? 2 : /^[iuf]32/.test(type) ? 4 : 1;
    if (!Number.isSafeInteger(expected) || expected < 1) throw Error('字段 ' + name + ' 的字节数必须是正整数');
    if (remaining < expected) {
      addField(fields, raw, offset, remaining, name, '字节不足', '截断，需 ' + expected + ' B，剩余 ' + remaining + ' B');
      break;
    }
    if (type === 'u8' || type === 'i8' || type === 'bits') {
      const val = type === 'i8' ? view.getInt8(offset) : raw[offset];
      let note = '';
      if (type === 'bits') {
        const flags = (item.bits || []).map((b, i) => `${b}=${(raw[offset] >> i) & 1}`).join(', ');
        note = flags || `0b${raw[offset].toString(2).padStart(8, '0')}`;
      }
      addField(fields, raw, offset, 1, name, String(val), note);
      offset += 1;
    } else if (type === 'u16be' || type === 'u16le' || type === 'i16be' || type === 'i16le' || type === 'crc16-modbus') {
      const le = type.endsWith('le') || type === 'crc16-modbus';
      const val = type.startsWith('i') ? view.getInt16(offset, le) : view.getUint16(offset, le);
      let note: string = type;
      if (type === 'crc16-modbus') {
        const calc = crc16Modbus(raw.subarray(0, offset));
        note = calc === val ? 'CRC16-MODBUS 校验通过' : `不匹配（期望 0x${calc.toString(16).padStart(4, '0').toUpperCase()}）`;
      }
      addField(fields, raw, offset, 2, name, type === 'crc16-modbus' ? `0x${val.toString(16).padStart(4, '0').toUpperCase()}` : String(val), note);
      offset += 2;
    } else if (type === 'u32be' || type === 'u32le' || type === 'i32be' || type === 'i32le' || type === 'f32be' || type === 'f32le') {
      const le = type.endsWith('le');
      const val = type.startsWith('f') ? view.getFloat32(offset, le).toPrecision(6) : type.startsWith('i') ? String(view.getInt32(offset, le)) : String(view.getUint32(offset, le));
      addField(fields, raw, offset, 4, name, val, type);
      offset += 4;
    } else {
      if (!variable) throw Error('未知字段类型：' + type);
      const len = expected;
      const slice = raw.subarray(offset, offset + Math.min(len, 2048));
      const val = type === 'utf8' ? new TextDecoder().decode(slice) : type === 'ascii' ? toAscii(slice) : toHex(slice);
      addField(fields, raw, offset, len, name, val, `${type} (${len} B)` + (slice.length < len ? '，仅预览前 2048 字节' : ''));
      offset += len;
    }
  }
  return { format: `自定义结构模板（已解析 ${offset} / ${raw.length} B）`, fields };
}

function buildHexDump(raw: Uint8Array, maxBytes = 512): string {
  const limit = Math.min(raw.length, maxBytes);
  const lines: string[] = [];
  for (let i = 0; i < limit; i += 16) {
    const slice = raw.subarray(i, Math.min(limit, i + 16));
    const hexPart = toHex(slice).padEnd(47, ' ');
    lines.push(`${i.toString(16).padStart(6, '0').toUpperCase()}  ${hexPart}  |${toAscii(slice)}|`);
  }
  if (raw.length > limit) lines.push(`... 仅展示前 ${limit} 字节（总计 ${raw.length.toLocaleString()} 字节）`);
  return lines.join('\n');
}

export function inspectBinaryStruct(bytes: ArrayBuffer, o: Opt): FileReport {
  const raw = new Uint8Array(bytes);
  if (!raw.length) throw Error('二进制内容为空');
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let template = (o.template || 'auto').toLowerCase();

  if (template === 'auto') {
    if (raw.length >= 4 && raw[0] === 0x7f && raw[1] === 0x45 && raw[2] === 0x4c && raw[3] === 0x46) template = 'elf';
    else if (raw.length >= 2 && raw[0] === 0x4d && raw[1] === 0x5a) template = 'pe';
    else if (raw.length >= 4 && [0xcffaedfe, 0xcefaedfe, 0xfeedface, 0xfeedfacf, 0xcafebabe].includes(view.getUint32(0, false))) template = 'macho';
    else if (raw.length >= 8 && raw[0] === 0x89 && raw[1] === 0x50 && raw[2] === 0x4e && raw[3] === 0x47) template = 'png';
    else if (raw.length >= 20 && (raw[0] >>> 4) === 4 && (raw[0] & 0x0f) >= 5 && [1, 6, 17].includes(raw[9])) template = 'ipv4-tcp';
    else if (raw.length >= 4 && raw.length <= 256 && crc16Modbus(raw.subarray(0, raw.length - 2)) === view.getUint16(raw.length - 2, true)) template = 'modbus-rtu';
    else template = 'raw';
  }

  let result: { format: string; fields: FieldRow[] };
  if (template === 'custom') result = parseCustomBinary(raw, o.spec || '[]');
  else if (template === 'elf') result = parseElf(raw, view);
  else if (template === 'pe') result = parsePe(raw, view);
  else if (template === 'macho') result = parseMachO(raw, view);
  else if (template === 'png') result = parsePng(raw, view);
  else if (template === 'ipv4-tcp') result = parseIpv4Tcp(raw, view);
  else if (template === 'modbus-rtu') result = parseModbusRtu(raw, view);
  else {
    const fields: FieldRow[] = [];
    const previewLen = Math.min(raw.length, 256);
    for (let i = 0; i < previewLen; i += 16) {
      const len = Math.min(16, previewLen - i);
      addField(fields, raw, i, len, `bytes[${i}..${i + len - 1}]`, toAscii(raw.subarray(i, i + len)), '原始十六进制切片');
    }
    result = { format: '通用二进制（未匹配内置魔数，可切换模板或自定义 JSON 位域）', fields };
  }

  return {
    summary: `${result.format} · 总大小 ${raw.length.toLocaleString()} 字节 · 解析 ${result.fields.length} 个字段`,
    rows: csv([
      ['偏移', '长度', '字段名', '十六进制', '解码值', '说明 / 校验'],
      ...result.fields.map((f) => [f.offset, f.length, f.name, f.hex, f.value, f.note]),
    ]),
    structure: {template,...result},
    sourceText: buildHexDump(raw),
    ext: 'csv',
  };
}
