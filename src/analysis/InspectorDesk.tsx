import { useSingleFile } from '../ToolFileAssignment';
import { useState, useEffect, useRef } from 'react';
import { Play } from 'lucide-react';
import LocalFilePicker from '../LocalFilePicker';
import { saveBlob } from '../files';
import { copyText } from '../motion-primitives';
import SegmentedControl from '../SegmentedControl';
import { useContentWidth } from '../surface-layout';
import { byAnalysis } from './catalog';
import { type InspectorProps, type InspectorState, outputFilename, encodings, formats } from './inspection';
import StructureReport from './StructureReport';
import SignatureReport from './SignatureReport';
import EncodingComparison from './EncodingComparison';
import './reports.css';
import './inspector.css';

export default function InspectorDesk(props: InspectorProps) {
  const { id, headingActions, file, pick, options: o, option, busy, paste, text, cancel, error, run, report } = props;
  const [notice, notify] = useState({ text: '', error: false });
  const host = useRef<HTMLDivElement>(null);
  const width = useContentWidth(host);
  const compact = width < 900;
  const binary = id === 'binary-struct';
  const encoding = id === 'encoding-repair';
  const filename = outputFilename(props);
  const action = byAnalysis.get(id)?.action;
  const canRun = !!(paste ? text.trim() : file);
  const [saving, setSaving] = useState(false);
  useEffect(() => notify({ text: '', error: false }), [report, error, file, busy]);
  async function save() {
    if (!report || busy || saving) return;
    setSaving(true);
    try {
      const message = await saveBlob(report.blob ?? new Blob([report.rows], { type: 'text/csv;charset=utf-8' }), filename);
      notify({ text: message, error: false });
    } catch (e) {
      notify({ text: (e as Error).message, error: true });
    } finally {
      setSaving(false);
    }
  }
  async function copy(value: string, label: string) {
    try {
      await copyText(value);
      notify({ text: '已复制' + label, error: false });
    } catch {
      notify({ text: '复制失败，请手动选择内容。', error: true });
    }
  }
  const controls: InspectorState = { ...props, copy, save, filename, compact };
  function focus(target: string) {
    const node = host.current?.querySelector<HTMLElement>(target);
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'nearest' });
  }
  const pickFile = useSingleFile(pick);
  const frozen = busy || saving;
  const picker = !paste && (
    <LocalFilePicker
      label={file ? '更换文件' : '选择源文件'}
      disabled={frozen}
      hint={!file ? '拖入或选择本地文件，最多 128 MiB' : undefined}
      showSelection={false}
      onFiles={pickFile}
    />
  );
  const ext = file?.name.match(/\.[^./]{1,18}$/)?.[0] ?? '';
  return (
    <div
      className="report-desk inspector-desk"
      ref={host}
      data-file-tool={id}
      data-compact={compact || undefined}
      data-local-run
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          if (!frozen && canRun && !e.repeat) run();
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        const dropped = e.dataTransfer.files;
        if (!dropped.length) return;
        e.preventDefault();
        if (!frozen) void pickFile(dropped);
      }}
    >
      <div className="rp-scroll">
        <div className="rp-line rp-commands">
          {(binary || encoding) && (
            <SegmentedControl
              label="输入来源"
              disabled={frozen}
              options={[
                { value: 'file', label: '文件' },
                { value: 'paste', label: binary ? 'HEX' : '文本' },
              ]}
              value={paste ? 'paste' : 'file'}
              onChange={(v) => {
                if (paste !== (v === 'paste')) option('sourceInput', v);
              }}
            />
          )}
          {!paste && file && (
            <div className="rp-line inspection-source">
              <strong title={file.name}>
                <span>{ext ? file.name.slice(0, -ext.length) : file.name}</span>
                <span className="source-extension">{ext}</span>
              </strong>
              <span>{file.size.toLocaleString()} 字节</span>
              {picker}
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
          {paste && (
            <span className="rp-scope">
              {binary ? '十六进制字节' : '粘贴文本 · UTF-8'} · {text.length.toLocaleString()} 字符
            </span>
          )}
          <div className="rp-end rp-line">
            {encoding && report && (
              <button type="button" className="text-button" onClick={() => copy(report.rows, '分析报告')}>
                复制报告
              </button>
            )}
            {headingActions}
          </div>
        </div>
        <div className="rp-line rp-settings inspect-controls" tabIndex={-1}>
          {encoding && (
            <>
              <label>
                源编码
                <select
                  aria-label="源编码"
                  disabled={frozen}
                  value={o.encoding || 'auto'}
                  onChange={(e) => option('encoding', e.target.value)}
                >
                  <option value="auto">自动识别</option>
                  {encodings.map((v) => (
                    <option key={v} value={v}>
                      {v.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                文本修复
                <select
                  aria-label="文本修复"
                  disabled={frozen}
                  value={o.repair || ''}
                  onChange={(e) => option('repair', e.target.value)}
                >
                  <option value="">直接读取</option>
                  <option value="gbk">GBK 误读 → UTF-8</option>
                  <option value="latin1">Latin-1 误读 → UTF-8</option>
                </select>
              </label>
            </>
          )}
          {binary && (
            <label>
              结构模板
              <select
                aria-label="结构模板"
                disabled={frozen}
                value={o.template || 'auto'}
                onChange={(e) => option('template', e.target.value)}
              >
                {formats.map(([v, name]) => (
                  <option key={v} value={v}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!encoding && !binary && <span className="rp-scope">保留原始文件，只读取签名与字节</span>}
          <div className="rp-end rp-line file-run-actions">
            {busy ? (
              <button type="button" className="secondary-button" onClick={cancel}>
                取消处理
              </button>
            ) : (
              <button type="button" disabled={!canRun || frozen} className="run-button" onClick={run}>
                <Play size={14} />
                {action}
              </button>
            )}
          </div>
        </div>
        {!file && picker}
        {error && (
          <div className="task-error file-error" role="alert" tabIndex={-1}>
            {error}
          </div>
        )}
        {busy && <span role="status">正在处理本地数据…</span>}
        {notice.text && (
          <span className={notice.error ? 'task-error' : 'rp-scope'} role={notice.error ? 'alert' : 'status'}>
            {notice.text}
          </span>
        )}
        {encoding && <EncodingComparison {...controls} />}
        {binary && <StructureReport {...controls} />}
        {id === 'file-signature' && report && <SignatureReport {...controls} />}
      </div>
      {compact && (
        <nav className="rp-shortcuts" aria-label="输入和结果">
          <button type="button" onClick={() => focus('.inspect-controls')}>
            返回输入
          </button>
          <button type="button" disabled={!report && !error} onClick={() => focus(error ? '.file-error' : '.inspect-result')}>
            查看结果
          </button>
        </nav>
      )}
    </div>
  );
}
