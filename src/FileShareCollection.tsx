import { useRef, useLayoutEffect, useState, Fragment } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Copy,
  Ellipsis,
  File,
  Folder,
  LayoutGrid,
  List,
  Pencil,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import ActionPopover from './ActionPopover';
import ResultPager from './ResultPager';
import SegmentedControl from './SegmentedControl';
import { WorkspaceShortcuts } from './related-workspaces';
import { measureDirectoryRoom } from './directory-room';
import { managesHostShares, type FileShare } from './planning-share-api';
import { copyAddress, localLink, scopeLabel, sharesPerPage, shareStatus, shareTone, visitorAvailability } from './share-presentation';
import { useVerifiedSharingStatus } from './sharing-status';

export function ShareRoots({
  roots,
  allowPaths = false,
}: {
  allowPaths?: boolean;
  roots: { label: string; directory: boolean; path?: string }[];
}) {
  return (
    <ul className="pl-share-roots pl-lines">
      {roots.map((root, index) => (
        <li key={(allowPaths && root.path) || index}>
          {root.directory ? <Folder size={16} /> : <File size={16} />}
          <div>
            <strong>{root.label}</strong>
            {allowPaths && root.path && (
              <details>
                <summary>本机路径</summary>
                <code>{root.path}</code>
              </details>
            )}
          </div>
          <small>{root.directory ? '文件夹' : '文件'}</small>
        </li>
      ))}
    </ul>
  );
}

type Actions = {
  busy: boolean;
  edit: (item: FileShare) => void;
  remove: (item: FileShare) => void;
  toggle: (item: FileShare) => void;
  open: (item: FileShare) => void;
  copy: (address: string) => void;
  copied: string;
};

function State({ item }: { item: FileShare }) {
  const host = useVerifiedSharingStatus();
  return (
    <span className="fs-state">
      <span className="pl-state" data-tone={shareTone(item)}>
        <i />
        {shareStatus(item)}
      </span>
      <span title="发布由访客访问权限控制，服务运行时可用">
        {managesHostShares() && item.published && item.running ? '获准访客可下载' : visitorAvailability(item, host)}
      </span>
    </span>
  );
}
function ShareDetail({ item, actions, close }: { item: FileShare; actions: Actions; close: () => void }) {
  const launch = item.running && item.links[0];
  const lanAddress = item.lan && item.links.find((link) => !localLink(link));
  const remote = managesHostShares();
  const webpage = item.running && remote && (item.published
    ? '/api/file-shares/browse/' + encodeURIComponent(item.id) + '/' : lanAddress);
  return (
    <section className="pl-surface pl-share-detail">
      <header>
        <button className="pl-text pl-share-close" type="button" onClick={close}>
          <ArrowLeft size={15} />
          {item.roots.length > 3 ? '返回共享清单' : '收起详情'}
        </button>
        <div className="pl-actions">
          <button
            className="pl-icon"
            type="button"
            title="编辑共享"
            aria-label={`编辑共享 ${item.name}`}
            disabled={actions.busy}
            onClick={() => actions.edit(item)}
          >
            <Pencil size={16} />
          </button>
          <button
            className="pl-icon"
            type="button"
            title="移除共享"
            aria-label={`移除共享 ${item.name}`}
            disabled={actions.busy}
            onClick={() => actions.remove(item)}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </header>
      <div className="pl-share-detail-body">
        <div className="fs-share-head">
          <h2>{item.name}</h2>
          <code>{launch ? new URL(launch).host : `端口 ${item.port}`}</code>
          {webpage && <a className="pl-button" href={webpage} target="_blank" rel="noopener noreferrer">
            <ArrowUpRight size={16} />打开网页
          </a>}
          {launch && !remote && (
            <button
              className="pl-button"
              type="button"
              disabled={actions.busy}
              title={launch}
              onClick={() => actions.open(item)}
            >
              <ArrowUpRight size={16} />
              打开网页
            </button>
          )}
          <button className="pl-button" type="button" disabled={actions.busy} onClick={() => actions.toggle(item)}>
            {item.running ? '停止' : '启动'}
          </button>
        </div>
        <div className="pl-actions">
          <State item={item} />
          <small className="pl-meta">
            {item.lan ? '局域网直连' : '仅本机直连'} · {item.running ? '只读下载' : '启动后才可访问'}
          </small>
        </div>
        {item.running &&
          (lanAddress ? (
            <button type="button" className="pl-button" onClick={() => actions.copy(lanAddress)}>
              复制局域网链接 · {new URL(lanAddress).host}
            </button>
          ) : (
            <p className="pl-meta">
              {item.lan
                ? '暂未获取局域网地址，请检查网络后刷新。'
                : remote ? item.published ? '独立链接仅共享主机可用。可通过工作台浏览和下载。'
                  : '独立链接仅共享主机可用。如需在此浏览，请发布到工作台。'
                  : '独立链接仅此设备可用。如需其他设备直连，请编辑共享并允许局域网访问。'}
            </p>
          ))}
        {item.error && (
          <p className="pc-error" role="alert">
            {item.error}
          </p>
        )}
        {launch && (
          <details className="pl-share-links">
            <summary>分享链接 · {item.links.length} 个地址</summary>
            <ul className="disclosure-scroll">
              {item.links.map((link) => (
                <li key={link}>
                  <div>
                    <strong>{new URL(link).host}</strong>{' '}
                    <small className="pl-meta">{localLink(link) ? '仅本机' : '局域网'}</small>
                    <code>{link}</code>
                  </div>
                  <button
                    type="button"
                    className="pl-text"
                    aria-label={`复制 ${new URL(link).host} 的共享链接`}
                    onClick={() => actions.copy(link)}
                  >
                    <Copy size={16} />
                    {actions.copied === link ? '已复制' : '复制链接'}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="pl-share-detail-title">
          <h3>共享范围</h3>
          <small>{scopeLabel(item.roots)}</small>
        </div>
        <WorkspaceShortcuts from="file-shares" resource={item.name} />
        <ShareRoots roots={item.roots} allowPaths />
      </div>
    </section>
  );
}

function ShareCard({
  item,
  selected,
  actions,
  choose,
}: {
  item: FileShare;
  selected: boolean;
  actions: Actions;
  choose: () => void;
}) {
  const link = copyAddress(item);
  const scope = item.lan ? '局域网' : '仅本机';
  const folder = item.roots.filter((root) => root.directory).length;
  return (
    <li className="fs-card" data-picked={selected} data-id={item.id}>
      <button
        type="button"
        className="fs-open"
        aria-expanded={selected}
        onClick={choose}
        title={`${item.name} · 查看${scopeLabel(item.roots)}`}
      >
        <span className="fs-identity">
          <i>
            <Folder size={17} />
          </i>
          <strong>{item.name}</strong>
        </span>
        <span className="fs-meta">
          <span>{folder === item.roots.length ? `${folder} 个根目录` : `${item.roots.length} 项内容`}</span>
          <span>
            端口 <code>{item.port}</code>
          </span>
          <span>{scope}直连</span>
        </span>
        <State item={item} />
      </button>
      <ActionPopover
        label={`更多操作 ${item.name}`}
        trigger={<Ellipsis size={16} />}
        className="fs-more"
        triggerClassName="pl-icon"
      >
        <button type="button" disabled={actions.busy} onClick={() => actions.edit(item)}>
          <Pencil size={15} />
          编辑共享
        </button>
        <button type="button" disabled={actions.busy} onClick={() => actions.toggle(item)}>
          {item.running ? (
            <>
              <Square size={14} />
              停止共享
            </>
          ) : (
            <>
              <Play size={14} />
              启动共享
            </>
          )}
        </button>
        <button type="button" disabled={actions.busy} onClick={() => actions.remove(item)}>
          <Trash2 size={15} />
          移除共享
        </button>
      </ActionPopover>
      {link ? (
        <button
          className="pl-text fs-quick"
          type="button"
          title={`复制${localLink(link) ? '本机' : '局域网'}地址 ${new URL(link).host}`}
          onClick={() => actions.copy(link)}
        >
          {actions.copied === link ? '已复制' : item.lan && localLink(link) ? '复制本机地址' : '复制链接'}
          <Copy size={14} />
        </button>
      ) : (
        !item.running && (
          <button className="pl-text fs-quick" type="button" disabled={actions.busy} onClick={() => actions.toggle(item)}>
            启动
            <Play size={14} />
          </button>
        )
      )}
    </li>
  );
}

export function ShareViewPicker({ list, setList }: { list: boolean; setList: (list: boolean) => void }) {
  return (
    <SegmentedControl
      label="共享视图"
      value={list ? 'list' : 'grid'}
      onChange={(value) => setList(value === 'list')}
      options={[
        {
          value: 'grid',
          label: '网格',
          content: (
            <>
              <LayoutGrid size={15} />
              网格
            </>
          ),
        },
        {
          value: 'list',
          label: '列表',
          content: (
            <>
              <List size={15} />
              列表
            </>
          ),
        },
      ]}
    />
  );
}

export default function FileShareCollection({
  items,
  list,
  page,
  onPage,
  selected,
  select,
  actions,
}: {
  items: FileShare[];
  list: boolean;
  page: number;
  onPage: (page: number) => void;
  selected: string;
  select: (id: string) => void;
  actions: Actions;
}) {
  const shell = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  const [last, setLast] = useState('');
  const start = page * sharesPerPage,
    current = items.slice(start, start + sharesPerPage);
  const picked = current.find((item) => item.id === selected);
  const separate = picked && picked.roots.length > 3;
  const close = () => {
    setLast(selected);
    select('');
  };
  useLayoutEffect(() => {
    if (rows.current) rows.current.scrollTop = 0;
  }, [page]);
  useLayoutEffect(() => {
    if (picked) {
      const node = shell.current?.querySelector<HTMLButtonElement>('.pl-share-close');
      if (!node) return;
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: 'nearest' });
      rows.current?.querySelector('.fs-open[aria-expanded="true"]')?.scrollIntoView({ block: 'nearest' });
    } else if (last) {
      const row = Array.from(rows.current?.children ?? []).find((el) => el.getAttribute('data-id') === last);
      row?.querySelector('button')?.focus();
      row?.scrollIntoView({ block: 'nearest' });
      setLast('');
    }
  }, [picked?.id, separate, last]);
  const detail = picked && <ShareDetail key={picked.id} item={picked} actions={actions} close={close} />;
  return (
    <div
      ref={shell}
      className="fs-browser"
      data-split={!!separate}
      onKeyDown={(event) => {
        if (
          picked &&
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.currentTarget.querySelector(':popover-open')
        ) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      <div ref={measureDirectoryRoom} className="fs-shelves">
        <div className="fs-inventory">
          <ul ref={rows} className="file-share-list" aria-label="共享清单" data-list={list || !!separate}>
            {current.map((item) => (
              <Fragment key={item.id}>
                <ShareCard
                  item={item}
                  selected={item === picked}
                  actions={actions}
                  choose={() => (item === picked ? close() : select(item.id))}
                />
                {!separate && item === picked && <li className="fs-inline">{detail}</li>}
              </Fragment>
            ))}
          </ul>
          {items.length > sharesPerPage && (
            <footer>
              <small className="pl-meta">
                第 {start + 1}–{start + current.length} 项，共 {items.length} 项
              </small>
              <ResultPager
                page={page}
                pages={Math.ceil(items.length / sharesPerPage)}
                jumpLabel="跳到共享清单页"
                onPage={onPage}
              />
            </footer>
          )}
        </div>
        {separate && detail}
      </div>
    </div>
  );
}
