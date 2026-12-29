import { useMemo, useState } from 'react';
import { TextInput } from '../TextControl';
import { readJsonPreview } from '../json-view-model';
import { formatJson } from '../json-format';
import { type JsonNode } from '../result-model';
import { EditLink, ExportReport, PairFiles, ReportCard, usePages } from './ReportControls';
import { componentChanges, fieldChanges, readInventory, type ComponentEntry } from './sbom-data';
import SourceLines from './SourceLines';
import { useReport, type Side } from './report-context';
import './comparison.css';

const labels: [string, string] = ['旧清单', '新清单'];
function findItem(root: JsonNode | null, pointer: string) {
  let current = root;
  for (const segment of pointer.split('/').slice(1)) {
    const nodes: JsonNode[] = current?.children.filter((c) => c.key === segment).map((c) => c.node) ?? [];
    current = nodes.length === 1 ? nodes[0] : null;
    if (!current) return null;
  }
  return current;
}

function ComponentSource({
  items,
  source,
  side,
  field,
}: {
  items: ComponentEntry[];
  source: string;
  side: Side;
  field: string;
}) {
  const name = labels[side === 'input' ? 0 : 1];
  const [position, choose] = useState(0);
  const entry = items[position] ?? items[0];
  const root = useMemo(() => readJsonPreview(source, { length: 2_000_000, nodes: 120_000 }), [source]);
  const node = entry && findItem(root, entry.pointer);
  const excerpt = useMemo(() => {
    if (!node) return;
    try {
      const text = formatJson(node.raw, { indent: '2' });
      const root = readJsonPreview(text, { length: 2_000_000, nodes: 120_000 });
      const cursor = root?.children.find((item) => item.key === (field === 'license' ? 'licenses' : 'version'))?.node;
      return { text, cursor };
    } catch {
      return;
    }
  }, [field, node]);
  return (
    <ReportCard
      title={name}
      subtitle={entry?.pointer}
      actions={
        <EditLink
          side={side}
          label={'编辑' + name + '原文'}
          line={node ? source.slice(0, node.start).split('\n').length : undefined}
        />
      }
    >
      {items.length > 1 && (
        <label className="rp-line inventory-item">
          同名条目
          <select value={items.indexOf(entry)} onChange={(e) => choose(Number(e.target.value))}>
            {items.map((row, i) => (
              <option key={i} value={i}>
                {i + 1} · {row.version || '未指定版本'}
              </option>
            ))}
          </select>
        </label>
      )}
      {!entry ? (
        <p>这份清单中没有该组件。</p>
      ) : excerpt ? (
        <SourceLines value={excerpt.text} marked={excerpt.cursor} label={name + '组件原文'} />
      ) : (
        <p>打开清单原文检查该条目。</p>
      )}
    </ReportCard>
  );
}

function ComponentDetail({
  before,
  after,
  status,
}: {
  before: ComponentEntry[];
  after: ComponentEntry[];
  status: string;
}) {
  const { task, copy, narrow } = useReport();
  const { fields, left, right } = useMemo(() => fieldChanges(before, after), [before, after]);
  const [key, choose] = useState('');
  const [open, reveal] = useState<boolean>();
  const selected = fields.find((row) => row.key === key) ?? fields[fields.length - 1];
  const show = open ?? (!narrow && fields.length > 1);
  const label = left[0]?.label || right[0]?.label || '未命名组件';
  const license = left[0]?.license;
  const unchanged = left.length === 1 && right.length === 1 && license && right[0].license === license;
  return (
    <>
      <ReportCard
        className="rp-output component-report"
        title={label}
        subtitle={status + ' · ' + fields.length + ' 个字段变化'}
        actions={
          <button type="button" className="text-button" aria-expanded={show} onClick={() => reveal(!show)}>
            {show ? '收起原始条目' : '查看原始条目'}
          </button>
        }
        footer={
          <>
            {unchanged && <span>许可证 {license} 保持不变</span>}
            {(before.length > 1 || after.length > 1) && (
              <span>
                同名组件 {before.length} → {after.length} 条 · 版本与许可按相同顺序列出
              </span>
            )}
            <div className="rp-line rp-end">
              {selected && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => copy([label, selected.label, ...selected.values].join('\t'))}
                >
                  复制该项变化
                </button>
              )}
              <ExportReport />
            </div>
          </>
        }
      >
        <div className="rp-table">
          <table aria-label="组件属性变化">
            <thead>
              <tr>
                <th>属性</th>
                <th>旧清单</th>
                <th>新清单</th>
                <th>变化</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((item) => (
                <tr key={item.key} data-selected={item === selected} onClick={() => choose(item.key)}>
                  <td>
                    <button
                      type="button"
                      className="text-button"
                      aria-pressed={item === selected}
                      onClick={() => {
                        choose(item.key);
                        reveal(true);
                      }}
                    >
                      {item.label}
                    </button>
                  </td>
                  {item.values.map((v, i) => (
                    <td key={i}>
                      <code>{v || '—'}</code>
                    </td>
                  ))}
                  <td>
                    <strong className="change-kind" data-change={item.change}>
                      {item.change}
                    </strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!fields.length && <p>{status}该组件，未注明版本和许可证。</p>}
        </div>
      </ReportCard>
      {show && (
        <div className="rp-pair lock-excerpts">
          <ComponentSource items={left} source={task.input} side="input" field={selected?.key || ''} />
          <ComponentSource items={right} source={task.options.target} side="target" field={selected?.key || ''} />
        </div>
      )}
    </>
  );
}

export default function SbomReport() {
  const { task, ready, header } = useReport();
  const left = useMemo(() => readInventory(task.input), [task.input]);
  const right = useMemo(() => readInventory(task.options.target), [task.options.target]);
  const changes = useMemo(
    () => (ready && left && right ? componentChanges(left.map, right.map) : []),
    [left, right, ready],
  );
  const [key, select] = useState('');
  const [status, filter] = useState('');
  const [query, search] = useState('');
  const scopes = [...new Set(changes.map((c) => c.status))];
  const scope = scopes.includes(status) ? status : '';
  const shown = changes.filter(
    (item) => (!scope || item.status === scope) && item.label.toLowerCase().includes(query.toLowerCase()),
  );
  const pages = usePages(shown, 50, scope + query, '组件');
  const group = pages.visible.find((c) => c.key === key) ?? pages.visible[0];
  function stats(data: typeof left, source: string) {
    return data ? 'CycloneDX · ' + data.count.toLocaleString() + ' 个组件' : source ? '格式待核对' : 'CycloneDX JSON';
  }
  return (
    <>
      {header(<PairFiles labels={labels} summary={[stats(left, task.input), stats(right, task.options.target)]} />)}
      {ready && left && right && (
        <>
          {changes.length > 1 && (
            <div className="rp-line dependency-scope">
              {changes.length > 6 && (
                <TextInput
                  type="search"
                  aria-label="查找组件"
                  placeholder="组件名称或组名"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              )}
              {pages.visible.length > 0 && (
                <label>
                  组件
                  <select value={group?.key} aria-label="选择组件" onChange={(e) => select(e.target.value)}>
                    {pages.visible.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {scopes.length > 1 && (
                <select aria-label="筛选状态" value={scope} onChange={(e) => filter(e.target.value)}>
                  <option value="">全部变化</option>
                  {scopes.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              )}
              {pages.pager}
              <span className="rp-end rp-scope">匹配 {shown.length} 项变化 · 导出全部 {changes.length} 项</span>
            </div>
          )}
          {group ? (
            <ComponentDetail
              key={group.key}
              before={left.map.get(group.key) ?? []}
              after={right.map.get(group.key) ?? []}
              status={group.status}
            />
          ) : (
            <ReportCard
              title={changes.length ? '没有匹配的组件' : '组件清单没有变化'}
              className="rp-output"
              actions={<ExportReport />}
            >
              {query && (
                <button type="button" className="text-button" onClick={() => search('')}>
                  清空搜索
                </button>
              )}
            </ReportCard>
          )}
        </>
      )}
    </>
  );
}
