import { useMemo, useRef, useState } from 'react';
import { EditorBody } from '../documents/DocumentCode';
import { ReportCard, usePages } from './ReportControls';
import { type InspectorState } from './inspection';
import { byteRange } from './file-evidence';
import AnalysisTable from './AnalysisTable';
import BytePreview from './BytePreview';
import { bitString, pointLabel, sizeDefinition, structurePoints, type StructurePoint } from './structure-fields';
import './structures.css';

export default function StructureReport(props: InspectorState) {
  const { paste, text, onText, busy, options, option, report, copy } = props;
  const custom = options.template === 'custom';
  const scalar = options.template === 'u16be';
  const fields=report?.structure?.fields;
  const short = paste && (scalar || (custom && fields?.length === 1 && fields[0].length <= 4));
  const editor =
    paste || custom || scalar ? (
      <div className="structure-editors">
        {paste && (
          <ReportCard
            title="HEX"
            className="inspection-editor"
            subtitle={report?.bytesSource && report.bytesSource.size.toLocaleString() + ' 字节'}
            actions={
              <button type="button" disabled={!text || busy} className="text-button" onClick={() => onText('')}>
                清空 HEX
              </button>
            }
          >
            <EditorBody
              language="text"
              value={text}
              placeholder="例如 00 10"
              onChange={onText}
              wrap
              label="十六进制字节"
              readOnly={busy}
            />
          </ReportCard>
        )}
        {(custom || scalar) && (
          <ReportCard
            title={custom ? '自定义位域模板 JSON' : '字段定义'}
            className="inspection-editor"
            actions={
              scalar && (
                <button type="button" className="text-button" onClick={() => copy(sizeDefinition, '字段定义')}>
                  复制定义
                </button>
              )
            }
          >
            <EditorBody
              language="json"
              value={scalar ? sizeDefinition : (options.spec ?? '')}
              onChange={custom ? (value) => option('spec', value) : undefined}
              label={custom ? '自定义位域模板 JSON' : '字段定义'}
              readOnly={busy || scalar}
              wrap
            />
          </ReportCard>
        )}
      </div>
    ) : null;
  return (
    <div className="structure-work" data-scalar={short && !!report}>
      {editor}
      {report?.structure && report.bytesSource && <StructureData {...props} />}
    </div>
  );
}
function StructureData({ report, copy, save, filename, options, compact }: InspectorState) {
  const source = report!.bytesSource!,
    { template, fields } = report!.structure!;
  const points = useMemo(() => structurePoints(template, fields), [template, fields]);
  const [selected, select] = useState<StructurePoint>(points.find((p) => p.name === '图像宽高') ?? points[0]);
  const [reveal, move] = useState<{ offset: number; focus?: boolean }>({ offset: selected?.start ?? 0 });
  const [expanded, expand] = useState(false);
  const { visible, pager, change } = usePages(points, 16, undefined, '字段');
  const holder = useRef<HTMLDivElement>(null);
  const short = points.length === 1 && points[0].length <= 4 && template === 'custom';
  function go(point: StructurePoint, focus = false) {
    select(point);
    if (point.length) move({ offset: point.start, focus });
  }
  function focusField() {
    const index = points.indexOf(selected);
    if (index < 0) return;
    change(Math.floor(index / 16));
    requestAnimationFrame(() => holder.current?.querySelector<HTMLButtonElement>('.structure-point[aria-pressed=true]')?.focus());
  }
  return (
    <div ref={holder} className="structure-data inspect-result" tabIndex={-1}>
      <div className="signature-summary rp-line">
        <b>{options.template === 'u16be' ? '无符号 16 位 · 大端' : report!.summary}</b>
        <div className="rp-line rp-end">
          <button className="text-button" onClick={() => copy(report!.rows, '字段报告')}>
            复制报告
          </button>
          <button type="button" className="secondary-button" onClick={save}>
            下载字段报告
          </button>
        </div>
      </div>
      <div className="structure-compare" data-short={short}>
        {short ? (
          <ReportCard
            className="structure-detail"
            title={'字段 · ' + selected.name}
            actions={
              <button className="text-button" onClick={() => copy(selected.value ?? '', '字段值')}>
                复制字段值
              </button>
            }
            footer={
              <>
                {selected.note} · {selected.length} 字节 · 偏移 {selected.start} · {byteRange(selected)}
              </>
            }
          >
            <strong>{selected.value}</strong>
            {selected.hex && <code>{bitString(selected.hex)}</code>}
          </ReportCard>
        ) : (
          <ReportCard
            title={template === 'png' ? 'PNG 文件结构' : '解析字段'}
            subtitle={fields.length + ' 项'}
            className="structure-fields"
            footer={pager}
          >
            {visible.map((point, i) => (
              <button
                key={i}
                type="button"
                className="structure-point"
                data-child={point.child || undefined}
                aria-pressed={selected === point}
                onClick={() => go(point, compact)}
                title={point.name}
              >
                <b>{pointLabel(point, template)}</b>
                <code>
                  偏移 {point.start} · {byteRange(point)} · {point.length} 字节
                </code>
                {point.value && <span>{point.value}</span>}
                {point.note && <small>{point.note}</small>}
              </button>
            ))}
          </ReportCard>
        )}
        <div className="structure-target">
          <BytePreview
            source={source}
            selected={selected}
            fields={points}
            copy={copy}
            reveal={reveal}
            choose={(offset, field) => {
              if (field) {
                const point = field as StructurePoint;
                select(point);
                change(Math.max(0, Math.floor(points.indexOf(point) / 16)));
              } else if (!short) select({ start: offset, length: 1, name: '未解析的字节' });
            }}
          />
          {!short && selected && (
            <div className="rp-line structure-actions">
              <span>{selected.length ? byteRange(selected) : '已到文件末尾'}</span>
              {points.includes(selected) && (
                <button className="text-button" onClick={focusField}>
                  返回字段
                </button>
              )}
              {!!selected.length && (
                <button className="text-button" onClick={() => go(selected, true)}>
                  定位字节
                </button>
              )}
              {selected.value && (
                <button className="text-button rp-end" onClick={() => copy(selected.value!, '字段值')}>
                  复制字段值
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <details className="inspection-table" onToggle={(e) => expand(e.currentTarget.open)}>
        <summary>字段报告 · {filename}</summary>
        {expanded && (
          <>
            <AnalysisTable text={report!.rows} />
            <pre>{report!.sourceText}</pre>
          </>
        )}
      </details>
    </div>
  );
}
