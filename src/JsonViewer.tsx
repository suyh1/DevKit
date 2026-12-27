import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ChevronDown, ChevronRight, Copy, MoreHorizontal, Search } from 'lucide-react';
import ActionPopover from './ActionPopover';
import SegmentedControl from './SegmentedControl';
import ResultPager from './ResultPager';
import CodeEditor from './CodeEditor';
import { copyText } from './motion-primitives';
import { formatJson } from './json-format';
import type { JsonNode } from './result-model';
import {
  inspectRow,
  inspectionStart,
  type JsonSelection,
  fieldPath,
  indexJson,
  initialExpansion,
  jsonPointerSelection,
  jsonTreePage,
  readJsonPreview,
  treePageStart,
  visibleJsonRows,
  type ViewRow,
} from './json-view-model';
import './json-viewer.css';

type CopyValue = (value: string) => void;

function FieldMenu({
  path,
  raw,
  onCopy,
  title,
  cell = false,
}: {
  path: string;
  raw: string;
  onCopy: CopyValue;
  title: string;
  cell?: boolean;
}) {
  return (
    <ActionPopover
      className="json-field-actions"
      triggerClassName="json-more"
      label={`字段操作 ${path}`}
      trigger={<MoreHorizontal size={16} />}
      returnFocus={(button) =>
        cell
          ? (button.closest('.json-cell-info')?.querySelector<HTMLElement>('.json-path') ?? null)
          : button.closest<HTMLElement>('[role=treeitem]')
      }
    >
      <strong title={title}>{title}</strong>
      <button type="button" onClick={() => onCopy(raw)}>
        复制原值
      </button>
      <button type="button" onClick={() => onCopy(path)}>
        复制路径
      </button>
    </ActionPopover>
  );
}

function PathBar({ path, onParent }: { path: string; onParent?: () => void }) {
  return (
    <div className="json-path" tabIndex={-1}>
      {onParent && (
        <button type="button" className="text-button" onClick={onParent}>
          上一级
        </button>
      )}
      <span>路径</span>
      <code>{path}</code>
    </div>
  );
}

type Inspection = {
  onInspect?: (value: JsonSelection | undefined) => void;
  selectedStart?: number;
};
export function JsonTree({
  node,
  query,
  onCopy,
  initialPointer,
  onInspect,
  selectedStart,
}: Inspection & { initialPointer?: string; node: JsonNode; query: string; onCopy: CopyValue }) {
  const rows = useMemo(() => indexJson(node), [node]);
  // A remounted tree must publish the editor's selection on its first
  // layout pass. Publishing the default row first can cause the two
  // views to keep restoring each other's previous selection.
  const [initial] = useState(
    () =>
      initialPointer === undefined
        ? onInspect
          ? inspectionStart(node, selectedStart === undefined ? undefined : rows.find(row => row.node.start === selectedStart))
          : null
        : jsonPointerSelection(node, initialPointer),
  );
  const [open, setOpen] = useState(() => initial?.open ?? initialExpansion(node));
  const [selection, setSelection] = useState({ query, start: initial?.start ?? node.start });
  const [full, setFull] = useState<number | null>(null);
  const tree = useRef<HTMLDivElement>(null);
  const hits = useMemo(
    () =>
      onInspect && query
        ? rows.filter(
            (row) =>
              row.key.toLowerCase().includes(query) ||
              (row.node.kind === 'value' && row.node.raw.toLowerCase().includes(query)),
          )
        : [],
    [query, rows, onInspect],
  );
  const visible = useMemo(() => visibleJsonRows(rows, open, onInspect ? '' : query), [rows, query, open, onInspect]);
  const selected = onInspect || query === selection.query ? selection.start : node.start;
  const { items, start, page, pages, active } = useMemo(() => jsonTreePage(visible, selected), [visible, selected]);
  const focusAfterPage = useRef(initialPointer !== undefined);
  function reveal(row: ViewRow) {
    setOpen((previous) => {
      const next = new Set(previous);
      for (let parent = row.parent; parent; parent = parent.parent) next.add(parent.node.start);
      return next;
    });
    setSelection({ query, start: row.node.start });
  }
  useLayoutEffect(() => {
    if (!onInspect || !query || !hits.length) return;
    reveal(hits[0]);
  }, [hits]);
  useLayoutEffect(() => {
    if (selectedStart === undefined) return;
    const next = rows.find((row) => row.node.start === selectedStart);
    if (next) reveal(next);
  }, [selectedStart, rows]);
  useLayoutEffect(() => {
    if (!onInspect) return;
    onInspect(active ? inspectRow(active, rows.indexOf(active)) : undefined);
  }, [active, rows, onInspect]);
  useLayoutEffect(() => {
    if (!onInspect) return;
    const target = tree.current?.querySelector<HTMLElement>('[aria-selected=true]');
    const host = tree.current?.parentElement;
    if (host && target) {
      const y = target.getBoundingClientRect().top - host.getBoundingClientRect().top;
      if (y < 28) host.scrollTop += y - 30;
      else if (y + target.offsetHeight > host.clientHeight)
        host.scrollTop += y + target.offsetHeight - host.clientHeight;
    }
  }, [active, onInspect]);
  useLayoutEffect(() => {
    const target = tree.current?.querySelector<HTMLElement>('[aria-selected=true]');
    if (focusAfterPage.current && target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest' });
    } else if (!onInspect && tree.current?.parentElement) {
      tree.current.parentElement.scrollTop = 0;
    }
    focusAfterPage.current = false;
  }, [page, query]);

  function toggle(row: ViewRow) {
    if (!row.node.children.length || (query && !onInspect)) return;
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(row.node.start)) next.delete(row.node.start);
      else next.add(row.node.start);
      return next;
    });
  }

  function focus(index: number) {
    const row = visible[index];
    if (!row) return;
    if (index >= start && index < start + items.length) {
      tree.current?.querySelector<HTMLElement>(`[data-start="${row.node.start}"]`)?.focus();
    } else {
      focusAfterPage.current = true;
      setSelection({ query, start: row.node.start });
    }
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>, row: ViewRow, index: number) {
    if (event.target !== event.currentTarget) return;
    switch (event.key) {
      case 'ArrowDown':
        focus(index + 1);
        break;
      case 'ArrowUp':
        focus(index - 1);
        break;
      case 'Home':
        focus(0);
        break;
      case 'End':
        focus(visible.length - 1);
        break;
      case 'ArrowRight':
        if ((!query || onInspect) && !open.has(row.node.start)) toggle(row);
        else if (visible[index + 1]?.parent === row) focus(index + 1);
        break;
      case 'ArrowLeft':
        if ((!query || onInspect) && open.has(row.node.start)) toggle(row);
        else if (row.parent) focus(visible.indexOf(row.parent));
        break;
      case 'Enter':
      case ' ':
        toggle(row);
        setFull(full === row.node.start ? null : row.node.start);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  if (!active)
    return (
      <p role="status" className="preview-note">
        没有匹配的节点。
      </p>
    );
  const parent = active.parent;
  const hit = hits.indexOf(active);
  return (
    <>
      {onInspect && query && (
        <div className="json-matches rp-line">
          <span role="status">
            {hits.length ? `${hit < 0 ? '—' : hit + 1} / ${hits.length} 个匹配` : '没有匹配的节点'}
          </span>
          {hits.length > 0 && (
            <>
              <button
                type="button"
                className="text-button"
                onClick={() => reveal(hits[hit <= 0 ? hits.length - 1 : hit - 1])}
              >
                上一个
              </button>
              <button type="button" className="text-button" onClick={() => reveal(hits[(hit + 1) % hits.length])}>
                下一个
              </button>
            </>
          )}
        </div>
      )}
      <div className="json-data-scroll">
        <div className="json-columns" aria-hidden="true">
          <span>字段</span>
          <span>值</span>
        </div>
        <div ref={tree} role="tree" aria-label="JSON 字段树">
          {items.map((row, offset) => {
            const index = start + offset;
            const { node: value } = row;
            const branch = value.kind !== 'value';
            const expanded = query && !onInspect ? visible[index + 1]?.parent === row : open.has(value.start);
            const current = row === active;
            const name =
              row.parent?.node.kind === 'object' && !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(row.key)
                ? JSON.stringify(row.key)
                : row.key;
            const type = branch ? 'container' : value.raw.startsWith('"') ? 'string' : 'literal';
            return (
              <div
                key={value.start}
                data-start={value.start}
                role="treeitem"
                aria-level={row.depth + 1}
                aria-expanded={value.children.length ? expanded : undefined}
                aria-selected={current}
                className="json-field"
                data-full={(current && full === value.start) || undefined}
                style={{ '--json-depth': Math.min(row.depth, 6) } as CSSProperties}
                tabIndex={current ? 0 : -1}
                onFocus={() => {
                  if (!current) setSelection({ query, start: value.start });
                }}
                onClick={(event) => {
                  const selection = window.getSelection();
                  if (
                    (event.target as Element).closest('button,.json-field-actions') ||
                    (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode))
                  )
                    return;
                  event.currentTarget.focus();
                  setFull(value.start === full ? null : value.start);
                  if (branch) toggle(row);
                }}
                onKeyDown={(event) => keyDown(event, row, index)}
              >
                <span className="json-field-key" title={row.path}>
                  <span className="json-chevron">
                    {value.children.length > 0 && (expanded ? <ChevronDown /> : <ChevronRight />)}
                  </span>
                  <span>{onInspect && !row.parent ? value.kind==='array'?'根数组':value.kind==='object'?'根对象':'根值' : onInspect && row.parent?.node.kind==='array'?'['+name+']':name}</span>
                </span>
                <code className={'json-field-value ' + type}>
                  {branch ? `${value.kind === 'array' ? '数组' : '对象'} · ${value.children.length} 项` : value.raw}
                </code>
                {current && (
                  <FieldMenu path={row.path} raw={value.raw} title={row.depth ? name : '根节点'} onCopy={onCopy} />
                )}
              </div>
            );
          })}
        </div>
      </div>
      <ResultPager
        label="JSON 结构分页"
        jumpLabel="跳转到结构页"
        page={page}
        pages={pages}
        onPage={(next) => focus(treePageStart(next))}
      />
      <PathBar
        path={active.path}
        onParent={parent && !items.includes(parent) ? () => focus(visible.indexOf(parent)) : undefined}
      />
    </>
  );
}

function JsonTable({
  node,
  query,
  onCopy,
  onInspect,
}: Inspection & { node: JsonNode; query: string; onCopy: CopyValue }) {
  const [page, setPage] = useState(0);
  const [selected, select] = useState<number | null>(null);
  const matches = useMemo(
    () => node.children.filter((child) => child.node.raw.toLowerCase().includes(query)),
    [node, query],
  );
  const pages = Math.max(1, Math.ceil(matches.length / 100));
  const current = Math.min(page, pages - 1);
  const rows = matches.slice(current * 100, (current + 1) * 100);
  const keys = [...new Set(rows.flatMap(({ node }) => node.children.map((child) => child.key)))].slice(0, 30);
  if (!matches.length && query)
    return (
      <p role="status" className="preview-note">
        没有匹配的行。
      </p>
    );
  const duplicate = rows.some(
    ({ node }) => new Set(node.children.map((child) => child.key)).size !== node.children.length,
  );
  const active = rows.flatMap((row) =>
    row.node.children
      .filter((cell) => cell.node.start === selected && keys.includes(cell.key))
      .map((cell) => ({
        path: fieldPath(`$[${row.key}]`, cell.key),
        raw: cell.node.raw,
        title: `[${row.key}] · ${cell.key}`,
      })),
  )[0];
  useLayoutEffect(() => {
    if (!onInspect) return;
    if (!active) {
      onInspect(undefined);
      return;
    }
    const rows = indexJson(node),
      index = rows.findIndex((row) => row.node.start === selected);
    if (index >= 0) onInspect(inspectRow(rows[index], index));
  }, [onInspect, node, selected, active?.path]);
  return (
    <div className="json-table-result">
      {duplicate ? (
        <p className="preview-note">此页含有同名字段，请使用结构视图查看所有值。</p>
      ) : (
        <div className="table-preview analysis-table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">#</th>
                {keys.map((key) => (
                  <th scope="col" key={key}>
                    {key}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ key: index, node: row }) => (
                <tr key={index}>
                  <th scope="row">{index}</th>
                  {keys.map((key) => {
                    const cell = row.children.find((child) => child.key === key);
                    return (
                      <td key={key} data-selected={(!!cell && selected === cell.node.start) || undefined}>
                        {cell ? (
                          <button
                            type="button"
                            data-type={
                              cell.node.raw.startsWith('"')
                                ? 'string'
                                : /^-?\d/.test(cell.node.raw)
                                  ? 'number'
                                  : undefined
                            }
                            onClick={() => select(cell.node.start)}
                          >
                            {cell.node.raw}
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {keys.length === 30 && <small>每页最多展示 30 列</small>}
      {!duplicate && active && (
        <div className="json-cell-info">
          <PathBar path={active.path} />
          <FieldMenu {...active} cell onCopy={onCopy} />
        </div>
      )}
      <ResultPager page={current} pages={pages} onPage={setPage} jumpLabel="跳转到表格页" />
    </div>
  );
}

type ViewerProps = Inspection & {
  node: JsonNode;
  text: string;
  onCopy?: CopyValue;
  initialView?: string;
  initialPointer?: string;
  externalCopy?: boolean;
  treeOnly?: boolean;
  formattedText?: string;
  format?: boolean;
  onModeChange?: (mode: string) => void;
  label?: string;
};

export const JsonViewer = memo(function JsonViewer({
  node,
  text,
  onCopy = copyText,
  initialView = 'tree',
  format = false,
  initialPointer,
  externalCopy,
  treeOnly = false,
  onInspect,
  selectedStart,
  formattedText,
  onModeChange,
  label = 'JSON 原文',
}: ViewerProps) {
  const canTabulate =
    node.kind === 'array' && node.children.length > 0 && node.children.every((child) => child.node.kind === 'object');
  const [mode, setMode] = useState(initialView === 'table' && !canTabulate ? 'tree' : initialView);
  const [query, setQuery] = useState('');
  const filter = query.trim().toLowerCase();
  const source = mode === 'raw' || mode === 'format';
  const displayed = useMemo(
    () => (mode === 'format' ? (formattedText ?? formatJson(text, { indent: '2' })) : text),
    [text, formattedText, mode],
  );
  return (
    <div className="structured-preview json-viewer">
      <div className="preview-toolbar json-toolbar">
        {treeOnly ? <strong>字段树</strong> : <SegmentedControl
          label="JSON 预览方式"
          value={mode}
          options={[
            { value: 'tree', label: '结构视图' },
            ...(canTabulate ? [{ value: 'table', label: '表格视图' }] : []),
            ...(format ? [{ value: 'format', label: '格式化' }] : []),
            { value: 'raw', label: '原始正文' },
          ]}
          onChange={(next) => {
            setMode(next);
            onModeChange?.(next);
            if (next === 'raw' || next === 'format') onInspect?.(undefined);
          }}
        />}
        {source ? (
          !externalCopy && (
            <button type="button" className="json-copy-text" onClick={() => onCopy(displayed)}>
              <Copy size={13} />
              复制正文
            </button>
          )
        ) : (
          <label>
            <Search size={14} />
            <input
              type="search"
              aria-label="搜索字段或值"
              placeholder="搜索字段或值…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        )}
      </div>
      {source ? (
        <div className="json-source">
          <CodeEditor label={label} value={displayed} language="json" readOnly wrap />
        </div>
      ) : mode === 'table' && canTabulate ? (
        <JsonTable key={filter} node={node} query={filter} onCopy={onCopy} onInspect={onInspect} />
      ) : (
        <JsonTree
          node={node}
          initialPointer={initialPointer}
          query={filter}
          onCopy={onCopy}
          onInspect={onInspect}
          selectedStart={selectedStart}
        />
      )}
    </div>
  );
});

// Compact contexts (for example protocol frame lists) mount the tree only when opened.
export function JsonValuePreview({ text, children }: { text: string; children: ReactNode }) {
  const node = useMemo(() => readJsonPreview(text), [text]);
  const [open, setOpen] = useState(false);
  if (!node) return <>{children}</>;
  return (
    <details className="json-value-preview" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        查看 JSON <code>{text.slice(0, 80)}</code>
      </summary>
      {open && <JsonViewer key={text} node={node} text={text} />}
    </details>
  );
}
