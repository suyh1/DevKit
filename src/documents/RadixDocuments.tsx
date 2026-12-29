import { useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Copy } from 'lucide-react';
import { TextArea } from '../TextControl';
import DocumentRail, { useDocumentRail } from './DocumentRail';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import { baseNames, bases, radixRows, digitCount } from './radix-values';
import './radix.css';

export default function RadixDocuments() {
  const { task, onEdit, busy, edit, ready, copy, load, option, width } = useDocuments();
  const { input, output, options } = task;
  const { from, to } = options;
  const [group, toggle] = useState(true);
  const field = useRef<HTMLTextAreaElement>(null);
  const lengths = useRef<HTMLDListElement>(null);
  const [main, ...rest] = useMemo(
    () => (ready ? radixRows(input, output, from, to, group) : []),
    [ready, input, output, from, to, group],
  );
  const count = digitCount(input, from);
  const large = count > 12 || main?.length > 12;
  const canSwap = !main || main.length <= 4096;
  const rail = useDocumentRail('位数', !!main && large && width >= 1150, '展开位数', lengths);
  function swap() {
    if (!canSwap) return;
    edit(
      {
        ...(ready ? { input: main.value, fileName: undefined, encoding: undefined } : {}),
        options: { ...options, from: to, to: from },
      },
      ready,
    );
  }
  function base(side: 'from' | 'to') {
    const title = side === 'from' ? '输入进制' : '输出进制';
    return (
      <label className="rp-line">
        {side === 'from' ? '源' : '目标'}
        <select
          aria-label={title}
          disabled={busy}
          value={options[side]}
          onChange={(e) => option({ [side]: e.target.value }, ready)}
        >
          {bases.map((n) => (
            <option key={n} value={n}>
              {baseNames[n]} · {n}
            </option>
          ))}
        </select>
      </label>
    );
  }
  function representation(row: typeof main, primary = false) {
    return (
      <div
        key={row.base}
        className={primary ? 'base-primary' : large ? 'report-card base-other' : 'base-other'}
        data-radix={row.base}
      >
        <div className="rp-line">
          <h2>{row.name}</h2>
          <span>{row.length} 位</span>
          {primary && large && <strong>精确整数</strong>}
          <button
            type="button"
            className={'rp-end ' + (primary ? 'text-button' : 'icon-button')}
            aria-label={'复制' + row.name}
            title={'复制连续的' + row.name + '数字'}
            onClick={() => void copy(row.value)}
          >
            <Copy size={14} />
            {primary && (group ? '不分组复制' : '复制数值')}
          </button>
        </div>
        <code dir="ltr" tabIndex={row.length > 120 ? 0 : undefined}>
          {row.display}
        </code>
      </div>
    );
  }
  const bad = /第 (\d+) 位字符/.exec(task.error);
  return (
    <DocumentFrame
      inputLabel="输入整数"
      sidePanel={
        rail.expanded && (
          <DocumentRail rail={rail} allowWrap={false}>
            <section>
              <dl className="base-lengths" tabIndex={-1} ref={lengths} aria-label="各进制位数">
                <div>
                  <dt>输入 · {baseNames[from]}</dt>
                  <dd>{count} 位</dd>
                </div>
                {[main, ...rest].map((row) => (
                  <div key={row.base}>
                    <dt>{row === main && '目标 · '}{row.name}</dt>
                    <dd>{row.length} 位</dd>
                  </div>
                ))}
              </dl>
            </section>
          </DocumentRail>
        )
      }
      commands={rail.opener}
      outputLabel={ready ? '查看' + baseNames[to] : '换算进制'}
      settings={
        <>
          <div className="rp-line base-pair">
            {base('from')}
            <button
              className="icon-button"
              type="button"
              disabled={busy || !canSwap}
              aria-label="交换进制"
              title="交换源和目标进制，使用已换算的数值"
              onClick={swap}
            >
              <ArrowLeftRight size={16} />
            </button>
            {base('to')}
          </div>
          <label className="rp-line base-group">
            <input type="checkbox" checked={group} onChange={(e) => toggle(e.target.checked)} />
            四位分组
          </label>
          {!canSwap && <span>结果超过 4096 位，无法作为输入</span>}
        </>
      }
      onShow={(side) => {
        if (side === 'input') {
          field.current?.focus();
          return true;
        }
      }}
      problem={
        bad && (
          <button
            type="button"
            onClick={() => {
              const start = input.length - input.trimStart().length + Number(bad[1]) - 1;
              field.current?.focus();
              field.current?.setSelectionRange(start, start + 1);
            }}
          >
            选中错误字符
          </button>
        )
      }
    >
      <div className="base-grid" data-stacked={large || undefined}>
        <section
          className="report-card base-entry input-card"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) e.preventDefault();
          }}
          onDrop={(e) => {
            const files = e.dataTransfer.files;
            if (!files.length) return;
            e.preventDefault();
            if (!busy) void load(files, false);
          }}
        >
          <header className="rp-line">
            <h2>输入整数</h2>
            <span>
              {baseNames[from]} · {count} 位
            </span>
            {task.fileName && <span title={task.fileName}>{task.fileName}</span>}
            <button
              type="button"
              className="text-button rp-end"
              disabled={busy || !input}
              onClick={() => void copy(input)}
            >
              复制原值
            </button>
          </header>
          <TextArea
            rows={1}
            aria-label="待换算整数"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            placeholder={
              from === '16' ? '例如 FF' : from === '2' ? '例如 11111111' : from === '8' ? '例如 377' : '例如 255'
            }
            disabled={busy}
            value={input}
            ref={field}
            onChange={(e) => onEdit({ input: e.target.value })}
          />
          <footer className="rp-line">
            支持正负整数 · 最多 4096 位
            {!input && (
              <button
                type="button"
                className="text-button rp-end"
                onClick={() => edit({ input: '255', options: { ...options, from: '10', to: '16' } }, true)}
                disabled={busy}
              >
                换算 255
              </button>
            )}
          </footer>
        </section>
        {main && (
          <section className="base-result output-card" tabIndex={-1} aria-label="进制换算">
            <div className="report-card">
              {representation(main, true)}
              {large && <footer>使用 BigInt 保留大整数精度{group && ' · 复制时移除分组空格'}</footer>}
              {!large && rest.map((row) => representation(row))}
            </div>
            {large && (
              <div className="base-others">
                {rest.sort((a, b) => a.length - b.length).map((row) => representation(row))}
              </div>
            )}
          </section>
        )}
      </div>
    </DocumentFrame>
  );
}
