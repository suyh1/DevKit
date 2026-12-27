import { useMemo, useState } from 'react';
import { ArrowRight, CircleAlert, CornerRightUp, Repeat2 } from 'lucide-react';
import { usePages } from '../analysis/ReportControls';
import { useDocuments } from './document-context';
import { stateDiagramExtension } from '../analysis/catalog';
import type { StateReport } from '../analysis/state-definition';
import type { stateGraph } from './state-graph';

type Graph = ReturnType<typeof stateGraph>;
type Target = { name: string; line?: number };
export default function StateGraph({
  graph,
  report,
  picked,
  jump,
}: {
  graph: Graph;
  report: StateReport;
  picked?: Target;
  jump: (state: Target) => void;
}) {
  const { task, download, option } = useDocuments();
  const diagramSource = !!stateDiagramExtension(task.options);
  const [order, sort] = useState('name');
  const { visible, pager } = usePages(graph.lanes, 12, undefined, '状态关系');
  const separate = usePages(graph.isolated, 24, undefined, '独立状态');
  const groups = useMemo(() => {
    const rows = [...graph.issues.values()];
    const rank = (entry: (typeof rows)[number]) => (entry.issues.some((row) => row.level === '高危') ? 0 : 1);
    if (order === 'name') {
      const collator = new Intl.Collator('zh-CN', { numeric: true });
      return rows.sort((a, b) => collator.compare(a.state, b.state));
    }
    return rows.sort(
      (a, b) => (order === 'level' ? rank(a) - rank(b) : 0) || (a.line ?? Infinity) - (b.line ?? Infinity),
    );
  }, [graph, order]);
  const problems = usePages(groups, 20, order, '问题分组');
  function node(name: string, line = graph.locations.get(name), loop = false) {
    const group = graph.issues.get(name);
    const warning = group?.issues.some((item) => item.level === '高危')
      ? 'risk'
      : group
        ? 'notice'
        : graph.terminal.has(name)
          ? 'end'
          : 'state';
    return (
      <button
        className="fsm-node"
        type="button"
        data-kind={warning}
        disabled={!line}
        aria-pressed={picked?.name === name}
        onClick={() => jump({ name, line })}
      >
        {name}
        {loop && <Repeat2 size={14} aria-label="自环" />}
      </button>
    );
  }
  return (
    <div className="fsm-result output-card" tabIndex={-1}>
      <section className="report-card">
        <header className="rp-line">
          <h2>状态关系</h2>
          {pager}
          <div className="rp-end rp-line">
            <select
              aria-label="报告格式"
              value={task.options.outputPart}
              onChange={(e) => option({ outputPart: e.target.value }, true)}
            >
              <option value="report">验证报告 CSV</option>
              <option value="mermaid">Mermaid</option>
            </select>
            <button type="button" className="text-button" onClick={() => void download()}>
              {diagramSource ? '导出 Mermaid' : '导出报告'}
            </button>
          </div>
        </header>
        <div className="fsm-map">
          {visible.map((edges, row) => (
            <div className="fsm-lane" data-wide={edges.length > 1 || graph.lanes.length === 1} key={row}>
              {node(edges[0].from, edges[0].line)}
              {edges.map(({ event, to, from, line }, index) => (
                <span className="fsm-step" key={index}>
                  <button
                    className="fsm-edge"
                    type="button"
                    disabled={!line}
                    onClick={() => jump({ name: from, line })}
                  >
                    {event || '转移'}
                    <ArrowRight size={15} />
                  </button>
                  {node(to, line, from === to)}
                </span>
              ))}
            </div>
          ))}
          {separate.visible.map((name) => (
            <div key={name} className="fsm-isolated">
              {node(name)}
              <span>无关联转移</span>
            </div>
          ))}
          {separate.pager}
        </div>
        {!graph.count && (
          <div className="rp-line fsm-pass">
            <strong>通过</strong>
            <span>{report.findings[0]?.[1]} · 未发现完整性问题</span>
          </div>
        )}
      </section>
      {graph.count > 0 && (
        <section className="report-card">
          <header className="rp-line">
            <h2>{graph.count} 个问题</h2>
            {problems.pager}
            <select aria-label="问题顺序" className="rp-end" value={order} onChange={(e) => sort(e.target.value)}>
              <option value="name">按状态名称</option>
              <option value="source">按来源行号</option>
              <option value="level">按严重程度</option>
            </select>
          </header>
          {problems.visible.map(({ state, line, issues }) => (
            <div key={state} className="fsm-group" data-selected={picked?.name === state}>
              <button
                type="button"
                className="fsm-jump"
                disabled={!line}
                onClick={() => jump({ name: state, line })}
              >
                <CircleAlert size={16} />
                <span>
                  <b>{state}</b>
                  <small>
                    {line ? '第 ' + line + ' 行 · ' : ''}
                    {issues.map((item) => item.label).join('、')}
                  </small>
                </span>
                {issues.length > 1 && <em>{issues.length} 项</em>}
                {line && (
                  <span>
                    <CornerRightUp size={14} />
                    定位
                  </span>
                )}
              </button>
              <details>
                <summary>查看依据</summary>
                {issues.map(({ text, level }, i) => (
                  <p key={i}>
                    {level} · {text}
                  </p>
                ))}
              </details>
            </div>
          ))}
        </section>
      )}
      {diagramSource && (
        <details className="report-card fsm-mermaid">
          <summary>Mermaid 源码</summary>
          <pre>{task.output}</pre>
        </details>
      )}
    </div>
  );
}
