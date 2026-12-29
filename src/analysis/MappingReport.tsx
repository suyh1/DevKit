import { useMemo, useRef, useState } from 'react';
import { ArrowRight, Copy, Plus, Trash2 } from 'lucide-react';
import { Modal } from '../project-components';
import { useReport } from './report-context';
import { EditLink, ImportLink, ReportCard, usePages } from './ReportControls';
import SourceLines from './SourceLines';
import { pathNode, readMapping, tryRecords, projectedValues, type Projection } from './record-source';

type Rule = [string, string];

function MappingEditor({ close }: { close: () => void }) {
  const { task, edit } = useReport();
  const [draft, set] = useState(task.options.mapping);
  const [problem, error] = useState('');
  return (
    <Modal
      title="编辑映射 JSON"
      closeLabel="关闭映射编辑"
      className="rp-map-editor"
      close={close}
      draft={draft}
      footer={
        <footer>
          <button className="secondary-button" onClick={close}>
            取消
          </button>
          <button
            className="run-button"
            onClick={() => {
              try {
                const rules = readMapping(draft);
                if (!rules.length) throw Error('请至少填写一项映射');
                edit({ options: { ...task.options, mapping: draft } });
                close();
              } catch (e) {
                error((e as Error).message);
              }
            }}
          >
            使用映射
          </button>
        </footer>
      }
    >
      <label>
        粘贴或编辑目标字段到来源路径的映射对象
        <textarea
          value={draft}
          aria-label="映射 JSON"
          spellCheck={false}
          rows={8}
          onChange={(e) => {
            set(e.target.value);
            error('');
          }}
        />
      </label>
      <p>
        示例　<code>{'{"id":"order.no","detail.skus":"items[].sku"}'}</code>
      </p>
      {problem && <p role="alert">{problem}</p>}
    </Modal>
  );
}

function ResultMapping({ projection, dest }: { projection: Projection[]; dest: string }) {
  const { copy } = useReport();
  const { visible, pager } = usePages(projection, 12, dest, '数组命中');
  return (
    <div className="rp-projections">
      <div className="rp-line">
        <strong>数组命中 {projection.length} 项</strong>
        <code className="rp-end">{dest}</code>
      </div>
      {visible.map((row) => (
        <div className="rp-projection" key={row.path}>
          <code>{row.path}</code>
          <ArrowRight size={14} />
          <code>{row.value}</code>
          <button className="icon-button" aria-label={'复制 ' + row.path} onClick={() => copy(row.value)}>
            <Copy size={14} />
          </button>
        </div>
      ))}
      {pager}
    </div>
  );
}

export default function MappingReport() {
  const {
    task: { input, options },
    header,
    option,
    report,
    copy,
    disabled,
    ready,
    asCsv,
  } = useReport();
  const [selected, select] = useState(0);
  const [record, setRecord] = useState(0);
  const [editing, setEditing] = useState(false);
  const [message, note] = useState('');
  const fields = useRef<HTMLDivElement>(null);
  const { rules, problem } = useMemo(() => {
    try {
      return { rules: readMapping(options.mapping), problem: '' };
    } catch (e) {
      return { rules: [] as Rule[], problem: (e as Error).message };
    }
  }, [options.mapping]);
  const source = useMemo(() => tryRecords(input), [input]);
  const output = useMemo(() => tryRecords(report), [report]);
  const index = Math.max(0, Math.min(selected, rules.length - 1)),
    pos = Math.max(0, Math.min(record, source.length - 1));
  const [dest = '', path = ''] = rules[index] ?? [];
  const projection = useMemo(() => {
    if (!source[pos] || !path) return { rows: [] as Projection[] };
    try {
      return { rows: projectedValues(source[pos], path) };
    } catch (e) {
      return { rows: [] as Projection[], error: (e as Error).message };
    }
  }, [source, path, pos]);
  const selectedValue = useMemo(() => pathNode(output[pos], dest.split('.')), [output, pos, dest]);
  const marked =
    selectedValue && output[pos]
      ? { start: selectedValue.start - output[pos].start, end: selectedValue.end - output[pos].start }
      : undefined;
  const more = rules.length > 1;
  const projected = path.includes('[]');
  function change(data: Rule[], focus: number) {
    if (new Set(data.map(([key]) => key)).size !== data.length) {
      note('目标字段已存在，请为每项指定不同的目标。');
      return;
    }
    note('');
    option({ mapping: JSON.stringify(Object.fromEntries(data)) });
    select(Math.max(0, focus));
  }
  function add() {
    const existing = rules.findIndex(([dest]) => !dest);
    const row = existing >= 0 ? existing : rules.length;
    if (existing === -1) change([...rules, ['', '']], row);
    requestAnimationFrame(() =>
      fields.current?.querySelectorAll<HTMLInputElement>('.rp-map-row input')[2 * row]?.focus(),
    );
  }
  const sourceCard = source[pos] && (
    <ReportCard
      title="来源对象"
      className="rp-map-source"
      actions={
        <>
          <EditLink label="编辑原文" />
          <ImportLink label="打开文件" side="input" />
        </>
      }
    >
      <SourceLines value={source[pos].raw} label="当前来源对象" />
    </ReportCard>
  );
  const json = JSON.stringify(Object.fromEntries(rules), null, 2);
  const mappingEdit = (
    <button className="text-button" disabled={disabled} onClick={() => setEditing(true)}>
      编辑映射 JSON
    </button>
  );
  return (
    <>
      {header(
        <>
          {source.length > 0 && <strong>{source.length} 条记录</strong>}
          {source.length > 1 && (
            <label>
              当前记录
              <input
                type="number"
                min={1}
                max={source.length}
                value={pos + 1}
                onChange={(e) => setRecord(Number(e.target.value) - 1)}
              />
            </label>
          )}
          <button className="secondary-button" disabled={disabled} onClick={() => setEditing(true)}>
            批量粘贴 JSON
          </button>
        </>,
      )}
      <div className={'rp-pair rp-map' + (!ready ? ' rp-map-edit' : '')}>
        <div className="rp-group">
          {ready && !more && sourceCard}
          <ReportCard
            title="映射关系"
            subtitle={rules.length + ' 项'}
            actions={
              <>
                {(!more || !ready) && mappingEdit}
                <button className="text-button" disabled={disabled || !!problem} onClick={add}>
                  <Plus size={14} />
                  添加字段
                </button>
              </>
            }
          >
            <div className="rp-map-rules" ref={fields}>
              {rules.length > 0 && (
                <div className="rp-map-row" aria-hidden="true">
                  <span>来源路径</span>
                  <ArrowRight size={14} />
                  <span>目标字段</span>
                </div>
              )}
              {rules.map(([key, value], i) => (
                <div
                  className="rp-map-row"
                  data-selected={i === index}
                  key={i}
                  onFocus={() => select(i)}
                  onClick={() => select(i)}
                >
                  <input
                    aria-label={'来源路径 ' + (i + 1)}
                    placeholder="order.no"
                    value={value}
                    disabled={disabled}
                    onChange={(e) =>
                      change(
                        rules.map((row, j) => (j === i ? [key, e.target.value] : row)),
                        i,
                      )
                    }
                  />
                  <ArrowRight size={15} />
                  <input
                    aria-label={'目标字段 ' + (i + 1)}
                    placeholder="id"
                    value={key}
                    disabled={disabled}
                    onChange={(e) =>
                      change(
                        rules.map((row, j) => (j === i ? [e.target.value, value] : row)),
                        i,
                      )
                    }
                  />
                  <button
                    type="button"
                    className="icon-button"
                    disabled={disabled}
                    aria-label={'移除映射 ' + (key || i + 1)}
                    onClick={(e) => {
                      e.stopPropagation();
                      change(
                        rules.filter((_, j) => i !== j),
                        i - 1,
                      );
                      requestAnimationFrame(() =>
                        fields.current
                          ?.querySelectorAll<HTMLInputElement>('.rp-map-row input')
                          [2 * Math.max(0, i - 1)]?.focus(),
                      );
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
            {(problem || message) && <p role="alert">{problem || message}</p>}
            {projection.error ? (
              <p className="rp-warn">{projection.error}</p>
            ) : projected && source[pos] ? (
              <ResultMapping projection={projection.rows} dest={dest} />
            ) : null}
          </ReportCard>
        </div>
        {ready && (
          <ReportCard
            className="rp-output"
            title="映射结果"
            actions={
              <>
                {output[pos] && <button type="button" className="text-button" onClick={() => copy(output[pos].raw)}>
                  复制本条
                </button>}
                <button type="button" className="text-button" onClick={() => copy(report)}>
                  <Copy size={14} />
                  复制全部 {output.length} 条
                </button>
                <button type="button" className="secondary-button" onClick={() => asCsv(report)}>
                  全部转为 CSV
                </button>
              </>
            }
            footer={
              <>
                <code>{path}</code>
                <ArrowRight size={14} />
                <code>{dest}</code>
                {output.length > 1 && (
                  <span className="rp-end">
                    第 {pos + 1} / {output.length} 条
                  </span>
                )}
              </>
            }
          >
            {output[pos] ? (
              <SourceLines label="映射输出" value={output[pos].raw} marked={marked} />
            ) : (
              <p>结果已生成，请打开结果原文查看。</p>
            )}
            {!projected && projection.rows[0] && (
              <div className="rp-line rp-map-match">
                <code>{projection.rows[0].value}</code>
                <ArrowRight size={14} />
                <code>{selectedValue?.raw}</code>
              </div>
            )}
          </ReportCard>
        )}
      </div>
      {ready && more && (
        <>
          {sourceCard}
          <div className="rp-pair">
            <ReportCard title="映射 JSON" subtitle="目标字段对应来源路径" actions={mappingEdit}>
              <SourceLines label="当前映射 JSON" value={json} lines={new Set([index + 2])} />
            </ReportCard>
            {projected && selectedValue && (
              <ReportCard
                title={'第 ' + (pos + 1) + ' 条记录 · 数组投影'}
                actions={
                  <button className="text-button" onClick={() => copy(selectedValue.raw)}>
                    复制数组
                  </button>
                }
              >
                <div className="rp-array">
                  {selectedValue.children.slice(0, 12).map(({ key, node }) => (
                    <div key={key}>
                      <span>索引 {key}</span>
                      <code>{node.raw}</code>
                    </div>
                  ))}
                </div>
                {selectedValue.children.length > 12 && <p>显示前 12 项，可在上方数组命中区逐页核对来源。</p>}
              </ReportCard>
            )}
          </div>
        </>
      )}
      {editing && <MappingEditor close={() => setEditing(false)} />}
    </>
  );
}
