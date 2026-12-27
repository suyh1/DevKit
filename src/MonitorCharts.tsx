import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createSpring } from './motion-primitives';
import type { MonitorSample } from './monitor-api';
import { currentAvailability, sampleBuckets, shortTime, time } from './monitor-presentation';

export function Availability({ up, down, total }: { up: number; down: number; total: number }) {
  const rate = currentAvailability(up, down);
  return (
    <section className="monitor-summary-card monitor-availability">
      <header>
        <strong>当前可用率</strong>
        <small>最近一次检查</small>
      </header>
      <div>
        <div className="monitor-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="44" stroke={rate === null ? 'var(--line)' : 'var(--error)'} />
            {rate !== null && (
              <circle
                cx="50"
                cy="50"
                r="44"
                stroke="var(--success)"
                pathLength={100}
                strokeDasharray={`${rate} ${100 - rate}`}
                transform="rotate(-90 50 50)"
              />
            )}
          </svg>
          <strong>{rate === null ? '—' : rate + '%'}</strong>
          <span>
            {up} / {up + down}
          </span>
        </div>
        <dl>
          <div>
            <dt>正常</dt>
            <dd>{up}</dd>
          </div>
          <div>
            <dt>故障</dt>
            <dd>{down}</dd>
          </div>
        </dl>
      </div>
      {total > up + down && <small>其余 {total - up - down} 项未计入可用率</small>}
    </section>
  );
}

function plot(samples: MonitorSample[]) {
  const first = Date.parse(samples[0].at),
    last = Date.parse(samples.at(-1)!.at);
  const peak = Math.max(1, ...samples.map((item) => item.elapsed));
  const step = 10 ** Math.floor(Math.log10(peak));
  const ceiling = Math.ceil(peak / step) * step;
  const points = samples.map((sample, i) => ({
    x: 6 + 588 * (last === first ? i / Math.max(1, samples.length - 1) : (Date.parse(sample.at) - first) / (last - first)),
    y: 104 - (sample.elapsed / ceiling) * 98,
  }));
  return { ceiling, points, path: points.map((pt, i) => `${i ? 'L' : 'M'}${pt.x},${pt.y}`).join(' ') };
}

export function Sparkline({ samples, down }: { samples: MonitorSample[]; down: boolean }) {
  const fill = useId();
  if (!samples.length) return <span className="monitor-unavailable">暂无样本</span>;
  const { path, points } = plot(samples);
  return (
    <svg className="monitor-spark" viewBox="0 0 600 110" preserveAspectRatio="none" data-down={down} aria-hidden="true">
      <defs>
        <linearGradient id={fill} x2="0%" y2="100%">
          <stop stopColor="currentColor" stopOpacity=".21" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
        </linearGradient>
      </defs>
      {samples.length > 1 ? (
        <>
          <path d={path + ' L594 110 L6 110Z'} fill={`url(#${fill})`} />
          <path d={path} stroke="currentColor" vectorEffect="non-scaling-stroke" strokeWidth="1.5" fill="none" />
        </>
      ) : (
        <circle cx="300" cy={points[0].y} r={6} fill="currentColor" />
      )}
    </svg>
  );
}

export function Latency({
  samples,
  selectedAt,
  select,
  trend = false,
}: {
  samples: MonitorSample[];
  selectedAt?: string;
  select: (at?: string) => void;
  trend?: boolean;
}) {
  const fill = useId();
  const exact = samples.findIndex((item) => item.at === selectedAt);
  const last = samples.length - 1,
    index = exact < 0 ? last : exact;
  const sample = samples[index];
  if (!sample) return <p className="monitor-empty-samples">首个检测完成后显示趋势。</p>;
  const { ceiling, points, path } = plot(samples);
  const start = Date.parse(samples[0].at);
  const duration = Date.parse(samples[last].at) - start;
  const steps = duration < 1000 ? 0 : duration < 10_000 ? 1 : 3;
  const labels = Array.from({ length: steps + 1 }, (_, i) =>
    new Date(start + (steps ? (duration * i) / steps : 0)).toISOString(),
  );
  const hasDay = new Date(samples[0].at).toDateString() !== new Date(samples[last].at).toDateString();
  const precise = Date.parse(samples[last].at) - Date.parse(samples[0].at) < 180000;
  function point(event: React.PointerEvent<HTMLInputElement>) {
    const r = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - r.left) / r.width) * 600;
    const nearest = points.reduce((best, item, i) => (Math.abs(item.x - x) < Math.abs(points[best].x - x) ? i : best), 0);
    select(nearest === last ? undefined : samples[nearest].at);
  }
  return (
    <figure className="monitor-chart" data-trend={trend} data-down={!sample.ok}>
      <div className="monitor-chart-reading">
        <strong>
          <RollingMilliseconds value={sample.elapsed} animate={exact >= 0} /> ms
        </strong>
        <span className={`monitor-status ${sample.ok ? 'up' : 'down'}`}>{sample.ok ? '正常' : '失败'}</span>
        <time dateTime={sample.at} title={time(sample.at)}>
          {time(sample.at)}
        </time>
      </div>
      <div className="monitor-axis" aria-hidden="true">
        <span>{ceiling}</span>
        <span>{ceiling / 2}</span>
        <span>0</span>
      </div>
      <div className="monitor-chart-plot">
        <svg
          viewBox="0 0 600 110"
          preserveAspectRatio="none"
          role="img"
          aria-label={`最近 ${samples.length} 次检测耗时，${samples.filter((s) => !s.ok).length} 次失败，最高 ${Math.max(...samples.map((s) => s.elapsed))} 毫秒`}
        >
          <defs>
            <linearGradient id={fill} x2="0%" y2="100%">
              <stop stopColor="currentColor" stopOpacity=".2" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
            </linearGradient>
          </defs>
          {[6, 55, 104].map((y) => (
            <path key={y} d={`M6 ${y}H594`} stroke="var(--line)" strokeDasharray="4 5" />
          ))}
          {samples.length > 1 && (
            <>
              <path d={path + ' L594 104 L6 104Z'} fill={`url(#${fill})`} />
              <path d={path} fill="none" stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
            </>
          )}
          <path d={`M${points[index].x} 4V104`} stroke="var(--muted)" strokeDasharray="2 3" />
          {samples.map((s, i) =>
            s.ok ? null : (
              <rect key={i} x={points[i].x - 2.5} y={points[i].y - 2.5} width="5" height="5" fill="var(--error)">
                <title>
                  {time(s.at)} · 失败 · {s.elapsed} ms
                </title>
              </rect>
            ),
          )}
          <circle cx={points[index].x} cy={points[index].y} r="4" stroke="currentColor" strokeWidth="2" fill="var(--surface)" />
        </svg>
        {last > 0 && (
          <input
            type="range"
            min={0}
            max={last}
            step={1}
            value={index}
            aria-label="选择检测样本"
            aria-valuetext={`${time(sample.at)}，${sample.ok ? '正常' : '失败'}，${sample.elapsed} 毫秒`}
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              point(event);
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) point(event);
            }}
            onChange={(event) => {
              const i = event.currentTarget.valueAsNumber;
              select(i === last ? undefined : samples[i].at);
            }}
          />
        )}
      </div>
      <figcaption>
        {labels.map((at, i) => (
          <span key={i} title={time(at)}>
            {hasDay ? new Date(at).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' }) + ' ' : ''}
            {shortTime(at, precise)}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

export function SampleBars({
  samples,
  selectedAt,
  select,
}: {
  samples: MonitorSample[];
  selectedAt?: string;
  select: (at?: string) => void;
}) {
  const [bucketAt, setBucket] = useState<number>();
  const [offset, setOffset] = useState(0);
  const rows = useRef<HTMLUListElement>(null);
  const all = sampleBuckets(samples);
  if (!all.length) return null;
  const max = Math.max(1, ...all.map((b) => b.items.length));
  const bucket = all.find((item) => item.from === bucketAt);
  const shown = bucket?.items ?? samples;
  return (
    <>
      <figure className="sample-bars">
        <figcaption>
          检测次数 · 共 {samples.length} 次
          <small>
            {shortTime(samples[0].at, true)} – {shortTime(samples.at(-1)?.at, true)} · 失败 {samples.filter((s) => !s.ok).length}{' '}
            次
          </small>
        </figcaption>
        <div>
          {all.map((item) => {
            const start = new Date(item.from).toISOString(),
              end = new Date(item.to).toISOString();
            const label = `${time(start)} 至 ${time(end)}，共 ${item.items.length} 次，失败 ${item.fail} 次`;
            return (
              <button
                key={item.from}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={bucket === item}
                disabled={!item.items.length}
                onClick={() => {
                  setBucket(bucket === item ? undefined : item.from);
                  setOffset(0);
                  select(item.items.at(-1)?.at);
                  requestAnimationFrame(() => {
                    rows.current?.focus();
                    rows.current?.scrollIntoView({ block: 'nearest' });
                  });
                }}
              >
                <strong>{item.items.length || '—'}</strong>
                <b style={{ height: (item.fail / max) * 50 }} />
                <i style={{ height: (item.ok / max) * 50 }} />
                <small>
                  {shortTime(start)}
                  <br />
                  {shortTime(end)}
                </small>
              </button>
            );
          })}
        </div>
      </figure>
      <section className="monitor-samples">
        <header>
          <h3>最近检测记录 · {shown.length} 次</h3>
          {bucket && (
            <button
              className="text-button"
              onClick={() => {
                setBucket(undefined);
                setOffset(0);
              }}
            >
              查看全部记录
            </button>
          )}
        </header>
        <ul ref={rows} tabIndex={-1}>
          {[...shown]
            .reverse()
            .slice(0, 10 + offset)
            .map((sample, i) => (
              <li key={sample.at + i}>
                <button type="button" aria-pressed={selectedAt === sample.at} onClick={() => select(sample.at)}>
                  <span>
                    {sample.ok ? '正常' : '失败'} · {sample.elapsed} ms
                  </span>
                  <time>{time(sample.at)}</time>
                  <small>{sample.detail}</small>
                </button>
              </li>
            ))}
        </ul>
        {shown.length > 10 + offset && (
          <button className="text-button" onClick={() => setOffset(offset + 10)}>
            显示更多记录
          </button>
        )}
      </section>
    </>
  );
}

function RollingMilliseconds({ value, animate }: { value: number; animate: boolean }) {
  const [spring] = useState(() => createSpring(value, { stiffness: 370, damping: 38 }));
  const [reading, setReading] = useState(value);
  useLayoutEffect(() => {
    if (!animate) {
      // Polling should update the displayed sample without a frame loop.
      spring.set(value, { hard: true });
      return;
    }
    spring.subscribe((next) => setReading(next));
    spring.set(value);
    return () => spring.stop();
  }, [animate, spring, value]);
  if (!animate) return <>{value}</>;
  const whole = Math.floor(Math.max(0, reading));
  const digits = String(whole);
  return (
    <>
      <span className="sr-only">{value}</span>
      <span className="monitor-odometer" aria-hidden="true">
        {Array.from(digits, (char, i) => {
          const place = 10 ** (digits.length - i - 1);
          // Carry the next wheel only as the lower places roll through their last unit.
          const fraction = Math.max(0, (reading % place) - (place - 1));
          return (
            <span className="monitor-digit" key={place}>
              <span style={{ transform: `translateY(-${fraction}em)` }}>
                {char}
                <br />
                {(Number(char) + 1) % 10}
              </span>
            </span>
          );
        })}
      </span>
    </>
  );
}
