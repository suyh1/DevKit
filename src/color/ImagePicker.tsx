import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ImagePlus, Pipette, ZoomIn, ZoomOut } from 'lucide-react';
import { MotionDrop } from '../Motion';
import { SurfaceLight } from '../SurfaceEffects';
import { clamp, hexColor } from '../colors';
import { useContentWidth } from '../surface-layout';
import { ColorCommands } from './ColorLibrary';
import { ColorFormats, ColorSample, Controls, Primary, SaveColor } from './ColorParts';
import { useColor } from './ColorSession';
import { sampleColors, samplePoint } from './color-view';
import './picker.css';

type Source = { name: string; canvas: HTMLCanvasElement };
type Point = { x: number; y: number; hex: string };
type EyeDropperWindow = Window & {
  EyeDropper?: new () => { open(options: { signal: AbortSignal }): Promise<{ sRGBHex: string }> };
};

function readPixel(canvas: HTMLCanvasElement, x: number, y: number): Point {
  const coords = samplePoint(canvas, x, y);
  const pixel = canvas.getContext('2d')!.getImageData(coords.x, coords.y, 1, 1).data;
  return { ...coords, hex: hexColor({ r: pixel[0], g: pixel[1], b: pixel[2], a: pixel[3] / 255 }) };
}

function SampleView({ source }: { source: Source }) {
  const { onPrimary, announce } = useColor();
  const { canvas, name } = source;
  const { width, height } = canvas;
  const stage = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLCanvasElement>(null);
  const lens = useRef<HTMLCanvasElement>(null);
  const cursor = useRef<HTMLElement>(null);
  const frame = useRef(0);
  const resumeOnMove = useRef(false);
  const [candidate, setCandidate] = useState(() => readPixel(canvas, 120, 120));
  const [selected, setSelected] = useState<Point>();
  const [zoom, setZoom] = useState<number>();
  const [magnify, setMagnify] = useState(false);
  const available = useContentWidth(stage);
  const [screenHeight, setScreenHeight] = useState(window.innerHeight);
  const maxHeight = clamp(screenHeight - (available < 900 ? 495 : 418), 210, 735);
  const fit = Math.min(width <= 640 && height <= 360 ? 2 : 1, Math.max(1, available) / width, maxHeight / height);
  const scale = zoom ?? fit;
  const minScale = Math.min(0.25, fit);
  useEffect(() => {
    function resize() {
      setScreenHeight(window.innerHeight);
    }
    function suspend() {
      cancelAnimationFrame(frame.current);
      resumeOnMove.current = true;
      setMagnify(false);
    }
    window.addEventListener('blur', suspend);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('blur', suspend);
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(frame.current);
    };
  }, []);
  useLayoutEffect(() => {
    const preview = target.current!;
    const reduction = Math.min(1, 1920 / width, 1600 / height);
    preview.width = Math.max(1, Math.round(width * reduction));
    preview.height = Math.max(1, Math.round(height * reduction));
    preview.getContext('2d')!.drawImage(canvas, 0, 0, preview.width, preview.height);
    preview.focus({ preventScroll: true });
  }, [canvas, width, height]);
  useLayoutEffect(() => {
    if (zoom) cursor.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [zoom]);
  function placeLens() {
    if (!magnify || !lens.current || !target.current || !stage.current) return;
    const viewport = stage.current.getBoundingClientRect();
    const image = target.current.getBoundingClientRect();
    const x = image.left - viewport.left + (image.width * candidate.x) / width;
    const y = image.top - viewport.top + (image.height * candidate.y) / height;
    const size = lens.current.offsetWidth;
    const place = (coordinate: number, limit: number) =>
      clamp(coordinate + size + 22 <= limit ? coordinate + 16 : coordinate - size - 16, 4, limit - size - 4);
    Object.assign(lens.current.style, {
      left: place(x, viewport.width) + 'px',
      top: place(y, viewport.height) + 'px',
      visibility: x < 0 || y < 0 || x > viewport.width || y > viewport.height ? 'hidden' : 'visible',
    });
  }
  useLayoutEffect(() => {
    const zoomCanvas = lens.current;
    if (!zoomCanvas || !magnify) return;
    const ctx = zoomCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, 99, 99);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(canvas, candidate.x - 4, candidate.y - 4, 9, 9, 0, 0, 99, 99);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.strokeRect(44, 44, 11, 11);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1;
    ctx.strokeRect(42.5, 42.5, 14, 14);
    placeLens();
  }, [canvas, candidate, magnify, scale, available]);
  function choose(x: number, y: number, commit = false) {
    cancelAnimationFrame(frame.current);
    const point = readPixel(canvas, x, y);
    setCandidate(point);
    setMagnify(!commit);
    if (commit) {
      setSelected(point);
      onPrimary(point.hex);
      announce('已选取 ' + point.hex);
    }
  }
  function pointEvent(event: PointerEvent<HTMLCanvasElement>, commit = false) {
    if (!event.isPrimary || (commit && event.button !== 0)) return;
    // Native chooser dismissal can deliver a stationary move at the old
    // screen cursor. Keep typed coordinates until the pointer really moves.
    if (!commit && resumeOnMove.current && !event.movementX && !event.movementY) return;
    resumeOnMove.current = false;
    const { currentTarget, clientX, clientY } = event;
    cancelAnimationFrame(frame.current);
    const read = () => {
      const r = currentTarget.getBoundingClientRect();
      if (r.width && r.height)
        choose(((clientX - r.left) * width) / r.width, ((clientY - r.top) * height) / r.height, commit);
    };
    if (commit) read();
    else frame.current = requestAnimationFrame(read);
  }
  function submit() {
    choose(candidate.x, candidate.y, true);
  }
  const position = (point: Point) => ({
    left: (100 * point.x) / width + '%',
    top: (100 * point.y) / height + '%',
  });
  return (
    <>
      <header className="rp-line">
        <h2>{name}</h2>
        <span>
          {width} × {height} px
        </span>
        <div className="rp-line rp-end color-image-size">
          <button
            className="icon-button"
            aria-label="缩小取色图片"
            disabled={scale <= minScale}
            onClick={() => setZoom(Math.max(minScale, scale - 0.25))}
          >
            <ZoomOut size={15} />
          </button>
          <button className="text-button" aria-label="按原始尺寸显示" onClick={() => setZoom(1)}>
            {Math.round(scale * 100)}%
          </button>
          <button
            className="icon-button"
            aria-label="放大取色图片"
            disabled={scale >= 4}
            onClick={() => setZoom(Math.min(4, scale + 0.25))}
          >
            <ZoomIn size={15} />
          </button>
          <button className="text-button" onClick={() => setZoom(undefined)} aria-pressed={!zoom}>
            适合窗口
          </button>
        </div>
      </header>
      <div className="color-sample-wrap">
        <div ref={stage} className="color-image-scroll color-checker" style={{ maxHeight }} onScroll={placeLens}>
          <div className="color-image-surface" style={{ width: width * scale, height: height * scale }}>
            <canvas
              ref={target}
              tabIndex={0}
              aria-label="图片取色区域，点击像素或使用下方坐标取色"
              title="方向键移动，按住 Shift 移动 10 像素，Enter 选取"
              onPointerMove={(e) => pointEvent(e)}
              onPointerDown={(e) => pointEvent(e, true)}
              onPointerLeave={() => {
                cancelAnimationFrame(frame.current);
                setMagnify(false);
              }}
              onBlur={() => setMagnify(false)}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 10 : 1;
                const deltas: Record<string, number[]> = {
                  ArrowLeft: [-step, 0],
                  ArrowRight: [step, 0],
                  ArrowDown: [0, step],
                  ArrowUp: [0, -step],
                };
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  submit();
                  return;
                }
                if (!Object.hasOwn(deltas, e.key)) return;
                e.preventDefault();
                const [dx, dy] = deltas[e.key];
                choose(candidate.x + dx, candidate.y + dy);
                requestAnimationFrame(() =>
                  cursor.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
                );
              }}
            />
            {selected && (candidate.x !== selected.x || candidate.y !== selected.y) && (
              <i className="color-image-marker" style={position(selected)} />
            )}
            <i ref={cursor} className="color-image-cursor" style={position(candidate)} />
          </div>
        </div>
        <canvas
          aria-label="像素放大预览"
          hidden={!magnify}
          ref={lens}
          className="color-zoom color-checker"
          width={99}
          height={99}
        />
      </div>
      <footer className="rp-line color-image-meta">
        <div className="rp-line color-coordinates">
          {(['x', 'y'] as const).map((axis) => {
            const name = axis.toUpperCase();
            return (
              <label key={axis} className="rp-line">
                {name}
                <input
                  type="number"
                  min={0}
                  max={(axis === 'x' ? width : height) - 1}
                  aria-label={'像素 ' + name + ' 坐标'}
                  value={candidate[axis]}
                  onChange={(e) => {
                    const next = { ...candidate, [axis]: Number(e.target.value) || 0 };
                    choose(next.x, next.y);
                    requestAnimationFrame(() =>
                      cursor.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
                    );
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submit();
                  }}
                />
              </label>
            );
          })}
        </div>
        <div className="rp-line color-peek">
          <span>候选</span>
          <ColorSample value={candidate.hex} />
          <code>{candidate.hex}</code>
        </div>
        <button className="run-button rp-end" onClick={submit}>
          <Pipette size={15} />
          取此像素
        </button>
      </footer>
    </>
  );
}

export default function ImagePicker() {
  const { color, onPrimary } = useColor();
  const [source, setSource] = useState<Source & { key: number }>();
  const [dragging, setDragging] = useState(false);
  const [imageStatus, setImageStatus] = useState('');
  const [screenStatus, setScreenStatus] = useState('');
  const [screenHex, setScreenHex] = useState('');
  const [asked, setAsked] = useState(false);
  const generation = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const eye = useRef<AbortController>(null);
  const url = useRef<string>(null);
  const picker = (window as EyeDropperWindow).EyeDropper;
  function release() {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
  }
  function stopLoading() {
    generation.current++;
    eye.current?.abort();
    release();
  }
  useEffect(() => stopLoading, []);
  async function pick() {
    if (!picker) return;
    eye.current?.abort();
    const controller = new AbortController();
    eye.current = controller;
    setAsked(true);
    setScreenStatus('');
    try {
      const result = await new picker().open({ signal: controller.signal });
      if (controller.signal.aborted) return;
      const hex = result.sRGBHex.toUpperCase();
      setScreenHex(hex);
      onPrimary(hex);
    } catch (error) {
      if (!controller.signal.aborted)
        setScreenStatus(
          error instanceof DOMException && error.name === 'AbortError'
            ? '已取消屏幕取色。'
            : '当前环境无法打开屏幕吸管，请使用图片取色。',
        );
    } finally {
      if (!controller.signal.aborted) button.current?.focus({ preventScroll: true });
    }
  }
  function example() {
    stopLoading();
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 240;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    sampleColors.forEach((hex, index) => {
      context.fillStyle = hex;
      context.fillRect(index * 80, 0, 80, 240);
    });
    setSource({ name: '示例色卡', canvas, key: generation.current });
    setImageStatus('');
  }
  function load(file?: File) {
    if (!file) return;
    stopLoading();
    if (file.size > 20 * 1024 * 1024 || !/\.(png|jpe?g|webp|bmp)$/i.test(file.name)) {
      setImageStatus('请选择不超过 20 MB 的 PNG、JPEG、WebP 或 BMP 图片。');
      return;
    }
    const id = generation.current;
    const image = new Image();
    setImageStatus('正在本地解码图片…');
    image.onload = () => {
      if (id !== generation.current) return;
      release();
      if (!image.width || !image.height || image.width * image.height > 20_000_000) {
        setImageStatus('图片超过 2000 万像素，请缩小后重试。');
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) {
        setImageStatus('无法创建图片画布。');
        return;
      }
      context.drawImage(image, 0, 0);
      setSource({ name: file.name, canvas, key: id });
      setImageStatus('');
    };
    image.onerror = () => {
      if (id !== generation.current) return;
      release();
      setImageStatus('图片无法解码，请尝试 PNG 或 JPEG。');
    };
    url.current = URL.createObjectURL(file);
    image.src = url.current;
  }
  const open = () => file.current?.click();
  return (
    <>
      <ColorCommands>
        <button ref={button} disabled={!picker} className="text-button color-screen-button" onClick={pick}>
          <Pipette size={15} />
          屏幕取色
        </button>
        {screenHex && (
          <span className="rp-line color-peek">
            <ColorSample value={screenHex} />
            <code>{screenHex}</code>
          </span>
        )}
        <span role="status">
          {!picker
            ? '当前环境不支持屏幕吸管，可使用图片取色。'
            : !asked
              ? '选择屏幕像素，Esc 取消。'
              : screenStatus}
        </span>
      </ColorCommands>
      <Controls>
        <button className="secondary-button" onClick={open}>
          <ImagePlus size={15} />
          {source ? '更换图片' : '导入本地图片'}
        </button>
        <button className="text-button" onClick={example}>
          示例图片
        </button>
        <span>PNG / JPEG / WebP / BMP · 最大 20 MB</span>
        <input
          ref={file}
          type="file"
          hidden
          accept=".png,.jpg,.jpeg,.webp,.bmp"
          aria-label="导入取色图片"
          onChange={(e) => {
            load(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </Controls>
      {imageStatus && (
        <div className="color-image-status" role="status">
          {imageStatus}
        </div>
      )}
      <div className="color-layout color-picked">
        <section
          className="report-card color-image-panel"
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            load(event.dataTransfer.files[0]);
          }}
        >
          <MotionDrop active={dragging} />
          {source ? (
            <SampleView source={source} key={source.key} />
          ) : (
            <button className="color-image-empty" onClick={open}>
              {!dragging && <SurfaceLight />}
              <ImagePlus size={38} />
              <strong>打开或拖入图片取色</strong>
              <span>图片仅在本地处理。移动预览像素，单击选取。</span>
            </button>
          )}
        </section>
        <section className="report-card color-inspector">
          <header className="rp-line">
            <h2>当前像素</h2>
            <div className="rp-end">
              <SaveColor label="收藏当前色" />
            </div>
          </header>
          {color && (
            <div className="color-current">
              <ColorSample value={hexColor(color)} />
            </div>
          )}
          {color && <ColorFormats color={color} />}
          <footer className="color-manual">
            <Controls>
              <Primary />
            </Controls>
          </footer>
        </section>
      </div>
    </>
  );
}
