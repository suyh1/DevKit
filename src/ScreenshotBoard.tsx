import { useNarrowWorkspace } from './useNarrowWorkspace';
import { OptionalPanel } from './project-components';
import FloatingDetails from './FloatingDetails';
import { TextInput } from './TextControl';
import SegmentedControl from './SegmentedControl';
import { useCallback, useEffect, useLayoutEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { collab, useLive, useCollabList, useOperation, type PageProps } from './collab-api';
import { drawMark, prepareScreenshot, type Board, type BoardInfo, type Brush, type Point } from './board-canvas';
import { openWorkspaceLink, useWorkspaceResource } from './workspace-links';
import { useConfirmation } from './Confirmation';
import {
  ArrowUpRight,
  Pencil,
  Square,
  Circle,
  Type,
  PanelsTopLeft,
  ImagePlus,
  Plus,
  FolderOpen,
  ChevronDown,
  Download,
  Scan,
  Undo2,
  Image as ImageIcon,
  Search,
} from 'lucide-react';
import { saveBlob } from './files';

const brushIcons = { pen: Pencil, rect: Square, ellipse: Circle, arrow: ArrowUpRight, text: Type };
const tools: Record<Brush['tool'], string> = {
  pen: '画笔',
  rect: '矩形',
  ellipse: '椭圆',
  arrow: '箭头',
  text: '文字',
};
export function ScreenshotBoard({ active, edit }: PageProps) {
  const list = useCollabList<BoardInfo>('whiteboard', active);
  const narrow = useNarrowWorkspace();
  const resource = useWorkspaceResource('whiteboard');
  const library = useRef<HTMLElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const anchor = useRef({ index:0, scroll:0 });
  const goToTitle = useRef('');
  const libraryButton = useRef<HTMLButtonElement>(null);
  const previousSelection = useRef<string | undefined>(undefined);
  const selected = list.value?.some(row => row.id === resource) ? resource :
    list.value?.[Math.min(anchor.current.index, list.value.length - 1)]?.id;
  function enterBoard(id: string) {
    goToTitle.current = id;
    anchor.current.index = Math.max(0, list.value?.findIndex(row => row.id === id) ?? 0);
    setLibraryOpen(false);
    openWorkspaceLink('whiteboard', id);
  }
  const [aspect, setAspect] = useState('landscape');
  const previewId = useId();
  const blankSize = aspect === 'portrait' ? { width:800,height:1280 } : aspect === 'square' ? { width:1024,height:1024 } : { width:1280,height:800 };
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [title, setTitle] = useState(''),
    [query, setQuery] = useState('');
  const picker = useRef<HTMLInputElement>(null),
    op = useOperation();
  const matches = list.value?.filter(board => board.name.toLowerCase().includes(query.toLowerCase()));
  useLayoutEffect(() => {
    const position = list.value?.findIndex(board => board.id === selected) ?? -1;
    if (position >= 0) anchor.current.index = position;
  }, [selected, list.value]);
  useLayoutEffect(() => {
    if (!active) return;
    if (libraryOpen && !selected) {
      setLibraryOpen(false);
      return;
    }
    let target: HTMLElement | null | undefined;
    if (libraryOpen) {
      const index = library.current?.querySelector<HTMLElement>('.board-rows');
      if (index) index.scrollTop = anchor.current.scroll;
      target = Array.from(index?.querySelectorAll<HTMLButtonElement>('[data-board-id]') || []).find(el => el.dataset.boardId === selected) ||
        index?.querySelector('button') || library.current?.querySelector('input');
    } else if (goToTitle.current === selected || (previousSelection.current && !list.value?.some(b => b.id === previousSelection.current))) {
      target = root.current?.querySelector('.board-name h2, .board-create .file-pick-button, .board-waiting');
    }
    previousSelection.current = selected;
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'nearest'});
      if (!libraryOpen && goToTitle.current === selected) goToTitle.current = '';
    });
    return () => cancelAnimationFrame(frame);
  }, [active, selected, resource, libraryOpen, narrow]);
  function create(file?: File) {
    if (!edit) return;
    void op.run(async () => {
      const image = file ? await prepareScreenshot(file) : blankSize;
      const board = await collab<BoardInfo>('whiteboard', 'create', {
        ...image,
        name: title.trim() || file?.name || '未命名白板',
      });
      setTitle('');
      await list.refresh();
      enterBoard(board.id);
    });
  }
  const creation = <div className="board-create">
      <h2 className="section-title">
        <PanelsTopLeft />
        {selected ? '新建画板' : '画板库'}
      </h2>
      <button className="file-pick-button board-drop-start" disabled={op.busy} onClick={() => picker.current?.click()}>
        <ImagePlus size={24} /><strong>从截图新建</strong><small>拖入或粘贴 PNG、JPEG、WebP</small>
      </button>
      <label>
        画板名称（可选）
        <TextInput
          aria-label="新画板名称"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={100}
          placeholder="未命名白板"
        />
      </label>
      <details className="board-blank-options"><summary>新建空白画板</summary>
      <label className="board-ratio">空白画板比例
        <select aria-label="空白画板比例" aria-describedby={previewId} value={aspect} onChange={e => setAspect(e.target.value)}>
          <option value="landscape">横屏</option><option value="square">方形</option><option value="portrait">竖屏</option>
        </select>
        <span className="board-size-preview" id={previewId}>
          <i aria-hidden="true" style={{ aspectRatio: blankSize.width / blankSize.height }} />
          {blankSize.width} × {blankSize.height} 像素
        </span>
      </label>
      <button disabled={op.busy} onClick={() => create()}>
        <Plus size={17} />
        创建空白画板
      </button>
      </details>
      <input
        ref={picker}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          if (e.target.files?.[0]) create(e.target.files[0]);
          e.target.value = '';
        }}
      />
    </div>;
  return (
    <div
      ref={root} className="board-layout" data-library={libraryOpen || undefined}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files[0]) create(e.dataTransfer.files[0]);
      }}
      onPaste={(e) => {
        if (e.clipboardData.files[0]) {
          e.preventDefault();
          create(e.clipboardData.files[0]);
        }
      }}
    >
      {selected && (
        <div className="board-library-bar">
          <button ref={libraryButton}
            aria-expanded={libraryOpen}
            aria-controls="board-library-panel"
            onClick={() => setLibraryOpen(!libraryOpen)}
          >
            <FolderOpen />
            画板库 <span className="collab-count">{list.value?.length ?? 0}</span>
            <ChevronDown size={15} />
          </button>
        </div>
      )}
      {(op.message || list.error) && <div role="status" className="board-feedback">
        {list.error || op.message}
        {list.error && <button className="secondary-button" onClick={() => void list.refresh()}>重新读取画板</button>}
      </div>}
      {((!selected && edit) || libraryOpen) && (
        <OptionalPanel open={libraryOpen && narrow} title="画板列表" close={() => setLibraryOpen(false)}><aside ref={library} id="board-library-panel" className="board-library" onKeyDown={event => {
          if (libraryOpen && !narrow && event.key === 'Escape') { setLibraryOpen(false); libraryButton.current?.focus(); }
        }}>
          {!!list.value?.length && <div className="board-index">
            <h2>已有画板</h2>
            <label className="collab-search">
              <Search size={16} />
              <TextInput
                aria-label="查找白板"
                placeholder="查找白板"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="board-rows" onScroll={event => { anchor.current.scroll = event.currentTarget.scrollTop; }}>
            {matches?.map((b) => (
                <button
                  className="collab-record"
                  aria-pressed={b.id === selected}
                  data-board-id={b.id} key={b.id}
                  onClick={() => enterBoard(b.id)}
                >
                  <strong>{b.name}</strong>
                  <small>
                    {b.width} × {b.height} · {b.count} 个标注
                  </small>
                </button>
              ))}
            </div>
            {!!list.value?.length && !matches?.length && <p className="collab-muted" role="status">没有匹配的画板。</p>}
          </div>}
          {edit && (selected ? <details className="board-add"><summary>新建画板</summary>{creation}</details> : creation)}
        </aside></OptionalPanel>
      )}
      {selected ? (
        <BoardEditor key={selected} name={list.value?.find(b => b.id === selected)?.name} id={selected} active={active} edit={edit} refreshList={list.refresh} />
      ) : !edit && !list.error && (
        <div tabIndex={-1} className="board-waiting">
          <ImageIcon size={36} />
          <strong>{list.value ? '等待共享画板' : '正在读取画板…'}</strong>
        </div>
      )}
    </div>
  );
}
function BoardEditor({ id, name, active, edit, refreshList }: PageProps & { id: string; name?:string; refreshList: () => Promise<void> }) {
  const cache = useRef<Board | undefined>(undefined);
  const load = useCallback(async () => {
    const board = await collab<Board | null>('whiteboard', 'read', { id, revision: cache.current?.revision });
    if (board && (!cache.current || board.revision >= cache.current.revision)) cache.current = board;
    return cache.current;
  }, [id]);
  const live = useLive(active, load, 850),
    board = live.value;
  const [image, setImage] = useState<HTMLImageElement>(),
    [imageError, setImageError] = useState('');
  const [tool, setTool] = useState<Brush['tool']>('pen'),
    [color, setColor] = useState('#dc384b'),
    [width, setWidth] = useState(4),
    [text, setText] = useState('');
  const [preview, setPreview] = useState<Brush>(),
    [history, setHistory] = useState<string[]>([]),
    [zoom, setZoom] = useState(false);
  const [selectedMark, setSelectedMark] = useState('');
  const [compare, setCompare] = useState(false), [split, setSplit] = useState(50);
  const [decodeAttempt, setDecodeAttempt] = useState(0);
  const comparePointer = useRef<number | null>(null);
  const [rename, setRename] = useState<string>();
  const textField = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null),
    stroke = useRef<{ pointer: number; brush: Brush } | null>(null);
  const confirm = useConfirmation(),
    op = useOperation();
  useEffect(() => {
    if (!active || !board?.image || image) return;
    let alive = true;
    void collab<string>('whiteboard', 'image', { id })
      .then(async (data) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + data;
        await img.decode();
        if (alive) {
          setImage(img);
          setImageError('');
        }
      })
      .catch((e) => {
        if (alive) setImageError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [id, board?.image, active, image, decodeAttempt]);
  function drawBoard(ctx: CanvasRenderingContext2D, board: Board, image?: HTMLImageElement) {
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, board.width, board.height);
    if (image) ctx.drawImage(image, 0, 0);
    for (const mark of board.marks) drawMark(ctx, mark);
  }
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !board) return;
    drawBoard(ctx, board, image);
    if (preview) drawMark(ctx, preview);
    if (compare && image) {
      const edge = Math.round(board.width * split / 100);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, edge, board.height); ctx.clip();
      ctx.fillStyle = 'white'; ctx.fillRect(0,0,edge,board.height); ctx.drawImage(image,0,0); ctx.restore();
      ctx.fillStyle = '#147d64'; ctx.fillRect(edge,0,2,board.height);
    }
    const selected = board.marks.find(mark => mark.id === selectedMark);
    if (selected?.points.length) {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const [x, y] of selected.points) {
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
      ctx.save();
      ctx.lineWidth = 3; ctx.strokeStyle = '#fff';
      const frame = [left - 5, top - 5, Math.max(10, right - left + 10), Math.max(10, bottom - top + 10)] as const;
      ctx.strokeRect(...frame);
      ctx.lineWidth = 2; ctx.strokeStyle = '#132639'; ctx.setLineDash([5, 4]); ctx.strokeRect(...frame);
      ctx.restore();
    }
  }, [board, image, preview, compare, split, selectedMark]);
  function point(e: PointerEvent<HTMLCanvasElement>): Point {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      Math.max(0, Math.min(board!.width, Math.round(((e.clientX - r.left) * board!.width) / r.width))),
      Math.max(0, Math.min(board!.height, Math.round(((e.clientY - r.top) * board!.height) / r.height))),
    ];
  }
  function begin(e: PointerEvent<HTMLCanvasElement>) {
    if (compare && board && e.button === 0) { comparePointer.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); setSplit(point(e)[0] / board.width * 100); return; }
    if (edit && tool === 'text' && !text.trim() && e.button === 0) { textField.current?.focus(); return; }
    if (
      !edit ||
      op.busy ||
      !board ||
      (board.image && !image) ||
      stroke.current ||
      e.button !== 0 ||
      (tool === 'text' && !text.trim())
    )
      return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    const brush = { tool, color, width, text, points: tool === 'pen' || tool === 'text' ? [p] : [p, p] };
    stroke.current = { pointer: e.pointerId, brush };
    setPreview(brush);
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    if (comparePointer.current === e.pointerId && board) { setSplit(point(e)[0] / board.width * 100); return; }
    const current = stroke.current;
    if (current?.pointer !== e.pointerId) return;
    const brush = current.brush,
      p = point(e);
    if (brush.tool === 'text') return;
    const points = brush.tool === 'pen' ? [...brush.points, p] : [brush.points[0], p];
    current.brush = { ...brush, points: points.length > 1024 ? points.filter((_, i) => i % 2 === 0) : points };
    setPreview(current.brush);
  }
  function finish(e: PointerEvent<HTMLCanvasElement>) {
    if (comparePointer.current === e.pointerId) { comparePointer.current = null; return; }
    if (stroke.current?.pointer !== e.pointerId) return;
    move(e);
    const mark = stroke.current.brush;
    stroke.current = null;
    void op.run(async () => {
      try {
        const result = await collab<{ markId: string }>('whiteboard', 'mark', { id, mark });
        setHistory((h) => [...h, result.markId]);
        await Promise.all([live.refresh(), refreshList()]);
      } finally {
        setPreview(undefined);
      }
    });
  }
  const undo = history.filter((markId) => board?.marks.some((m) => m.id === markId)).at(-1);
  const ready = board && (!board.image || image);
  return (
    <section className="collab-detail board-editor">
      <div className="collab-bar">
        <div className="board-name">
          <h2 tabIndex={-1}>{board?.name || name || '画板'}</h2>
          {board && (
            <small>
              {board.width} × {board.height} px
            </small>
          )}
        </div>
        <div className="collab-actions">
          {image && <button aria-pressed={compare} disabled={!!preview} onClick={() => setCompare(!compare)}>原图对照</button>}
          <button onClick={() => setZoom(!zoom)}>
            <Scan size={16} />
            {zoom ? '适应宽度' : '原始尺寸'}
          </button>
          <button
            disabled={!ready || !!preview}
            onClick={() =>
              void op.run(async () => {
                if (!board || !image) throw new Error('截图尚未加载，请稍后导出。');
                const output = document.createElement('canvas');
                output.width = board.width;
                output.height = board.height;
                const ctx = output.getContext('2d');
                if (!ctx) throw new Error('无法创建用于导出的画布。');
                drawBoard(ctx, board, image);
                const blob = await new Promise<Blob>((resolve, reject) =>
                  output.toBlob((b) => (b ? resolve(b) : reject(new Error('导出失败。'))), 'image/png'),
                );
                return saveBlob(blob, board.name + '.png');
              })
            }
          >
            <Download size={16} />
            {board ? '导出 PNG · ' + board.name : '导出 PNG'}
          </button>
        </div>
      </div>
      {(op.message || live.error || imageError) && <p role="status">{live.error || imageError || op.message}
        {live.error && <button className="secondary-button" onClick={() => void live.refresh()}>重新读取画板内容</button>}
      </p>}
      {board && board.marks.length > 0 && <label className="board-record-picker">标注记录 · {board.marks.length}
        <select value={board.marks.some(mark => mark.id === selectedMark) ? selectedMark : ''}
          onChange={e => setSelectedMark(e.target.value)}>
          <option value="">选择要定位的标注</option>
          {board.marks.map((mark, i) => <option key={mark.id} value={mark.id}>{i + 1}. {tools[mark.tool]} · {mark.author}{mark.text && ' · ' + mark.text.slice(0, 40)}</option>)}
        </select></label>}
      {compare && <label className="board-comparison">原图 / 标注<input type="range" min={0} max={100} aria-label="原图对照分界" value={split} onChange={e => setSplit(Number(e.target.value))} /><output>{Math.round(split)}%</output></label>}
      {imageError && <button onClick={() => { setImageError(''); setDecodeAttempt(n => n + 1); }}>重试读取截图</button>}
      {edit && tool === 'text' && (
        <label className="brush-options">标注文字
          <TextInput ref={textField} autoFocus aria-label="标注文字" placeholder="输入文字，再点画布定位"
            maxLength={240} value={text} onChange={event => setText(event.target.value)} />
        </label>
      )}
      <div className="board-stage">
        {edit && (
          <div className="board-tools" inert={compare} role="group" aria-label="绘图工具">
            {(Object.keys(tools) as Brush['tool'][]).map((t) => {
              const Icon = brushIcons[t];
              return (
                <button
                  className={t === 'rect' || t === 'ellipse' ? 'individual-shape' : undefined}
                  key={t}
                  aria-label={tools[t]}
                  title={tools[t]}
                  aria-pressed={tool === t}
                  onClick={() => setTool(t)}
                >
                  <Icon size={19} />
                </button>
              );
            })}
            <select
              className="compact-shape"
              aria-label="选择形状"
              value={tool === 'rect' || tool === 'ellipse' ? tool : ''}
              onChange={event => setTool(event.target.value as 'rect' | 'ellipse')}
            >
              <option value="" disabled>形状</option>
              <option value="rect">矩形</option>
              <option value="ellipse">椭圆</option>
            </select>
            <button
              className="board-undo"
              title="撤销我的上一笔"
              aria-label="撤销我的上一笔"
              disabled={!undo || op.busy}
              onClick={() =>
                void op.run(async () => {
                  await collab('whiteboard', 'erase', { id, markId: undo });
                  await live.refresh();
                })
              }
            >
              <Undo2 size={19} />
            </button>
          </div>
        )}
        {board && (
          <div className={'collab-canvas' + (zoom ? ' native' : '')}>
            <canvas
              className={board.image && !image && !imageError ? 'image-loading' : undefined}
              aria-busy={!!board.image && !image && !imageError}
              ref={canvas}
              width={board.width}
              height={board.height}
              aria-label="共享标注画布"
              style={{ touchAction: edit || compare ? 'none' : 'auto' }}
              onPointerDown={begin}
              onPointerMove={move}
              onPointerUp={finish}
              onPointerCancel={() => {
                comparePointer.current = null; stroke.current = null;
                setPreview(undefined);
              }}
            />
          </div>
        )}
      </div>
      {edit && (
        <div className="brush-options">
          <strong>{tools[tool]}</strong>
          <label>
            颜色
            <input type="color" aria-label="标注颜色" value={color} onChange={(e) => setColor(e.target.value)} />
          </label>
          <div className="choice-field">
            <span>线宽</span>
            <SegmentedControl label="线宽" value={String(width)}
              options={[{ value: '2', label: '2 px' }, { value: '4', label: '4 px' }, { value: '8', label: '8 px' }]} onChange={value => setWidth(Number(value))} />
          </div>
        </div>
      )}
      {board && (
        <FloatingDetails>
          <summary>标注记录（{board.marks.length}）</summary>
          {[...board.marks].reverse().map((mark) => (
            <div className="collab-log" key={mark.id}>
              <span>{mark.author}</span>
              <strong>{tools[mark.tool]}</strong>
              <span>{mark.text}</span>
              {edit && (
                <button
                  disabled={op.busy}
                  onClick={() =>
                    void op.run(async () => {
                      await collab('whiteboard', 'erase', { id, markId: mark.id });
                      await live.refresh();
                    })
                  }
                >
                  移除此标注
                </button>
              )}
            </div>
          ))}
        </FloatingDetails>
      )}
      {edit && board && (
        <details className="board-manage">
          <summary>管理画板</summary>
          <div className="collab-actions">
            {rename === undefined ? (
              <button onClick={() => setRename(board.name)}>重命名</button>
            ) : (
              <>
                <TextInput
                  aria-label="画板名称"
                  value={rename}
                  onChange={(e) => setRename(e.target.value)}
                  maxLength={100}
                />
                <button
                  onClick={() =>
                    void op.run(async () => {
                      await collab('whiteboard', 'rename', { id, revision: board.revision, name: rename });
                      setRename(undefined);
                      await live.refresh();
                      await refreshList();
                    })
                  }
                >
                  保存名称
                </button>
                <button onClick={() => setRename(undefined)}>取消</button>
              </>
            )}
            <button
              onClick={() =>
                void op.run(async () => {
                  if (
                    !(await confirm({
                      title: '删除整张白板？',
                      detail: '所有设备上的截图与标注都将移除。',
                      confirm: '删除白板',
                    }))
                  )
                    return;
                  await collab('whiteboard', 'remove', { id, revision: board.revision });
                  openWorkspaceLink('whiteboard');
                  await refreshList();
                })
              }
            >
              删除白板
            </button>
          </div>
        </details>
      )}
    </section>
  );
}
