import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, ChevronRight, Folder } from 'lucide-react';
import { ArchiveSearch } from './ArchiveResults';
import { Modal } from './project-components';
import Skeleton from './Skeleton';
import type { ArchiveState } from './ProjectArchive';

type Root = ArchiveState['roots'][number];
type Frame = { root?: Root; folder: string[]; query: string; page: number };
const initial: Frame = { folder: [], query: '', page: 0 };

export function projectFolderPath(root: Root, folder: string[]) {
  const base = (root.mode !== 'share' && root.path) || root.label;
  const separator = root.platform === 'win32' && base.includes('\\') ? '\\' : '/';
  return folder.length ? base.replace(/[\\/]+$/, '') + separator + folder.join(separator) : base;
}

export default function ArchiveSourcePicker({
  roots,
  browse,
  choose,
  close,
  active,
}: {
  roots: Root[];
  browse: (id: string, folder: string[]) => Promise<string[]>;
  choose: (id: string, folder: string[]) => void;
  close: () => void;
  active: boolean;
}) {
  const [frame, setFrame] = useState(initial);
  const [dirs, setDirs] = useState<string[]>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const location = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const trail = useRef<{ frame: Frame; key: string; scroll: number }[]>([]);
  const restore = useRef<{ key: string; scroll: number } | null>(null);
  const { root, folder, query, page } = frame;
  useEffect(() => {
    if (!root || !active) return;
    let current = true;
    setError('');
    setDirs(undefined);
    browse(root.id, folder)
      .then((names) => {
        if (current) setDirs(names);
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [root, folder, active, attempt, browse]);
  useLayoutEffect(() => {
    if (root && !restore.current && !dirs) location.current?.focus({ preventScroll: true });
    if (root && !dirs) return;
    const row = restore.current;
    if (row && list.current) {
      list.current.scrollTop = row.scroll;
      Array.from(list.current.querySelectorAll('button'))
        .find((b) => b.dataset.key === row.key)
        ?.focus({ preventScroll: true });
      restore.current = null;
    }
  }, [root, dirs, folder]);
  const entries = root
    ? (dirs || []).map((name) => ({ key: name, name, root }))
    : roots.map((r) => ({ key: r.id, name: r.host + ' · ' + projectFolderPath(r, []), root: r }));
  const search = query.trim().toLocaleLowerCase();
  const matches = entries.filter((e) => e.name.toLocaleLowerCase().includes(search));
  const pages = Math.max(1, Math.ceil(matches.length / 50)),
    currentPage = Math.min(page, pages - 1);
  function enter(entry: (typeof entries)[number]) {
    trail.current.push({ frame, key: entry.key, scroll: list.current?.scrollTop || 0 });
    setDirs(undefined);
    setError('');
    setFrame({ ...initial, root: entry.root, folder: root ? [...folder, entry.name] : [] });
    if (list.current) list.current.scrollTop = 0;
  }
  function changePage(page: number) {
    setFrame({ ...frame, page });
    if (list.current) list.current.scrollTop = 0;
  }
  function up() {
    const parent = trail.current.pop();
    if (!parent) return;
    restore.current = parent;
    setDirs(undefined);
    setError('');
    setFrame(parent.frame);
  }
  return (
    <Modal
      className="ar-modal ar-source-picker"
      title="选择项目文件夹"
      active={active}
      icon={<Folder />}
      close={close}
      closeLabel="关闭文件夹选择"
      footer={
        <footer>
          <button onClick={close}>取消</button>
          <button
            className="ar-primary"
            disabled={!root || !dirs || !!error || !roots.some((r) => r.id === root.id)}
            onClick={() => root && choose(root.id, folder)}
          >
            选择此文件夹
          </button>
        </footer>
      }
    >
      <div className="ar-picker-location">
        {root && (
          <button onClick={up}>
            <ArrowUp />
            上一级
          </button>
        )}
        <strong ref={location} tabIndex={-1}>
          {root ? projectFolderPath(root, folder) : '授权文件夹'}
        </strong>
      </div>
      <ArchiveSearch label="筛选文件夹" value={query} change={(query) => setFrame({ ...frame, query, page: 0 })} />
      {root && !dirs && !error && <Skeleton kind="list" label="正在读取子文件夹…" />}
      {error && (
        <p role="alert" className="ar-alert">
          {error} <button onClick={() => retry((n) => n + 1)}>重试</button>
        </p>
      )}
      <div className="ar-picker-list ar-scroll" ref={list}>
        {matches.slice(currentPage * 50, currentPage * 50 + 50).map((entry) => (
          <button key={entry.key} data-key={entry.key} onClick={() => enter(entry)}>
            <Folder />
            <span>{entry.name}</span>
            <ChevronRight />
          </button>
        ))}
      </div>
      {!error && (!root || dirs) && !matches.length && (
        <p className="ar-empty">{query ? '没有匹配的文件夹' : '此目录没有子文件夹'}</p>
      )}
      {pages > 1 && (
        <div className="ar-pager">
          <button disabled={!currentPage} onClick={() => changePage(currentPage - 1)}>
            上一页
          </button>
          <small>
            {currentPage + 1} / {pages}
          </small>
          <button disabled={currentPage + 1 === pages} onClick={() => changePage(currentPage + 1)}>
            下一页
          </button>
        </div>
      )}
    </Modal>
  );
}
