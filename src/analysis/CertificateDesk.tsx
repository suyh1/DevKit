import { useSingleFile } from '../ToolFileAssignment';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileBadge2, Globe, Download, CalendarDays, Fingerprint, Play } from 'lucide-react';
import { saveBlob } from '../files';
import { copyText } from '../motion-primitives';
import LocalFilePicker from '../LocalFilePicker';
import SegmentedControl from '../SegmentedControl';
import { TextInput } from '../TextControl';
import { useContentWidth } from '../surface-layout';
import { certificateFields, certificateFilename, certificateDate } from './certificate-view';
import { type InspectorProps } from './inspection';
import './reports.css';
import './inspector.css';
import './certificate.css';

type CertificateProps = Omit<InspectorProps, 'id' | 'paste' | 'text' | 'onText'> & {
  accept: string;
  selectCertificate: (index: string) => void;
};

function useBundle(file: File | undefined) {
  const [state, set] = useState<{ file: File; count: number; pem: boolean }>();
  useEffect(() => {
    if (!file || file.size > 128 * 1024 * 1024) {
      set(undefined);
      return;
    }
    const probe = new Worker(new URL('./file.worker.ts', import.meta.url), { type: 'module' });
    probe.onmessage = (e) => {
      if (e.data.count) set({ file, count: e.data.count, pem: e.data.pem });
      probe.terminate();
    };
    probe.onerror = () => probe.terminate();
    probe.postMessage({ id: 'cert-inspect', file, probe: 'certificate-count' });
    return () => probe.terminate();
  }, [file]);
  return state?.file === file ? state : undefined;
}

function Validity({
  data,
  utc,
  set,
}: {
  data: ReturnType<typeof certificateFields>;
  utc: boolean;
  set: (utc: boolean) => void;
}) {
  const { start, end, status, progress, valid, days } = data;
  function bound(label: string, t: number) {
    return (
      <div>
        <span>{label}</span>
        <time dateTime={new Date(t).toISOString()}>{certificateDate(t, utc)}</time>
      </div>
    );
  }
  return (
    <section className="report-card cert-valid" data-valid={valid}>
      <div className="rp-line">
        <CalendarDays size={17} />
        <h2>证书有效期</h2>
        <span className="cert-badge">{status}</span>
        <SegmentedControl
          className="rp-end"
          label="有效期时区"
          options={[
            { value: 'utc', label: 'UTC' },
            { value: 'local', label: '本地时间' },
          ]}
          value={utc ? 'utc' : 'local'}
          onChange={(v) => set(v === 'utc')}
        />
      </div>
      <div className="rp-line cert-days">
        <strong>
          {valid
            ? days.startsWith('不足')
              ? days
              : '剩余 ' + days.replace(/^\d+/, (n) => Number(n).toLocaleString())
            : status}
        </strong>
        <span>{utc ? 'UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
      </div>
      <meter aria-label="证书有效期已过比例" min={0} max={100} value={progress} />
      <div className="cert-bounds">
        {bound('生效', start)}
        {bound('到期', end)}
      </div>
    </section>
  );
}

function Identity({
  data,
  copy,
}: {
  data: ReturnType<typeof certificateFields>;
  copy: (value: string, label: string) => void;
}) {
  const { values, sha } = data;
  const names = values.SAN?.split('\n') ?? [];
  return (
    <>
      <section className="report-card cert-identity">
        <div className="rp-line">
          <FileBadge2 size={17} />
          <h2>证书身份</h2>
        </div>
        <dl>
          {['主题', '颁发者', '序列号'].map((key) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{values[key] || '未提供'}</dd>
            </div>
          ))}
          <div>
            <dt>使用者备用名称 (SAN)</dt>
            <dd>
              {!values.SAN ? (
                '证书未列出'
              ) : names.length > 3 ? (
                <details>
                  <summary>{names.length} 个名称</summary>
                  {names.map((name, i) => (
                    <span key={i}>{name}</span>
                  ))}
                </details>
              ) : (
                values.SAN
              )}
            </dd>
          </div>
        </dl>
      </section>
      <section className="report-card cert-print">
        <div className="rp-line">
          <Fingerprint size={17} />
          <h2>SHA-256 指纹</h2>
          <button type="button" className="text-button rp-end" onClick={() => copy(sha, '指纹')}>
            <Copy size={14} />
            复制指纹
          </button>
        </div>
        <code dir="ltr">
          {sha.match(/(?:[a-fA-F0-9]{2}:?){1,4}/g)?.map((part, i) => (
            <span key={i}>{part}</span>
          ))}
        </code>
        <p>仅检查本地证书的日期和 SAN，未验证信任链。</p>
      </section>
    </>
  );
}

export default function CertificateDesk({
  headingActions,
  file,
  report,
  pick,
  accept,
  options,
  option,
  selectCertificate,
  busy,
  run,
  cancel,
  error,
}: CertificateProps) {
  const root = useRef<HTMLDivElement>(null);
  const compact = useContentWidth(root) < 900;
  const [utc, set] = useState(true);
  const [message, tell] = useState('');
  const [saving, save] = useState(false);
  const bundle = useBundle(file);
  const data = useMemo(() => (report?.certificate ? certificateFields(report) : undefined), [report]);
  const count = data?.count ?? bundle?.count;
  const index = options.certificateIndex || '1',
    host = options.host ?? '';
  const stale = data && host.trim() !== data.host;
  const checked = !!data && !stale && !!data.host;
  const frozen = busy || saving;
  const filename = file && data ? certificateFilename(file.name, data.index) : '';
  const format = data || bundle ? ((data ?? bundle)?.pem ? 'PEM' : 'DER') : '';
  useEffect(() => tell(''), [report, file, host, error, busy]);
  function check() {
    if (file && !frozen) run();
  }
  async function copy(value: string, label: string) {
    try {
      await copyText(value);
      tell('已复制' + label);
    } catch {
      tell('剪贴板不可用');
    }
  }
  async function download() {
    if (!report || !filename || stale || frozen) return;
    save(true);
    try {
      const message = await saveBlob(new Blob([report.rows], { type: 'text/csv;charset=utf-8' }), filename);
      tell(message === '已取消保存' ? message : [data?.values['主题'], message].filter(Boolean).join(' · '));
    } catch (e) {
      tell((e as Error).message);
    } finally {
      save(false);
    }
  }
  function focus(selector: string) {
    const node = root.current?.querySelector<HTMLElement>(selector);
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: 'nearest' });
  }
  const selector =
    count && count > 1 ? (
      <label className="rp-line cert-index">
        PEM 序号
        {count <= 100 ? (
          <select
            aria-label="证书序号"
            value={index}
            aria-disabled={frozen}
            onChange={(e) => {
              if (!frozen) selectCertificate(e.target.value);
            }}
          >
            {Array.from({ length: count }, (_, i) => (
              <option key={i} value={String(i + 1)}>
                第 {i + 1} / {count} 份
              </option>
            ))}
          </select>
        ) : (
          <>
            <TextInput
              type="number"
              min={1}
              max={count}
              aria-label="证书序号"
              value={options.certificateIndex ?? '1'}
              disabled={frozen}
              onChange={(e) => option('certificateIndex', e.target.value)}
            />{' '}
            / {count}
          </>
        )}
      </label>
    ) : null;
  const pickFile = useSingleFile(pick);
  const picker = (
    <LocalFilePicker
      accept={accept}
      label={file ? '更换证书文件' : '检查证书文件'}
      disabled={frozen}
      showSelection={false}
      hint={!file ? '拖入或选择 PEM、DER、CRT、CER 文件 · 最多 128 MiB' : undefined}
      onFiles={pickFile}
    />
  );
  function domain() {
    return (
      <section
        className="report-card cert-domain"
        data-state={checked ? (data.match ? 'match' : 'mismatch') : 'empty'}
      >
        <div className="rp-line">
          <Globe size={17} />
          <h2>域名核对</h2>
          <strong role="status" className="rp-end cert-badge">
            {checked ? (data.match ? '匹配' : '不匹配') : stale && host.trim() ? '待核对' : '未核对'}
          </strong>
        </div>
        <label>
          域名或 IP 地址 <span>可选</span>
          <TextInput
            value={host}
            disabled={frozen}
            aria-label="核对域名"
            spellCheck={false}
            autoComplete="off"
            placeholder="www.example.com"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                check();
              }
            }}
            onChange={(e) => option('host', e.target.value)}
          />
        </label>
        {stale ? (
          <button className="text-button" disabled={frozen} onClick={check}>
            重新检查并更新报告
          </button>
        ) : (
          <p>
            {checked
              ? data.match
                ? '已命中证书列出的 SAN。'
                : '证书列出的 SAN 不覆盖该地址。'
              : '留空时只检查证书本身。'}
          </p>
        )}
      </section>
    );
  }
  return (
    <div
      ref={root}
      data-file-tool="cert-inspect"
      data-local-run
      className="report-desk inspector-desk certificate-desk"
      data-compact={compact || undefined}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          check();
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        const next = e.dataTransfer.files;
        if (next.length) {
          e.preventDefault();
          if (!frozen) void pickFile(next);
        }
      }}
    >
      <div className="rp-scroll">
        <div className="rp-line rp-commands">
          <div className="rp-line rp-end">
            {message && (
              <span className="rp-scope" role="status">
                {message}
              </span>
            )}
            {headingActions}
          </div>
        </div>
        {!file && picker}
        <div className="rp-line inspect-controls cert-controls">
          {file && (
            <div className="rp-line inspection-source">
              <details key={file.name} className="cert-fullname">
                <summary aria-label="显示完整证书文件名">
                  <strong title={file.name}>
                    <span>{file.name.slice(0, -14)}</span>
                    <span>{file.name.slice(-14)}</span>
                  </strong>
                </summary>
                <p>{file.name}</p>
              </details>
              {format && (
                <span>
                  {format} · {count} 份
                </span>
              )}
              <span>{file.size.toLocaleString()} 字节</span>
              {data && (
                <span title={data.values['主题']} className="cert-subject">
                  {data.values['主题']}
                </span>
              )}
              <button
                type="button"
                className="text-button"
                disabled={frozen}
                onClick={() => {
                  pick();
                  requestAnimationFrame(() => focus('input[type=file]'));
                }}
              >
                移除
              </button>
            </div>
          )}
          {selector}
          <div className="rp-line rp-end file-run-actions">
            {file && picker}
            {busy ? (
              <button type="button" className="secondary-button" onClick={cancel}>
                取消检查
              </button>
            ) : (
              <button type="button" className="run-button" disabled={!file || frozen} onClick={check}>
                <Play size={14} />
                检查证书
              </button>
            )}
          </div>
        </div>
        {error && (
          <div role="alert" className="file-error" tabIndex={-1}>
            {error}
          </div>
        )}
        <div className={'cert-cards' + (data ? ' inspect-result' : '')} tabIndex={-1}>
          {data && <Validity data={data} utc={utc} set={set} />}
          {domain()}
          {data && <Identity data={data} copy={copy} />}
        </div>
        {data && (
          <div className="rp-line cert-download">
            <strong title={filename}>{filename}</strong>
            <span>
              第 {data.index} / {data.count} 份 · 仅当前证书 · CSV
            </span>
            <button
              type="button"
              disabled={frozen || !!stale}
              className="text-button rp-end"
              onClick={() => void copy(report!.rows, '报告')}
            >
              复制报告
            </button>
            <button
              type="button"
              disabled={frozen || !!stale}
              className="secondary-button"
              onClick={() => void download()}
            >
              <Download size={14} />
              下载证书检查结果
            </button>
          </div>
        )}
      </div>
      {compact && (
        <nav className="rp-shortcuts" aria-label="证书工作区">
          <button type="button" onClick={() => focus('.cert-domain input')}>
            核对域名
          </button>
          <button
            type="button"
            disabled={!data && !error}
            onClick={() => focus(error ? '.file-error' : '.inspect-result')}
          >
            检查结果
          </button>
        </nav>
      )}
    </div>
  );
}
