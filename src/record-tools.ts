import type { Options } from './tools';
import { parseCsv } from './practical';
import { jsonTree } from './result-model';

// Preserve number spellings, duplicate members and whitespace inside strings.
function compactRecord(value: string) {
  return value.replace(/"(?:\\.|[^"\\])*"|\s+/g, token => token.startsWith('"') ? token : '');
}

export function jsonLines(input: string, options: Options) {
  if (options.mode === 'lines') {
    const root = jsonTree(input, { length: 2_000_000, nodes: 100_000 });
    if (root.kind !== 'array') throw new Error('请输入 JSON 数组。');
    return root.children.map(({ node }) => compactRecord(node.raw) + '\n').join('');
  }
  const records: string[] = [], errors: string[] = [];
  let start = 0, lineNo = 0;
  while (start < input.length) {
    const end = input.indexOf('\n', start);
    const line = input.slice(start, end < 0 ? input.length : end);
    start = end < 0 ? input.length : end + 1;
    lineNo++;
    if (!line.trim() && options.blank !== 'error') continue;
    try { JSON.parse(line); }
    catch {
      errors.push('第 ' + lineNo + ' 行不是有效的 JSON 记录。');
      if (errors.length === 20) break;
      continue;
    }
    if (!errors.length) records.push(compactRecord(line));
  }
  if (errors.length) throw new Error(errors.join('\n') + (errors.length === 20 ? '\n仅列出前 20 处。' : ''));
  return '[' + records.join(',\n') + ']';
}

export function markdownCells(line: string, onCell?: (from: number, to: number) => void) {
  const cells: string[] = [];
  const row = line.trim();
  const offset = line.length - line.trimStart().length;
  let start = row.startsWith('|') ? 1 : 0;
  let cell = '', ended = false;
  for (let i = row.startsWith('|') ? 1 : 0; i < row.length; i++) {
    const c = row[i];
    ended = false;
    if (c === '\\' && ['|', '\\'].includes(row[i + 1])) cell += row[++i];
    else if (c === '|') { onCell?.(start+offset,i+offset); start=i+1; cells.push(cell.trim()); cell = ''; ended = true; }
    else cell += c;
  }
  if (!ended) { onCell?.(start+offset,row.length+offset); cells.push(cell.trim()); }
  return cells;
}

const decodeCell = (value: string) => value.replace(/<br\s*\/?>|&lt;|&gt;|&amp;|&#32;|&#9;/gi, token =>
  ({ '&lt;': '<', '&gt;': '>', '&amp;': '&', '&#32;': ' ', '&#9;': '\t' })[token.toLowerCase()] ?? '\n');

function encodeCell(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('\\', '\\\\').replaceAll('|', '\\|').replaceAll('\t', '&#9;').replace(/\r\n?|\n/g, '<br>')
    .replace(/^ +| +$/g, spaces => '&#32;'.repeat(spaces.length));
}

export function markdownTable(input: string, options: Options) {
  const delimiter = options.delimiter === 'tab' ? '\t' : ',';
  const reverse = options.mode === 'delimited';
  const rows = reverse ? input.trim().split(/\r?\n/).map(line => markdownCells(line)) : parseCsv(input, delimiter);
  const width = rows[0].length;
  const mismatch = rows.findIndex(row => row.length !== width);
  if (mismatch >= 0) throw new Error('表格第 ' + (mismatch + 1) + ' 行有 ' + rows[mismatch].length + ' 列，与表头的 ' + width + ' 列不一致。');
  if (reverse) {
    if (rows.length < 2 || !rows[1].every(cell => /^:?-+:?$/.test(cell))) throw new Error('第二行需要 Markdown 表头分隔线，例如 | --- |。');
    rows.splice(1, 1);
    return rows.map(row => row.map(cell => {
      let value = decodeCell(cell);
      if (options.excelSafe === 'on' && /^\s*[=+\-@]/.test(value) && !/^-?\d+(?:\.\d+)?$/.test(value)) value = "'" + value;
      return !value || value.includes(delimiter) || /["\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
    }).join(delimiter)).join('\n');
  }
  const rowText = (row: string[]) => '| ' + row.join(' | ') + ' |';
  const lines = rows.map(row => rowText(row.map(encodeCell)));
  lines.splice(1, 0, rowText(Array(width).fill('---')));
  return lines.join('\n');
}

export type VersionCheck = {value:string;line:number;reason:string;valid:boolean};
export type VersionReport = {bounds:string[][];matched:VersionCheck[];rejected:VersionCheck[]};
function versionReason(range:import('semver').Range,version:import('semver').SemVer){
  // Range.test applies npm's additional prerelease rule after comparator matching.
  if(version.prerelease.length && range.set.some(set=>set.every(c=>c.test(version))))
    return '预发布版本未被范围显式包含';
  if(range.set.length!==1) return '不满足任一候选区间';
  const failed=range.set[0].find(c=>!c.test(version));
  if(!failed) return '不满足版本范围';
  const boundary=failed.semver.version;
  if(failed.operator==='<'){
    const exclusive=boundary.replace(/-0$/,'');
    if(version.major>=failed.semver.major && failed.semver.minor===0 && failed.semver.patch===0 && !exclusive.includes('-'))
      return '主版本超界 · 上限 '+exclusive+' 不含';
    return '达到或超过上限 '+exclusive;
  }
  if(failed.operator==='<=')return '超过上限 '+boundary;
  if(failed.operator==='>=')return '低于下限 '+boundary;
  if(failed.operator==='>')return '未超过下限 '+boundary;
  return '与指定版本 '+boundary+' 不同';
}
export async function checkVersions(input: string, options: Options,collect?:(report:VersionReport)=>void) {
  const { Range, parse } = await import('semver');
  let range;
  try { range = new Range(options.range ?? '*'); }
  catch { throw new Error('无效的 npm 版本范围。'); }
  const report:VersionReport={bounds:[],matched:[],rejected:[]};
  const versions: { raw: string; line:number; parsed: import('semver').SemVer }[] = [], invalid: string[] = [];
  const parsed = new Map<string, import('semver').SemVer | null>();
  for (const [index, raw] of input.split(/\r?\n/).entries()) {
    const value = raw.trim();
    if (!value) continue;
    if (!parsed.has(value)) parsed.set(value, parse(value));
    const item = parsed.get(value);
    if (item) versions.push({raw:value, line:index+1,parsed:item});
    else {
      invalid.push('第 ' + (index + 1) + ' 行 · ' + value);
      if(collect)report.rejected.push({value,line:index+1,valid:false,reason:'无效的 SemVer 版本号'});
    }
  }
  const matched: string[] = [], unmatched: string[] = [];
  for (const version of versions.sort((a,b) => b.parsed.compare(a.parsed))) {
    const ok=range.test(version.parsed);
    (ok ? matched : unmatched).push(version.raw);
    if(collect)(ok?report.matched:report.rejected).push({
      value:version.raw,line:version.line,reason:ok?'符合范围':versionReason(range,version.parsed),valid:true,
    });
  }
  if(collect){
    report.bounds=range.set.map(set=>set.map(c=>{
      if(!c.value)return '任意稳定版本';
      const label=({'<':'<','>':'>','>=':'≥','<=':'≤','=':'=','':'='})[c.operator];
      const version=c.operator==='<'?c.semver.version.replace(/-0$/,''):c.semver.version;
      return label+' '+version;
    }));
    collect(report);
  }
  return JSON.stringify({ '范围': range.raw || '*', '最高匹配版本': matched[0] ?? null,
    '匹配（降序）': matched, '未匹配（降序）': unmatched, '无效行': invalid }, null, 2);
}
