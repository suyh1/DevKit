import { useEffect, useRef, useState } from 'react';
import { GripVertical, Plus, Settings2 } from 'lucide-react';
import { TextInput } from '../TextControl';
import ActionPopover from '../ActionPopover';
import { useDocuments } from './document-context';
import { editableColumn, reorderColumns } from './sheet-preview';

export function ExportColumns({ available, columns, missing, review }: {
  available: string[]; columns: string[]; missing: string[]; review: boolean;
}) {
  const {
    option,
    task: { options },
    ready,
    busy,
  } = useDocuments();
  const [field, update] = useState(options.columns ?? '');
  const [search, query] = useState('');
  const [target, dragOver] = useState<number>();
  const [notice, say] = useState('');
  const dragged = useRef(-1);
  const group = useRef<HTMLDivElement>(null);
  const subset = available.filter((column) => column.toLowerCase().includes(search.trim().toLowerCase()));
  const sorted = columns.length <= 200 && columns.every(editableColumn);
  useEffect(() => {
    update(options.columns ?? '');
  }, [options.columns]);
  function apply(names: string[]) {
    const text = names.join(',');
    option({ columns: text, columnsReview: '' }, ready);
    update(text);
  }
  function move(from: number, to: number) {
    if (busy || !sorted || from === to || from < 0 || to < 0 || to >= columns.length) return;
    const next = reorderColumns(columns, from, to);
    apply(next);
    say(next[to] + ' 已移到第 ' + (to + 1) + ' 列');
    const follow = () => {
      const button = group.current?.querySelectorAll<HTMLButtonElement>('.sheet-grip')[to];
      if (button && !button.disabled) button.focus();
    };
    requestAnimationFrame(follow);
  }
  const active = new Set(columns);
  const absent = new Set(missing);
  const valid = columns.filter(column => !absent.has(column));
  return (
    <div className="rp-line sheet-order" ref={group}>
      {review && <span role="alert" className="task-error">工作区缺少导出列。请选择要导出的列，或明确全选。</span>}
      {!!missing.length && <span role="alert" className="task-error">
        找不到导出列「{missing.slice(0, 3).map(name => name || '空列名').join('、')}」{missing.length > 3 && '等 ' + missing.length + ' 列'}。请修改原文或重新选列。
      </span>}
      {!!missing.length && !!valid.length && (
        <button className="secondary-button" type="button" disabled={busy} onClick={() => apply(valid)}>
          只用仍存在的 {valid.length} 列
        </button>
      )}
      <strong>导出列 · 已选 {valid.length} / {available.length}</strong>
      {columns.slice(0, 200).map((column, i) => (
        <button
          key={column}
          type="button"
          className="sheet-grip"
          data-missing={absent.has(column)}
          title="拖动调序，或用 Alt + 左右方向键移动"
          aria-label={'列 ' + (column || '空列名') + '，第 ' + (i + 1) + ' 列'}
          aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
          aria-disabled={busy || !sorted}
          draggable={!busy && sorted}
          data-drop={target === i}
          onDragStart={(e) => {
            dragged.current = i;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', column);
          }}
          onDragOver={(e) => {
            if (dragged.current !== -1) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              dragOver(i);
            }
          }}
          onDragEnd={() => {
            dragged.current = -1;
            dragOver(undefined);
          }}
          onDrop={(e) => {
            e.preventDefault();
            move(dragged.current, i);
            dragged.current = -1;
            dragOver(undefined);
          }}
          onKeyDown={(e) => {
            if (!e.altKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
            e.preventDefault();
            e.stopPropagation();
            move(i, i + (e.key === 'ArrowLeft' ? -1 : 1));
          }}
        >
          <GripVertical size={14} />
          <span>{column || '空列名'}</span>
        </button>
      ))}
      {columns.length > 200 && <span>共 {columns.length} 列</span>}
      <ActionPopover
        className="sheet-column-menu"
        triggerClassName="text-button"
        label="选择导出列"
        trigger={
          <>
            <Plus size={14} />
            选择列
          </>
        }
        returnFocus={(button) => button}
        keepOpen
      >
        <form
          className="sheet-form"
          onSubmit={(e) => {
            e.preventDefault();
            option({ columns: field, columnsReview: '' }, ready);
          }}
        >
          <label>
            导出列
            <TextInput value={field} onChange={(e) => update(e.target.value)} placeholder="留空全选，用逗号分隔" />
          </label>
          <div className="rp-line">
            <button className="secondary-button" disabled={busy} type="button" onClick={() => apply([])}>
              全选并恢复顺序
            </button>
            <button className="run-button" type="submit" disabled={busy || (review && !field.trim())}>
              应用列名
            </button>
          </div>
          {available.length > 10 && (
            <TextInput
              type="search"
              aria-label="查找列名"
              placeholder="查找列名"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
          )}
          <div className="sheet-choices">
            {subset.slice(0, 100).map((column) => (
              <label key={column}>
                <input
                  type="checkbox"
                  checked={active.has(column)}
                  disabled={
                    busy ||
                    (active.has(column) && columns.length === 1) ||
                    (!active.has(column) && !editableColumn(column)) ||
                    columns.some((c) => !editableColumn(c) && c !== column)
                  }
                  onChange={(e) => apply(e.target.checked ? [...columns, column] : columns.filter((c) => c !== column))}
                />
                {column || '空列名'}
              </label>
            ))}
          </div>
          {subset.length > 100 && <small>仅显示前 100 列，可查找其余列。</small>}
          {!sorted && <small>超过 200 列或列名含逗号、首尾空格或空名称时，使用全选或手动列名。</small>}
        </form>
      </ActionPopover>
      <span className="sr-only" role="status">
        {notice}
      </span>
    </div>
  );
}

export function ExportMarkers() {
  const {
    option,
    task: { options },
    ready,
    busy,
  } = useDocuments();
  const { missingMarker = '', nullMarker = '' } = options;
  const [missing, setMissing] = useState(missingMarker),
    [empty, setEmpty] = useState(nullMarker);
  useEffect(() => {
    setMissing(missingMarker);
    setEmpty(nullMarker);
  }, [missingMarker, nullMarker]);
  const same = missing && missing === empty;
  return (
    <ActionPopover
      label="标记设置"
      className="sheet-column-menu"
      triggerClassName="secondary-button"
      trigger={
        <>
          <Settings2 size={14} />
          {missingMarker || nullMarker ? '标记已设置' : '标记设置'}
        </>
      }
      returnFocus={(button) => button}
      keepOpen
    >
      <form
        className="sheet-form sheet-markers"
        onSubmit={(e) => {
          e.preventDefault();
          if (!same) option({ missingMarker: missing, nullMarker: empty }, ready);
        }}
      >
        <label>
          缺失字段标记
          <TextInput value={missing} placeholder="留空输出空格子" onChange={(e) => setMissing(e.target.value)} />
        </label>
        <label>
          null 标记
          <TextInput value={empty} placeholder="留空输出空格子" onChange={(e) => setEmpty(e.target.value)} />
        </label>
        {same && <small role="alert">缺失和 null 请使用不同标记。</small>}
        <small>空字符串始终为空格子。标记不能与已有的值相同。</small>
        <button type="submit" className="secondary-button" disabled={busy || !!same}>
          应用标记
        </button>
      </form>
    </ActionPopover>
  );
}
