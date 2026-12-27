import { useEffect, useRef, useState } from 'react';
import { lanRequest } from './lan-api';
import { Modal, ModalCancel } from './project-components';
import { formatSize } from './SftpSitePane';
import type { Entry } from './sftp-sites';
import './sftp-preview.css';

const names = { new: '新增', changed: '疑似变化', conflict: '冲突', target: '仅目标存在', similar: '大小和时间接近' };
type Status = keyof typeof names;
export type PreviewRow = {
  relative: string;
  status: Status;
  reason?: string;
  size?: number;
  modified?: number;
  targetSize?: number;
  targetModified?: number;
  id?: string;
  from?: string;
  to?: string;
  name?: string;
  file?: string;
};
type Result = { plan: string; expires: number; rows: PreviewRow[] };
type Props = {
  session: string;
  local: string;
  remote: string;
  only?: string;
  add: (files: Entry[]) => void;
  close: () => void;
};
const time = (value: number) => new Date(value).toLocaleString();
const description = (size?: number, modified?: number) =>
  size === undefined || modified === undefined ? '—' : formatSize(size) + ' · ' + time(modified);
const chunk = 50;

export function chosenUploads(result: Result, selected: Set<string>, local: string, remote: string): Entry[] {
  return result.rows.flatMap((r) =>
    r.id && r.name && r.file && r.from && r.to && r.status !== 'target' && r.status !== 'conflict' && selected.has(r.id)
      ? [
          {
            name: r.name,
            kind: 'file' as const,
            path: r.file,
            size: r.size,
            modified: r.modified,
            preview: { plan: result.plan, item: r.id, relative: r.relative, from: r.from, to: r.to, local, remote },
          },
        ]
      : [],
  );
}

export default function SftpPreview({ session, local, remote, only, add, close }: Props) {
  const [checked,setChecked]=useState(0);
  const [result, setResult] = useState<Result>(),
    [message, note] = useState(''),
    [revision, reload] = useState(0);
  const [selected, select] = useState(new Set<string>()),
    [filter, show] = useState<Status | 'all'>('all'),
    [page, jump] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true,
      request = '';
    const timer = setTimeout(() => {
      request = crypto.randomUUID();
      void lanRequest<Result>('sftp-preview', {
        id: session,
        localDirectory: local,
        path: remote,
        transferId: request,
        only,
      })
        .then(
          (data) => {
            if (active) {setResult(data);setChecked(Date.now())}
          },
          (e) => {
            if (active) note((e as Error).message);
          },
        )
        .finally(() => {
          request = '';
        });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
      if (request) void lanRequest('file-cancel', { id: session, transferId: request }).catch(() => {});
    };
  }, [session, local, remote, revision, only]);

  const rows = result?.rows ?? [],
    visible = filter === 'all' ? rows : rows.filter((r) => r.status === filter);
  const displayed = visible.slice(page * chunk, (page + 1) * chunk),
    pages = Math.ceil(visible.length / chunk);
  const chosen = result ? chosenUploads(result, selected, local, remote) : [];
  const bytes = chosen.reduce((sum, r) => sum + (r.size ?? 0), 0);
  function move(i: number, focus = false) {
    jump(i);
    if (list.current) {
      list.current.scrollTop = 0;
      if (focus) list.current.focus();
    }
  }
  function refresh() {
    select(new Set());
    move(0);
    show('all');
    setResult(undefined);
    note('');
    reload((n) => n + 1);
  }

  return (
    <Modal
      wide className="sftp-preview-dialog"
      title={only ? '重新预演失败项' : '预演差异'}
      close={close}
      closeLabel="取消预演"
      footer={
        <footer className="sftp-preview-footer">
          <strong role="status">
            已选 {chosen.length} 个文件 · {bytes.toLocaleString()} 字节
          </strong>
          <ModalCancel />
          <button
            className="run-button"
            disabled={!chosen.length}
            onClick={() => {
              if (result && result.expires <= Date.now()) {
                note('清单已过期，请重新预演。');
                select(new Set());
                return;
              }
              add(chosen);
            }}
          >
            {only ? '确认重新排队' : '加入待启动队列'}
          </button>
        </footer>
      }
    >
      <div className="sftp-preview">
        <div className="sftp-preview-paths">
          {only && <><strong>失败项</strong><code>{only}</code></>}
          <strong>本机 ↑</strong><code>{local}</code>
          <strong>目标</strong><code>{remote}</code>
          {only && result && <><strong>重新检查</strong><span>{time(checked)}</span></>}
        </div>
        <small>
          仅比较普通文件，按秒核对修改时间。时钟偏差可能影响判断，大小和时间接近时内容仍可能不同。排队后手动启动，覆盖前逐项确认，不删除目标。仅在上传所选文件时创建缺少的上级目录。
        </small>
        {message && (
          <p role="alert" className="pc-error">
            {message}
          </p>
        )}
        {!message && !result && <p role="status">正在核对目录，最多检查 10,000 项或 60 秒。取消后不会添加任务。</p>}
        {(result || message) && (
          <div className="sftp-preview-bar">
            {result && (
              <label>
                显示{' '}
                <select
                  value={filter}
                  onChange={(e) => {
                    show(e.target.value as typeof filter);
                    move(0);
                  }}
                >
                  <option value="all">全部 ({rows.length})</option>
                  {Object.entries(names).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name} ({rows.filter((r) => r.status === key).length})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {result && <output>已选 {chosen.length} 项 · {formatSize(bytes)}</output>}
            <button className="text-button" onClick={refresh}>
              重新预演
            </button>
            {result && (
              <>
                <button
                  className="text-button"
                  hidden={!!only}
                  disabled={!displayed.some((r) => r.status === 'new')}
                  onClick={() => {
                    const next = new Set(selected);
                    displayed.forEach((r) => {
                      if (r.status === 'new' && r.id) next.add(r.id);
                    });
                    select(next);
                  }}
                >
                  选本页新增
                </button>
                <button className="text-button" disabled={!selected.size} onClick={() => select(new Set())}>
                  清空全部选择
                </button>
                <small>有效至 {time(result.expires)}</small>
              </>
            )}
          </div>
        )}
        {result &&
          (displayed.length ? (
            <div ref={list} tabIndex={-1} className="sftp-preview-list" aria-label="目录差异">
              {displayed.map((r, i) => (
                <label key={i} className="sftp-preview-row" data-state={r.status}>
                  <input
                    type="checkbox"
                    aria-label={r.relative}
                    disabled={!r.id}
                    checked={!!r.id && selected.has(r.id)}
                    onChange={(e) => {
                      if (!r.id) return;
                      const next = new Set(selected);
                      if (e.target.checked) next.add(r.id);
                      else next.delete(r.id);
                      select(next);
                    }}
                  />
                  <span>
                    <strong>{r.relative}</strong>
                    <small>
                      {names[r.status]}
                      {r.reason && ' · ' + r.reason}
                    </small>
                  </span>
                  {!r.reason && (
                    <span>
                      <small>本机　{description(r.size, r.modified)}</small>
                      <small>目标　{description(r.targetSize, r.targetModified)}</small>
                    </span>
                  )}
                </label>
              ))}
            </div>
          ) : (
            <p>{only && !rows.length ? '原文件已移走，请回到目录重新选择。' : '此范围内没有可显示的文件。'}</p>
          ))}
        {pages > 1 && (
          <div className="sftp-preview-bar">
            <button className="secondary-button" disabled={!page} onClick={() => move(page - 1, true)}>
              上一页
            </button>
            <span>
              {page + 1} / {pages}
            </span>
            <button className="secondary-button" disabled={page + 1 === pages} onClick={() => move(page + 1, true)}>
              下一页
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
