import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, FileUp, Timer } from 'lucide-react';
import { TextInput } from '../TextControl';
import ActionPopover from '../ActionPopover';
import { DocumentFrame } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { lineIndex } from './source-range';
import TraceChart from './TraceChart';
import AnalysisTable from '../analysis/AnalysisTable';

export default function TraceDocuments() {
  const { task, ready, busy, focusDocument, copy, option, inputFile, onRun, maximized } = useDocuments();
  const { input, output, options, details } = task;
  const trace = ready ? details?.trace : undefined;
  const [line, point] = useState<number>();
  const [writing, write] = useState(false);
  const [skew, type] = useState(options.skewMs ?? '5');
  const adjust = useRef(false);
  const holder = useRef<HTMLDivElement>(null);
  const source = useMemo(() => input.split(/\r?\n/), [input]);
  const positions = useMemo(() => lineIndex(input.replace(/\r\n?/g, '\n')), [input]);
  const valid = Number.isFinite(Number(skew)) && Number(skew) >= 0;
  useEffect(() => type(options.skewMs ?? '5'), [options.skewMs]);
  useEffect(() => {
    if (!ready) return;
    write(false);
    if (adjust.current) {
      adjust.current = false;
      requestAnimationFrame(() =>
        holder.current
          ?.closest('.document-desk')
          ?.querySelector<HTMLButtonElement>('.tr-settings>button')
          ?.focus({ preventScroll: true }),
      );
    }
  }, [ready]);
  function back() {
    write(false);
    requestAnimationFrame(() => {
      const selected = holder.current?.querySelector<HTMLButtonElement>('.tr-row[aria-pressed=true]');
      selected?.focus({ preventScroll: true });
      holder.current?.scrollIntoView({ block: 'nearest' });
    });
  }
  function edit(n?: number) {
    point(n);
    write(true);
    focusDocument('input', n ? positions.starts[n - 1] : undefined);
  }
  return (
    <DocumentFrame
      inputLabel="原始日志"
      outputLabel="时间轴"
      onShow={(side) => {
        if (side === 'output' && trace) {
          back();
          return true;
        }
        if (side === 'input') {
          write(true);
          point(undefined);
        }
      }}
      settings={
        <>
          <label className="tr-id rp-line">
            TraceId
            <TextInput
              aria-label="TraceId"
              value={options.traceId ?? ''}
              disabled={busy}
              placeholder="留空自动选择"
              onChange={(e) => option({ traceId: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  onRun();
                }
              }}
            />
          </label>
          {trace && (
            <span className="tr-picked" title={trace.chosenId}>
              {options.traceId?.trim() ? '指定' : '自动选择节点最多的链路'} {trace.chosenId} · {trace.nodes.length} 个节点
            </span>
          )}
          <ActionPopover
            className="tr-settings"
            triggerClassName="text-button"
            label="时间设置"
            trigger={
              <>
                <Timer size={14} />
                时间设置
              </>
            }
            keepOpen
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!valid || busy) return;
                e.currentTarget.closest<HTMLElement>('[popover]')?.hidePopover();
                adjust.current = ready;
                option({ skewMs: skew.trim() || '5' }, ready);
              }}
            >
              <label>
                时钟倒挂阈值（ms）
                <TextInput
                  aria-label="时钟倒挂阈值"
                  inputMode="decimal"
                  placeholder="5"
                  value={skew}
                  onChange={(e) => type(e.target.value)}
                  aria-invalid={!valid}
                />
              </label>
              <p>{valid ? '下游开始时间早于上游且偏差大于阈值时标记，默认 5 ms。' : '请输入非负数。'}</p>
              <button type="submit" className="secondary-button" disabled={!valid || busy}>
                应用阈值
              </button>
            </form>
          </ActionPopover>
        </>
      }
      extra={
        <button className="text-button" type="button" disabled={busy} onClick={() => inputFile.current?.click()}>
          <FileUp size={14} />
          打开文件
        </button>
      }
      help={
        <p>
          TraceId
          留空时选择节点最多的链路。同名服务的同一操作多次出现，会标注重复调用和重试次数。以最早记录为时间零点，不校正原始时间戳。可用上下方向键逐个定位。
        </p>
      }
      problem={
        task.error &&
        options.traceId && (
          <button type="button" onClick={() => option({ traceId: '' }, true)}>
            自动选择链路
          </button>
        )
      }
    >
      <div ref={holder} className="tr-holder" hidden={!!maximized || writing || !ready}>
        {trace ? (
          <TraceChart trace={trace} source={source} edit={edit} copy={copy} />
        ) : ready ? (
          <AnalysisTable text={output} tool="trace-stitch" />
        ) : null}
      </div>
      <DocumentCode
        side="input"
        label="多源服务日志"
        title="多源服务日志"
        language="text"
        hidden={!!trace && !writing}
        highlight={writing ? line : undefined}
        hideTools
        preserveLineEndings
        placeholder="粘贴包含时间戳、TraceId 和耗时的日志。用 --- 服务名称 --- 分隔来源。"
        actions={
          trace && (
            <button type="button" className="text-button" onClick={back}>
              <ArrowUp size={14} />
              返回时间轴
            </button>
          )
        }
      />
    </DocumentFrame>
  );
}
