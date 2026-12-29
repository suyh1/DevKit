import { useMemo, useState } from 'react';
import { ReportCard } from './ReportControls';
import { type InspectorState } from './inspection';
import { byteRange, hexBytes, signatureFields, type ByteField } from './file-evidence';
import BytePreview from './BytePreview';
import AnalysisTable from './AnalysisTable';

export default function SignatureReport({ file, report, save, copy, filename }: InspectorState) {
  const prefix = report?.signature;
  const fields = useMemo(() => (prefix ? signatureFields(prefix.prefix, prefix.ext) : []), [prefix]);
  const [target, select] = useState<ByteField>();
  const [reveal, move] = useState<{ offset: number; focus?: boolean }>();
  if (!file || !report || !prefix) return null;
  const match = fields[0];
  const active = target ?? match;
  const name = match?.value || prefix.ext?.toUpperCase() || '未知类型';
  const hex = match && hexBytes(prefix.prefix.subarray(match.start, match.start + match.length));
  const status = prefix.mime ? report.summary.slice(prefix.mime.length + 3) : report.summary;
  return (
    <>
      <div className="rp-line signature-summary inspect-result" tabIndex={-1}>
        <b>{name}</b>
        <span>{prefix.mime}</span>
        <span>{status}</span>
        <span>已检查文件头 {prefix.prefix.length.toLocaleString()} 字节。
          {!prefix.mime ? '无法确定类型，请核对来源或查看原始字节。'
            : !prefix.ext ? '文件没有扩展名，请结合来源核实用途。' : '请对照扩展名与签名。签名不能证明文件安全。'}</span>
        <div className="rp-line rp-end">
          <small title={filename}>{filename}</small>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              copy(
                [report.summary, match && name + ' · ' + byteRange(match) + ' · ' + hex, report.rows].filter(Boolean).join('\n'),
                '分析报告',
              )
            }
          >
            复制报告
          </button>
          <button type="button" className="secondary-button" onClick={save}>
            下载签名报告
          </button>
        </div>
      </div>
      <div className="signature-compare">
        <ReportCard
          title="文件签名"
          className="signature-evidence"
          footer={
            match && (
              <>
                <button
                  className="text-button"
                  onClick={() => {
                    select(match);
                    move({ offset: match.start, focus: true });
                  }}
                >
                  定位签名字节
                </button>
                <button className="text-button rp-end" onClick={() => copy(name + '\n' + hex, '签名')}>
                  复制签名
                </button>
              </>
            )
          }
        >
          {match ? (
            <div className="signature-value">
              <strong>{name}</strong>
              <code>{hex}</code>
              <span>
                {byteRange(match)} · {match.length} 字节
              </span>
            </div>
          ) : (
            <p>{prefix.mime ? '检测器未提供可标注的固定签名位置。' : '未匹配可识别的文件头。'}可查看原始字节。</p>
          )}
        </ReportCard>
        <BytePreview
          source={file}
          fields={fields}
          selected={active}
          showLabels
          reveal={reveal}
          copy={copy}
          preview={prefix.ext === 'gif' && match ? match.length : 32}
          choose={(offset, field) => select(field ?? { start: offset, length: 1, name: '原始字节' })}
        />
      </div>
      <details className="inspection-table">
        <summary>签名报告 · 前 {prefix.prefix.length} 字节</summary>
        <AnalysisTable text={report.rows} />
      </details>
    </>
  );
}
