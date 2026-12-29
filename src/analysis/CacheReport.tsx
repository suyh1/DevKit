import { useMemo, useState, useEffect, useRef } from 'react';
import { Copy } from 'lucide-react';
import { TextInput } from '../TextControl';
import SegmentedControl from '../SegmentedControl';
import { useReport } from './report-context';
import { ReportCard, EditLink, ExportReport } from './ReportControls';
import SourceLines from './SourceLines';
import { cacheReading, utc, interval, seconds, type Reading } from './response-time';
import './response.css';

function TimeControls() {
  const {
    task: { options, status, output },
    option,
    onRun,
    disabled,
    ready,
  } = useReport();
  const { at, received, cache } = options;
  const elapsed = interval(received, at);
  const dirty = useRef(false);
  function change(key: string, value: string) {
    option({ [key]: value });
    dirty.current = true;
  }
  useEffect(() => {
    if (status !== 'stale' || !dirty.current || !output || elapsed === undefined || elapsed < 0) return;
    const timer = window.setTimeout(() => {
      dirty.current = false;
      onRun();
    }, 420);
    return () => clearTimeout(timer);
  }, [at, received, status, elapsed, output]);
  return (
    <>
      <div className="cache-times">
        <label>
          收到
          <TextInput
            readOnly={disabled}
            spellCheck={false}
            aria-label="收到响应时刻"
            value={received}
            onChange={(e) => change('received', e.target.value)}
          />
        </label>
        <span data-invalid={elapsed != null && elapsed < 0}>
          {elapsed == null ? '→' : (elapsed >= 0 ? '+ ' : '') + seconds(elapsed) + ' 秒'}
        </span>
        <label>
          观察
          <TextInput
            readOnly={disabled}
            spellCheck={false}
            aria-label="观察时刻"
            value={at}
            onChange={(e) => change('at', e.target.value)}
          />
        </label>
        <span>
          {elapsed == null
            ? '请带时区'
            : /Z$/i.test(received) && /Z$/i.test(at)
              ? 'UTC'
              : utc(Date.parse(received)) + ' → ' + utc(Date.parse(at))}
        </span>
      </div>
      <button type="button" className="text-button" disabled={disabled} onClick={() => {
        const now = new Date().toISOString();
        option({ at: now, ...(!received && { received: now }) }, ready);
      }}>{received ? '以现在观察' : '收到与观察均设为现在'}</button>
      <SegmentedControl
        label="缓存范围"
        value={cache}
        options={[
          { value: 'private', label: '浏览器缓存' },
          { value: 'shared', label: '共享缓存' },
        ]}
        disabled={disabled}
        onChange={(v) => v !== cache && option({ cache: v }, ready)}
      />
    </>
  );
}
function Timeline({ value, onCommit }: { value: Reading; onCommit: (time: string) => void }) {
  const { elapsed, start, initial, lifetime, timed, expiry } = value;
  const [draft, move] = useState(elapsed);
  useEffect(() => move(elapsed), [elapsed]);
  const maximum = Math.min((8.64e15 - start) / 1000, Math.max(elapsed, Math.ceil((lifetime - initial) * 1.15), 60));
  const expires = lifetime - initial;
  const remaining = draft === elapsed ? value.remaining : Math.max(0, Number((expires - draft).toFixed(3)));
  const minutes = Math.floor(remaining / 60);
  const received = utc(start);
  const observed = utc(start + draft * 1000);
  const status = draft === elapsed ? value.state : timed ? (remaining > 0 ? '新鲜' : '已过期') : value.state;
  function commit() {
    const time = new Date(start + draft * 1000);
    if (draft !== elapsed && Number.isFinite(time.getTime())) onCommit(time.toISOString());
  }
  return (
    <div className="cache-timeline" data-fresh={status === '新鲜'}>
      <div className="cache-summary">
        <div
          className="cache-dial"
          style={{ '--share': (lifetime ? Math.min(1, remaining / lifetime) * 360 : 0) + 'deg' } as React.CSSProperties}
        >
          <span>
            <b>{seconds(remaining)}</b>剩余秒数
          </span>
        </div>
        <div>
          <span className="response-badge">{status}</span>
          <h2>{remaining ? '还剩 ' + (minutes ? minutes + ' 分 ' : '') + seconds(remaining % 60) + ' 秒' : '已无剩余时间'}</h2>
          <span>{expiry ? expiry + ' 到期' : '超出时间范围'}</span>
        </div>
        <ExportReport />
      </div>
      <input
        type="range"
        min={0}
        max={maximum}
        step={Number.isInteger(elapsed) ? 1 : 0.001}
        value={draft}
        aria-label="移动观察时刻"
        aria-valuetext={observed}
        style={{ '--expiry': Math.min(100, Math.max(0, (expires / maximum) * 100)) + '%' } as React.CSSProperties}
        onChange={(e) => move(+e.target.value)}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <div className="cache-scale">
        <span>收到 {received}</span>
        <strong>观察 {observed}</strong>
        <span>{expiry && '到期 ' + expiry}</span>
      </div>
    </div>
  );
}

function Calculation({ value, rich }: { value: Reading; rich: boolean }) {
  const { task, copy } = useReport();
  const { state, lifetime, basis, remaining, age, elapsed, initial, conditional, expiry, warnings, timed } = value;
  const rule = Number.isFinite(lifetime);
  const formula = seconds(lifetime) + ' − ' + seconds(age);
  const hasAge = /^\s*age\s*:/im.test(task.input);
  return (
    <ReportCard
      title={rich ? '计算依据与条件请求' : '新鲜度'}
      subtitle={basis}
      className="cache-result"
      actions={!rich && <ExportReport />}
    >
      <div className="cache-formula">
        {!rich && (
          <div className="rp-line">
            <span className="response-badge" data-fresh={state === '新鲜'}>
              {state}
            </span>
            {timed && <strong>{seconds(remaining)} 秒</strong>}
          </div>
        )}
        {rule && (
          <p className={rich ? 'cache-equation' : ''}>
            {age > lifetime ? 'max(0, ' + formula + ')' : formula} = {seconds(remaining)} 秒
          </p>
        )}
        {!rich && expiry && timed && <span>到期 {expiry}</span>}
        {(initial !== 0 || hasAge) && (
          <span>
            {hasAge ? '计入 Age 和响应时间' : '按响应时间计算'}，收到时已有 {seconds(initial)} 秒，再经过 {seconds(elapsed)} 秒。
          </span>
        )}
        {!timed && rule && <span>该时长只反映显式新鲜期，仍需遵循“{state}”判定。</span>}
        {warnings.map((w) => (
          <p key={w} className="response-warning">
            {w}
          </p>
        ))}
      </div>
      {conditional.map((line, i) => (
        <footer key={line} className="rp-line">
          <code>{line}</code>
          <button
            className="text-button rp-end"
            onClick={() => copy(line)}
            aria-label={conditional.length > 1 ? '复制 ' + line.split(':')[0] : '复制条件头'}
          >
            <Copy size={14} />
            复制条件头
          </button>
          {i === conditional.length - 1 && (
            <button
              className="text-button"
              onClick={(e) =>
                e.currentTarget
                  .closest('.report-desk')
                  ?.querySelector<HTMLInputElement>('.cache-times input[aria-label="观察时刻"]')
                  ?.focus()
              }
            >
              返回时间输入
            </button>
          )}
        </footer>
      ))}
    </ReportCard>
  );
}
export default function CacheReport() {
  const { task, header, report, ready, option, narrow, copy } = useReport();
  const restore = useRef(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (ready && restore.current) {
      restore.current = false;
      requestAnimationFrame(() => panel.current?.querySelector<HTMLInputElement>('input[type=range]')?.focus());
    }
  }, [ready]);
  const [simple, toggle] = useState(false);
  const headers = useMemo(() => task.input.split(/\r?\n/).filter((s) => s.trim()), [task.input]);

  const value = useMemo(() => cacheReading(report, task.options.received), [report, task.options.received]);
  const rich =
    value.timed && (task.input.trim().split(/\r?\n/).length > 1 || value.initial !== 0 || value.conditional.length > 0);
  return (
    <>
      {header(<TimeControls />)}
      {ready && (
        <section
          ref={panel}
          tabIndex={-1}
          aria-label="缓存判定"
          className="rp-output cache-output"
          data-rich={rich}
          data-sidebar={rich && !narrow && !simple}
        >
          {rich && !narrow && !simple && (
            <aside className="report-card cache-side">
              <header className="rp-line">
                <h2>响应指令</h2>
                <button className="text-button rp-end" onClick={() => toggle(true)}>
                  收起
                </button>
              </header>
              <div className="cache-list">
                {headers.slice(0, 12).map((s, i) => (
                  <code key={i}>{s}</code>
                ))}
                {headers.length > 12 && <span>共 {headers.length} 行</span>}
              </div>
              <div className="cache-actions">
                <EditLink label="编辑指令" />
                <button className="text-button" onClick={() => copy(task.input)}>
                  复制响应头
                </button>
                {value.conditional.length > 0 && (
                  <button
                    className="text-button"
                    onClick={() => panel.current?.querySelector<HTMLButtonElement>('.cache-result footer button')?.focus()}
                  >
                    条件请求
                  </button>
                )}
              </div>
            </aside>
          )}
          <div className="cache-body">
            {rich && (
              <Timeline
                value={value}
                onCommit={(at) => {
                  restore.current = true;
                  option({ at }, true);
                }}
              />
            )}
            <div className="response-pair">
              <ReportCard
                title="响应头"
                actions={
                  <>
                    {rich && !narrow && simple && (
                      <button className="text-button" onClick={() => toggle(false)}>
                        展开指令
                      </button>
                    )}
                    <EditLink label="编辑响应头" />
                  </>
                }
              >
                <SourceLines value={task.input} label="缓存响应头原文" />
              </ReportCard>
              <Calculation value={value} rich={rich} />
            </div>
          </div>
        </section>
      )}
    </>
  );
}
