import { JsonValuePreview } from '../JsonViewer';
import { TextArea } from '../TextControl';
import { MotionButton, MotionDetails } from '../Motion';
import { useEffect, useMemo, useState } from 'react';
import { PlanTree, PauseChart, Calendar, GridPreview } from './Charts';
import { jsonMap, parseMappingInput, selectFieldText } from './tabular';
import { parseCsv } from '../practical';
import { useGeographyView, type GeographyView } from '../tool-plugins';
import { saveText } from '../files';
function SvgImage({ text, alt }: { text: string; alt: string }) {
  const [url, set] = useState('');
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
    set(u);
    return () => URL.revokeObjectURL(u);
  }, [text]);
  return <img className="analysis-heatmap" src={url || undefined} alt={alt} />;
}
function MapPreview({ source }: { source: string }) {
  const { view, failed, retry } = useGeographyView();
  if (failed) return <button className="text-button" onClick={retry}>重新加载地图预览</button>;
  return view ? <MapContent source={source} shapes={view.shapes} /> : null;
}
function MapContent({source, shapes}: {source:string; shapes:GeographyView['shapes']}) {
  const features = useMemo(
    () =>
      shapes(source).map((s) => ({
        ...s,
        paths: s.paths
          .map((path) =>
            path.filter(
              (p) =>
                Array.isArray(p) &&
                Number.isFinite(p[0]) &&
                Number.isFinite(p[1]) &&
                Math.abs(p[0]) <= 180 &&
                Math.abs(p[1]) <= 90,
            ),
          )
          .filter((path) => path.length),
      })),
    [source, shapes],
  );
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, features.length - 1);
  const feature = features[index];
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const feature of features)
    for (const path of feature.paths)
      for (const [x, y] of path) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
  const scale = Math.min(560 / (maxX - minX || 1), 230 / (maxY - minY || 1));
  const pt = ([x, y]: number[]) => [
    300 + (x - (maxX + minX) / 2) * scale,
    125 - (y - (maxY + minY) / 2) * scale,
  ];
  return (
    <section>
    {feature && <label className="analysis-cursor">地图要素<select value={index} onChange={e => setSelected(Number(e.target.value))}>
      {features.map((item, i) => <option key={i} value={i}>{i + 1}. {item.name} · {item.type}</option>)}
    </select><output>{feature.paths.reduce((count, path) => count + path.length, 0)} 个点 · 首点经纬度 {feature.paths[0]?.[0]?.join(', ') || '无有效坐标'}</output></label>}
    <svg viewBox="0 0 600 250" role="img" aria-label="经纬坐标平面预览">
      {features.map(({ type, paths, name }, i) =>
        type === 'Point' && paths.length ? (
          <circle key={i} onClick={() => setSelected(i)} cx={pt(paths[0][0])[0]} cy={pt(paths[0][0])[1]} r={index === i ? 6 : 4} fill={index === i ? "var(--text)" : "var(--accent)"} />
        ) : (
          <path
            key={i} onClick={() => setSelected(i)}
            d={paths
              .map(
                (path) =>
                  'M' + path.map((p) => pt(p).join(',')).join(' L') + (type === 'Polygon' ? ' Z' : ''),
              )
              .join(' ')}
            fill={type === 'Polygon' ? 'var(--soft)' : 'none'}
            fillRule="evenodd"
            stroke="var(--accent)"
            strokeWidth={i === index ? 4 : 2}
          >
            <title>
              {name} · {type}
            </title>
          </path>
        ),
      )}
    </svg></section>
  );
}
function Timeline({ source, cpu }: { source: string; cpu: boolean }) {
  const [head, ...rows] = useMemo(() => parseCsv(source, ',', true, Number.MAX_SAFE_INTEGER), [source]);
  const [cursor, setCursor] = useState(0);
  if (!cpu && !head.includes('起点 ms')) return null;
  const timeline = cpu && head[0] === '起点 ms',
    stackIdx = cpu ? (timeline ? 2 : 3) : 0;
  const bars = rows.slice(0, 180).map((r) => ({
    label: r[stackIdx],
    start: cpu ? (timeline ? +r[0] : 0) : +r[3],
    parts: cpu ? [+r[1]] : r.slice(6, 12).map(Number),
    duration: cpu ? +r[1] : +r[4],
  }));
  const total = bars.reduce((n, r) => Math.max(n, r.start + r.duration), 1),
    palette = ['#71899c', '#816cb1', '#4390ae', '#c38b49', '#4d9273', '#577ac2'];
  const selected = Math.min(cursor, bars.length - 1);
  const current = bars[selected];
  const readout = current && <label className="analysis-cursor">{cpu ? '采样' : '请求'}
    <input type="range" min={0} max={bars.length - 1} value={selected} onChange={e => setCursor(Number(e.target.value))} />
    <output>{selected + 1}. {current.label} · 起点 {current.start} ms · 用时 {current.duration} ms</output>
  </label>;
  if (cpu && timeline) {
    const depth = Math.min(
      35,
      bars.reduce((n, b) => Math.max(n, b.label.split(' → ').length), 0),
    );
    return (
      <section>{readout}<svg viewBox={'0 0 1000 ' + Math.max(1, depth * 20)} role="img" aria-label="调用栈火焰图">
        {bars.flatMap((bar, i) =>
          bar.label
            .split(' → ')
            .slice(0, depth)
            .map((name, j) => (
              <rect
                key={i + '-' + j} onPointerEnter={() => setCursor(i)} onClick={() => setCursor(i)}
                stroke={i === selected ? 'var(--text)' : 'none'}
                x={(bar.start / total) * 1000}
                y={j * 20}
                width={(bar.duration / total) * 1000}
                height={19}
                fill={palette[(name.length + j) % 6]}
              >
                <title>
                  {name} · {bar.duration} ms
                </title>
              </rect>
            )),
        )}
      </svg></section>
    );
  }
  return (
    <MotionDetails className="workbench-disclosure" open>
      <summary>
        {cpu ? '采样自身用时' : '请求瀑布'} · 前 {bars.length} 项
      </summary>
      {readout}
      {!cpu && <small>阶段依次为阻塞、DNS、连接、发送、首字节等待、下载</small>}
      <div className="analysis-bars">
        {bars.map((r, i) => (
          <div key={i} onClick={() => setCursor(i)} onPointerEnter={() => setCursor(i)}>
            <small title={r.label}>{r.label}</small>
            <span>
              {r.parts.map((n, j) => (
                <i
                  key={j}
                  style={{ marginLeft: j === 0 ? (r.start / total) * 100 + '%' : 0, width: (Math.max(0, n) / total) * 100 + '%', background: palette[j] }}
                  title={n + ' ms'}
                />
              ))}
            </span>
          </div>
        ))}
      </div>
    </MotionDetails>
  );
}
function ThreadGroups({ text }: { text: string }) {
  const rows = useMemo(() => parseCsv(text, ',', true, Number.MAX_SAFE_INTEGER).slice(1), [text]);
  const [selected, select] = useState(0);
  const row = rows[selected] ?? rows[0];
  if (!row) return null;
  return <div className="thread-inspector">
    <label>线程状态与同栈组<select value={rows.indexOf(row)} onChange={e => select(Number(e.target.value))}>
      {rows.map((group, i) => <option key={i} value={i}>{group[0]} · {group[1]} 个线程 · {group[2].split('\n')[0]}</option>)}
    </select></label>
    <section aria-label="线程详情"><h3>{row[0]} · {row[1]} 个线程</h3>
      <dl><dt>线程名</dt><dd><pre>{row[2]}</pre></dd>
        <dt>等待锁 → 持有者</dt><dd><pre>{row[3] || '无已记录的等待锁'}</pre></dd>
        <dt>调用栈</dt><dd><pre>{row[4] || '无可用栈帧'}</pre></dd></dl></section>
  </div>;
}

function MappingPreview({ source, mapping }: { source: string; mapping: string }) {
  const [chosen, choose] = useState('');
  const parsed = useMemo(() => {
    try {
      const data = parseMappingInput(source), rules = JSON.parse(mapping);
      return { record: data.kind === 'array' ? data.children[0]?.node : data, rules: Object.entries(rules) };
    } catch { return null; }
  }, [source, mapping]);
  if (!parsed || parsed.record === undefined || !parsed.rules.length) return null;
  const [dest, path] = parsed.rules.find(([key]) => key === chosen) ?? parsed.rules[0];
  let original = '';
  let result: string;
  try {
    original = selectFieldText(parsed.record, String(path));
    result = jsonMap(parsed.record.raw, { mapping: JSON.stringify({ [dest]: path }) });
  } catch (error) { result = (error as Error).message; }
  return <details className="workbench-disclosure"><summary>核对字段映射 · {parsed.rules.length} 项</summary>
    <label>目标字段<select value={dest} onChange={e => choose(e.target.value)}>
      {parsed.rules.map(([key]) => <option key={key}>{key}</option>)}
    </select></label>
    <dl><dt>来源路径</dt><dd><code>{String(path)}</code>{String(path).includes('[]') && ' · 数组投影'}</dd>
      <dt>首条记录的来源值</dt><dd><JsonValuePreview text={original}><pre>{original}</pre></JsonValuePreview></dd><dt>首条记录的目标值</dt><dd><JsonValuePreview text={result}><pre>{result}</pre></JsonValuePreview></dd></dl>
  </details>;
}
function DiagramPreview({ text }: { text: string }) {
  const [zoom, setZoom] = useState(100);
  return <section><label className="analysis-cursor">图表缩放 {zoom}%
    <input type="range" min={25} max={250} step={25} value={zoom} onChange={e => setZoom(Number(e.target.value))} />
  </label><div className="diagram-scroll" role="region" aria-label="Mermaid 图表" tabIndex={0}>
    <div style={{ width: zoom + '%' }}><SvgImage text={text} alt="Mermaid 图" /></div>
  </div></section>;
}
function EditableNotes({ text }: { text: string }) {
  const [draft, set] = useState(text);
  const [status, setStatus] = useState('');
  useEffect(() => set(text), [text]);
  return (
    <section className="workbench-disclosure editable-notes">
      <label>编辑更新说明{draft !== text && <small> · 已编辑</small>}<TextArea rows={10} value={draft} onChange={(e) => { set(e.target.value); setStatus(''); }} /></label>
      <MotionButton className="secondary-button" onClick={() => void saveText(draft, '更新说明.md').then(setStatus).catch(e => setStatus(String(e)))}>保存编辑后的 Markdown</MotionButton>
      {status && <small role="status">{status}</small>}
    </section>
  );
}
export default function VisualResults({
  id,
  input,
  output,
  options,
  onOption,
  onSelectArea,
}: {
  id: string;
  input: string;
  output: string;
  options: Record<string, string>;
  onSelectArea?: (from: number, to: number) => void;
  onOption: (key: string, val: string) => void;
}) {
  if (id === 'css-grid')
    return <GridPreview onSelectArea={onSelectArea} input={input} options={options} change={(v) => onOption('tracks', v)} />;
  if (id === 'json-map') return <MappingPreview source={input} mapping={options.mapping} />;
  if (!output) return null;
  if (id === 'mermaid-diagram') return <DiagramPreview text={output} />;
  if (id === 'http-cache') return <p className="preview-note">收到 {options.received} → 观察 {options.at} · {options.cache === 'shared' ? '共享缓存' : '浏览器缓存'}</p>;
  if (id === 'pivot') return <p className="preview-note">按 {options.keys} 分组 · {options.aggregate === 'count' ? '统计记录数' : options.value + ' · ' + ({ sum: '求和', min: '最小值', max: '最大值', avg: '平均值' }[options.aggregate] ?? options.aggregate)}</p>;
  if (id === 'thread-dump') return <ThreadGroups text={output} />;
  if (id === 'pg-plan') return <PlanTree text={output} />;
  if (id === 'gc-pauses') return <PauseChart text={output} />;
  if (id === 'rrule') return <Calendar output={output} zone={options.zone} />;
  if (id === 'changelog') return <EditableNotes text={output} />;
  if (id === 'geojson-map') return <MapPreview source={input} />;
  if (id === 'har-waterfall' || id === 'cpu-profile')
    return <Timeline source={output} cpu={id === 'cpu-profile'} />;
  if (id === 'svg-optimize')
    return (
      <div className="svg-comparison">
        {[input, output].map((s, i) => (
          <figure key={i}>
            <SvgImage text={s} alt={i ? '优化结果' : '原始图像'} />
            <figcaption>
              {i ? '优化后' : '原图'} · {new Blob([s]).size} 字节
            </figcaption>
          </figure>
        ))}
      </div>
    );
  return null;
}
