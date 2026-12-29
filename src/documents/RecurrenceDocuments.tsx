import { useMemo, useRef } from 'react';
import { Pencil } from 'lucide-react';
import { byAnalysis } from '../analysis/catalog';
import NumberStepper from '../NumberStepper';
import AnalysisTable from '../analysis/AnalysisTable';
import DocumentCode from './DocumentCode';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import { scheduleDates } from './recurrence-model';
import ScheduleCalendar from './ScheduleCalendar';
import ZoneField from './ZoneField';
import './schedule.css';

const rules = [
  { label: '每日', text: 'DTSTART:20260101T090000Z\nRRULE:FREQ=DAILY;COUNT=2', count: '2' },
  { label: '每周一', text: 'DTSTART:20260105T090000Z\nRRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=6', count: '6' },
  { label: '每月最后一个工作日', text: byAnalysis.get('rrule')!.sample, count: '12' },
];
export default function RecurrenceDocuments() {
  const { task, ready, busy, edit, option, focusDocument, maximized } = useDocuments();
  const { input, options, output } = task;
  const zone = options.zone ?? 'Asia/Shanghai';
  const matches = useMemo(() => (ready ? scheduleDates(output, zone) : []), [ready, output, zone]);
  const start = input.match(/^DTSTART(?:;[^:\r\n]*)?:[^\r\n]+/im)?.[0];
  const rule = rules.find((row) => row.text === input);
  const area = useRef<HTMLDivElement>(null);
  const goBack = () => focusDocument('input');
  function showResult() {
    const result =
      area.current?.querySelector<HTMLElement>('[data-picked]') ??
      area.current?.querySelector<HTMLElement>('.output-card');
    result?.focus({ preventScroll: true });
    result?.scrollIntoView({ block: 'nearest' });
  }
  return (
    <DocumentFrame
      inputLabel="日程规则"
      outputLabel={ready ? '所选日期' : '展开日程'}
      accept=".ics,.txt"
      commands={
        ready && (
          <button className="text-button" onClick={showResult}>
            定位所选日期
          </button>
        )
      }
      settings={
        <>
          <select
            aria-label="日程示例"
            value={rule?.label ?? ''}
            disabled={busy}
            onChange={(e) => {
              const next = rules.find((item) => item.label === e.target.value);
              if (next)
                edit({
                  input: next.text,
                  fileName: undefined,
                  encoding: undefined,
                  options: { ...options, count: next.count },
                });
            }}
          >
            <option value="" disabled>
              {input ? '自定义规则' : '选择日程示例'}
            </option>
            {rules.map((item) => (
              <option key={item.label} value={item.label}>
                {item.label}
              </option>
            ))}
          </select>
          <ZoneField label="显示时区" zone={zone} disabled={busy} change={(zone) => option({ zone })} />
          <NumberStepper
            className="rd-limit rp-line"
            label="最多次数"
            min={1}
            max={500}
            value={options.count}
            disabled={busy}
            onChange={(count) => option({ count })}
          />
          <span className="rd-count">1–500 次</span>
        </>
      }
      onShow={(side) => {
        if (side === 'output') {
          showResult();
          return true;
        }
      }}
      help={
        <p>
          日期按显示时区分组，规则里的 COUNT 和最多次数共同限制条数。可输入其他有效的 IANA 时区。用 Page Up / Page
          Down 切换有日程的月份。
        </p>
      }
    >
      <DocumentCode
        side="input"
        extraClass="rd-rule"
        title="日程规则"
        label="重复日程规则"
        language="text"
        placeholder={'DTSTART:20260101T090000Z\nRRULE:FREQ=DAILY;COUNT=2'}
        actions={
          <button type="button" className="text-button" onClick={goBack}>
            <Pencil size={14} />
            编辑 RRULE
          </button>
        }
        footer={
          <>
            {start && <span style={{ overflowWrap: 'anywhere' }}>规则起点 · {start}</span>}
            {ready && <span>显示时区 · {zone}</span>}
            <span>{ready ? '已展开 ' + matches.length + ' 次' : (input ? input.split('\n').length : 0) + ' 行'}</span>
            {ready && matches.length === Number(options.count) && <span>已到预览上限，规则可能仍有后续日程。</span>}
          </>
        }
      />
      {ready && !maximized && (
        <div ref={area} className="rd-stack">
          <ScheduleCalendar key={output} dates={matches} goBack={goBack} />
          <details className="rd-all">
            <summary>日程明细与排序 · {matches.length} 条</summary>
            <AnalysisTable tool="rrule" text={output} />
          </details>
        </div>
      )}
    </DocumentFrame>
  );
}
