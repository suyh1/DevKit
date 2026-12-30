import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Ellipsis, GripVertical, Pencil, Terminal, X } from 'lucide-react';
import LanHostMenu, { type HostMenuPosition } from './LanHostMenu';
import { Modal, ModalCancel } from './project-components';
import { TextInput } from './TextControl';
import { connectionLabels, directorySection, directoryWidth, validSessionAlias, type HostMove, type SessionEntry } from './host-tree';
import type { LanHost } from './lan-api';

export function SessionRows({ sessions, selected, active, label, select, close, rename }: {
  sessions: SessionEntry[]; selected?: number; active: boolean; label: (s: SessionEntry) => string;
  select: (id: number) => void; close: (id: number) => void; rename: (id: number, value: string) => void;
}) {
  const [menu, setMenu] = useState<HostMenuPosition>();
  const [draft, setDraft] = useState<{ id: number; value: string }>();
  const editing = sessions.find(s => s.id === draft?.id);
  useEffect(() => { if (!active) setMenu(undefined); }, [active]);
  return <>
    <ul className="lan-child-list" aria-label="主机会话">
      {sessions.map(entry => {
        const name = label(entry), id = entry.id;
        const open = menu?.id === String(id);
        const edit = () => { setMenu(undefined); setDraft({ id, value: entry.alias || name }); };
        const show = (x?: number, y?: number) => setMenu({ id: String(id), x, y });
        return <li key={id} className="lan-child" data-state={entry.state} data-active={id === selected}
          onContextMenu={event => {
            event.stopPropagation();
            if ((event.target as Element).closest('.lan-host-menu')) return;
            event.preventDefault();
            if (event.clientX || event.clientY) show(event.clientX, event.clientY); else show();
          }}>
          <button type="button" className="lan-child-select" data-session-id={id} aria-current={id === selected || undefined}
            aria-controls={'lan-tab-' + id} title={entry.host.name + ' · ' + name + ' · ' + connectionLabels[entry.state]}
            onClick={() => select(id)}
            onKeyDown={event => {
              if (event.key === 'F2') { event.preventDefault(); edit(); }
              if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); show(); }
            }}>
            <Terminal size={14} /><span>{name}</span>
            <i className="lan-state-dot" aria-hidden="true" />
            <small className={entry.state === 'connected' ? 'sr-only' : ''}>{connectionLabels[entry.state]}</small>
          </button>
          <button type="button" className="icon-button" aria-expanded={open} aria-haspopup="menu" aria-label={'会话操作 · ' + name}
            onClick={() => open ? setMenu(undefined) : show()}><Ellipsis size={15} /></button>
          <button type="button" className="icon-button lan-child-close" aria-label={'关闭会话 · ' + name}
            onClick={() => close(id)}><X size={14} /></button>
          {open && <LanHostMenu position={menu} label={name + ' 的操作'} close={() => setMenu(undefined)}>
            <div className="lan-menu-heading"><strong>{name}</strong><p className="lan-note">{entry.host.name} · #{id}</p></div>
            <div className="lan-menu-actions">
              <button role="menuitem" type="button" onClick={edit}><Pencil size={14} />重命名</button>
              <button role="menuitem" type="button" onClick={() => close(id)}><X size={14} />关闭会话</button>
            </div>
          </LanHostMenu>}
        </li>;
      })}
    </ul>
    {draft && editing && <Modal title="重命名会话" closeLabel="关闭重命名会话" active={active}
      className="lan-rename" close={() => setDraft(undefined)}>
      <form onSubmit={event => {
        event.preventDefault();
        if (!validSessionAlias(draft.value)) return;
        rename(draft.id, draft.value.trim()); setDraft(undefined);
      }}>
        <label>会话名称<TextInput autoFocus value={draft.value} onFocus={e => e.currentTarget.select()}
          onChange={e => setDraft({ id: draft.id, value: e.target.value })} /></label>
        <p className="lan-note">仅本次会话生效，不修改主机档案。</p>
        {!validSessionAlias(draft.value) && <p className="pc-error" role="alert">请输入 1–40 个字符，不能包含控制字符。</p>}
        <footer><ModalCancel /><button type="submit" className="run-button" disabled={!validSessionAlias(draft.value)}>保存</button></footer>
      </form>
    </Modal>}
  </>;
}

export function treeKeys(event: KeyboardEvent<HTMLUListElement>) {
  const node = event.target as HTMLElement;
  if (!node.matches('.lan-connection-select,.lan-child-select') || event.altKey || event.metaKey || event.ctrlKey) return;
  const nodes = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.lan-connection-select,.lan-child-select'));
  const index = nodes.indexOf(node);
  const next = { ArrowDown: Math.min(index + 1, nodes.length - 1), ArrowUp: Math.max(index - 1, 0),
    Home: 0, End: nodes.length - 1 }[event.key];
  if (next !== undefined) { event.preventDefault(); nodes[next]?.focus(); return; }
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const row = node.closest('[data-host-id]');
  const toggle = row?.querySelector<HTMLButtonElement>('.lan-child-toggle');
  if (!toggle) return;
  const opened = toggle.getAttribute('aria-expanded') === 'true';
  if (node.matches('.lan-child-select')) {
    if (event.key === 'ArrowLeft') row?.querySelector<HTMLElement>('.lan-connection-select')?.focus();
  } else if (opened && event.key === 'ArrowRight') row?.querySelector<HTMLElement>('.lan-child-select')?.focus();
  else if (opened === (event.key === 'ArrowLeft')) toggle.click();
}

const key = 'devkit:host-directory:v1';
export function useDirectorySettings() {
  const [preferences, set] = useState(() => {
    try {
      const data = JSON.parse(localStorage.getItem(key) || '{}');
      return { width: directoryWidth(data.width), collapsed: data.collapsed === true };
    } catch { return { width: 318, collapsed: false }; }
  });
  function update(patch: Partial<typeof preferences>) {
    const next = { ...preferences, ...patch };
    set(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* current window still works */ }
  }
  return { ...preferences, update };
}

export function DirectorySplitter({ width, change }: { width: number; change: (value: number) => void }) {
  const start = useRef<number | null>(null);
  return <div role="separator" tabIndex={0} className="lan-splitter" aria-label="调整主机列表宽度"
    aria-orientation="vertical" aria-valuemin={266} aria-valuemax={420} aria-valuenow={width}
    onDoubleClick={() => change(318)}
    onKeyDown={event => {
      const value = { ArrowLeft: width - 12, ArrowRight: width + 12, Home: 266, End: 420 }[event.key];
      if (value !== undefined) { event.preventDefault(); change(directoryWidth(value)); }
    }}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      start.current = event.clientX;
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (start.current === null) return;
      event.currentTarget.parentElement?.style.setProperty('--lan-directory-width', directoryWidth(width + event.clientX - start.current) + 'px');
    }}
    onPointerUp={event => {
      if (start.current !== null) change(directoryWidth(width + event.clientX - start.current));
      start.current = null;
    }}
    onPointerCancel={event => {
      start.current = null;
      event.currentTarget.parentElement?.style.setProperty('--lan-directory-width', width + 'px');
    }} />;
}

export function HostGrip({ host, disabled, entries, move, blocked }: {
  host: LanHost; disabled: boolean; entries: LanHost[]; move: (request: HostMove) => void; blocked: (reason: string) => void;
}) {
  const cancel = useRef<() => void>(() => {});
  useLayoutEffect(() => () => cancel.current(), [disabled, host.id, host.layoutRevision]);
  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary || disabled || !host.layoutRevision) return;
    const grip: HTMLButtonElement = event.currentTarget, container = grip.closest<HTMLElement>('.lan-host-list')!;
    const source = grip.closest<HTMLElement>('[data-host-id]')!;
    const revision = host.layoutRevision;
    let active = false, frame = 0, x = event.clientX, y = event.clientY, last: HTMLElement | undefined;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const ghost = document.createElement('div');
    ghost.className = 'lan-host-ghost';
    ghost.setAttribute('aria-hidden', 'true');
    const section = directorySection(host);
    function update() {
      cancelAnimationFrame(frame);
      const box = container.getBoundingClientRect();
      if (last) delete last.dataset.landing;
      last = undefined;
      ghost.style.left = Math.max(5, Math.min(x + 12, innerWidth - ghost.offsetWidth - 5)) + 'px';
      ghost.style.top = Math.max(5, Math.min(y + 14, innerHeight - ghost.offsetHeight - 5)) + 'px';
      if (x < box.left || x > box.right || y < box.top || y > box.bottom) return;
      const delta = y < box.top + 28 ? -9 : y > box.bottom - 28 ? 9 : 0;
      if (delta) {
        const previous = container.scrollTop;
        container.scrollTop += delta;
        if (previous !== container.scrollTop) frame = requestAnimationFrame(update);
      }
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-host-id]');
      const invalid = !!row && row.dataset.section !== section;
      ghost.textContent = invalid ? '只能在同一区域排序' : host.name;
      ghost.dataset.invalid = String(invalid);
      if (!row || invalid || row === source || !container.contains(row)) return;
      const rect = row.getBoundingClientRect();
      row.dataset.landing = y < rect.top + rect.height / 2 ? 'before' : 'after';
      last = row;
    }
    function reset() {
      controller.abort(); cancelAnimationFrame(frame);
      if (last) delete last.dataset.landing;
      delete source.dataset.dragging;
      ghost.remove();
      if (grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
      cancel.current = () => {};
    }
    cancel.current = reset;
    grip.setPointerCapture(event.pointerId);
    grip.addEventListener('pointermove', e => {
      if (e.pointerId !== event.pointerId) return;
      x = e.clientX; y = e.clientY;
      if (!active) {
        if (Math.hypot(x - event.clientX, y - event.clientY) < 6) return;
        active = true; source.dataset.dragging = 'true';
        (document.fullscreenElement || document.body).append(ghost);
      }
      update();
    }, options);
    grip.addEventListener('pointerup', e => {
      if (e.pointerId !== event.pointerId) return;
      const anchor = last?.dataset.hostId, after = last?.dataset.landing === 'after';
      reset();
      if (!active) return;
      if (!anchor) {
        if (ghost.dataset.invalid === 'true') blocked('跨区域请使用“置顶”或编辑主机分组。');
        return;
      }
      const from = entries.indexOf(host), target = entries.findIndex(h => h.id === anchor);
      if (target < 0 || target + Number(after) - Number(from < target) === from) return;
      move({ id: host.id, layoutRevision: revision, anchor, after });
    }, options);
    grip.addEventListener('lostpointercapture', reset, options);
    grip.addEventListener('pointercancel', reset, options);
    window.addEventListener('blur', reset, options);
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); reset(); }
    }, { ...options, capture: true });
  }
  return <button type="button" className="lan-grip" disabled={disabled} aria-label={'拖动排序 · ' + host.name}
    title={disabled ? '请先清空筛选并等待保存完成' : '拖动将更新共享主机顺序，也可按 Alt + ↑ / ↓'}
    onPointerDown={start} onKeyDown={event => {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key) || !host.layoutRevision || disabled) return;
      event.preventDefault();
      const after = event.key === 'ArrowDown';
      const anchor = entries[entries.indexOf(host) + (after ? 1 : -1)];
      if (anchor) move({ id: host.id, layoutRevision: host.layoutRevision, anchor: anchor.id, after });
    }}><GripVertical size={15} /></button>;
}
