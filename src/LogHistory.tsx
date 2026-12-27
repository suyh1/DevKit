import { useEffect, useRef, useState } from 'react';
import { Modal } from './project-components';
import { canExportLogs, logsRequest, type LogSource } from './logs-api';
import { saveText } from './files';
import './log-history.css';

type FileInfo = { name: string; size: number };
type Plan = { ticket: string; files: FileInfo[]; warnings: string[] };
type Match = {
  file: string;
  line: number;
  relative: boolean;
  time: string | null;
  text: string;
  before: string[];
  after: string[];
};
type Page = {
  page: number;
  pageSize: number;
  total: number;
  warnings: string[];
  results: Match[];
  coverage: (FileInfo & { read: number; from: string | null; to: string | null; offset: number })[];
};
const display = (x: string | null) => (x ? new Date(x).toLocaleString() : '时间未知');
const bytes = (n: number) => n.toLocaleString() + ' 字节';
function cancel(ticket?: string) {
  if (ticket) void logsRequest('read', { history: { op: 'cancel', ticket } }).catch(() => {});
}
export function LogHistory({ source, close }: { source: LogSource; close: () => void }) {
  const [keyword, search] = useState(''),
    [from, start] = useState(''),
    [to, end] = useState('');
  const [plan, preview] = useState<Plan>(),
    [page, result] = useState<Page>(),
    [busy, working] = useState(false),
    [message, note] = useState('');
  const previewButton = useRef<HTMLButtonElement>(null);
  const seq = useRef(0),
    ticket = useRef(''),
    list = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      ++seq.current;
      cancel(ticket.current);
    },
    [],
  );
  function reset() {
    ++seq.current;
    cancel(ticket.current);
    ticket.current = '';
    working(false);
    result(undefined);
    preview(undefined);
    note('');
  }
  async function run(op: 'preview' | 'search' | 'page' | 'export', index = 0) {
    if (op === 'preview') reset();
    const n = ++seq.current;
    working(true);
    note('');
    try {
      const { history } = await logsRequest<{ history: Plan | Page | { text: string } }>(op === 'export' ? 'export' : 'read', {
        sources: [{ id: source.id }],
        history: {
          op: op === 'export' ? 'page' : op,
          keyword,
          from: from ? new Date(from).toISOString() : undefined,
          to: to ? new Date(to).toISOString() : undefined,
          ticket: ticket.current,
          page: index,
        },
      });
      if (n !== seq.current) {
        if ('ticket' in history) cancel(history.ticket);
        return;
      }
      if ('ticket' in history) {
        ticket.current = history.ticket;
        preview(history);
      } else if ('text' in history) {
        if (!canExportLogs()) throw Error('日志导出权限已变更。');
        const saved = await saveText(
          history.text,
          '历史日志-' + new Date().toLocaleDateString('sv-SE') + '-第' + (index + 1) + '页.txt',
        );
        if (n === seq.current) note(saved);
      } else {
        result(history);
        requestAnimationFrame(() => {
          if (list.current) {
            list.current.scrollTop = 0;
            list.current.focus();
          }
        });
      }
    } catch (e) {
      if (n === seq.current) {
        const reason = (e as Error).message;
        if (op !== 'export' || /过期|失效|重新预览/.test(reason)) {
          reset();
          requestAnimationFrame(() => previewButton.current?.focus());
        }
        note(reason);
      }
    } finally {
      if (n === seq.current) working(false);
    }
  }
  const pages = page ? Math.ceil(page.total / page.pageSize) : 0;
  return (
    <Modal title="查历史" closeLabel="返回实时日志" wide close={close}>
      <div className="log-history">
        <strong>{source.name}</strong>
        <small>
          仅检查本机登记文件与相邻轮转文件。始终在主机脱敏，按普通文字查找。无时区日志按主机时间解释，输入时间使用本机时区。实时接收状态保持不变。
        </small>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void run('preview');
          }}
        >
          <label>
            关键词
            <input
              aria-label="历史关键词"
              value={keyword}
              maxLength={200}
              placeholder="例如 TimeoutException"
              onChange={(e) => {
                reset();
                search(e.target.value);
              }}
            />
          </label>
          <label>
            开始时间
            <input
              type="datetime-local"
              step="1"
              value={from}
              onChange={(e) => {
                reset();
                start(e.target.value);
              }}
            />
          </label>
          <label>
            结束时间
            <input
              type="datetime-local"
              step="1"
              value={to}
              onChange={(e) => {
                reset();
                end(e.target.value);
              }}
            />
          </label>
          <button ref={previewButton} className="secondary-button" disabled={busy || (!keyword.trim() && !from && !to)}>
            预览文件
          </button>
        </form>
        {message && <p role="status">{message}</p>}
        {plan && (
          <details open={!page} key={page ? 'coverage' : 'preview'}>
            <summary>
              {plan.files.length} 个文件 · {page ? '核对检索范围' : '预览有效期 2 分钟'} · 最多 32 MiB / 6 秒 / 400 组
            </summary>
            <ul>
              {plan.files.map((f, i) => {
                const c = page?.coverage[i];
                return (
                  <li key={f.name}>
                    <strong>{f.name}</strong> · {bytes(f.size)}
                    {c && (
                      <div>
                        {c.read ? '读取 ' + bytes(c.read) + '，' + display(c.from) + ' 至 ' + display(c.to) : '未读取或空文件'}
                        {c.offset > 0 && ' · 前 ' + bytes(c.offset) + ' 未检查'}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
        {(page?.warnings || plan?.warnings)?.map((w) => (
          <small key={w}>{w}</small>
        ))}
        <div className="log-history-actions">
          {busy ? (
            <button className="secondary-button" onClick={reset}>
              取消历史请求
            </button>
          ) : page ? (
            <>
              <strong role="status">
                {page.total
                  ? '共 ' + page.total + ' 组 · 第 ' + (page.page + 1) + ' / ' + pages + ' 页'
                  : '本次检索范围内未找到匹配'}
              </strong>
              {pages > 1 && (
                <>
                  <button className="secondary-button" disabled={!page.page} onClick={() => void run('page', page.page - 1)}>
                    上一页
                  </button>
                  <button
                    className="secondary-button"
                    disabled={page.page + 1 >= pages}
                    onClick={() => void run('page', page.page + 1)}
                  >
                    下一页
                  </button>
                </>
              )}
              {!!page.total && canExportLogs() && (
                <>
                  <small>
                    第 {page.page + 1} 页 · {page.results.length} 组 · 已脱敏
                  </small>
                  <button className="secondary-button" onClick={() => void run('export', page.page)}>
                    另存本页与上下文 TXT
                  </button>
                </>
              )}
            </>
          ) : plan ? (
            <button className="run-button" onClick={() => void run('search')}>
              搜索以上文件
            </button>
          ) : null}
        </div>
        {page && !!page.total && (
          <div className="log-history-list" tabIndex={-1} aria-label="历史匹配" ref={list}>
            {page.results.map((x) => (
              <details key={x.file + '/' + x.line}>
                <summary>
                  <small>
                    {x.file} · {x.relative ? '末段第' : '第'} {x.line} 行 · {display(x.time)}
                  </small>
                  <code>{x.text || '（空行）'}</code>
                </summary>
                <pre>
                  {x.before.map((s) => s + '\n')}
                  <mark>{x.text}</mark>
                  {x.after.map((s) => '\n' + s)}
                </pre>
              </details>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
