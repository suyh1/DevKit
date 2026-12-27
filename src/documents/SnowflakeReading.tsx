import { CalendarDays, Copy } from 'lucide-react';
import { dissect, type SnowflakeRecord } from './snowflake-rows';
import type { SnowflakeLayout } from '../analysis/snowflake-layout';
import { useDocuments } from './document-context';

export default function SnowflakeReading({ row, layout }: { row: SnowflakeRecord; layout: SnowflakeLayout }) {
  const { copy } = useDocuments();
  const { sign, parts } = dissect(row, layout);
  return (
    <div className="snow-reading">
      <section className="report-card">
        <header className="rp-line">
          <h2>64 位结构 · {parts.length} 个分段</h2>
          <span className="rp-end">
            最高位 {sign}
            {sign === '1' ? ' · 按无符号值解析' : ''}
          </span>
        </header>
        <div className="snow-diagram">
          <div className="snow-band">
            {parts.map((part) => (
              <span
                key={part.key}
                title={part.label + ' · ' + part.bits + ' 位'}
                aria-label={part.label + ' ' + part.bits + ' 位'}
                data-part={part.key}
                style={{ flex: part.bits }}
              >
                {part.bits >= 3 && <b>{part.bits} 位</b>}
              </span>
            ))}
          </div>
          <code aria-label="64 位二进制">
            {sign}
            {parts.map((f) => (
              <span key={f.key} data-part={f.key} title={f.label}>
                {f.digits}
              </span>
            ))}
          </code>
        </div>
      </section>
      <div className="snow-parts">
        {parts.map((part) => (
          <section key={part.key} data-part={part.key} className="report-card">
            <div className="rp-line">
              <h2>
                {part.label}
                {part.key === 'time' && (layout.unitMs === 10n ? ' (10 ms)' : ' (ms)')}
              </h2>
              <span className="rp-end">{part.bits} 位</span>
            </div>
            <strong>{part.value}</strong>
          </section>
        ))}
      </div>
      <section className="report-card snow-time">
        <div className="rp-line">
          <CalendarDays size={19} />
          <div>
            <time dateTime={row.utc.includes('T') ? row.utc : undefined}>
              {row.utc.replace('T', ' ').replace(/Z$/, ' UTC')}
            </time>
            <span>时间戳 {row.timestamp} ms</span>
          </div>
          <button type="button" className="text-button rp-end" onClick={() => void copy(row.timestamp)}>
            <Copy size={14} />
            复制时间戳
          </button>
        </div>
      </section>
    </div>
  );
}
