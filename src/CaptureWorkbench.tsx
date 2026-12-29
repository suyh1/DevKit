import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Copy, Download, ImagePlus, Pin, Redo2, Scan, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { useContentWidth } from './surface-layout';
import { CaptureTools, CaptureHistory } from './CaptureTools';
import { brushNames, fittedCapture, physicalPoint } from './capture-view';
import type { Point } from './capture-drawing';
import type { Dimensions } from './analysis/vision-view';
import './analysis/reports.css';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { captureRegion, saveBlob } from './files';
import { modShortcut } from './platform-keys';
import { imageReceivers, toolClient } from './tool-clients';
import { tools } from './tools';
import {
  annotationFits,
  createPngCache,
  createPreview,
  renderStroke,
  stamp,
  type Brush,
  type Stroke,
} from './capture-drawing';
import type { Notify } from './ToastStack';
import './capture.css';

const message = (error: unknown) => (error instanceof Error ? error.message : '操作失败，请重试。');
type Props = {
  taskId: string;
  guards: Map<string, () => Promise<boolean>>;
  reportCapture: (id: string, name: string, dirty: boolean) => void;
  headingActions?: React.ReactNode;
  initialImage?: File;
  scroll: boolean;
  onNotice: Notify;
  sendImage: (id: string, file: File) => void;
};
export default function CaptureWorkbench({ initialImage, scroll, onNotice, sendImage, headingActions, taskId, guards, reportCapture }: Props) {
  const confirm = useConfirmation();
  const checking = useRef(false);
  const [unsaved, setUnsaved] = useState(false);
  const api = typeof window === 'undefined' ? undefined : window.devkitDesktop;
  const [mode, setMode] = useState(scroll ? 'scroll' : 'region');
  const [hot, setHot] = useState(false),
    [busy, setBusy] = useState(false);
  const [brush, setBrush] = useState<Brush>('box'),
    [color, setColor] = useState('#ef4538'),
    [weight, setWeight] = useState(2),
    [label, setLabel] = useState('');
  const [receipt, setReceipt] = useState(''),
    [size, setSize] = useState<Dimensions>(),
    [zoom, setZoom] = useState<number>(),
    [sourceName, setSourceName] = useState(''),
    [cursor, setCursor] = useState<Point>();
  const viewport = useRef<HTMLDivElement>(null),
    marker = useRef<HTMLElement>(null);
  const root = useRef<HTMLElement>(null);
  const width = useContentWidth(root);
  const lastShape = useRef<Brush>('box');
  const help = useId();
  const [space, setSpace] = useState<Dimensions>({ width: 1, height: 1 });
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    function update() {
      if (!node?.clientWidth || !node.clientHeight) return;
      setSpace({ width: Math.max(1, node.clientWidth - 36), height: Math.max(1, node.clientHeight - 36) });
    }
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node || !size) return;
    if (!zoom) {
      node.scrollLeft = 0;
      node.scrollTop = 0;
    } else {
      node.scrollLeft = (node.scrollWidth - node.clientWidth) / 2;
      if (size.height <= size.width * 2.5) node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
    }
  }, [zoom, size?.width, size?.height]);
  const [steps, setSteps] = useState<Stroke[]>([]),
    [index, setIndex] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null),
    base = useRef<ImageBitmap | null>(null),
    drawing = useRef<Stroke | null>(null);
  const focusAfterLoad = useRef(false);
  useLayoutEffect(() => {
    const target = canvas.current;
    if (!focusAfterLoad.current || !target || target.closest('[hidden],[inert]')) return;
    focusAfterLoad.current = false;
    target.focus({ preventScroll: true });
    viewport.current?.scrollTo(0, 0);
  }, [size]);
  const preview = useRef<ReturnType<typeof createPreview> | null>(null),
    animation = useRef(0);
  function stopPreview() {
    cancelAnimationFrame(animation.current);
    animation.current = 0;
    preview.current?.reset();
    drawing.current = null;
  }
  const file = useRef<HTMLInputElement>(null),
    alive = useRef(false);
  const [pngCache] = useState(createPngCache);
  const receivers = imageReceivers(tools);
  function repaint(items: Stroke[]) {
    pngCache.reset();
    if (!canvas.current || !base.current) return;
    const c = canvas.current;
    c.width = base.current.width;
    c.height = base.current.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(base.current, 0, 0);
    items.forEach((item) => renderStroke(ctx, item));
    setSize({ width: c.width, height: c.height });
  }
  async function savePng(name: string) {
    if (drawing.current) throw Error('请先完成当前标注。');
    const blob = await pngCache.read(canvas.current!);
    const result = await saveBlob(blob, name);
    onNotice(result);
    if (result === '已取消保存') return false;
    setReceipt(result);
    // A browser download request has no reliable disk-write receipt.
    if (!api?.saveFile) return false;
    setUnsaved(false);
    return true;
  }

  async function release(action: '关闭' | '换图') {
    if (!size || !unsaved) return true;
    const name = stamp();
    let save = false;
    const allow = await confirm({
      context: sourceName + ' · ' + size.width + ' × ' + size.height + ' 像素',
      title: action + '前保存当前图片吗？',
      detail: <>有 {index} 处标注或裁剪。工作区不包含图片和标注。放弃后无法撤销。<br />
        另存为 {name}，PNG 将合并标注，不保留编辑历史。
        {!api?.saveFile && '浏览器下载后会保留画布，请核对文件再决定是否放弃。'}</>,
      cancel: '继续编辑', confirm: '放弃并' + action,
      alternative: { label: api?.saveFile ? '另存 PNG 并' + action : '下载 PNG 并保留', choose: () => { save = true; } },
    });
    return allow && (!save || await savePng(name));
  }

  useLayoutEffect(() => {
    if (size) reportCapture(taskId, sourceName, unsaved);
  }, [taskId, size, sourceName, unsaved, reportCapture]);
  useLayoutEffect(() => {
    guards.set(taskId, async () => {
      if (busy || checking.current) return false;
      if (!unsaved) return true;
      checking.current = true;
      setBusy(true);
      try {
        return await release('关闭');
      } catch (error) {
        onNotice(message(error), 'error');
        return false;
      } finally {
        checking.current = false;
        setBusy(false);
      }
    });
    return () => { guards.delete(taskId); };
  });

  async function load(blob: Blob) {
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(blob.type))
      throw Error('请打开 PNG、JPEG 或 WebP 图片。');
    if (blob.type === 'image/png' && blob.size >= 24) {
      const header = new DataView(await blob.slice(0, 24).arrayBuffer());
      if (header.getUint32(0) === 0x89504e47 && header.getUint32(12) === 0x49484452) {
        const width = header.getUint32(16),
          height = header.getUint32(20);
        if (width * height > 48_000_000 || Math.max(width, height) > 30_000)
          throw Error('图片过大，请缩小选区重试。');
      }
    }
    const bitmap = await createImageBitmap(blob).catch(() => {
      throw Error('无法读取图片，请检查文件格式与内容。');
    });
    if (!alive.current) {
      bitmap.close();
      return;
    }
    if (bitmap.width * bitmap.height > 48000000 || Math.max(bitmap.width, bitmap.height) > 30000) {
      bitmap.close();
      throw Error('图片过大，请缩小选区重试。');
    }
    try {
      if (!await release('换图') || !alive.current) {
        bitmap.close();
        return;
      }
    } catch (error) {
      bitmap.close();
      throw error;
    }
    base.current?.close();
    base.current = bitmap;
    setUnsaved(true);
    stopPreview();
    preview.current = null;
    setSteps([]);
    setIndex(0);
    setZoom(undefined);
    setCursor(undefined);
    setSourceName(blob instanceof File ? blob.name : mode === 'scroll' ? '滚动长图' : '屏幕截图');
    setReceipt('');
    focusAfterLoad.current = true;
    repaint([]);
  }
  const returnFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy) return;
    const previous = returnFocus.current;
    returnFocus.current = null;
    if (document.activeElement === document.body && previous?.isConnected && !previous.closest('[hidden],[inert]'))
      previous.focus({ preventScroll: true });
  }, [busy]);
  async function perform(action: () => Promise<void>) {
    if (busy) return;
    const active = document.activeElement;
    returnFocus.current = active instanceof HTMLElement && root.current?.contains(active) ? active : null;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      onNotice(message(error), 'error');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    if (initialImage) void perform(() => load(initialImage));
    return () => {
      alive.current = false;
      pngCache.reset();
      stopPreview();
      base.current?.close();
      base.current = null;
    };
  }, [initialImage]);
  useEffect(() => {
    function update() {
      api
        ?.captureShortcut?.()
        .then(setHot)
        .catch(() => setHot(false));
    }
    update();
    window.addEventListener('devkit-shortcut-change', update);
    return () => window.removeEventListener('devkit-shortcut-change', update);
  }, [api]);
  const undo = (n: number) => {
    stopPreview();
    setCursor(undefined);
    setIndex(n);
    setUnsaved(true);
    repaint(steps.slice(0, n));
    setReceipt('');
  };
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget,
      r = c.getBoundingClientRect();
    return physicalPoint(r, c, e.clientX - r.left, e.clientY - r.top);
  }
  function begin(c: HTMLCanvasElement, p: Point, capture?: () => void) {
    if (brush === 'pick') {
      const rgb = c
        .getContext('2d')!
        .getImageData(Math.min(c.width - 1, p.x), Math.min(c.height - 1, p.y), 1, 1).data;
      const hex =
        '#' +
        Array.from(rgb.slice(0, 3), (v) => v.toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase();
      setColor(hex);
      setReceipt(hex);
      void navigator.clipboard.writeText(hex).then(
        () => onNotice('已复制 ' + hex, 'success'),
        () => onNotice('色值为 ' + hex),
      );
      return;
    }
    if (brush === 'text' && !label.trim()) {
      onNotice('先输入标注文字，再点击图片放置。');
      return;
    }
    if (brush === 'text' && !annotationFits(c.getContext('2d')!, p, label, weight)) {
      onNotice('文字会超出图片边缘，请向左上方移动或减小字号。');
      return;
    }
    preview.current ??= createPreview();
    capture?.();
    drawing.current = { brush, color, weight, text: label, points: [p] };
  }
  function extend(c: HTMLCanvasElement, p: Point, done = false) {
    const item = drawing.current;
    if (!item) return;
    const a = item.points[0];
    if (item.brush === 'ink') item.points.push(p);
    else item.points[1] = p;
    const ctx = c.getContext('2d')!;
    if (!done) {
      // Text is placed at the first point and does not move. Draw it only once.
      if (item.brush === 'text') return;
      if (!animation.current)
        animation.current = requestAnimationFrame(() => {
          animation.current = 0;
          preview.current!.restore(ctx);
          preview.current!.save(ctx, item);
          if (item.brush === 'crop') {
            const end = item.points[1];
            ctx.save();
            ctx.strokeStyle = '#11b999';
            ctx.lineWidth = 3;
            ctx.setLineDash([7, 5]);
            ctx.strokeRect(a.x, a.y, end.x - a.x, end.y - a.y);
            ctx.restore();
          } else renderStroke(ctx, item);
        });
      return;
    }
    preview.current!.restore(ctx);
    stopPreview();
    if (item.brush === 'crop' && (a.x === p.x || a.y === p.y)) return;
    pngCache.reset();
    renderStroke(ctx, item);
    setSize({ width: c.width, height: c.height });
    const next = [...steps.slice(0, index), item];
    setIndex(next.length);
    setSteps(next);
    setUnsaved(true);
    setReceipt('');
  }
  function capture() {
    void perform(async () => {
      let blob: Blob | null;
      if (mode === 'scroll') {
        const bytes = await api?.captureRegion?.('scroll');
        blob = bytes ? new Blob([bytes], { type: 'image/png' }) : null;
      } else blob = await captureRegion();
      if (blob) await load(blob);
    });
  }
  function output(action: 'save' | 'copy' | 'pin', receiver?: (typeof receivers)[number]) {
    void perform(async () => {
      if (drawing.current) throw Error('请先完成当前标注。');
      if (action === 'save') {
        await savePng(stamp());
        return;
      }
      const blob = await pngCache.read(canvas.current!);
      if (receiver) {
        if (toolClient(receiver.id) !== receiver.client) throw Error('工具已变更，请重试。');
        sendImage(receiver.id, new File([blob], stamp(), { type: 'image/png' }));
        return;
      }
      if (action === 'copy') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        onNotice('已复制图片', 'success');
      } else {
        await api!.pinImage!(new Uint8Array(await blob.arrayBuffer()));
        onNotice('图片已置顶，拖动可移动，按 Esc 关闭。', 'success');
      }
    });
  }
  function show(shape: Brush) {
    if (drawing.current) cancelStroke();
    if (['box', 'ellipse', 'arrow', 'ink'].includes(shape)) lastShape.current = shape;
    setBrush(shape);
    setCursor(undefined);
  }
  function cancelStroke() {
    stopPreview();
    repaint(steps.slice(0, index));
  }
  function mouseDown(event: PointerEvent<HTMLCanvasElement>) {
    if (busy || event.button || !event.isPrimary) return;
    if (cursor && drawing.current) cancelStroke();
    setCursor(undefined);
    begin(event.currentTarget, point(event), () => event.currentTarget.setPointerCapture(event.pointerId));
  }
  function pointer(event: PointerEvent<HTMLCanvasElement>, done = false) {
    if (!event.isPrimary || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    extend(event.currentTarget, point(event), done);
  }
  function canvasKey(e: React.KeyboardEvent<HTMLCanvasElement>) {
    if (busy || (drawing.current && !cursor) || !size) return;
    const c = e.currentTarget;
    const position = cursor ?? { x: Math.floor(c.width / 2), y: Math.floor(c.height / 2) };
    const step = e.shiftKey ? 10 : 1;
    const delta: Record<string, number[]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (e.key === 'Escape') {
      e.preventDefault();
      if (drawing.current) cancelStroke();
      setCursor(undefined);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      if (!drawing.current) {
        setCursor(position);
        begin(c, position);
        if (brush === 'text') extend(c, position, true);
      } else {
        extend(c, position, true);
        if (brush === 'crop') setCursor(undefined);
      }
    } else if (Object.hasOwn(delta, e.key)) {
      e.preventDefault();
      const [dx, dy] = delta[e.key];
      const next = {
        x: Math.min(c.width, Math.max(0, position.x + dx)),
        y: Math.min(c.height, Math.max(0, position.y + dy)),
      };
      setCursor(next);
      if (drawing.current) extend(c, next);
      requestAnimationFrame(() => marker.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    }
  }
  const fitted = size ? fittedCapture(size, space) : 1;
  const scale = zoom ?? fitted;
  const minimum = Math.min(0.25, fitted);
  const inspector =
    !!size && width >= 1120 && steps.length > 1 && (Math.max(size.width, size.height) > 512 || steps.length > 2);
  const toolsPanel = (
    <CaptureTools
      brush={brush}
      shape={lastShape.current}
      color={color}
      weight={weight}
      text={label}
      busy={busy}
      onBrush={show}
      onColor={setColor}
      onWeight={setWeight}
      onText={setLabel}
    />
  );
  const history = <CaptureHistory items={steps} index={index} busy={busy} move={undo} />;
  const hint = !api?.captureRegion
    ? '屏幕截图请使用 DevKit 桌面端。'
    : mode === 'scroll'
      ? '框选滚动区域，避开固定栏。每次向下滚动后至少保留四分之一重叠，点击「截下一段」。'
      : '截图时暂时隐藏 DevKit。拖动框选，或单击高亮窗口，按 Esc 取消。';
  const openImage = (
    <button
      type="button"
      className={size ? 'text-button' : 'secondary-button'}
      disabled={busy}
      onClick={() => file.current?.click()}
    >
      <ImagePlus size={16} />
      {size ? '更换图片' : '打开图片'}
      <span>PNG、JPEG、WebP</span>
    </button>
  );
  const revisions = (
    <div className="capture-row capture-revisions">
      <button
        className="text-button"
        aria-label="撤销"
        title={modShortcut('+ Z')}
        disabled={busy || !index}
        onClick={() => undo(index - 1)}
      >
        <Undo2 size={16} />
        撤销
      </button>
      <button
        className="text-button"
        aria-label="重做"
        title={modShortcut('+ Shift + Z')}
        disabled={busy || index >= steps.length}
        onClick={() => undo(index + 1)}
      >
        <Redo2 size={16} />
        重做
      </button>
    </div>
  );
  return (
    <section
      className="capture-studio report-desk"
      ref={root}
      data-live-tool="screen-capture"
      aria-busy={busy}
      onKeyDown={(e) => {
        if (busy || !size || (!e.metaKey && !e.ctrlKey) || e.altKey || e.target instanceof HTMLInputElement)
          return;
        const key = e.key.toLowerCase();
        if (key !== 'z' && key !== 'y') return;
        e.preventDefault();
        e.stopPropagation();
        const next = index + (e.shiftKey || key === 'y' ? 1 : -1);
        if (next >= 0 && next <= steps.length) undo(next);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        const chosen = e.dataTransfer.files[0];
        if (!chosen) return;
        e.preventDefault();
        if (!busy) void perform(() => load(chosen));
      }}
    >
      <div className="capture-row capture-actions rp-line rp-commands" role="group" aria-label="截图与打开图片">
        {!api?.captureRegion && !size && openImage}
        {api?.captureRegion && (
          <>
            <SegmentedControl
              label="截图方式"
              options={[
                { label: '区域 / 窗口', value: 'region' },
                { label: '滚动长图', value: 'scroll' },
              ]}
              value={mode}
              onChange={setMode}
              disabled={busy}
            />
            <MotionButton
              className={size ? 'text-button' : 'run-button'}
              aria-label="开始截图"
              disabled={busy}
              onClick={capture}
            >
              <Scan size={17} />
              {size ? '重新截图' : '开始截图'}
            </MotionButton>
            {!size && openImage}
          </>
        )}
        <input
          hidden
          aria-label="打开图片文件"
          type="file"
          ref={file}
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const selected = e.target.files?.[0];
            e.target.value = '';
            if (selected) void perform(() => load(selected));
          }}
        />
        {api?.captureShortcut && (
          <button
            className="capture-hot"
            role="switch"
            aria-checked={hot}
            disabled={busy}
            title="仅本次运行生效"
            onClick={() =>
              void perform(async () => {
                setHot(await api.captureShortcut!(!hot));
                window.dispatchEvent(new Event('devkit-shortcut-change'));
              })
            }
          >
            <i />
            {modShortcut('+ Shift + X')} 全局截图
          </button>
        )}
        {!api?.captureRegion && size && <span>本地图片标注</span>}
        {size && (
          <details className="capture-tips">
            <summary>操作提示</summary>
            <p className="capture-hint">{hint}</p>
            <p id={help}>
              画布内用方向键移动，按住 Shift 每次移动 10 px，空格或 Enter 开始与结束标注，Esc 放弃当前标注。
            </p>
          </details>
        )}
        <div className="rp-end">{headingActions}</div>
      </div>
      {size && (
        <div className="capture-row capture-output" role="group" aria-label="发送、保存与复制图片">
          <div className="capture-source">
            <strong>{sourceName}</strong>
            <span>
              {size.width} × {size.height} px
            </span>
          </div>
          {openImage}
          <div className="rp-end capture-row capture-export">
            {receivers.map((r) => (
              <button
                className="text-button"
                disabled={busy}
                title={'发送到' + r.name}
                key={r.id}
                onClick={() => output('copy', r)}
              >
                <Scan size={16} />
                {r.client.imageAction}
              </button>
            ))}
            {api?.pinImage && (
              <button className="text-button" disabled={busy} onClick={() => output('pin')}>
                <Pin size={16} />
                贴图置顶
              </button>
            )}
            <button className="secondary-button" disabled={busy} onClick={() => output('copy')}>
              <Copy size={16} />
              复制图片
            </button>
            <button
              className="run-button"
              disabled={busy}
              onClick={() => output('save')}
              title="选择位置保存带标注的 PNG"
            >
              <Download size={16} />
              另存 PNG
            </button>
          </div>
        </div>
      )}
      {receipt && (
        <div role="status" className="capture-receipt">
          {receipt}
        </div>
      )}
      <div className="capture-compare" data-inspector={inspector}>
        <section className="report-card capture-drawing">
          {size && (
            <header className="capture-row">
              {inspector ? <h2>当前工具 · {brushNames[brush]}</h2> : toolsPanel}
              <div className="capture-row capture-zoom">
                <button
                  className="icon-button"
                  type="button"
                  aria-label="缩小"
                  disabled={scale <= minimum}
                  onClick={() => setZoom(Math.max(minimum, scale - 0.25))}
                >
                  <ZoomOut size={16} />
                </button>
                <button
                  className="text-button"
                  type="button"
                  aria-label="原始尺寸"
                  title="原始尺寸"
                  onClick={() => setZoom(1)}
                >
                  {Math.round(scale * 100)}%
                </button>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="放大"
                  disabled={scale >= 3}
                  onClick={() => setZoom(Math.min(3, scale + 0.25))}
                >
                  <ZoomIn size={16} />
                </button>
                <button
                  className="text-button"
                  type="button"
                  aria-pressed={zoom === undefined}
                  onClick={() => setZoom(undefined)}
                >
                  适应窗口
                </button>
              </div>
              {width < 1100 && revisions}
            </header>
          )}
          <div className="capture-stage" data-loaded={!!size} ref={viewport}>
            {!size && (
              <div className="capture-start">
                {api?.captureRegion ? <Scan size={52} /> : <ImagePlus size={52} />}
                <strong>
                  {!api?.captureRegion
                    ? '打开或拖入本地图片'
                    : mode === 'scroll'
                      ? '分段截取，自动拼接'
                      : '框选屏幕区域或窗口'}
                </strong>
                <span className="capture-hint">{hint}</span>
              </div>
            )}
            <div className="capture-pan" hidden={!size}>
              <div className="capture-image">
                <canvas
                  hidden={!size}
                  ref={canvas}
                  tabIndex={0}
                  aria-label="截图画布"
                  aria-describedby={help}
                  style={size ? { width: size.width * scale, height: size.height * scale } : undefined}
                  onPointerDown={mouseDown}
                  onPointerMove={(pointerEvent) => pointer(pointerEvent)}
                  onPointerUp={(pointerEvent) => pointer(pointerEvent, true)}
                  onPointerCancel={cancelStroke}
                  onKeyDown={canvasKey}
                  onBlur={() => {
                    if (cursor && drawing.current) cancelStroke();
                    setCursor(undefined);
                  }}
                />
                {cursor && (
                  <i
                    ref={marker}
                    className="capture-cursor"
                    style={{ left: cursor.x * scale, top: cursor.y * scale }}
                  />
                )}
              </div>
            </div>
          </div>
          {size && (
            <footer className="capture-row">
              <span>
                {size.width} × {size.height} px · PNG
              </span>
              {cursor && (
                <span aria-live="polite">
                  X {cursor.x} · Y {cursor.y}
                </span>
              )}
              {!inspector && steps.length > 1 && (
                <details className="capture-steps">
                  <summary>标注记录 · {index}</summary>
                  {history}
                </details>
              )}
              {width >= 1100 && !inspector && revisions}
            </footer>
          )}
        </section>
        {inspector && (
          <aside className="report-card capture-inspector">
            <div className="capture-row">
              <h2>标注工具</h2>
              {revisions}
            </div>
            {toolsPanel}
            {history}
          </aside>
        )}
      </div>
    </section>
  );
}
