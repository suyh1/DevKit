import ResultPager from '../ResultPager';
import { JsonValuePreview } from '../JsonViewer';
import { TextArea } from '../TextControl';
import { MotionButton, MotionDetails } from '../Motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, GridPreview } from './Charts';
import { jsonMap, parseMappingInput, selectFieldText } from './tabular';
import { parseCsv } from '../practical';
import { toolClient } from '../tool-clients';
import { saveText } from '../files';
const phases = [
  ['阻塞', '#71899c'], ['DNS', '#816cb1'], ['连接', '#4390ae'],
  ['发送', '#c38b49'], ['首字节等待', '#4d9273'], ['下载', '#577ac2'],
];
function Timeline({ source }: { source: string }) {
  const list = useRef<HTMLDivElement>(null);
  const records = useMemo(() => parseCsv(source, ',', true, Number.MAX_SAFE_INTEGER), [source]);
  const [cursor, setCursor] = useState(0);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil((records.length - 1) / 180));
  const currentPage = Math.min(page, pages - 1);
  const first = currentPage * 180 + 1;
  const { bars, total, unknown } = useMemo(() => {
    const slice = records.slice(first, first + 180);
    const bars = slice.filter(r => r[3] !== '' && r[4] !== '').map(r => ({
      label: r[0], index: r[12], start: +r[3], parts: r.slice(6, 12).map(Number), duration: +r[4],
    }));
    return { bars, total: bars.reduce((n, r) => Math.max(n, r.start + r.duration), 1), unknown: slice.length - bars.length };
  }, [records, first]);
  if (!records[0].includes('起点 ms')) return null;
  const selected = Math.min(cursor, bars.length - 1);
  const current = bars[selected];
  const readout = current && <label className="analysis-cursor">请求
    <input type="range" min={0} max={bars.length - 1} value={selected}
      aria-valuetext={`第 ${selected + 1} 个请求，耗时 ${current.duration} ms`}
      onChange={e => {
        const next = Number(e.target.value);
        setCursor(next);
        const box = list.current;
        const row = box?.children[next];
        if (!box || !row) return;
        const bounds = box.getBoundingClientRect(), item = row.getBoundingClientRect();
        if (item.top < bounds.top) box.scrollTop += item.top - bounds.top;
        else if (item.bottom > bounds.bottom) box.scrollTop += item.bottom - bounds.bottom;
      }} />
    <output>原序号 {current.index || selected + first}. {current.label} · 起点 {current.start} ms · 用时 {current.duration} ms</output>
  </label>;
  return (
    <MotionDetails className="workbench-disclosure" open>
      <summary>
        请求瀑布 · 本页 {bars.length} 项{unknown ? ' · 时间不全 ' + unknown + ' 项见表格' : ''}
      </summary>
      <ResultPager page={currentPage} pages={pages} onPage={value => { setPage(value); setCursor(0); }} />
      {readout}
      <div className="analysis-legend">
        {phases.map(([label, color]) => <small key={label}><i style={{ background: color }} />{label}</small>)}
      </div>
      <div className="analysis-bars" key={currentPage} ref={list}>
        {bars.map((r, i) => (
          <div key={i} data-current={i === selected || undefined} onClick={() => setCursor(i)} onPointerEnter={() => setCursor(i)}>
            <small title={r.label}>{r.label}</small>
            <span>
              {r.parts.map((n, j) => (
                <i
                  key={j}
                  style={{ marginLeft: j === 0 ? (r.start / total) * 100 + '%' : 0, width: (Math.max(0, n) / total) * 100 + '%', background: phases[j][1] }}
                  title={phases[j][0] + ' · ' + n + ' ms'}
                />
              ))}
            </span>
          </div>
        ))}
      </div>
    </MotionDetails>
  );
}
function MappingPreview({ source, mapping }: { source: string; mapping: string }) {
  const [chosen, choose] = useState('');
  const record = useMemo(() => {
    try {
      const data = source.trimStart();
      if (!data.startsWith('[')) return parseMappingInput(data);
      let depth = 0, quoted = false;
      for (let i = 1; i < data.length; i++) {
        const char = data[i];
        if (quoted && char === '\\') { i++; continue; }
        if (char === '"') quoted = !quoted;
        if (quoted) continue;
        if (!depth && (char === ',' || char === ']')) return parseMappingInput(data.slice(1, i));
        if (char === '{' || char === '[') depth++;
        else if (char === '}' || char === ']') depth--;
      }
    } catch { return; }
  }, [source]);
  const parsed = useMemo(() => {
    try { return { record, rules: Object.entries(JSON.parse(mapping)) }; }
    catch { return null; }
  }, [record, mapping]);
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
  if (id === 'http-cache') return <p className="preview-note">收到 {options.received} → 观察 {options.at} · {options.cache === 'shared' ? '共享缓存' : '浏览器缓存'}</p>;
  if (id === 'pivot') return <p className="preview-note">按 {options.keys} 分组 · {options.aggregate === 'count' ? '统计记录数' : options.value + ' · ' + ({ sum: '求和', min: '最小值', max: '最大值', avg: '平均值' }[options.aggregate] ?? options.aggregate)}</p>;
  const Report=toolClient(id)?.Report;
  if(Report)return <Report text={output} source={input} options={options}/>;
  if (id === 'rrule') return <Calendar output={output} zone={options.zone} />;
  if (id === 'changelog') return <EditableNotes text={output} />;
  const Preview = toolClient(id)?.Preview;
  if (Preview) return <Preview source={input} />;
  if (id === 'har-waterfall') return <Timeline source={output}/>;
  return null;
}
