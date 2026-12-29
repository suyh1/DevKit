import { useMemo } from 'react';
import { ArrowLeftRight, Binary, Braces, Copy, Percent, ScanText } from 'lucide-react';
import { useDocuments } from './document-context';
import {
  codeUnits,
  gzipSize,
  hex,
  nearby,
  size,
  signed,
  textSize,
  type CodecIndex,
  type CodecSelection,
} from './codec-links';
import { parameters, urlTransfer } from './query-links';

export type InspectProps = { index: CodecIndex; current: CodecSelection; select: (at: number) => void };
const display = (value: string) =>
  value === ' ' ? '空格' : value === '\n' || value === '\r\n' ? '换行' : value === '\t' ? '制表符' : value;

export function ByteInspector({ index, current }: InspectProps) {
  const { first, after, value, token } = current;
  const { bom, bytes } = index;
  if (!bytes) return null;
  const start = Math.max(bom, Math.min(first - 8, bytes.length + bom - 40));
  const fragment = bytes.subarray(start - bom, start - bom + 40);
  const end = first + Math.min(24, after - first);
  const chunk = token.trim().replace(/\s/g, '');
  return (
    <aside aria-label="选中字节" className="report-card codec-reader">
      <header className="rp-line">
        <Binary size={19} />
        <h2>选中内容</h2>
        <span className="rp-end">
          第 {size(first + 1)}
          {after > first + 1 ? '–' + size(after) : ''} 字节
        </span>
      </header>
      <div className="codec-body">
        <div className="rp-line">
          <strong className="codec-symbol">
            {display(value.slice(0, 48))}
            {value.length > 48 ? '…' : ''}
          </strong>
          <div>
            <b>UTF-8</b>
            <p>
              {size(after - first)} 字节 · {size(chunk.length)} 个编码字符
            </p>
          </div>
        </div>
        <span>UTF-8 字节 · 十六进制</span>
        <div className="codec-cells">
          {Array.from(bytes.subarray(first - bom, end - bom), (byte, i) => (
            <code key={i}>{hex(byte)}</code>
          ))}
          {end !== after && <span>…</span>}
        </div>
        <span>完整 Base64 编码块</span>
        <div className="codec-cells">
          {Array.from(chunk.slice(0, 32), (ch, i) => (
            <code key={i}>{ch}</code>
          ))}
          {chunk.length > 32 && <span>…</span>}
        </div>
        {(first % 3 !== 0 || (after % 3 !== 0 && after < bytes.length + bom)) && (
          <p>编码块包含相邻字节，每 3 字节共用 4 个编码字符。</p>
        )}
      </div>
      <div className="codec-body">
        <div className="rp-line">
          <b>全部 {size(bytes.length + bom)} 字节</b>
          <span className="rp-end">
            当前 {size(start + 1)}–{size(start + fragment.length)}
          </span>
        </div>
        <div className="codec-byte-grid">
          {Array.from(fragment, (byte, i) => (
            <code data-active={i + start >= first && i + start < after} key={i}>
              {hex(byte)}
            </code>
          ))}
        </div>
        {!!bom && <span>起始 3 字节为 UTF-8 BOM，解码时已略过。</span>}
      </div>
    </aside>
  );
}

export function UnicodeInspector({ index, current, select }: InspectProps) {
  const { copy } = useDocuments();
  const { text, value, token } = current;
  const points = Array.from(value.slice(0, 48), (char) => 'U+' + hex(char.codePointAt(0)!, 4));
  const counts = textSize(value, true);
  return (
    <aside aria-label="字符检查" className="report-card codec-reader">
      <header className="rp-line">
        <ScanText size={18} />
        <h2>字符检查</h2>
        <span className="rp-end">{size(counts.count)} 个字符簇</span>
      </header>
      <div className="codec-body">
        <div className="codec-clusters">
          {nearby(index, text.from).map(({ value, at }) => (
            <button type="button" key={at} aria-pressed={at >= text.from && at < text.to} onClick={() => select(at)}>
              {display(value)}
            </button>
          ))}
        </div>
        <div className="rp-line">
          <strong className="codec-symbol">
            {display(value.slice(0, 48))}
            {value.length > 48 ? '…' : ''}
          </strong>
          <div>
            <b>
              {points.join(' · ')}
              {value.length > 48 ? '…' : ''}
            </b>
            <p>
              {size(counts.characters)} 个码点 · {size(counts.units)} 个 UTF-16 码元
            </p>
          </div>
        </div>
        <div className="codec-units">
          {codeUnits(value.slice(0, 48)).map((unit, i) => (
            <div key={i}>
              <span>
                {unit.label} · 第 {size(text.from + i + 1)} 位
              </span>
              <code>{unit.value}</code>
            </div>
          ))}
          {value.length > 48 && <span>显示前 48 个码元</span>}
        </div>
      </div>
      <div className="codec-body">
        <span>选中序列</span>
        <code>
          {token.slice(0, 320)}
          {token.length > 320 ? '…' : ''}
        </code>
        <button type="button" className="text-button" onClick={() => copy(token)}>
          <Copy size={14} />
          复制选中序列
        </button>
      </div>
    </aside>
  );
}

export function Compression({ plain, code, short }: { plain: string; code: string; short: boolean }) {
  const { focusDocument, task } = useDocuments();
  const decoded = task.options.mode === 'decompress';
  const raw = useMemo(() => textSize(plain), [plain]);
  const packed = useMemo(() => gzipSize(code), [code]);
  const delta = packed.bytes - raw.bytes;
  const difference = packed.length - raw.characters;
  const max = Math.max(raw.bytes, packed.bytes);
  const summary = delta === 0 ? '字节数不变' : (delta > 0 ? '增加 ' : '减少 ') + size(Math.abs(delta)) + ' 字节';
  const percent = raw.bytes ? size(Math.round((packed.bytes / raw.bytes) * 1000) / 10) + '%' : '—';
  if (!short)
    return (
      <div className="rp-line codec-totals">
        <button type="button" className="text-button" onClick={() => focusDocument(decoded ? 'output' : 'input')}>
          UTF-8 {size(raw.bytes)} 字节
        </button>
        <button type="button" className="text-button" onClick={() => focusDocument(decoded ? 'input' : 'output')}>
          GZip {size(packed.bytes)} 字节
        </button>
        <span>
          {summary} · 压缩后占比 {percent}
        </span>
        <span className="rp-end">
          Base64 {size(packed.length)} 字符 · 比原文 {signed(difference)} 字符
        </span>
      </div>
    );
  return (
    <aside className="report-card codec-reader">
      <header className="rp-line">
        <ArrowLeftRight size={18} />
        <h2>压缩前后</h2>
      </header>
      <div className="codec-body">
        <strong className="codec-change" data-larger={delta > 0}>
          {summary}
        </strong>
        {[raw.bytes, packed.bytes].map((value, i) => (
          <button
            key={i}
            className="codec-bar"
            type="button"
            onClick={() => focusDocument(!!i === decoded ? 'input' : 'output')}
          >
            <span className="rp-line">
              {i ? 'GZip 数据' : 'UTF-8 原文'}
              <b className="rp-end">{size(value)} 字节</b>
            </span>
            <span>
              <i style={{ width: (value / max) * 100 + '%' }} />
            </span>
          </button>
        ))}
        <p>压缩后占比 {percent}</p>
      </div>
      <div className="codec-body">
        <b className="rp-line">
          Base64 编码<strong className="rp-end">{size(packed.length)} 字符</strong>
        </b>
        <div className="rp-line">
          <span>原文 {size(raw.characters)} 字符</span>
          <b className="rp-end">{signed(difference)} 字符</b>
        </div>
      </div>
    </aside>
  );
}

export function UrlLinks({ source }: { source: string }) {
  const { onSend, task, copy } = useDocuments();
  const { address, query, comparison } = useMemo(() => urlTransfer(task.input, source), [task.input, source]);
  return (
    <div className="rp-line codec-links">
      {address && (
        <button type="button" className="text-button" onClick={() => onSend('url-inspect', address, {})}>
          解析完整地址
        </button>
      )}
      {!!query && (
        <button type="button" className="text-button" onClick={() => onSend('query-string', query, { mode: 'decode' })}>
          Query 转换
        </button>
      )}
      <span>URL 解码保留 +，表单参数将 + 解析为空格。%2B 都还原为加号。</span>
      {comparison && (
        <div className="codec-comparison">
          {([['URL 解码', comparison.component], ['表单解码', comparison.form]] as const).map(([label, value]) => (
            <div key={label}>
              <b>{label}</b>
              <code>{value.length > 140 ? value.slice(0, 140) + '…' : value}</code>
              <button type="button" className="text-button" onClick={() => copy(value)}>
                {value.length > 140 ? '复制全部' : '复制'}{label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function UrlInspector({
  plain,
  current,
  select,
}: {
  plain: string;
  current: CodecSelection;
  select: (n: number) => void;
}) {
  const groups = useMemo(
    () =>
      ['?', '&', '=']
        .map((symbol, i) => {
          let at = -1,
            count = 0;
          while ((at = plain.indexOf(symbol, at + 1)) !== -1) count++;
          return { symbol, label: ['问号', '连接符', '等号'][i], count, first: plain.indexOf(symbol) };
        })
        .filter((row) => row.count),
    [plain],
  );
  const { task } = useDocuments();
  const rows = useMemo(() => parameters(urlTransfer(task.input, plain).query), [task.input, plain]);
  const { value, token, text } = current;
  const bytes = new TextEncoder().encode(value.slice(0, 24));
  return (
    <aside className="report-card codec-reader" aria-label="分隔符检查">
      <header className="rp-line">
        <Percent size={18} />
        <h2>分隔符对照</h2>
        <span className="rp-end">{groups.reduce((a, b) => a + b.count, 0)} 处</span>
      </header>
      <div className="codec-controls">
        {groups.map(({ symbol, label, count, first }) => (
          <button
            type="button"
            key={label}
            aria-pressed={value === symbol}
            onClick={() => {
              const next = plain.indexOf(symbol, text.to);
              select(value === symbol && next !== -1 ? next : first);
            }}
          >
            <code>{symbol}</code> {label}
            <code>{encodeURIComponent(symbol)}</code>
            <span>{size(count)} 处</span>
          </button>
        ))}
      </div>
      <div className="codec-body">
        <div className="rp-line">
          <code>
            {display(value.slice(0, 24))}
            {value.length > 24 ? '…' : ''}
          </code>{' '}
          →{' '}
          <code>
            {token.slice(0, 72)}
            {token.length > 72 ? '…' : ''}
          </code>
        </div>
        <span>
          UTF-8 · {Array.from(bytes, (n) => hex(n)).join(' ')}
          {value.length > 24 ? '…' : ''}
        </span>
      </div>
      {!!rows.length && (plain.includes('?') || plain.includes('=')) && (
        <div className="codec-body">
          <b>参数示意</b>
          {rows.slice(0, 6).map((row) => (
            <div key={row.number} className="rp-line">
              <code>{row.key || '空键'}</code>
              <strong>{row.value || '空字符串'}</strong>
            </div>
          ))}
          {rows.length > 6 && <span>前 6 项，共 {size(rows.length)} 项</span>}
        </div>
      )}
      <div className="codec-body">
        <UrlLinks source={plain} />
      </div>
    </aside>
  );
}

export function Entities({ plain, code, index, current, select }: InspectProps & { plain: string; code: string }) {
  const summary = useMemo(() => {
    const table = new Map<string, { label: string; sample: string; count: number; first: number }>();
    for (const match of plain.matchAll(/[<>"'&]/g)) {
      const at = match.index!,
        ch = match[0];
      const token = code.slice(index.map[at], index.map[at + 1]);
      if (token === ch) continue;
      const angle = ch === '<' || ch === '>';
      const label = angle ? '尖括号' : ch === '"' ? '双引号' : ch === "'" ? '单引号' : '与号';
      let row = table.get(label);
      if (!row) {
        row = { label, sample: angle ? '&lt; &gt;' : token, count: 0, first: at };
        table.set(label, row);
      }
      row.count++;
    }
    return [...table.values()];
  }, [plain, code, index]);
  if (!summary.length) return null;
  return (
    <div className="rp-line codec-entities">
      <Braces size={16} />
      <b>实体转写</b>
      {summary.map((row) => (
        <button
          key={row.label}
          className="rp-line"
          type="button"
          onClick={() => select(row.first)}
          aria-pressed={current.text.from === row.first}
        >
          {row.label}
          <code>{row.sample}</code>
          <strong>{size(row.count)} 处</strong>
        </button>
      ))}
      {current.token !== current.value && current.value.length <= 6 && (
        <span className="rp-end">
          {current.token} → {current.value}
        </span>
      )}
    </div>
  );
}
