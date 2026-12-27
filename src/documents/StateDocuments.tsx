import { useMemo, useRef, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import AnalysisTable from '../analysis/AnalysisTable';
import { useDocuments } from './document-context';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { editorPositions } from '../editor-positions';
import { lineIndex } from './source-range';
import type { Task } from '../workbench';
import { stateGraph } from './state-graph';
import StateGraph from './StateGraph';
import './state.css';

type Draft = Pick<Task, 'input' | 'fileName' | 'encoding'> & { ran: boolean; outputPart: string };
export default function StateDocuments() {
  const { task, busy, ready, edit, inputFile, targetFile, focusDocument, download, maximized } = useDocuments();
  const { input, options: o } = task;
  const permissions = o.mode === 'rbac';
  const other = permissions ? '请求清单' : undefined;
  const title = permissions ? '权限策略 JSON' : '状态机定义';
  const drafts = useRef<Record<string, Draft>>({});
  const report = ready && !permissions ? task.details?.state : undefined;
  const graph = useMemo(() => (report ? stateGraph(report) : undefined), [report]);
  const index = useMemo(() => lineIndex(input), [input]);
  const positions = useMemo(() => editorPositions(input), [input]);
  const [pick, setPick] = useState<{ revision?: number; name: string; line?: number }>();
  const picked = graph && pick?.revision === task.revision ? pick : undefined;
  function change(mode: string) {
    if (mode === o.mode) return;
    drafts.current[o.mode] = {
      input,
      encoding: task.encoding,
      fileName: task.fileName,
      ran: ready,
      outputPart: o.outputPart,
    };
    const draft = drafts.current[mode];
    edit(
      {
        input: draft?.input ?? '',
        encoding: draft?.encoding,
        fileName: draft?.fileName,
        options: { ...o, mode, outputPart: mode === 'rbac' ? 'report' : (draft?.outputPart ?? 'report') },
      },
      draft?.ran,
    );
  }
  function swap() {
    edit({
      input: o.target ?? '',
      fileName: o.targetFileName || undefined,
      encoding: o.targetEncoding || undefined,
      options: {
        ...o,
        target: input,
        targetFileName: task.fileName ?? '',
        targetEncoding: task.encoding ?? '',
      },
    });
  }
  const jump = ({ name, line }: { name: string; line?: number }) => {
    if (!line) return;
    setPick({ name, line, revision: task.revision });
    focusDocument('input', positions.doc(index.starts[line - 1] ?? 0));
  };
  return (
    <DocumentFrame
      inputLabel={permissions ? '权限策略' : '状态机定义'}
      second={other}
      outputLabel={ready ? '验证报告' : '验证逻辑'}
      secondAccept=".txt,.csv,.tsv"
      allowLayout
      settings={
        <>
          <SegmentedControl
            label="检查类型"
            value={o.mode}
            disabled={busy}
            options={[
              { value: 'fsm', label: '状态机' },
              { value: 'rbac', label: '权限策略' },
            ]}
            onChange={change}
          />
          {permissions && (
            <button type="button" className="text-button" disabled={busy} onClick={swap}>
              <ArrowLeftRight size={15} />
              交换输入
            </button>
          )}
        </>
      }
      inputExtra={
        permissions && (
          <>
            <button type="button" disabled={busy} onClick={() => inputFile.current?.click()}>
              选择权限策略
            </button>
            <button type="button" disabled={busy} onClick={() => targetFile.current?.click()}>
              选择请求清单
            </button>
            <button type="button" disabled={busy} onClick={swap}>
              交换输入
            </button>
          </>
        )
      }
    >
      <DocumentPair single={!permissions && !graph} minWidth={880}>
        <DocumentCode
          side="input"
          title={title}
          language={permissions || input.trimStart().startsWith('{') ? 'json' : 'text'}
          label={title}
          preserveLineEndings
          placeholder={permissions ? '粘贴含 rules 数组的权限策略' : '填写初始态、终态和转移定义，或粘贴 JSON'}
          onCursor={(_, __, line) => {
            const name = graph?.atLine.get(line);
            if (name && picked?.line !== line) setPick({ name, line, revision: task.revision });
          }}
          highlight={picked?.line}
          footer={
            picked?.line ? (
              <span className="fsm-source">
                第 {picked.line} 行 · {picked.name}
              </span>
            ) : undefined
          }
        />
        {permissions ? (
          <DocumentCode
            side="target"
            title="请求清单"
            label="RBAC 模拟请求"
            placeholder="每行一条，角色 | 资源 | 动作"
            subtitle={<span>角色 | 资源 | 动作</span>}
            language="text"
            preserveLineEndings
          />
        ) : graph && report && !maximized ? (
          <StateGraph graph={graph} report={report} key={task.revision} jump={jump} picked={picked} />
        ) : null}
      </DocumentPair>
      {permissions && ready && !maximized && (
        <section tabIndex={-1} className="report-card output-card rbac-report">
          <header className="rp-line">
            <h2>权限检查与命中依据</h2>
            <button type="button" className="rp-end text-button" onClick={() => void download()}>
              导出报告 CSV
            </button>
          </header>
          <AnalysisTable text={task.output} />
        </section>
      )}
    </DocumentFrame>
  );
}
