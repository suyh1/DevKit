import { useState } from 'react';
import { previewSample, normalizeContentRule, type MonitorRule } from '../shared/monitor-content.mjs';
import { Field } from './project-components';
import { TextInput } from './TextControl';

type Props = { value?: MonitorRule | null; update: (rule: MonitorRule | null) => void; supported: boolean };

export default function MonitorContentRule({ value, update, supported }: Props) {
  const [sample, setSample] = useState('');
  const [reveal, setReveal] = useState(false);
  if (!supported) return <p className="monitor-form-hint">当前主机未声明支持业务内容检查。更新主机后可设置响应条件。</p>;
  let result: ReturnType<typeof previewSample> = { verdict: '' };
  if (value && sample) {
    try { result = previewSample(normalizeContentRule(value), sample); }
    catch (error) { result = { verdict: (error as Error).message }; }
  }
  return <fieldset className="monitor-content-rule">
    <legend>业务内容检查</legend>
    <Field label="响应条件"><select value={value?.kind ?? 'none'} onChange={event => {
      setSample(''); setReveal(false);
      update(event.target.value === 'keyword' ? { kind: 'keyword', value: '' }
        : event.target.value === 'pointer' ? { kind: 'pointer', path: '/ok', value: 'true' } : null);
    }}>
      <option value="none">仅校验 HTTP 状态码</option>
      <option value="keyword">正文包含关键词</option>
      <option value="pointer">JSON 字段等于指定值</option>
    </select></Field>
    {value && <>
      <div className="monitor-form-row">
        {value.kind === 'pointer' && <Field label="字段路径（JSON Pointer）">
          <TextInput name="contentPath" maxLength={512} placeholder="/data/status" value={value.path}
            onChange={event => { setReveal(false); update({ ...value, path: event.target.value }); }} />
        </Field>}
        <Field label={value.kind === 'keyword' ? '关键词（区分大小写）' : '预期 JSON 标量'}>
          <TextInput required name="contentValue" maxLength={512} autoComplete="off" value={value.value}
            placeholder={value.kind === 'pointer' ? 'true、0 或 "ok"' : '服务正常'}
            onChange={event => update({ ...value, value: event.target.value })} />
        </Field>
      </div>
      <p className="monitor-form-hint">只检查不超过 256 KiB 的 UTF-8 正文。响应不会保存。条件会随监控配置保存，请勿填写密钥。</p>
      <details onToggle={e => { if (!e.currentTarget.open) setReveal(false); }}><summary>用样本试验条件</summary>
        <Field label="示例响应（仅本机试验，不发送）">
          <textarea spellCheck={false} rows={3} maxLength={262144} value={sample} onChange={event => {
            setReveal(false); setSample(event.target.value);
          }} />
        </Field>
        <output aria-live="polite">{result.verdict}</output>
        {result.extracted && <>
          <button type="button" className="text-button" aria-expanded={reveal} onClick={() => setReveal(!reveal)}>
            {reveal ? '隐藏样本字段' : '查看样本字段'}（{result.extracted.type}）
          </button>
          {reveal && <code className="monitor-sample-value">{result.extracted.value}</code>}
        </>}
      </details>
    </>}
  </fieldset>;
}
