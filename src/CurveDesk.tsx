import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Play, Pause, RotateCcw } from 'lucide-react';
import { usePerformanceMode } from './DisplayMode';
import { MotionButton } from './Motion';
import { reducedMotion } from './motion-primitives';
import { coordinate, easingAt, easingPresets, formatMotionCss, type Bezier } from './motion-visual';
import { VisualCss } from './VisualCss';
import VisualNumber from './VisualNumber';

const origin = { x: 32, y: 224 };
const sx = (n: number) => origin.x + n * 240;
const sy = (n: number) => origin.y - n * 192;
const grid = Array.from({ length: 11 }, (_, i) => i / 10);
const labels = ['X1', 'Y1', 'X2', 'Y2'];
type CurveProps = { points: Bezier; change: (p: Bezier) => void };
type Drag = { pointer: number; index: number; inverse: DOMMatrix; original: Bezier };

function CurveGraph({ points, change }: CurveProps) {
  const drag = useRef<Drag | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const top = sy(Math.max(1, points[1], points[3])) - 32;
  const bottom = sy(Math.min(0, points[1], points[3])) + 32;
  function commit(index: number, x: number, y: number) {
    const next: Bezier = [...points];
    next[index] = coordinate(index, x);
    next[index + 1] = coordinate(index + 1, y);
    if (next[index] !== points[index] || next[index + 1] !== points[index + 1]) change(next);
  }
  function move(e: PointerEvent<SVGGElement>, finish = false) {
    const current = drag.current;
    if (!current || current.pointer !== e.pointerId) return;
    cancelAnimationFrame(frame.current);
    const { clientX, clientY } = e;
    const update = () => {
      const local = new DOMPoint(clientX, clientY).matrixTransform(current.inverse);
      commit(current.index, (local.x - origin.x) / 240, (origin.y - local.y) / 192);
    };
    if (finish) {
      drag.current = null;
      update();
    } else frame.current = requestAnimationFrame(update);
  }
  function end(cancel: boolean) {
    cancelAnimationFrame(frame.current);
    if (cancel && drag.current) change(drag.current.original);
    drag.current = null;
  }
  return (
    <svg
      className="ms-curve-svg"
      viewBox={`0 ${top} 304 ${bottom - top}`}
      role="group"
      aria-label="贝塞尔曲线控制点"
    >
      <rect x={sx(0)} y={sy(1)} width="240" height="192" className="ms-grid-box" />
      <g className="ms-grid-lines">
        {grid.map((n) => (
          <line key={n} x1={sx(n)} x2={sx(n)} y1={sy(0)} y2={sy(1)} />
        ))}
        {grid.map((n) => (
          <line key={n} x1={sx(0)} x2={sx(1)} y1={sy(n)} y2={sy(n)} />
        ))}
      </g>
      <g className="ms-axis" aria-hidden="true">
        <text x={sx(0)} y={sy(0) + 19}>
          0
        </text>
        <text x={sx(1)} y={sy(0) + 19}>
          1
        </text>
        <text x={sx(0) - 15} y={sy(1) + 3}>
          1
        </text>
      </g>
      <line x1={sx(0)} x2={sx(1)} y1={sy(0)} y2={sy(1)} className="ms-diag" />
      <line x1={sx(0)} y1={sy(0)} x2={sx(points[0])} y2={sy(points[1])} className="ms-handle-line" />
      <line x1={sx(1)} y1={sy(1)} x2={sx(points[2])} y2={sy(points[3])} className="ms-handle-line" />
      <path
        className="ms-curve-path"
        d={`M ${sx(0)} ${sy(0)} C ${sx(points[0])} ${sy(points[1])}, ${sx(points[2])} ${sy(points[3])}, ${sx(1)} ${sy(1)}`}
      />
      {[0, 2].map((index) => {
        const x = points[index],
          y = points[index + 1],
          n = index === 0 ? 1 : 2;
        const left = index === 0 ? x > 0.16 : x > 0.84;
        return (
          <g
            key={index}
            className="ms-handle"
            transform={`translate(${sx(x)},${sy(y)})`}
            role="slider"
            tabIndex={0}
            aria-label={`P${n} 控制点`}
            aria-valuemin={0}
            aria-valuemax={1}
            aria-valuenow={x}
            aria-valuetext={`X${n} ${x}，Y${n} ${y}`}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0 || drag.current) return;
              const matrix = event.currentTarget.ownerSVGElement?.getScreenCTM();
              if (!matrix) return;
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
              // Freeze the pointer transform even if an overshoot expands the graph.
              drag.current = { pointer: event.pointerId, index, inverse: matrix.inverse(), original: points };
            }}
            onPointerMove={(e) => move(e)}
            onPointerUp={(e) => move(e, true)}
            onPointerCancel={() => end(true)}
            onLostPointerCapture={() => end(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && drag.current) {
                e.preventDefault();
                e.stopPropagation();
                end(true);
                return;
              }
              const step = e.shiftKey ? 0.1 : 0.01;
              const delta: Record<string, [number, number]> = {
                ArrowLeft: [-step, 0],
                ArrowRight: [step, 0],
                ArrowUp: [0, step],
                ArrowDown: [0, -step],
                Home: [-x, 0],
                End: [1 - x, 0],
              };
              if (!Object.hasOwn(delta, e.key)) return;
              e.preventDefault();
              e.stopPropagation();
              commit(index, x + delta[e.key][0], y + delta[e.key][1]);
            }}
          >
            <title>拖动或用方向键微调，按住 Shift 每步 0.1</title>
            <circle r="10" className="ms-hit" />
            <circle r="6" className={`ms-point p${n}`} />
            <text aria-hidden="true" x={left ? -10 : 10} y={n === 1 ? 3 : -8} textAnchor={left ? 'end' : 'start'}>
              P{n}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

type PlaybackProps = {
  points: Bezier;
  duration: number;
  editDuration: (value: number) => void;
  replay: number;
};

function CurvePlayback({ points, duration, editDuration, replay }: PlaybackProps) {
  const [time, setTime] = useState(0.5);
  const [playing, setPlaying] = useState(false);
  const performance = usePerformanceMode();
  const [hint, setHint] = useState(false);
  const paused = useRef(false);
  const previous = useRef(replay);
  const active = useRef(0);
  function stop(hold = false) {
    paused.current = hold;
    setHint(false);
    cancelAnimationFrame(active.current);
    setPlaying(false);
  }
  function play() {
    const from = paused.current ? time : 0;
    stop();
    if (performance || reducedMotion()) {
      setHint(true);
      return;
    }
    setPlaying(true);
    let start: number | undefined;
    function tick(now: number) {
      if (reducedMotion()) {
        stop();
        return;
      }
      start ??= now - from * duration;
      const progress = Math.min(1, (now - start) / duration);
      setTime(progress);
      if (progress < 1) active.current = requestAnimationFrame(tick);
      else stop();
    }
    active.current = requestAnimationFrame(tick);
  }
  useEffect(() => {
    if (replay !== previous.current) {
      previous.current = replay;
      paused.current = false;
      if (!performance && !reducedMotion()) play();
    }
  }, [replay]);
  useEffect(() => {
    if (performance) stop();
  }, [performance]);
  useEffect(() => () => cancelAnimationFrame(active.current), []);
  const current = easingAt(points, time);
  return (
    <section className="report-card ms-playback">
      <header className="rp-line">
        <h2>播放对比</h2>
        <MotionButton className="secondary-button rp-end" onClick={() => (playing ? stop(true) : play())}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
          {playing ? '暂停' : '播放'}
        </MotionButton>
      </header>
      <div className="ms-motion-stage">
        {[current, time].map((progress, i) => (
          <div key={i} className="ms-track">
            <div className="rp-line">
              <span>{i === 0 ? '当前曲线' : '线性对照'}</span>
              <span className="rp-end">{Math.round(progress * 1000) / 10}%</span>
            </div>
            <div className="ms-rail">
              <div style={{ transform: 'scaleX(' + Math.max(0, Math.min(1, progress)) + ')' }} />
            </div>
          </div>
        ))}
        <label className="rp-line">
          进度
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={Math.round(time * 100)}
            aria-label="播放进度"
            onChange={(e) => {
              stop();
              setTime(e.target.valueAsNumber / 100);
            }}
          />
        </label>
      </div>
      {hint && <p role="status">当前显示设置已减少动效。仍可拖动进度逐帧对照。</p>}
      <footer className="rp-line">
        <VisualNumber
          label="时长（ms）"
          min={100}
          max={1500}
          value={duration}
          unit="ms"
          onChange={(value) => {
            stop();
            editDuration(value);
          }}
        >
          时长
        </VisualNumber>
        <input
          type="range"
          min="100"
          max="1500"
          step="20"
          value={duration}
          aria-label="时长"
          onChange={(event) => {
            stop();
            editDuration(event.target.valueAsNumber);
          }}
        />
        <button
          type="button"
          className="text-button rp-end"
          onClick={() => {
            stop();
            setTime(0);
          }}
        >
          <RotateCcw size={14} />
          重置
        </button>
      </footer>
    </section>
  );
}

export default function CurveDesk({
  points,
  duration,
  edit,
}: {
  points: Bezier;
  duration: number;
  edit: (next: Record<string, string>) => void;
}) {
  const [replay, play] = useState(0);
  const [selected, select] = useState(() =>
    Math.max(
      0,
      easingPresets.findIndex((s) => s.points.join() === points.join()),
    ),
  );
  const current = easingPresets.findIndex(
    (item) => item.points.join() === points.join() && item.duration === duration,
  );
  function preset(i: number) {
    const { points, duration } = easingPresets[i];
    edit({ points: points.join(','), duration: String(duration) });
    select(i);
    play((n) => n + 1);
  }
  function change(points: Bezier) {
    edit({ points: points.join(',') });
  }
  return (
    <div className="ms-columns ms-curve-layout">
      <section className="report-card ms-curve">
        <header className="rp-line">
          <h2>贝塞尔曲线</h2>
          <select
            className="rp-end"
            aria-label="动效预设"
            value={current}
            onChange={(e) => preset(Number(e.target.value))}
          >
            <option value="-1" disabled>
              自定义曲线
            </option>
            {easingPresets.map((p, i) => (
              <option value={i} key={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </header>
        <CurveGraph points={points} change={change} />
        <div className="ms-point-fields">
          {labels.map((label, i) => (
            <VisualNumber
              key={label}
              label={label}
              min={i % 2 === 0 ? 0 : -0.6}
              max={i % 2 === 0 ? 1 : 1.8}
              step={0.01}
              value={points[i]}
              onChange={(value) => {
                const next: Bezier = [...points];
                next[i] = coordinate(i, value);
                change(next);
              }}
            >
              {label}
            </VisualNumber>
          ))}
        </div>
        <footer className="rp-line">
          时间 →　↑ 进度
          <button className="text-button rp-end" onClick={() => preset(selected)}>
            恢复预设
          </button>
        </footer>
      </section>
      <div className="ms-curve-output">
        <CurvePlayback
          points={points}
          duration={duration}
          editDuration={(value) => edit({ duration: String(value) })}
          replay={replay}
        />
        <VisualCss label="CSS" css={formatMotionCss(points, duration)} />
      </div>
    </div>
  );
}
