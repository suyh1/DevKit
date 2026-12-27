import { JsonValuePreview } from '../JsonViewer';
import { useMemo, useState } from 'react';
import { Calendar, GridPreview } from './Charts';
import { jsonMap, parseMappingInput, selectFieldText } from './tabular';
import { toolClient } from '../tool-clients';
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
  if (id === 'pivot') return <p className="preview-note">按 {options.keys} 分组 · {options.aggregate === 'count' ? '统计记录数' : options.value + ' · ' + ({ sum: '求和', min: '最小值', max: '最大值', avg: '平均值' }[options.aggregate] ?? options.aggregate)}</p>;
  const Report=toolClient(id)?.Report;
  if(Report)return <Report text={output} source={input} options={options}/>;
  if (id === 'rrule') return <Calendar output={output} zone={options.zone} />;
  const Preview = toolClient(id)?.Preview;
  if (Preview) return <Preview source={input} />;
  return null;
}
