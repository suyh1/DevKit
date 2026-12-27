import { useMemo, useState, useRef } from 'react';
import { ChevronDown, Copy, Search, CircleStop } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { usePageSlice } from './usePageSlice';
import ResultPager from './ResultPager';
import { copyText } from './motion-primitives';
import { opsRequest, isOpsDesktop } from './ops-api';
import { measureDirectoryRoom } from './directory-room';

export type PortRow = { protocol: string; address: string; port: number; pid: number; process: string };
export type PortSnapshot = { ports: PortRow[]; sampledAt: string };
export type PortQuery = { term: string; exact?: number };

export function filteredPorts(ports: PortRow[], { term, exact }: PortQuery) {
  if (exact !== undefined) return ports.filter((item) => item.port === exact);
  const needle = term.trim().toLowerCase();
  return needle
    ? ports.filter((row) => [row.port, row.pid, row.process, row.address, row.protocol].join(' ').toLowerCase().includes(needle))
    : ports;
}

export default function NetworkPorts({
  rows,
  query,
  onQuery,
  sampledAt,
  busy,
  setBusy,
  canControl,
  update,
  notify,
  error,
}: {
  rows: PortRow[];
  query: PortQuery;
  onQuery: (q: PortQuery) => void;
  sampledAt: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  canControl: boolean;
  update: (data: PortSnapshot) => void;
  notify: (value: string, failed?: boolean) => void;
  error: boolean;
}) {
  const confirm = useConfirmation();
  const results = usePageSlice(rows, JSON.stringify(query), 30);
  const [selected, select] = useState<PortRow>();
  const listing = useRef<HTMLDivElement>(null);
  const host = isOpsDesktop() ? '桌面本机' : location.host;
  const target = (row: PortRow) => [host, row.protocol, row.address, '端口 ' + row.port].join(' · ');
  const identity = (row: PortRow) => [row.process || '未知进程', 'PID ' + (row.pid || '未知')].join(' · ');
  const copy = (row: PortRow) =>
    copyText([identity(row), target(row), '采样 ' + sampledAt].join('\n')).then(
      () => notify('进程信息已复制。'),
      (reason) => notify(reason.message, true),
    );
  const choices = useMemo(
    () => results.items.map((row) => ({ row, id: JSON.stringify([row.protocol, row.address, row.port, row.pid, row.process]) })),
    [results.items],
  );
  async function stop(row: PortRow, index: number) {
    if (
      !(await confirm({
        title: '终止 ' + identity(row) + '？',
        context: '端口排查',
        detail: (
          <>
            {target(row)}
            <p>将核对监听信息后请求停止。该进程的连接可能中断。</p>
          </>
        ),
        confirm: '终止进程',
        cancel: '取消',
      }))
    )
      return;
    setBusy(true);
    notify('');
    try {
      const data = await opsRequest<{ ports: PortRow[]; exited: boolean }>('net-diag', 'kill-port', row);
      update({ ports: data.ports, sampledAt: new Date().toLocaleTimeString() });
      notify(data.exited ? 'PID ' + row.pid + ' 已退出。' : '已请求终止 PID ' + row.pid + '，进程仍未退出。');
      select(undefined);
      requestAnimationFrame(() => {
        const buttons = listing.current?.querySelectorAll<HTMLButtonElement>('.network-process-info');
        (buttons?.[Math.min(index, buttons.length - 1)] ?? listing.current)?.focus();
      });
    } catch (e) {
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="network-ports" ref={measureDirectoryRoom}>
      <div className="network-port-controls">
        <label className="ops-search">
          <Search size={14} />
          <input
            type="search"
            aria-label="搜索端口与进程"
            placeholder="端口号、PID、进程名或地址"
            value={query.term}
            onChange={(e) => {
              select(undefined);
              onQuery({ term: e.target.value });
            }}
          />
        </label>
        <span>
          {host} · {rows.length} 个监听端口
        </span>
        <ResultPager
          label="端口结果分页"
          jumpLabel="跳转到端口页"
          {...results}
          onPage={(page) => {
            select(undefined);
            results.onPage(page);
          }}
        />
      </div>
      <div className="port-results" key={JSON.stringify([query, results.page])} tabIndex={0} aria-label="端口与进程查询结果" ref={listing}>
        {!!rows.length && (
          <div className="network-port-labels">
            <span>端口</span>
            <span>进程</span>
            <span>PID</span>
            <span>操作</span>
          </div>
        )}
        {choices.map(({ row, id }, index) => {
          const open = selected === row;
          return (
            <article
              key={id + '-' + index}
              className="network-port-row"
              data-open={open}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && open) {
                  e.preventDefault();
                  e.stopPropagation();
                  select(undefined);
                  e.currentTarget.querySelector<HTMLButtonElement>('.network-process-info')?.focus();
                }
              }}
            >
              <strong>{row.port}</strong>
              <b>{row.process || '未知进程'}</b>
              <code>{row.pid || '—'}</code>
              <div className="network-port-actions">
                <button
                  className="text-button"
                  aria-label={'复制进程信息 ' + identity(row)}
                  title="复制进程信息"
                  onClick={() => void copy(row)}
                >
                  <Copy size={14} />
                  <span>复制进程信息</span>
                </button>
                <button
                  className="text-button network-process-info"
                  aria-expanded={open}
                  onClick={(e) => {
                    select(open ? undefined : row);
                    const parent = e.currentTarget.closest('article');
                    if (!open) requestAnimationFrame(() => parent?.scrollIntoView({ block: 'nearest' }));
                  }}
                >
                  {open ? '收起' : '详情'}
                  <ChevronDown size={13} />
                </button>
              </div>
              <small>
                {row.protocol} · {row.address} · 采样 {sampledAt}
              </small>
              {open && (
                <div className="network-port-detail">
                  <span>
                    {identity(row)}
                    <br />
                    {target(row)}
                  </span>
                  {canControl && row.pid > 4 ? (
                    <button className="secondary-button" disabled={busy} onClick={() => void stop(row, index)}>
                      <CircleStop size={14} />
                      终止进程
                    </button>
                  ) : (
                    <span>{canControl ? '系统进程或无法获取进程标识。' : '终止进程需要运行控制权限。'}</span>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {!rows.length && !error && (
          <div className="ops-empty">{query.exact === undefined ? '未找到匹配的监听端口。' : `当前未发现监听 ${query.exact} 的进程。`}</div>
        )}
      </div>
    </section>
  );
}
