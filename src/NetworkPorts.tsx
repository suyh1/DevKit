import { useEffect, useMemo, useState, useRef } from 'react';
import { ChevronDown, Copy, Search, CircleStop } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { usePageSlice } from './usePageSlice';
import ResultPager from './ResultPager';
import { copyText } from './motion-primitives';
import { opsRequest, isOpsDesktop } from './ops-api';
import { measureDirectoryRoom } from './directory-room';

export type PortRow = { protocol: string; address: string; port: number; pid: number; process: string };
export type PortSnapshot = {
  ports: PortRow[]; sampledAt: string; sampleId?: string; sampleState?: 'complete' | 'partial' | 'failed';
  warning?: string; coverage?: string; validForMs?: number; expiresAt?: number;
};
export type PortQuery = { term: string; exact?: number };

export function nextSnapshot(previous: PortSnapshot, sample: PortSnapshot): PortSnapshot {
  if (sample.sampleState === 'failed') return {
    ...previous, sampleState: 'failed', sampleId: undefined, warning: sample.warning,
  };
  if (!sample.sampleState || !sample.sampledAt || !sample.sampleId) return {
    ports: sample.ports, sampledAt: sample.sampledAt || '', sampleState: 'partial',
    warning: '主机没有提供完整采集状态，更新主机服务后可核对进程。',
  };
  return { ...sample, expiresAt: Date.now() + (sample.validForMs ?? 120_000) };
}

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
  snapshot,
  busy,
  setBusy,
  canControl,
  update,
  notify,
  refresh,
}: {
  rows: PortRow[];
  query: PortQuery;
  onQuery: (q: PortQuery) => void;
  snapshot: PortSnapshot;
  busy: boolean;
  setBusy: (value: boolean) => void;
  canControl: boolean;
  update: (data: PortSnapshot) => void;
  notify: (value: string, failed?: boolean) => void;
  refresh: () => void;
}) {
  const confirm = useConfirmation();
  const results = usePageSlice(rows, JSON.stringify(query), 30);
  const [selected, select] = useState<PortRow>();
  const listing = useRef<HTMLDivElement>(null);
  const host = isOpsDesktop() ? '桌面本机' : location.host;
  const { sampleState, sampleId } = snapshot;
  const sampledAt = snapshot.sampledAt ? new Date(snapshot.sampledAt).toLocaleString() : '未知';
  const [, refreshAge] = useState(0);
  const expired = sampleState === 'complete' && !!snapshot.expiresAt && snapshot.expiresAt <= Date.now();
  useEffect(() => {
    if (!snapshot.expiresAt || expired || sampleState !== 'complete') return;
    const timer = setTimeout(() => refreshAge(value => value + 1), snapshot.expiresAt - Date.now() + 1);
    return () => clearTimeout(timer);
  }, [snapshot.expiresAt, expired, sampleState]);
  const verified = sampleState === 'complete' && !!sampleId && !expired;
  const stale = sampleState === 'failed' || expired;
  const target = (row: PortRow) => [host, row.protocol, row.address, '端口 ' + row.port].join(' · ');
  const identity = (row: PortRow) => [row.process || '未知进程', 'PID ' + (row.pid || '未知')].join(' · ');
  const copy = (row: PortRow) =>
    copyText([identity(row), target(row), '采样 ' + sampledAt, ...(verified ? [] : ['仅供参考'])].join('\n')).then(
      () => notify('进程信息已复制。'),
      (reason) => notify(reason.message, true),
    );
  const choices = useMemo(
    () => results.items.map((row) => ({ row, id: JSON.stringify([row.protocol, row.address, row.port, row.pid, row.process]) })),
    [results.items],
  );
  async function stop(row: PortRow, index: number) {
    if (!verified || busy || !canControl || !row.process) return;
    setBusy(true);
    notify('正在核对最新监听信息和进程身份…');
    try {
      const check = await opsRequest<{ ticket: string; verifiedAt: string }>('net-diag', 'check-port', { ...row, sampleId });
      notify('');
      if (!(await confirm({
        title: '终止 ' + identity(row) + '？',
        context: '端口排查',
        detail: (
          <>
            {target(row)}
            <p>采样于 {sampledAt}，已于 {new Date(check.verifiedAt).toLocaleTimeString()} 核对进程身份。</p>
            <p>确认后再次核对监听与进程启动身份。该进程的连接可能中断。</p>
          </>
        ),
        confirm: '终止进程',
        cancel: '取消',
      }))) return;
      const data = await opsRequest<PortSnapshot & { exited: boolean }>('net-diag', 'kill-port', { ...row, sampleId, ticket: check.ticket });
      update(data);
      notify(data.exited ? 'PID ' + row.pid + ' 已退出。' : '已请求终止 PID ' + row.pid + '，进程仍未退出。');
      select(undefined);
      requestAnimationFrame(() => {
        const buttons = listing.current?.querySelectorAll<HTMLButtonElement>('.network-process-info');
        (buttons?.[Math.min(index, buttons.length - 1)] ?? listing.current)?.focus();
      });
    } catch (e) {
      update({ ports: [], sampledAt: '', sampleState: 'failed', warning: (e as Error).message });
      notify('');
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
            placeholder="端口、PID、进程或地址"
            value={query.term}
            onChange={(e) => {
              select(undefined);
              onQuery({ term: e.target.value });
            }}
          />
        </label>
        <span>
          {host} · {stale ? '上次结果' : '匹配'} {rows.length} 项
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
      {sampleState && <div className="network-sample" role={verified ? 'status' : 'alert'}>
        <span>{verified ? '采集完整' : expired ? '采样已过期' : stale ? '采集失败' : '仅获取部分信息'}
          {snapshot.coverage && ' · ' + snapshot.coverage}
          {snapshot.sampledAt && (stale ? ' · 上次采样 ' : ' · 采样 ') + sampledAt}
        </span>
        {!verified && <>
          <span>{snapshot.warning} {stale && '旧数据仅供参考。'}无法判断{query.exact ? '端口 ' + query.exact : '全部端口'}的监听状态，暂不能终止进程。</span>
          <button className="text-button" disabled={busy} onClick={refresh}>重新采集</button>
        </>}
      </div>}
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
                  {canControl && row.pid > 4 && row.process ? (
                    <button className="secondary-button" disabled={busy || !verified} onClick={() => void stop(row, index)}>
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
        {!rows.length && verified && !busy && (
          <div className="ops-empty">{query.exact === undefined ? '未找到匹配的监听端口。' : `当前未发现监听 ${query.exact} 的进程。`}</div>
        )}
      </div>
    </section>
  );
}
