import { useFileAssignment } from '../ToolFileAssignment';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftRight, Copy, Download, FileArchive, Play } from 'lucide-react';
import LocalFilePicker from '../LocalFilePicker';
import { saveBlob } from '../files';
import { copyText } from '../motion-primitives';
import { MotionButton } from '../Motion';
import { canFocusResult, useContentWidth } from '../surface-layout';
import { type FileReport } from './file-analysis';
import { archiveStates, comparisonCsv, crcList, explainComparison, type ArchivePath } from './archive-comparison';
import { csv } from './csv';
import { reportTable } from './report-model';
import { ReportCard, useSorting, usePages } from './ReportControls';
import './reports.css';
import './zip-desk.css';

type Props = {
  file?: File;
  right?: File;
  report?: FileReport;
  error: string;
  busy: boolean;
  pick: (file: File | undefined, other?: boolean) => void;
  run: () => void;
  cancel: () => void;
  headingActions?: ReactNode;
};
function bytes(value: number) {
  return value.toLocaleString() + ' 字节';
}
function kind(path: string) {
  const tail = path.split('/').at(-1) ?? '';
  const ext = tail.lastIndexOf('.') > 0 ? tail.split('.').at(-1)?.toUpperCase() : '';
  return ext === 'MD' ? 'Markdown' : ext || '文件';
}

function ZipResults({ report, file, right }: { report: FileReport; file: File; right?: File }) {
  const paths = report.archive;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [selected, select] = useState<string>();
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const item of paths ?? []) result.set(item.state, (result.get(item.state) ?? 0) + 1);
    return result;
  }, [paths]);
  const { header, rows: single } = useMemo(() =>
    paths ? { header: [], rows: [] } : reportTable(report.rows), [report, paths]);
  const { head, order } = useSorting();
  const search = query.trim().toLowerCase();
  const matches = useMemo(() => {
    const state = (item: ArchivePath) => archiveStates.indexOf(item.state);
    return (
      paths
        ?.filter((item) => (!filter || item.state === filter) && item.path.toLowerCase().includes(search))
        .sort((a, b) => state(a) - state(b)) ?? []
    );
  }, [paths, filter, search]);
  const ordered = order(
    matches,
    (x, col) => [x.state, x.path, x.before, x.after, x.after - x.before, crcList(x.oldCrc)][col],
  );
  const inventory = order(
    single.filter((row) => row[0].toLowerCase().includes(search)),
    (row, col) => [row[0], kind(row[0]), Number(row[1]), Number(row[2]), row[3], Number(row[5])][col],
  );
  const pages = usePages(ordered, 11, filter + '\n' + query, '压缩包对比');
  const list = usePages(inventory, 25, query, '文件清单');
  const current =
    pages.visible.find((row) => row.path === selected) ??
    pages.visible.find((row) => row.state === '变更') ??
    pages.visible[0];
  const detail = useRef<HTMLElement>(null);
  const table = useRef<HTMLDivElement>(null);
  const total = paths?.length ?? single.length;
  const changed = total - (counts.get('相同') ?? 0);
  const scope = paths ? '差异' : '清单';
  const filename = file.name.replace(/\.[^.]+$/, '').slice(0, 120);
  const count = paths ? ordered.length : inventory.length;
  useEffect(() => {
    table.current?.scrollTo(0, 0);
  }, [filter, query, pages.page, list.page]);
  async function download(range: 'default' | 'all' | 'filtered' = 'default') {
    setMessage('');
    setProblem('');
    const title = range === 'filtered' ? '压缩包筛选-' + count + '条'
      : range === 'all' ? '压缩包完整对照' : '压缩包' + scope;
    try {
      const text = range === 'filtered'
        ? paths ? comparisonCsv(ordered) : csv([header, ...inventory])
        : paths && range === 'all' ? comparisonCsv(paths) : report.rows;
      const result = await saveBlob(
        new Blob([text], { type: 'text/csv;charset=utf-8' }),
        filename + '-' + title + '.csv',
      );
      setMessage(result);
    } catch (e) {
      setProblem((e as Error).message);
    }
  }
  async function copy(value: string, label: string) {
    setProblem('');
    try {
      await copyText(value);
      setMessage('已复制' + label);
    } catch {
      setProblem('复制失败，请手动选择文本。');
    }
  }
  const actions = (
    <>
      <input
        type="search"
        aria-label="筛选路径"
        placeholder="筛选路径"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {paths && (
        <div className="zip-states" role="group" aria-label="筛选状态">
          {['', ...archiveStates]
            .filter((state) => !state || counts.has(state))
            .map((state) => (
              <button type="button" key={state} aria-pressed={filter === state} onClick={() => setFilter(state)}>
                {state || '全部'} {counts.get(state) ?? total}
              </button>
            ))}
        </div>
      )}
    </>
  );
  const footer = (
    <>
      <span>
        {count} / {total} {paths ? '条路径' : '个文件'}
      </span>
      {paths ? pages.pager : list.pager}
      {!!(filter || search) && <button type="button" className="secondary-button" disabled={!count}
        onClick={() => download('filtered')}>导出当前筛选 CSV · 共 {count} 条</button>}
      <button type="button" className="text-button rp-end" onClick={() => copy(report.rows, scope)}>
        <Copy size={15} />
        复制{scope} · {paths ? changed : total} 条
      </button>
      <button type="button" className="text-button" onClick={() => download()}>
        <Download size={15} />
        下载{scope} CSV · {paths ? changed : total} 条
      </button>
      {paths && (
        <button type="button" className="text-button" onClick={() => download('all')}>
          完整对照 CSV · {total} 条
        </button>
      )}
    </>
  );
  function state(row: ArchivePath) {
    const same = crcList(row.oldCrc) === crcList(row.newCrc);
    return row.oldCrc.length === 1 && row.newCrc.length === 1 ? (same ? '相同' : '不同') : '—';
  }
  return (
    <>
      <div className="zip-result-grid" data-pair={!!paths}>
        <ReportCard
          className="rp-output zip-inventory"
          title={paths ? '文件对照' : '文件清单'}
          subtitle={paths ? total + ' 条路径' : report.summary}
          actions={actions}
          footer={footer}
        >
          <div
            className="rp-table"
            ref={table}
            onFocus={(e) => {
              const scroller = e.currentTarget;
              if (scroller.scrollWidth > scroller.clientWidth && e.target !== scroller) {
                e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              }
            }}
          >
            {!count ? (
              <p>{total ? '没有匹配的路径。' : '压缩包中没有文件。'}</p>
            ) : paths ? (
              <table aria-label="压缩包路径对照">
                <thead>
                  <tr>
                    {['状态', '文件名', '旧字节', '新字节', '差额', 'CRC32'].map((label, i) =>
                      head(label, i, i >= 2 && i < 5),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {pages.visible.map((row) => {
                    const delta = row.after - row.before;
                    return (
                      <tr key={row.path} data-selected={current === row} onClick={() => select(row.path)}>
                        <td>
                          <span className="zip-state" data-value={row.state}>
                            {row.state}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="zip-path"
                            title={row.path}
                            aria-label={'查看 ' + row.path}
                            aria-pressed={current === row}
                            onClick={() => select(row.path)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && current === row && detail.current) {
                                e.preventDefault();
                                detail.current.focus();
                              }
                            }}
                          >
                            {row.path.split('/').at(-1)}
                          </button>
                        </td>
                        <td data-number>{row.oldCrc.length ? row.before.toLocaleString() : '—'}</td>
                        <td data-number>{row.newCrc.length ? row.after.toLocaleString() : '—'}</td>
                        <td data-number>
                          {delta > 0 ? '+' : ''}
                          {delta.toLocaleString()}
                        </td>
                        <td>{state(row)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <table aria-label="压缩包文件清单">
                <thead>
                  <tr>
                    {['路径', '格式', '原始字节', '压缩字节', 'CRC32', '同名数'].map((label, i) =>
                      head(label, i, [2, 3, 5].includes(i)),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {list.visible.map((row, i) => (
                    <tr key={i}>
                      <td>
                        <span>{row[0]}</span>
                        {row[4] === 'Manifest' && <span className="rp-tag">Manifest</span>}
                      </td>
                      <td>{kind(row[0])}</td>
                      <td data-number>{Number(row[1]).toLocaleString()}</td>
                      <td data-number>{Number(row[2]).toLocaleString()}</td>
                      <td>
                        <code>{row[3].toUpperCase()}</code>
                      </td>
                      <td data-number>{row[5]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </ReportCard>
        {current && right && (
          <aside ref={detail} tabIndex={-1} className="report-card zip-reason" aria-label="选中路径详情">
            <header className="rp-line">
              <span className="zip-state" data-value={current.state}>
                {current.state}
              </span>
              <h2>{current.path.split('/').at(-1)}</h2>
            </header>
            <dl>
              <div>
                <dt>完整路径</dt>
                <dd>{current.path}</dd>
              </div>
              {[file, right].map((source, i) => {
                const values = i ? current.newCrc : current.oldCrc;
                return (
                  <div key={i}>
                    <dt>
                      {i ? '新包' : '旧包'} · {source.name}
                    </dt>
                    <dd>{values.length ? bytes(i ? current.after : current.before) : '无此路径'}</dd>
                    {!!values.length && (
                      <dd>
                        CRC32　<code>{crcList(values)}</code>
                      </dd>
                    )}
                  </div>
                );
              })}
            </dl>
            <p>{explainComparison(current)}</p>
            <footer className="rp-line">
              <button type="button" className="text-button" onClick={() => copy(current.path, '完整路径')}>
                <Copy size={15} />
                复制完整路径
              </button>
            </footer>
          </aside>
        )}
      </div>
      {!!message && (
        <p className="rp-scope" role="status">
          {message}
        </p>
      )}
      {!!problem && (
        <div className="task-error" role="alert">
          {problem}
        </div>
      )}
    </>
  );
}

export default function ZipDesk({ file, right, report, run, error, busy, cancel, pick, headingActions }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const width = useContentWidth(panel);
  const compact = width > 0 && width < 900;
  const output = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<'input' | 'output'>('input');
  const action = right ? '对比压缩包' : '查看文件清单';
  function resultFocus(force = false) {
    const box = output.current;
    if (!box || !box.getClientRects().length) return;
    const rect = box.getBoundingClientRect();
    if (force || rect.top > window.innerHeight - 154 || rect.top < 0) {
      box.focus({ preventScroll: true });
      box.scrollIntoView({ block: 'start' });
    }
    setSide('output');
  }
  useEffect(() => {
    if (!report && !error) {
      setSide('input');
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (canFocusResult(panel.current)) resultFocus(compact);
    });
    return () => cancelAnimationFrame(frame);
  }, [report, error]);
  const assignFiles = useFileAssignment();
  async function drop(files: File[], other = false) {
    if (!files.length || busy) return;
    const [first, second] = await assignFiles(files, ['左侧 · 基准包', '右侧 · 新包']);
    if (first) pick(first, second ? false : other);
    if (second) pick(second, true);
  }
  function source(other: boolean) {
    const selected = other ? right : file;
    const role = other ? '新包' : right ? '旧包' : '基准包';
    const label = other ? '第二个压缩包' : '第一个压缩包';
    return (
      <div
        className="zip-source rp-line"
        data-selected={!!selected}
        onDrop={(e) => {
          e.stopPropagation();
          e.preventDefault();
          drop(Array.from(e.dataTransfer.files), other);
        }}
      >
        {selected && (
          <>
            <FileArchive size={17} />
            <span>{role}</span>
            <strong title={selected.name}>{selected.name}</strong>
            <small>{bytes(selected.size)}</small>
          </>
        )}
        <LocalFilePicker
          showSelection={false}
          accept=".zip,.jar"
          disabled={busy}
          label={selected ? '更换' + role : other ? '添加对比' : '选择' + label}
          hint={!other && !selected ? '基准包 · 可按旧包、新包的顺序拖入两份 ZIP / JAR，每份最多 128 MiB' : undefined}
          onFiles={(files) => drop(files, other)}
        />
        {selected && (
          <button type="button" className="text-button" onClick={() => pick(undefined, other)} disabled={busy}>
            移除{role}
          </button>
        )}
      </div>
    );
  }
  return (
    <div
      ref={panel}
      data-compact={compact || undefined}
      className="report-desk zip-desk"
      data-file-tool="zip-inventory"
      data-local-run
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return;
        e.preventDefault();
        if (file && !busy && !e.repeat) run();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        drop(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="rp-scroll">
        <div ref={first} tabIndex={-1} className="rp-line zip-sources">
          {source(false)}
          {(file || right) && source(true)}
          {file && right && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                pick(right);
                pick(file, true);
              }}
            >
              <ArrowLeftRight size={15} />
              交换
            </button>
          )}
          <div className="rp-end rp-line file-run-actions">
            {headingActions}
            {busy ? (
              <button type="button" className="secondary-button" onClick={cancel}>
                取消处理
              </button>
            ) : (
              <MotionButton className="run-button" disabled={!file} onClick={run}>
                <Play size={15} />
                {action}
              </MotionButton>
            )}
          </div>
        </div>
        {(busy || error || report) && (
          <div tabIndex={-1} ref={output} className="rp-flow">
            {busy && <p role="status">正在读取压缩包目录…</p>}
            {error && (
              <div className="task-error" role="alert">
                {error}
                <button type="button" onClick={run}>
                  重试
                </button>
              </div>
            )}
            {report && file && <ZipResults report={report} file={file} right={right} />}
          </div>
        )}
        <details className="rp-inline">
          <summary>文件格式与使用说明</summary>
          <p>
            仅在本机读取 ZIP 或 JAR 中央目录，不解压文件。单份上限 128 MiB，暂不支持分卷归档或
            ZIP64。两份文件按路径、大小和 CRC32 对照。CRC32 不能证明文件完全一致。
          </p>
        </details>
      </div>
      {compact && (
        <nav className="rp-shortcuts" aria-label="压缩包快捷操作">
          <button
            type="button"
            aria-pressed={side === 'input'}
            onClick={() => {
              setSide('input');
              first.current?.focus();
              first.current?.scrollIntoView({ block: 'start' });
            }}
          >
            当前压缩包
          </button>
          {busy ? (
            <button type="button" onClick={cancel}>
              取消处理
            </button>
          ) : (
            <button
              type="button"
              disabled={!file}
              aria-pressed={side === 'output'}
              onClick={() => (report ? resultFocus(true) : run())}
            >
              {report ? (right ? '文件对照' : '文件清单') : action}
            </button>
          )}
        </nav>
      )}
    </div>
  );
}
