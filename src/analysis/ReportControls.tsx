import { inputLabel } from '../task-input';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Download, FileUp, PencilLine, X } from 'lucide-react';
import ActionPopover from '../ActionPopover';
import ResultPager from '../ResultPager';
import { Modal } from '../project-components';
import { fieldText } from './tabular';
import { chosenFields, type SourceRow, type SourceTable } from './report-model';
import { useReport, type Side } from './report-context';

export function ReportCard({
  title,
  subtitle,
  actions,
  children,
  footer,
  className = '',
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section className={'report-card ' + className} tabIndex={className.includes('rp-output') ? -1 : undefined}>
      <header className="rp-line">
        <h2>{title}</h2>
        {subtitle && <span>{subtitle}</span>}
        {actions && <div className="rp-line rp-end">{actions}</div>}
      </header>
      {children}
      {footer && <footer className="rp-line">{footer}</footer>}
    </section>
  );
}

export function ExportReport({ label }: { label?: string } = {}) {
  const { ready, download, exportLabel } = useReport();
  return (
    <button type="button" className="text-button" disabled={!ready} onClick={download}>
      <Download size={15} />
      {label || exportLabel}
    </button>
  );
}
export function EditLink({ side = 'input', label = '编辑源表', line }: { side?: Side; label?: string; line?: number }) {
  const { editSource } = useReport();
  return (
    <button type="button" className="text-button" onClick={() => editSource(side, line)}>
      <PencilLine size={14} />
      {label}
    </button>
  );
}
export function ImportLink({ side, label }: { side: Side; label: string }) {
  const { importFile, disabled } = useReport();
  return (
    <button type="button" className="text-button" disabled={disabled} onClick={() => importFile(side)}>
      <FileUp size={14} />
      {label}
    </button>
  );
}

export function FieldPicker({ label, header, other }: { label: string; header: string[]; other?: string[] }) {
  const {
    task: { options },
    option,
    disabled,
  } = useReport();
  const keys = chosenFields(options.keys ?? '');
  const remove = (name: string) => option({ keys: fieldText(keys.filter((h) => h !== name)) });
  const missing = keys.filter(
    (key) => (header.length && !header.includes(key)) || (other?.length && !other.includes(key)),
  );
  return (
    <ActionPopover
      keepOpen
      className="rp-field-picker"
      triggerClassName="secondary-button"
      label={label + ' · ' + (keys.join(' + ') || '选择字段')}
      trigger={
        <>
          {label}
          <strong>{keys.join(' + ') || '选择字段'}</strong>
          <ChevronDown size={14} />
        </>
      }
    >
      <fieldset disabled={disabled}>
        <legend>按选择顺序组合{label}</legend>
        {!!keys.length && (
          <ol aria-label="已选字段顺序">
            {keys.map((name, i) => (
              <li key={name}>
                <span>
                  {i + 1}　{name}
                </span>
                <button
                  type="button"
                  className="icon-button"
                  disabled={!i}
                  aria-label={'前移字段 ' + name}
                  onClick={() => {
                    const ordered = keys.slice();
                    [ordered[i - 1], ordered[i]] = [name, ordered[i - 1]];
                    option({ keys: fieldText(ordered) });
                  }}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={'移除字段 ' + name}
                  onClick={() => remove(name)}
                >
                  <X size={14} />
                </button>
              </li>
            ))}
          </ol>
        )}
        {!!missing.length && <p className="rp-warn">缺少字段 {missing.join('、')}</p>}
        <div className="rp-fields">
          {header.map((h, i) => (
            <label key={i}>
              <input
                type="checkbox"
                checked={keys.includes(h)}
                onChange={(e) => (e.target.checked ? option({ keys: fieldText([...keys, h]) }) : remove(h))}
              />
              <span>
                {h}
                {other?.length && !other.includes(h) ? '（待核对表缺少）' : ''}
              </span>
            </label>
          ))}
        </div>
        <details open={!header.length || undefined}>
          <summary>手工输入</summary>
          <label>
            {label}（逗号分隔）
            <input
              aria-label={'手工输入' + label}
              value={options.keys ?? ''}
              onChange={(e) => option({ keys: e.target.value })}
            />
          </label>
        </details>
      </fieldset>
    </ActionPopover>
  );
}

const collator = new Intl.Collator('zh-CN', { numeric: true });
export function useSorting(initial = { column: -1, desc: false }) {
  const [sort, setSort] = useState(initial);
  function head(label: string, column: number, numeric = false) {
    const current = sort.column === column;
    return (
      <th
        key={column}
        scope="col"
        data-number={numeric}
        aria-sort={current ? (sort.desc ? 'descending' : 'ascending') : undefined}
      >
        <button
          type="button"
          aria-label={'按' + label + '排序'}
          onClick={() => setSort({ column, desc: current && !sort.desc })}
        >
          {label}
          {current ? sort.desc ? <ArrowDown size={13} /> : <ArrowUp size={13} /> : null}
        </button>
      </th>
    );
  }
  function order<T>(rows: T[], get: (row: T, col: number) => string | number | undefined) {
    if (sort.column < 0) return rows;
    return rows.slice().sort((a, b) => {
      const x = get(a, sort.column),
        y = get(b, sort.column);
      const comparison =
        typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x ?? ''), String(y ?? ''));
      return sort.desc ? -comparison : comparison;
    });
  }
  return { sort, head, order };
}

export function usePages<T>(rows: T[], size = 50, resetKey?: string, name = '结果') {
  const [position, go] = useState({ page: 0, resetKey });
  const pages = Math.ceil(rows.length / size);
  const page = position.resetKey === resetKey ? Math.max(0, Math.min(pages - 1, position.page)) : 0;
  const start = page * size;
  const change = (value: number) => go({ page: value, resetKey });
  useEffect(() => {
    if (position.page !== page || position.resetKey !== resetKey) go({ page, resetKey });
  }, [page, resetKey, position.page, position.resetKey]);
  const pager =
    pages > 1 ? (
      <ResultPager page={page} pages={pages} onPage={change} label={name + '分页'} jumpLabel={name + '页码'} />
    ) : null;
  return { page, change, visible: rows.slice(start, start + size), pages, pager, start };
}

export function RecordDetail({
  title,
  subtitle,
  close,
  children,
  summary,
}: {
  title: string;
  subtitle?: string;
  close: () => void;
  children: ReactNode;
  summary?: ReactNode;
}) {
  const opener = useRef(document.activeElement);
  useLayoutEffect(
    () => () => {
      const target = opener.current;
      requestAnimationFrame(() => {
        if (target instanceof HTMLElement && target.isConnected && !target.closest('[hidden],[inert]')) {
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      });
    },
    [],
  );
  return (
    <Modal
      title={title}
      className="report-detail"
      close={close}
      closeLabel="关闭记录详情"
      footer={
        <footer>
          <button className="secondary-button" onClick={close}>
            关闭记录详情
          </button>
        </footer>
      }
    >
      {(subtitle || summary) && (
        <div className="rp-detail-top">
          {subtitle && <strong>{subtitle}</strong>}
          {summary}
        </div>
      )}
      <div className="rp-detail-content">{children}</div>
    </Modal>
  );
}

export function Fields({ header, values }: { header: string[]; values: string[] }) {
  return (
    <dl className="rp-values">
      {Array.from({ length: Math.max(header.length, values.length) }, (_, i) => (
        <div key={i} data-long={values[i]?.length > 80 || /[\r\n]/.test(values[i] ?? '')}>
          <dt>{header[i] || '第 ' + (i + 1) + ' 列'}</dt>
          <dd>{values[i] === undefined ? '缺失' : values[i] === '' ? '空值' : values[i]}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SourceGrid({
  data,
  selected,
  label,
  onSelect,
  start = 2,
  numbered = false,
  sortable = false,
  issues = false,
}: {
  data: SourceTable;
  selected?: Set<number>;
  label: string;
  onSelect?: (n: number) => void;
  start?: number;
  numbered?: boolean;
  sortable?: boolean;
  issues?: boolean;
}) {
  const { sort, head, order } = useSorting();
  const source = useMemo(() => data.rows.map((cells, index) => ({ cells, number: index + start })), [data, start]);
  const ordered = useMemo(() => order(source, (row, c) => (c === -2 ? row.number : row.cells[c])), [source, sort]);
  const { visible, pager, change, page } = usePages(ordered, 50, undefined, label);
  const selectedId = selected?.values().next().value;
  const scroll = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<SourceRow>();
  useLayoutEffect(() => {
    if (selectedId == null) return;
    const index = ordered.findIndex((row) => row.number === selectedId);
    if (index !== -1) change(Math.floor(index / 50));
  }, [selectedId, ordered]);
  useLayoutEffect(() => {
    const box = scroll.current;
    if (!box) return;
    const row = box.querySelector<HTMLTableRowElement>('tr[data-selected=true]');
    box.scrollTop = row ? Math.max(0, row.offsetTop - (box.clientHeight - row.offsetHeight) / 2) : 0;
  }, [selectedId, page, ordered]);
  const wide = data.header.length > 4;
  function toggle(row: SourceRow) {
    setOpened(opened === row ? undefined : row);
    onSelect?.(row.number);
  }
  const fits = opened && !wide && !opened.cells.some((v) => v.length > 80 || /[\r\n]/.test(v));
  return (
    <>
      <div className="rp-table rp-source" ref={scroll} role="region" aria-label={label}>
        <table>
          <thead>
            <tr>
              {numbered && (sortable ? head('行', -2) : <th>行</th>)}
              {data.header.map((key, i) =>
                sortable ? (
                  head(key, i, /金额|价格|数量|合计/.test(key))
                ) : (
                  <th key={i} data-number={/金额|价格|数量|合计/.test(key)}>
                    {key}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.number} data-selected={!!selected?.has(row.number)}>
                {numbered && <td>{row.number}</td>}
                {Array.from({ length: Math.max(data.header.length, row.cells.length) }, (_, i) => {
                  const value = row.cells[i];
                  return (
                    <td
                      key={i}
                      data-number={/金额|价格|数量|合计/.test(data.header[i] ?? '')}
                      data-problem={issues && (value === undefined || !value.trim())}
                    >
                      {!i && onSelect ? (
                        <button
                          className="text-button"
                          onClick={() => toggle(row)}
                          aria-expanded={opened === row}
                          aria-label={'查看' + label + '第 ' + row.number + ' 行'}
                        >
                          {value || '空值'}
                        </button>
                      ) : value === undefined ? (
                        '缺失'
                      ) : value === '' ? (
                        '空值'
                      ) : (
                        value
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pager}
      {opened &&
        (fits ? (
          <Fields header={data.header} values={opened.cells} />
        ) : (
          <RecordDetail
            title="记录详情"
            subtitle={opened.cells[0] + ' · 第 ' + opened.number + ' 行'}
            close={() => setOpened(undefined)}
          >
            <Fields header={data.header} values={opened.cells} />
          </RecordDetail>
        ))}
    </>
  );
}

export function DocumentName({ name, label, encoding }: { name?: string; label: string; encoding?: string }) {
  if (!name) return null;
  return (
    <details className="rp-file">
      <summary title={name}>
        <FileUp size={14} />
        <strong>{name}</strong>
        <ChevronDown size={14} />
      </summary>
      <div>
        {label}　{name} · {encoding || '文本'}
      </div>
    </details>
  );
}

export function PairFiles({ labels, summary }: { labels: [string, string]; summary: [ReactNode, ReactNode] }) {
  const { task, importFile, editSource, disabled } = useReport();
  return (
    <div className="rp-pair-files">
      {labels.map((label, i) => {
        const side = i ? 'target' : 'input',
          title = inputLabel(task, !!i);
        return (
          <div key={side} className="rp-line">
            <button
              type="button"
              disabled={disabled}
              className="text-button"
              aria-label={'导入' + label}
              onClick={() => importFile(side)}
            >
              <FileUp size={14} />
              {label}
            </button>
            {title && (
              <DocumentName label={label} encoding={i ? task.options.targetEncoding : task.encoding} name={title} />
            )}
            <span>{summary[i]}</span>
            <button type="button" className="text-button" aria-label={'编辑' + label} onClick={() => editSource(side)}>
              编辑
            </button>
          </div>
        );
      })}
    </div>
  );
}
