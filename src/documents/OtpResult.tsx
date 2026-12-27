import { useRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useDocuments } from './document-context';
import { useDisclosure } from './PrivateFields';
import { concealed, type otpSnapshot } from './otp-snapshot';

type Snapshot = NonNullable<ReturnType<typeof otpSnapshot>>;
function utc(text: string) {
  return <time dateTime={text}>{text.replace('T', ' ').replace(/\.000Z$/, ' UTC')}</time>;
}
export default function OtpResult({ data }: { data: Snapshot }) {
  const root = useRef<HTMLElement>(null);
  const { task, copy } = useDocuments();
  const [visible, toggle] = useDisclosure(root, task.revision);
  const { time, value, deadline, period, remaining, counter, neighbors, verification, source, config } = data;
  return (
    <section ref={root} tabIndex={-1} aria-label="动态口令快照" className="report-card output-card otp-snapshot">
      <h2>{time ? '计算时的快照' : '计数快照'}</h2>
      <div className="otp-pair">
        {period > 0 ? (
          <div
            className="otp-timer"
            style={{
              backgroundImage:
                'conic-gradient(var(--success) ' + (100 * remaining) / period + '%,var(--surface) 0)',
            }}
          >
            <div>
              <b>{remaining} s</b>
              <span>计算时剩余</span>
            </div>
          </div>
        ) : (
          <div>
            <span>计数器</span>
            <b>{counter}</b>
          </div>
        )}
        <div>
          <strong className="otp-code" aria-label={visible ? undefined : '已隐藏 ' + value.length + ' 位口令'}>
            {concealed(value, visible)}
          </strong>
          <span>{value.length} 位口令</span>
        </div>
      </div>
      <div className="rp-line">
        <button type="button" className="text-button" aria-pressed={visible} onClick={toggle}>
          {visible ? <EyeOff size={15} /> : <Eye size={15} />}
          {visible ? '隐藏口令' : '显示本次口令'}
        </button>
        {visible && (
          <button type="button" className="text-button" onClick={() => void copy(value)}>
            复制当前口令
          </button>
        )}
      </div>
      {verification && !verification.startsWith('未输入') && (
        <div role="status" className="otp-verdict" data-failed={verification.startsWith('不匹配')}>
          {verification}
        </div>
      )}
      {time && (
        <dl>
          <dt>计算时间</dt>
          <dd>{utc(time)}</dd>
          {deadline && (
            <>
              <dt>本时段截止</dt>
              <dd>{utc(deadline)}</dd>
            </>
          )}
        </dl>
      )}
      {neighbors.length > 0 && (
        <details>
          <summary>{time ? '查看相邻时段的口令' : '查看相邻计数的口令'}</summary>
          {neighbors.map(([label, code, note]) => (
            <div key={label}>
              <b>{label}</b>
              <code>{concealed(code, visible)}</code>
              {note && <span>{note}</span>}
            </div>
          ))}
        </details>
      )}
      <span>
        {config} · {source}
      </span>
    </section>
  );
}
