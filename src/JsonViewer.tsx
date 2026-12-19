import { memo, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Copy, MoreHorizontal, Search } from 'lucide-react';
import ActionPopover from './ActionPopover';
import SegmentedControl from './SegmentedControl';
import ResultPager from './ResultPager';
import CodeEditor from './CodeEditor';
import { copyText } from './motion-primitives';
import { formatJson } from './json-format';
import type { JsonNode } from './result-model';
import { fieldPath, indexJson, initialExpansion, matchingRows, readJsonPreview, type ViewRow } from './json-view-model';
import './json-viewer.css';

type CopyValue = (value: string) => void;

function FieldMenu({ path, raw, onCopy }: { path: string; raw: string; onCopy: CopyValue }) {
  return <ActionPopover className="json-field-actions" triggerClassName="json-more" label={`字段操作 ${path}`} trigger={<MoreHorizontal size={16} />}>
    <button type="button" onClick={() => onCopy(raw)}>复制原值</button>
    <button type="button" onClick={() => onCopy(path)}>复制路径</button>
  </ActionPopover>;
}

function PathBar({ path }: { path: string }) {
  return <div className="json-path"><span>路径</span><code>{path}</code></div>;
}

function JsonTree({ node, query, onCopy }: { node: JsonNode; query: string; onCopy: CopyValue }) {
  const rows = useMemo(() => indexJson(node), [node]);
  const [open, setOpen] = useState(() => initialExpansion(node));
  const [selected, setSelected] = useState(node.start);
  const [full, setFull] = useState<number | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const visible = useMemo(() => {
    if (query) {
      const matches = matchingRows(rows, query);
      return rows.filter(row => matches.has(row.node.start));
    }
    const shown = new Set<number>();
    return rows.filter(row => {
      if (row.parent && !shown.has(row.parent.node.start)) return false;
      if (open.has(row.node.start)) shown.add(row.node.start);
      return true;
    });
  }, [rows, query, open]);
  const active = visible.find(row => row.node.start === selected) || visible[0];

  function toggle(row: ViewRow) {
    if (!row.node.children.length || query) return;
    setOpen(previous => {
      const next = new Set(previous);
      if (next.has(row.node.start)) next.delete(row.node.start);
      else next.add(row.node.start);
      return next;
    });
  }

  function focus(row?: ViewRow | null) {
    if (row) tree.current?.querySelector<HTMLElement>(`[data-start="${row.node.start}"]`)?.focus();
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>, row: ViewRow, index: number) {
    if (event.target !== event.currentTarget) return;
    switch (event.key) {
      case 'ArrowDown': focus(visible[index + 1]); break;
      case 'ArrowUp': focus(visible[index - 1]); break;
      case 'Home': focus(visible[0]); break;
      case 'End': focus(visible.at(-1)); break;
      case 'ArrowRight':
        if (!query && !open.has(row.node.start)) toggle(row);
        else if (visible[index + 1]?.parent === row) focus(visible[index + 1]);
        break;
      case 'ArrowLeft':
        if (!query && open.has(row.node.start)) toggle(row);
        else focus(row.parent);
        break;
      case 'Enter':
      case ' ':
        toggle(row);
        setFull(full === row.node.start ? null : row.node.start);
        break;
      default: return;
    }
    event.preventDefault();
  }

  if (!active) return <p role="status" className="preview-note">没有匹配的节点。</p>;
  return <>
    <div className="json-data-scroll">
      <div className="json-columns" aria-hidden="true"><span>字段</span><span>值</span></div>
      <div ref={tree} role="tree" aria-label="JSON 字段树">
        {visible.map((row, index) => {
          const { node: value } = row;
          const branch = value.kind !== 'value';
          const expanded = query ? visible[index + 1]?.parent === row : open.has(value.start);
          const current = row === active;
          const name = row.parent?.node.kind === 'object' && !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(row.key)
            ? JSON.stringify(row.key) : row.key;
          const type = branch ? 'container' : value.raw.startsWith('"') ? 'string' : 'literal';
          return <div key={value.start} data-start={value.start} role="treeitem" aria-level={row.depth + 1}
            aria-expanded={value.children.length ? expanded : undefined} aria-selected={current}
            className="json-field" data-full={current && full === value.start || undefined}
            style={{ '--json-depth': Math.min(row.depth, 6) } as CSSProperties}
            tabIndex={current ? 0 : -1} onFocus={() => setSelected(value.start)}
            onClick={event => {
              const selection = window.getSelection();
              if ((event.target as Element).closest('button,.json-field-actions') ||
                  (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode))) return;
              event.currentTarget.focus();
              setFull(value.start === full ? null : value.start);
              if (branch) toggle(row);
            }}
            onKeyDown={event => keyDown(event, row, index)}>
            <span className="json-field-key" title={row.path}>
              <span className="json-chevron">{value.children.length > 0 && (expanded ? <ChevronDown /> : <ChevronRight />)}</span>
              <span>{name}</span>
            </span>
            <code className={'json-field-value ' + type}>{branch ? `${value.kind === 'array' ? '数组' : '对象'} · ${value.children.length} 项` : value.raw}</code>
            {current && <FieldMenu path={row.path} raw={value.raw} onCopy={onCopy} />}
          </div>;
        })}
      </div>
    </div>
    <PathBar path={active.path} />
  </>;
}

function JsonTable({ node, query, onCopy }: { node: JsonNode; query: string; onCopy: CopyValue }) {
  const [page, setPage] = useState(0);
  const [selected, select] = useState<number | null>(null);
  const matches = useMemo(() => node.children.filter(child => child.node.raw.toLowerCase().includes(query)), [node, query]);
  const pages = Math.max(1, Math.ceil(matches.length / 100));
  const current = Math.min(page, pages - 1);
  const rows = matches.slice(current * 100, (current + 1) * 100);
  const keys = [...new Set(rows.flatMap(({ node }) => node.children.map(child => child.key)))].slice(0, 30);
  if (!matches.length && query) return <p role="status" className="preview-note">没有匹配的行。</p>;
  const duplicate = rows.some(({ node }) => new Set(node.children.map(child => child.key)).size !== node.children.length);
  const active = rows.flatMap(row => row.node.children.filter(cell => cell.node.start === selected && keys.includes(cell.key))
    .map(cell => ({ path: fieldPath(`$[${row.key}]`, cell.key), raw: cell.node.raw })))[0];
  return <div className="json-table-result">
    {duplicate ? <p className="preview-note">此页含有同名字段，请使用结构视图查看所有值。</p> :
      <div className="table-preview analysis-table-scroll"><table>
        <thead><tr><th scope="col">#</th>{keys.map(key => <th scope="col" key={key}>{key}</th>)}</tr></thead>
        <tbody>{rows.map(({ key: index, node: row }) => <tr key={index}>
          <th scope="row">{index}</th>{keys.map(key => {
            const cell = row.children.find(child => child.key === key);
            return <td key={key} data-selected={!!cell && selected === cell.node.start || undefined}>{cell
              ? <button type="button" data-type={cell.node.raw.startsWith('"') ? 'string' : /^-?\d/.test(cell.node.raw) ? 'number' : undefined} onClick={() => select(cell.node.start)}>{cell.node.raw}</button> : '—'}</td>;
          })}
        </tr>)}</tbody>
      </table></div>}
    {keys.length === 30 && <small>每页最多展示 30 列</small>}
    {!duplicate && active && <div className="json-cell-info"><PathBar path={active.path}/><FieldMenu {...active} onCopy={onCopy}/></div>}
    <ResultPager page={current} pages={pages} onPage={setPage} />
  </div>;
}

type ViewerProps = {
  node: JsonNode; text: string; onCopy?: CopyValue; initialView?: string;
  formattedText?: string; format?: boolean; onModeChange?: (mode: string) => void; label?: string;
};

export const JsonViewer = memo(function JsonViewer({ node, text, onCopy = copyText, initialView = 'tree',
  format = false, formattedText, onModeChange, label = 'JSON 原文' }: ViewerProps) {
  const canTabulate = node.kind === 'array' && node.children.length > 0 && node.children.every(child => child.node.kind === 'object');
  const [mode, setMode] = useState(initialView === 'table' && !canTabulate ? 'tree' : initialView);
  const [query, setQuery] = useState('');
  const filter = query.trim().toLowerCase();
  const source = mode === 'raw' || mode === 'format';
  const displayed = useMemo(() => mode === 'format' ? formattedText ?? formatJson(text, { indent: '2' }) : text, [text, formattedText, mode]);
  return <div className="structured-preview json-viewer">
    <div className="preview-toolbar json-toolbar">
      <SegmentedControl label="JSON 预览方式" value={mode} options={[
        { value: 'tree', label: '结构视图' }, ...(canTabulate ? [{ value: 'table', label: '表格视图' }] : []),
        ...(format ? [{ value: 'format', label: '格式化' }] : []), { value: 'raw', label: '原始正文' },
      ]} onChange={next => { setMode(next); onModeChange?.(next); }} />
      {source ? <button type="button" className="json-copy-text" onClick={() => onCopy(displayed)}><Copy size={13}/>复制正文</button>
        : <label><Search size={14}/><input type="search" aria-label="搜索字段或值" placeholder="搜索字段或值…" value={query}
          onChange={event => setQuery(event.target.value)} /></label>}
    </div>
    {source ? <div className="json-source"><CodeEditor label={label} value={displayed} language="json" readOnly wrap /></div>
      : mode === 'table' && canTabulate ? <JsonTable key={filter} node={node} query={filter} onCopy={onCopy}/>
      : <JsonTree node={node} query={filter} onCopy={onCopy}/>}
  </div>;
});

// Compact contexts (for example protocol frame lists) mount the tree only when opened.
export function JsonValuePreview({ text, children }: { text: string; children: ReactNode }) {
  const node = useMemo(() => readJsonPreview(text), [text]);
  const [open, setOpen] = useState(false);
  if (!node) return <>{children}</>;
  return <details className="json-value-preview" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>查看 JSON <code>{text.slice(0, 80)}</code></summary>
    {open && <JsonViewer key={text} node={node} text={text} />}
  </details>;
}
