import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clipboard, Download, FileText } from 'lucide-react';
import ResultPager from './ResultPager';
import type { checksumRows } from './checksum-model';

export default function ChecksumList({
  report,
  page,
  change,
  copy,
  save,
  dialog,
}: {
  report: ReturnType<typeof checksumRows>;
  page: number;
  change: (page: number) => void;
  copy: (text: string) => Promise<void>;
  save: () => void;
  dialog?: boolean;
}) {
  const { rows, missing, mismatches, unlisted } = report;
  const total = rows.length - missing;
  const pages = Math.ceil(rows.length / 50);
  const start = page * 50;
  const [expanded, show] = useState<string | null>();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
    show(undefined);
  }, [page, report]);
  return (
    <section className={'report-card checksum-results' + (dialog ? ' in-dialog' : '')}>
      <header className="rp-line">
        <h2>清单文件与摘要 · {total} 项</h2>
        <div className="check-counts" aria-label="核对统计">
          <span data-warn={missing > 0}>缺少 {missing}</span>
          <span data-warn={mismatches > 0}>不一致 {mismatches}</span>
          {!!unlisted && <span>未列出 {unlisted}</span>}
        </div>
        <div className="rp-end">
          <ResultPager label="校验清单分页" jumpLabel="校验清单页码" page={page} pages={pages} onPage={change} />
        </div>
      </header>
      <div className="check-labels" aria-hidden="true">
        <span>文件</span>
        <span>大小</span>
        <span>摘要 · HEX · 完整值 64 字符</span>
        <span>状态</span>
      </div>
      <div ref={list} role="region" aria-label="文件核对清单" className="check-scroll" tabIndex={0}>
        {rows.slice(start, start + 50).map(({ name, actual, expected, status }) => {
          const open = expanded === name || (expanded === undefined && total === 1 && !!actual);
          const hex = actual?.hex || expected || '';
          return (
            <div className="check-item" key={name} data-expanded={open}>
              <button
                type="button"
                className="check-track"
                aria-expanded={open}
                onClick={() => show(open ? null : name)}
              >
                <span>
                  <FileText size={16} />
                  <b>
                    {!actual ? '缺少文件 · ' : ''}
                    {name}
                  </b>
                </span>
                <span>{actual ? actual.bytes.toLocaleString() + ' 字节' : '—'}</span>
                <code>
                  {hex.slice(0, 8)}…{hex.slice(-8)}
                  <ChevronDown size={13} />
                </code>
                <strong data-state={status}>{status}</strong>
              </button>
              {open && (
                <div className="check-full">
                  {actual && (
                    <p>
                      实际值 <code>{hex}</code>
                      <button type="button" className="text-button" onClick={() => void copy(hex)}>
                        <Clipboard size={14} />
                        复制完整值
                      </button>
                    </p>
                  )}
                  {expected && (
                    <p>
                      清单值 <code>{expected}</code>
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <footer className="rp-line">
        <span>
          {start + 1}–{Math.min(start + 50, rows.length)} 项 · 已计算 {total} 个文件
        </span>
        <button type="button" className="text-button rp-end" onClick={save}>
          <Download size={15} />
          导出 SHA256SUMS · {total} 项
        </button>
      </footer>
    </section>
  );
}
