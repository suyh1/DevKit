import { AlertCircle, CheckCircle2, Copy } from 'lucide-react';
import { TextInput } from '../TextControl';
import { digestFormatError, digestMatches } from '../tool-experience';
import { useDocuments } from './document-context';

export default function DigestResult({ expected, change }: { expected: string; change: (value: string) => void }) {
  const { task, copy } = useDocuments();
  const { output: text, options: o } = task;
  const sign = task.toolId === 'hmac';
  const format = sign ? o.format : 'hex';
  const error = digestFormatError(text, expected, format);
  const equal = digestMatches(text, expected, format);
  const groups = text.match(/.{1,8}/g) ?? [];
  return (
    <div className="digest-result output-card digest-report" tabIndex={-1}>
      <section className="report-card">
        <header className="rp-line">
          <h2>
            {sign ? 'HMAC-' : ''}
            {o.algorithm}
          </h2>
          <span>
            {format === 'hex' ? 'HEX' : 'Base64'} · {text.length} 字符
          </span>
          <button type="button" className="text-button rp-end" onClick={() => void copy(text)}>
            <Copy size={15} />
            {sign ? '复制签名' : '复制原始值'}
          </button>
        </header>
        <code className="digest-value" aria-label={sign ? '完整签名' : '完整摘要'}>
          {groups.map((part, i) => (
            <span key={i}>{part}</span>
          ))}
        </code>
        <small>每 8 个字符一组，复制时保留连续原值。</small>
      </section>
      <section className="report-card digest-check" data-match={equal ?? undefined}>
        <div className="rp-line">
          {equal === true ? <CheckCircle2 size={17} /> : equal === false ? <AlertCircle size={17} /> : null}
          <h2>核对已有{sign ? '签名' : '摘要'}</h2>
          {equal !== null && (
            <span role="status" className="rp-end">
              {equal ? '完全一致' : error || '值不一致'}
            </span>
          )}
        </div>
        <TextInput
          aria-label="待核对摘要或签名"
          value={expected}
          onChange={(e) => change(e.target.value)}
          placeholder={'粘贴 ' + text.length + ' 字符的' + (sign ? '签名' : '摘要')}
          aria-invalid={!!error}
          autoComplete="off"
          spellCheck={false}
        />
      </section>
    </div>
  );
}
