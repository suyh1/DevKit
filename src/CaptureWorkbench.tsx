import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  ArrowUpRight,
  Check,
  Circle,
  Copy,
  Crop,
  Download,
  Grid2X2,
  ImagePlus,
  PenLine,
  Pin,
  Pipette,
  Redo2,
  Scan,
  Square,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { captureRegion, saveBlob } from './files';
import { modShortcut } from './platform-keys';
import { imageReceivers, toolClient } from './tool-clients';
import { tools } from './tools';
import { annotationFits, createPngCache, createPreview, renderStroke, stamp, type Brush, type Stroke } from './capture-drawing';
import type { Notify } from './ToastStack';
import './capture.css';

const palette = [
  ['arrow', '箭头', ArrowUpRight],
  ['box', '矩形', Square],
  ['ellipse', '椭圆', Circle],
  ['ink', '画笔', PenLine],
  ['text', '文字', Type],
  ['mosaic', '马赛克', Grid2X2],
  ['crop', '裁剪', Crop],
  ['pick', '取色', Pipette],
] as const;
const colors = ['#ef4538', '#ffc134', '#18ba88', '#2388f5', '#ffffff', '#222b38'];
const message = (error: unknown) => (error instanceof Error ? error.message : '操作失败，请重试。');
type Props = {
  initialImage?: File;
  scroll: boolean;
  onNotice: Notify;
  sendImage: (id: string, file: File) => void;
};
export default function CaptureWorkbench({ initialImage, scroll, onNotice, sendImage }: Props) {
  const api = typeof window === 'undefined' ? undefined : window.devkitDesktop;
  const [mode, setMode] = useState(scroll ? 'scroll' : 'region');
  const [hot, setHot] = useState(false),
    [busy, setBusy] = useState(false);
  const [brush, setBrush] = useState<Brush>('arrow'),
    [color, setColor] = useState(colors[0]),
    [weight, setWeight] = useState(4),
    [label, setLabel] = useState('');
  const [receipt, setReceipt] = useState(''),
    [size, setSize] = useState(''),
    [zoom, setZoom] = useState(false);
  const [steps, setSteps] = useState<Stroke[]>([]),
    [index, setIndex] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null),
    base = useRef<ImageBitmap | null>(null),
    drawing = useRef<Stroke | null>(null);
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
    setSize(c.width + ' × ' + c.height);
  }
  async function load(blob: Blob) {
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(blob.type))
      throw Error('请打开 PNG、JPEG 或 WebP 图片。');
    if (blob.type === 'image/png' && blob.size >= 24) {
      const header = new DataView(await blob.slice(0, 24).arrayBuffer());
      if (header.getUint32(0) === 0x89504e47 && header.getUint32(12) === 0x49484452) {
        const width = header.getUint32(16), height = header.getUint32(20);
        if (width * height > 48_000_000 || Math.max(width, height) > 30_000)
          throw Error('图片过大，请缩小选区重试。');
      }
    }
    const bitmap = await createImageBitmap(blob);
    if (!alive.current) {
      bitmap.close();
      return;
    }
    if (bitmap.width * bitmap.height > 48000000 || Math.max(bitmap.width, bitmap.height) > 30000) {
      bitmap.close();
      throw Error('图片过大，请缩小选区重试。');
    }
    base.current?.close();
    base.current = bitmap;
    stopPreview();
    preview.current = null;
    setSteps([]);
    setIndex(0);
    setZoom(false);
    setReceipt('');
    repaint([]);
  }
  async function perform(action: () => Promise<void>) {
    if (busy) return;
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
    setIndex(n);
    repaint(steps.slice(0, n));
    setReceipt('');
  };
  function point(e: PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget,
      r = c.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(c.width, Math.round(((e.clientX - r.left) * c.width) / r.width))),
      y: Math.max(0, Math.min(c.height, Math.round(((e.clientY - r.top) * c.height) / r.height))),
    };
  }
  function start(e: PointerEvent<HTMLCanvasElement>) {
    if (busy || e.button || !e.isPrimary) return;
    const c = e.currentTarget,
      p = point(e);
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
    c.setPointerCapture(e.pointerId);
    drawing.current = { brush, color, weight, text: label, points: [p] };
  }
  function move(e: PointerEvent<HTMLCanvasElement>, done = false) {
    const item = drawing.current,
      c = e.currentTarget;
    if (!item || !e.isPrimary) return;
    const p = point(e),
      a = item.points[0];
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
    setSize(c.width + ' × ' + c.height);
    const next = [...steps.slice(0, index), item];
    setIndex(next.length);
    setSteps(next);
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
      const blob = await pngCache.read(canvas.current!);
      if (receiver) {
        if (toolClient(receiver.id) !== receiver.client) throw Error('工具已变更，请重试。');
        sendImage(receiver.id, new File([blob], stamp(), { type: 'image/png' }));
        return;
      }
      if (action === 'save') {
        const path = await saveBlob(blob, stamp());
        setReceipt(path);
        onNotice(path);
      } else if (action === 'copy') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        onNotice('已复制图片', 'success');
      } else {
        await api!.pinImage!(new Uint8Array(await blob.arrayBuffer()));
        onNotice('图片已置顶，拖动可移动，按 Esc 关闭。', 'success');
      }
    });
  }
  return (
    <div className="capture-studio" data-live-tool="screen-capture" aria-busy={busy}>
      <div className="capture-row capture-actions" role="group" aria-label="截图与打开图片">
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
          className="run-button"
          aria-label="开始截图"
          disabled={!api?.captureRegion || busy}
          onClick={capture}
        >
          <Scan size={17} /> {size ? '重新截图' : '开始截图'}
        </MotionButton>
        <button className="secondary-button" disabled={busy} onClick={() => file.current?.click()}>
          <ImagePlus size={16} />
          打开图片
        </button>
        <input
          hidden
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
      </div>
      <div className="capture-hint">
        {!api?.captureRegion
          ? '当前环境可打开图片编辑，屏幕截图请使用 DevKit 桌面端。'
          : mode === 'scroll'
            ? '框选滚动区域，避开固定栏。每次向下滚动后保留约四分之一重叠，点击「截下一段」。'
            : '截图时暂时隐藏 DevKit。拖动框选，或单击高亮窗口，按 Esc 取消。'}
      </div>
      {size && (
        <div className="capture-edit">
          <div className="capture-row" role="group" aria-label="图片标注">
            {palette.map(([key, name, Icon]) => (
              <button
                key={key}
                aria-pressed={brush === key}
                aria-label={name}
                title={name}
                onClick={() => setBrush(key)}
              >
                <Icon size={17} />
                <span>{name}</span>
              </button>
            ))}
            <button title="撤销" aria-label="撤销" disabled={busy || !index} onClick={() => undo(index - 1)}>
              <Undo2 size={17} />
            </button>
            <button
              title="重做"
              aria-label="重做"
              disabled={busy || index === steps.length}
              onClick={() => undo(index + 1)}
            >
              <Redo2 size={17} />
            </button>
            <button
              title={zoom ? '适应窗口' : '原始尺寸'}
              aria-label={zoom ? '适应窗口' : '原始尺寸'}
              onClick={() => setZoom(!zoom)}
            >
              {zoom ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
            </button>
          </div>
          <div className="capture-row capture-ink">
            {brush === 'text' && (
              <input
                aria-label="标注文字"
                className="capture-label"
                value={label}
                maxLength={160}
                placeholder="输入文字，再点击图片"
                onChange={(e) => setLabel(e.target.value)}
              />
            )}
            {brush === 'crop' ? (
              '在图片上拖动裁剪，松开生效'
            ) : brush === 'pick' ? (
              '点击像素即可复制 HEX 色值'
            ) : (
              <>
                {brush !== 'mosaic' && (
                  <>
                    {colors.map((c) => (
                      <button
                        className="capture-swatch"
                        style={{ background: c }}
                        title={c}
                        aria-label={c}
                        key={c}
                        onClick={() => setColor(c)}
                      >
                        {c === color && <Check size={14} color={c === '#ffffff' ? '#222' : 'white'} />}
                      </button>
                    ))}
                    <input
                      type="color"
                      aria-label="自定义颜色"
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                    />
                  </>
                )}
                <label>
                  {brush === 'text' ? '字号' : brush === 'mosaic' ? '色块' : '粗细'}{' '}
                  <input
                    type="range"
                    min={2}
                    max={12}
                    value={weight}
                    onChange={(e) => setWeight(Number(e.target.value))}
                  />
                </label>
              </>
            )}
            <b>{size} px</b>
          </div>
        </div>
      )}
      <div className="capture-stage" data-zoom={zoom} data-loaded={!!size}>
        {!size && (
          <div className="capture-start">
            <svg
              viewBox="0 0 216 144"
              width="204"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <rect x="29" y="25" width="157" height="99" rx="9" fill="var(--surface)" stroke="var(--line)" />
              <path d="M30 45H185M48 35h2m5 0h2m5 0h2" stroke="var(--line)" strokeLinecap="round" />
              <path d="M63 100l26-27 18 18 26-33 24 40" strokeWidth="4" strokeLinejoin="round" />
              <circle cx="74" cy="62" r="5" fill="currentColor" />
              <path
                d="M39 15H18v20M175 15h22v20M18 111v22h21m135 0h23v-22"
                strokeWidth="4"
                strokeLinecap="round"
              />
              <path d="M155 83l9 35 8-12 14-5z" fill="var(--surface)" strokeWidth="3" />
            </svg>
            <strong>{mode === 'scroll' ? '分段截取，自动拼接' : '框选一块屏幕，或选中一个窗口'}</strong>
            <span>截图后可以标注、取色、打码和置顶</span>
          </div>
        )}
        <canvas
          hidden={!size}
          aria-label="截图画布"
          ref={canvas}
          onPointerDown={start}
          onPointerMove={(e) => move(e)}
          onPointerUp={(e) => move(e, true)}
          onPointerCancel={() => {
            stopPreview();
            repaint(steps.slice(0, index));
          }}
        />
      </div>
      {size && (
        <div className="capture-row capture-output" role="group" aria-label="发送、保存与复制图片">
          {receivers.map((r) => (
            <button
              className="secondary-button"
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
            <button className="secondary-button" disabled={busy} onClick={() => output('pin')}>
              <Pin size={16} />
              贴图置顶
            </button>
          )}
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => output('save')}
            title="选择位置保存带标注的 PNG"
          >
            <Download size={16} />
            另存 PNG
          </button>
          <button className="run-button" disabled={busy} onClick={() => output('copy')}>
            <Copy size={16} />
            复制图片
          </button>
        </div>
      )}
      {receipt && (
        <div role="status" className="capture-receipt">
          {receipt}
        </div>
      )}
    </div>
  );
}
