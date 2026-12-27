import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, KeyRound, UserRound, FileUp, ScanText, PencilLine, EyeOff } from 'lucide-react';
import ActionPopover from '../ActionPopover';
import { usePages } from '../analysis/ReportControls';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { riskReport, type Risk } from './risk-report';
import './risks.css';

function RiskGroup({ pii, risks, locate }: { pii: boolean; risks: Risk[]; locate: (risk: Risk) => void }) {
  const pages = usePages(risks, 30, undefined, pii ? '个人信息' : '凭据');
  if (!risks.length) return null;
  const advice = pii
    ? '仅在必要时保留个人信息，对外发送前请脱敏。'
    : risks.some((row) => row.severity === '高')
      ? '核实后立即轮换相关凭据，并移出明文配置。'
      : '核实疑似凭据，发送或提交前先脱敏。';
  return (
    <section className="report-card risk-group" data-kind={pii ? 'pii' : 'credentials'}>
      <header className="rp-line">
        {pii ? <UserRound size={17} /> : <KeyRound size={17} />}
        <h2>{pii ? '个人信息' : '凭据泄露'}</h2>
        <span>{risks.length} 处</span>
      </header>
      <div className="risk-list">
        {pages.visible.map((item) => (
          <div key={item.index} className="risk-item">
            <div className="risk-title">
              <strong>{item.label}</strong>
              <b data-level={item.severity}>{item.severity}风险</b>
            </div>
            <code dir="ltr">{item.mask}</code>
            <button
              className="text-button"
              type="button"
              data-finding={item.index}
              onClick={() => locate(item)}
              aria-label={'定位第 ' + item.line + ' 行第 ' + item.col + ' 列'}
            >
              第 {item.line} 行 第 {item.col} 列<ArrowRight size={13} />
            </button>
          </div>
        ))}
      </div>
      {pages.pager}
      <footer>
        <p>{advice}</p>
      </footer>
    </section>
  );
}

export default function RiskDocuments() {
  const { task, ready, busy, option, inputFile, maximized, focusDocument } = useDocuments();
  const { input, output, options, details } = task;
  const redact = options.mode === 'redact';
  const pii = options.pii !== 'off';
  const [check, inspect] = useState<Risk>();
  const [writing, edit] = useState(false);
  const result = useRef<HTMLElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const scrolled = useRef<HTMLDivElement>(null);
  const lastInput = useRef<string | undefined>(undefined);
  const risks = useMemo(
    () => (ready && !redact ? riskReport(output, details?.riskTypes) : []),
    [ready, redact, output, details],
  );
  const credentials = risks.filter((row) => !row.pii),
    people = risks.filter((row) => row.pii);
  const source = useMemo(() => input.split(/\r?\n/), [input]);
  const visible = !maximized || maximized === 'input';
  const editor = writing || (!ready && lastInput.current !== input);
  useEffect(() => {
    if (ready) {
      lastInput.current = input;
      edit(false);
      inspect(undefined);
    }
  }, [ready, input]);
  useEffect(() => {
    if (!check) return;
    const card = scrolled.current;
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: 'nearest' });
  }, [check]);
  function back() {
    inspect(undefined);
    edit(false);
    requestAnimationFrame(() => {
      const focus = origin.current?.isConnected ? origin.current : result.current;
      focus?.focus({ preventScroll: true });
      focus?.scrollIntoView({ block: 'nearest' });
    });
  }
  function write() {
    origin.current = document.activeElement as HTMLElement;
    inspect(undefined);
    edit(true);
    focusDocument('input');
  }
  function locate(item: Risk) {
    origin.current = document.activeElement as HTMLElement;
    inspect(item);
  }
  function perform(mode: string) {
    edit(false);
    inspect(undefined);
    option({ mode }, true);
  }
  const other = redact ? '检查敏感字段' : '生成脱敏文本';
  const raw = check ? source[check.line - 1] : undefined;
  return (
    <DocumentFrame
      inputLabel="编辑原文"
      outputLabel={redact ? '脱敏文本' : '风险清单'}
      settings={
        <>
          <button type="button" className="text-button" disabled={busy} onClick={() => inputFile.current?.click()}>
            <FileUp size={14} />
            打开文件
          </button>
          <label className="rp-line">
            <input
              type="checkbox"
              checked={pii}
              disabled={busy}
              onChange={(e) => {
                inspect(undefined);
                option({ pii: e.target.checked ? 'on' : 'off', mode: 'report' }, ready);
              }}
            />
            包含个人信息
          </label>
          <ActionPopover
            className="risk-scope"
            label="扫描范围"
            triggerClassName="text-button"
            trigger="扫描范围"
            keepOpen
          >
            <p>离线检查访问密钥、密码、令牌、Webhook、数据库连接串和私钥块。凭据清单只展示短掩码。</p>
            <p>
              包含个人信息时一并检查中国大陆身份证号、手机号与部分银行卡号。关闭后，这些内容会原样保留在脱敏文本中。
            </p>
          </ActionPopover>
        </>
      }
      extra={
        <button
          className="secondary-button"
          type="button"
          disabled={busy || !input}
          onClick={() => perform(redact ? 'report' : 'redact')}
        >
          {redact ? <ScanText size={14} /> : <EyeOff size={14} />}
          {other}
        </button>
      }
      description={
        !maximized &&
        !pii && <p className="risk-warning">已排除个人信息。生成脱敏文本时，手机号等个人信息将按原文保留。</p>
      }
      onShow={(side) => {
        if (side === 'input') {
          write();
          return true;
        }
        if (side === 'output') {
          // Close the source and let DocumentFrame focus the result. Only
          // the explicit return action or Escape should restore the opener.
          inspect(undefined);
          edit(false);
        }
      }}
    >
      {editor && (
        <DocumentCode
          title="待检查内容"
          label="待检查内容"
          language="text"
          side="input"
          hideTools
          preserveLineEndings
          placeholder="粘贴待检查的配置或文本"
          actions={
            ready && (
              <button type="button" className="text-button" onClick={back}>
                收起原文
              </button>
            )
          }
        />
      )}
      {!editor && visible && input && (
        <div className="rp-line risk-origin">
          <strong>
            {task.fileName || '原文'} · {source.length} 行
          </strong>
          <span>已收起</span>
          <button type="button" className="text-button" onClick={write} disabled={busy}>
            <PencilLine size={14} />
            编辑原文
          </button>
        </div>
      )}
      {ready && redact && (
        <DocumentCode
          side="output"
          language="text"
          title="脱敏文本"
          copyLabel="复制脱敏文本"
          label="脱敏文本内容"
          footer={
            <span>{pii ? '按当前范围替换匹配项，分享前请复核。' : '未替换个人信息，请先复核原样保留的内容。'}</span>
          }
        />
      )}
      {ready && !redact && !maximized && (
        <section className="risk-results output-card" tabIndex={-1} ref={result} aria-label="风险清单">
          <header className="rp-line">
            <h2 aria-live="polite">{risks.length ? '发现 ' + risks.length + ' 处风险' : '当前范围内未发现风险'}</h2>
            {!!credentials.length && <span>凭据 {credentials.length}</span>}
            {!!people.length && <span>个人信息 {people.length}</span>}
          </header>
          {check && raw !== undefined && (
            <div
              className="report-card risk-original"
              tabIndex={-1}
              ref={scrolled}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  back();
                }
              }}
            >
              <header className="rp-line">
                <h2>
                  原文 · 第 {check.line} 行 第 {check.col} 列
                </h2>
                <button className="text-button rp-end" type="button" onClick={back}>
                  返回清单
                </button>
              </header>
              <pre>
                <code>
                  {raw.slice(0, check.col - 1)}
                  <mark>
                    {raw.slice(check.col - 1, check.col - 1 + (raw.codePointAt(check.col - 1)! > 65535 ? 2 : 1))}
                  </mark>
                  {raw.slice(check.col - 1 + (raw.codePointAt(check.col - 1)! > 65535 ? 2 : 1))}
                </code>
              </pre>
            </div>
          )}
          <div className="risk-groups">
            <RiskGroup risks={credentials} pii={false} locate={locate} />
            <RiskGroup risks={people} pii locate={locate} />
          </div>
        </section>
      )}
    </DocumentFrame>
  );
}
