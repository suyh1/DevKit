import { useMemo, useRef } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { TextInput } from '../TextControl';
import SegmentedControl from '../SegmentedControl';
import { useDocuments } from './document-context';
import { DocumentFrame } from './DocumentFrame';
import DocumentRail, { useDocumentRail } from './DocumentRail';
import { useDisclosure } from './PrivateFields';
import { otpSnapshot } from './otp-snapshot';
import OtpResult from './OtpResult';
import './otp.css';

export default function OtpDocuments() {
  const { task, busy, ready, run, status, onEdit, onRun, option, load, copy, onNotice, width, focusDocument } =
    useDocuments();
  const { input, output, options: o } = task;
  const root = useRef<HTMLElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const [shown, toggle] = useDisclosure(root, task.revision);
  const data = useMemo(() => (ready ? otpSnapshot(output) : undefined), [ready, output]);
  const rail = useDocumentRail('口令参数', !!data && width >= 1150);
  const linked = useMemo(() => {
    if (!/^otpauth:\/\//i.test(input.trimStart())) return;
    try {
      const link = new URL(input.trim());
      if (!['totp', 'hotp'].includes(link.hostname.toLowerCase())) return;
      const pick = (key: string) => link.searchParams.get(key) || undefined;
      return {
        mode: link.hostname.toLowerCase(),
        algorithm: pick('algorithm')?.toUpperCase().replace(/^SHA-/, 'SHA'),
        digits: pick('digits'),
        counter: pick('counter'),
        period: pick('period'),
      };
    } catch {
      return;
    }
  }, [input]);
  const mode = linked?.mode || o.mode;
  const timed = mode !== 'hotp';
  const algorithm = linked?.algorithm || o.algorithm;
  const digits = linked?.digits || o.digits;
  const period = linked?.period || o.period;
  const counter = linked?.counter || o.counter;
  function field(key: string, label: string, placeholder = '', fixed?: string) {
    const masked = key === 'verify';
    return (
      <label>
        {label}
        <TextInput
          aria-label={label}
          autoComplete="off"
          spellCheck={false}
          inputMode={['issuer', 'account'].includes(key) ? 'text' : 'numeric'}
          type={masked ? 'password' : 'text'}
          value={fixed ?? o[key] ?? ''}
          disabled={busy || fixed !== undefined}
          onChange={(e) => option({ [key]: e.target.value })}
          placeholder={placeholder}
        />
      </label>
    );
  }
  async function binding() {
    try {
      const { otpBinding } = await import('../analysis/geo-security-extra');
      if (secret.current?.type === 'text' && secret.current.value === input) await copy(otpBinding(input, o));
    } catch {
      onNotice('无法生成绑定链接，请检查密钥与参数。', 'error');
    }
  }
  const inputFocus = () => secret.current?.focus();
  return (
    <DocumentFrame
      inlineRun
      recipes={shown}
      inputLabel="口令参数"
      outputLabel="计算快照"
      onShow={(side) => {
        if (side === 'input') {
          inputFocus();
          return true;
        }
      }}
      sidePanel={
        rail.expanded ? (
          <DocumentRail rail={rail} allowWrap={false} recipes={shown}>
            <section className="otp-parameters">
              <h3>算法</h3>
              <b>
                HMAC-{algorithm} · {digits} 位
              </b>
              <span>{timed ? '周期 ' + period + ' 秒' : '计数器 ' + counter}</span>
            </section>
            <section>
              <h3>{timed ? '计算时刻' : '当前计数'}</h3>
              <button type="button" className="text-button" onClick={() => focusDocument('output')}>
                {timed ? '查看计算快照' : '查看计数快照'}
              </button>
              <button type="button" className="text-button" onClick={inputFocus}>
                返回口令参数
              </button>
            </section>
          </DocumentRail>
        ) : undefined
      }
      commands={rail.opener}
      settings={
        <>
          <SegmentedControl
            label="口令模式"
            disabled={busy || !!linked}
            value={mode}
            options={[
              { value: 'totp', label: 'TOTP' },
              { value: 'hotp', label: 'HOTP' },
            ]}
            onChange={(mode) => option({ mode })}
          />
          {linked && <span className="otp-note">链接参数优先</span>}
          <details className="otp-extra">
            <summary>账号信息</summary>
            <div className="rp-line">
              {field('issuer', '签发方')}
              {field('account', '账号标识')}
            </div>
          </details>
          {timed && (
            <details className="otp-extra">
              <summary>{o.timestamp ? '指定时刻' : '计算时刻'}</summary>
              {field('timestamp', 'Unix 秒', '留空使用当前时间')}
            </details>
          )}
        </>
      }
      footer={
        <>
          <button type="button" onClick={inputFocus}>
            口令参数
          </button>
          {data && (
            <button type="button" onClick={() => focusDocument('output')}>
              计算快照
            </button>
          )}
        </>
      }
    >
      <div className="otp-work" data-ready={!!data}>
        <section
          ref={root}
          className="report-card input-card otp-setup"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) e.preventDefault();
          }}
          onDrop={(e) => {
            const files = e.dataTransfer.files;
            if (files.length) {
              e.preventDefault();
              void load(files, false);
            }
          }}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              e.target instanceof HTMLInputElement &&
              !e.nativeEvent.isComposing &&
              !e.ctrlKey &&
              !e.metaKey &&
              !e.altKey &&
              !e.shiftKey &&
              !busy
            ) {
              e.preventDefault();
              onRun();
            }
          }}
        >
          <div className="otp-key">
            <div className="rp-line">
              <KeyRound size={18} />
              <h2>密钥或 otpauth URI</h2>
              <button type="button" className="text-button rp-end" aria-pressed={shown} onClick={toggle}>
                {shown ? <EyeOff size={14} /> : <Eye size={14} />}
                {shown ? '隐藏密钥' : '显示密钥'}
              </button>
            </div>
            <TextInput
              ref={secret}
              aria-label="密钥或 otpauth URI"
              autoComplete="off"
              spellCheck={false}
              placeholder="Base32 或 otpauth://"
              value={input}
              type={shown ? 'text' : 'password'}
              readOnly={busy}
              onChange={(e) => onEdit({ input: e.target.value })}
            />
            {task.fileName && <span>{task.fileName}</span>}
            {shown && (
              <button
                className="text-button otp-binding"
                type="button"
                disabled={busy || !input.trim()}
                onClick={() => void binding()}
              >
                单独复制绑定链接（含密钥）
              </button>
            )}
          </div>
          <div className="otp-common">
            <label>
              算法
              <select
                aria-label="口令算法"
                value={algorithm}
                disabled={busy || !!linked?.algorithm}
                onChange={(e) => option({ algorithm: e.target.value })}
              >
                {['SHA1', 'SHA256', 'SHA512'].map((a) => (
                  <option key={a} value={a}>
                    HMAC-{a}
                  </option>
                ))}
              </select>
            </label>
            <label>
              长度
              <select
                aria-label="口令位数"
                value={digits}
                disabled={busy || !!linked?.digits}
                onChange={(e) => option({ digits: e.target.value })}
              >
                {['6', '7', '8'].map((d) => (
                  <option key={d} value={d}>
                    {d} 位
                  </option>
                ))}
              </select>
            </label>
            {timed
              ? field('period', '周期（秒）', '30', linked?.period)
              : field('counter', '计数器', '0', linked?.counter)}
          </div>
          <div className="otp-verify">{field('verify', '待核对口令', '可选 · 输入 ' + digits + ' 位数字')}</div>
          <div className="rp-line otp-actions">
            {task.status !== 'idle' && status}
            {run}
          </div>
        </section>
        {data && <OtpResult key={task.revision} data={data} />}
      </div>
    </DocumentFrame>
  );
}
