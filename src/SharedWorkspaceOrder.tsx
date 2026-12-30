import { useLayoutEffect, useRef, useState } from 'react';
import {
  closestCenter, DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, useSensor, useSensors,
} from '@dnd-kit/core';
import type { CollisionDetection, UniqueIdentifier } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { ArrowDown, ArrowUp, GripVertical, Layers, Pin, Search, X } from 'lucide-react';
import './shared-navigation.css';
import { defaultPinnedSharedModules, sharedGroupFor, sharedModuleGroups, workspaceModules } from './catalog';
import type { WorkspaceModule, WorkspaceModuleId } from './catalog';
import { workspaceModuleNav } from './ui';

type OrderControl = HTMLButtonElement | HTMLSelectElement;

function OrderRow({ item, index, count, pinned, filtering, onTogglePin, onMove }: {
  item: WorkspaceModule;
  index: number;
  count: number;
  pinned: boolean;
  filtering: boolean;
  onTogglePin: (id: WorkspaceModuleId) => void;
  onMove: (from: number, to: number, control: OrderControl) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging, isOver } = useSortable({ id: item.id, disabled: filtering });
  const { Icon } = workspaceModuleNav[item.id];
  const group = sharedGroupFor(item.id);

  return <li ref={setNodeRef} data-insert={isOver && !isDragging || undefined} data-dragging={isDragging || undefined} data-pinned={pinned || undefined} style={{
    transform: transform ? `translateY(${transform.y}px)` : undefined,
    transition,
  }}>
    <button ref={setActivatorNodeRef} className="shared-order-handle" {...attributes} {...listeners} disabled={filtering}
      aria-label={`拖动${item.name}排序`} aria-roledescription="排序手柄" title={filtering ? '清空筛选后可拖动排序' : '拖动排序'}>
      <GripVertical size={17} aria-hidden="true" />
    </button>
    <Icon size={16} aria-hidden="true" />
    <span className="shared-order-name">
      <strong>{item.name}</strong>
      <small>{group.name}</small>
    </span>
    <button type="button" className={`shared-order-pin ${pinned ? 'is-pinned' : ''}`} aria-pressed={pinned}
      aria-label={`${pinned ? '取消置顶' : '置顶'}${item.name}`} title={pinned ? '取消置顶常用' : '置顶为常用栏目'}
      onClick={() => onTogglePin(item.id)}>
      <Pin size={14} aria-hidden="true" />
    </button>
    <select className="shared-order-position" aria-label={`${item.name}的位置`} value={index}
      onKeyDown={event => {
        if (event.key !== 'Home' && event.key !== 'End') return;
        const select = event.currentTarget;
        if (!CSS.supports('selector(select:open)') || select.matches(':open') || event.target !== select) return;
        event.preventDefault();
        onMove(index, event.key === 'Home' ? 0 : count - 1, select);
      }}
      onChange={event => onMove(index, Number(event.currentTarget.value), event.currentTarget)}>
      {Array.from({ length: count }, (_, position) => <option key={position} value={position}>第 {position + 1} 位</option>)}
    </select>
    <div className="shared-order-arrows">
      <button aria-label={`上移${item.name}`} title="上移" aria-disabled={index === 0}
        onClick={event => onMove(index, index - 1, event.currentTarget)}><ArrowUp size={16} aria-hidden="true" /></button>
      <button aria-label={`下移${item.name}`} title="下移" aria-disabled={index === count - 1}
        onClick={event => onMove(index, index + 1, event.currentTarget)}><ArrowDown size={16} aria-hidden="true" /></button>
    </div>
  </li>;
}

export default function SharedWorkspaceOrder({ modules, defaultModules = workspaceModules, pinned = defaultPinnedSharedModules, pinLimit = 10, pinsOnly = false, onClose, onSave }: {
  modules: WorkspaceModule[];
  pinLimit?: number;
  pinsOnly?: boolean;
  defaultModules?: readonly WorkspaceModule[];
  pinned?: readonly WorkspaceModuleId[];
  onClose: (id?: string) => void;
  onSave: (order: WorkspaceModuleId[], pinned: WorkspaceModuleId[]) => void;
}) {
  const visibleIds = new Set(modules.map(item => item.id));
  const defaultPins = defaultPinnedSharedModules.filter(id => visibleIds.has(id));
  const [draft, setDraft] = useState(modules);
  const [draftPinned, setDraftPinned] = useState<WorkspaceModuleId[]>(() => pinned.filter(id => visibleIds.has(id)));
  const [filter, setFilter] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [draggedId, setDraggedId] = useState<UniqueIdentifier | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const changedId = useRef<string | undefined>(undefined);
  const movedControl = useRef<OrderControl>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const draggedItem = draft.find(item => item.id === draggedId);
  const DraggedIcon = draggedItem && workspaceModuleNav[draggedItem.id].Icon;
  const orderChanged = draft.some((item, index) => item.id !== modules[index]?.id);
  const initialPinned = pinned.filter(id => visibleIds.has(id));
  const pinnedChanged = draftPinned.length !== initialPinned.length || draftPinned.some((id, i) => id !== initialPinned[i]);
  const changed = orderChanged || pinnedChanged;
  const isDefault = draft.every((item, index) => item.id === defaultModules[index]?.id)
    && draftPinned.length === defaultPins.length
    && draftPinned.every((id, i) => id === defaultPins[i]);

  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  useLayoutEffect(() => {
    movedControl.current?.focus({ preventScroll: true });
    movedControl.current?.scrollIntoView({ block: 'nearest' });
    movedControl.current = null;
  }, [draft]);

  function move(index: number, next: number, control?: OrderControl) {
    if (index < 0 || next < 0 || next >= draft.length || index === next) return;
    changedId.current = draft[index].id;
    movedControl.current = control ?? null;
    setDraft(arrayMove(draft, index, next));
    if (control) setAnnouncement(`${draft[index].name}已移到第 ${next + 1} 位`);
  }

  function togglePin(id: WorkspaceModuleId) {
    changedId.current = id;
    setDraftPinned(old => {
      if (old.includes(id)) {
        setAnnouncement('已取消置顶');
        return old.filter(x => x !== id);
      }
      if (old.length >= pinLimit) {
        setAnnouncement(`最多置顶 ${pinLimit} 个常用共享栏目`);
        return old;
      }
      setAnnouncement('已置顶到常用栏目');
      return [...old, id];
    });
  }

  function sortByPinnedFirst() {
    const pinSet = new Set(draftPinned);
    setDraft(old => [...old.filter(item => pinSet.has(item.id)), ...old.filter(item => !pinSet.has(item.id))]);
    setAnnouncement('已将置顶栏目排到最前');
    list.current?.scrollTo({ top: 0 });
  }

  function sortByGroups() {
    const groupOrder = sharedModuleGroups.flatMap(g => g.ids as readonly WorkspaceModuleId[]);
    const rank = new Map(groupOrder.map((id, idx) => [id, idx]));
    setDraft(old => [...old].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999)));
    setAnnouncement('已按语义分组顺序整理');
    list.current?.scrollTo({ top: 0 });
  }

  const detectCollision: CollisionDetection = args => {
    if (!args.pointerCoordinates) return closestCenter(args);
    const { x, y } = args.pointerCoordinates;
    const bounds = list.current?.getBoundingClientRect();
    if (!bounds || x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return [];
    return pointerWithin(args);
  };
  const positionOf = (id?: UniqueIdentifier) => draft.findIndex(item => item.id === id);
  const query = filter.trim().toLowerCase();
  const visibleRows = draft
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !query || `${item.name} ${item.id} ${sharedGroupFor(item.id).name} ${workspaceModuleNav[item.id].hint}`.toLowerCase().includes(query));

  return <dialog ref={dialog} className="shared-order-dialog motion-native" aria-labelledby="shared-order-title" aria-describedby="shared-order-description" onCancel={event => { if (draggedId !== null) event.preventDefault(); }} onClose={event => onClose(event.currentTarget.returnValue === "saved" ? changedId.current : undefined)}>
    <header className="shared-order-heading">
      <div>
        <h2 id="shared-order-title">{pinsOnly ? '管理固定栏目' : '管理共享栏目顺序与置顶'}</h2>
        <p id="shared-order-description">{pinsOnly ? `保留 ${draftPinned.length} 个固定栏目。取消图钉后保存将移出固定区。` : `共 ${draft.length} 个栏目 · 已置顶 ${draftPinned.length}${Number.isFinite(pinLimit) ? "/" + pinLimit : ""} 个常用栏目。`}{filter.trim() ? '筛选时可选位，清空筛选后可拖动。' : pinsOnly ? '拖动或选位可调整固定顺序。' : '调整全部顺序请拖动、选位或按分组整理。'}</p>
      </div>
      <button className="icon-button" aria-label="关闭栏目排序" onClick={() => dialog.current?.close()}><X size={16} /></button>
    </header>
    <div className="shared-order-tools">
      <div className="shared-order-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="快速定位栏目名称或分组…" aria-label="筛选待排序栏目" />
      </div>
      {!pinsOnly && <div className="shared-order-presets">
        <button type="button" className="secondary-button" onClick={sortByPinnedFirst}><Pin size={13} />置顶排前</button>
        <button type="button" className="secondary-button" onClick={sortByGroups}><Layers size={13} />按分组归类</button>
      </div>}
    </div>
    <DndContext sensors={sensors} collisionDetection={detectCollision}
      onDragStart={({ active }) => setDraggedId(active.id)}
      onDragCancel={() => setDraggedId(null)}
      onDragEnd={({ active, over }) => {
        setDraggedId(null);
        move(positionOf(active.id), positionOf(over?.id));
      }}
      accessibility={{
        screenReaderInstructions: {
          draggable: '按空格或回车键拿起栏目，使用上下方向键移动，再按空格或回车键放下，按 Esc 取消拖动。',
        },
        announcements: {
          onDragStart: ({ active }) => `已拿起${draft[positionOf(active.id)]?.name ?? '栏目'}`,
          onDragOver: ({ over }) => over ? `目标位置为第 ${positionOf(over.id) + 1} 位` : undefined,
          onDragEnd: ({ over }) => over ? `栏目已放在第 ${positionOf(over.id) + 1} 位` : '已取消拖动',
          onDragCancel: () => '已取消拖动',
        },
      }}>
      <SortableContext items={draft} strategy={verticalListSortingStrategy}>
        <ol ref={list} className="shared-order-list">
          {visibleRows.length ? visibleRows.map(({ item, index }) => (
            <OrderRow key={item.id} item={item} index={index} count={draft.length}
              pinned={draftPinned.includes(item.id)} filtering={!!query}
              onTogglePin={togglePin} onMove={move} />
          )) : <li className="shared-order-empty">没有匹配的共享栏目</li>}
        </ol>
      </SortableContext>
      <DragOverlay dropAnimation={null} modifiers={[({ transform }) => ({ ...transform, x: 0 })]} style={{ pointerEvents: 'none' }}>
        {draggedItem && DraggedIcon && <div className="shared-order-preview" aria-hidden="true">
          <GripVertical size={17} /><DraggedIcon size={16} /><span>{draggedItem.name}</span>
        </div>}
      </DragOverlay>
    </DndContext>
    <p className="sr-only" role="status">{announcement}</p>
    <footer className="shared-order-footer">
      <button className="text-button" disabled={pinsOnly ? !changed : isDefault} onClick={() => {
        setDraft(pinsOnly ? modules : [...defaultModules]);
        setDraftPinned(pinsOnly ? initialPinned : defaultPins);
        setAnnouncement(pinsOnly ? '已恢复原固定顺序' : '已恢复默认顺序与置顶');
        list.current?.scrollTo({ top: 0 });
      }}>{pinsOnly ? '撤销修改' : '恢复默认'}</button>
      <button className="secondary-button" onClick={() => dialog.current?.close()}>取消</button>
      <button className="run-button" disabled={!changed} onClick={() => {
        const sorted = draft.map(item => item.id);
        onSave(sorted, pinsOnly ? sorted.filter(id => draftPinned.includes(id)) : draftPinned);
        dialog.current?.close("saved");
      }}>保存设置</button>
    </footer>
  </dialog>;
}
