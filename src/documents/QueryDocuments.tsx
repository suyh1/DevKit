import { useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import { usePages, ReportCard } from '../analysis/ReportControls';
import { groupQuery } from '../query-parameters';
import { readJsonPreview } from '../json-view-model';
import SegmentedControl from '../SegmentedControl';
import { useDocuments } from './document-context';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { groupedQueryPreview, parameterName, parameterValue, parameters, type Parameter } from './query-links';
import { editorPositions, size } from './codec-links';
import './query.css';

const rawText = (row: Parameter) => row.rawValue ?? '未提供值';
function Explanation({ row }: { row: Parameter }) {
  const { copy } = useDocuments();
  return (
    <ReportCard
      title={'当前参数 · ' + parameterName(row)}
      className="query-detail"
      actions={
        <button type="button" className="text-button" onClick={() => copy(row.pair)}>
          <Copy size={14} />
          复制原串
        </button>
      }
    >
      <div className="query-translation">
        <code>{rawText(row) || '空字符串 ""'}</code>
        <span>→</span>
        <code>{parameterValue(row)}</code>
      </div>
      <footer className="rp-line">
        {row.rawValue?.includes('+') && <span>表单解码将 + 转为空格。</span>}
        {row.rawValue?.match(/%2B/i) && <span>%2B 解码为加号。</span>}
        {row.rawValue === undefined && <span>原串没有等号，解析时按空字符串处理。</span>}
        <span>原序号 {size(row.number)}</span>
        <button type="button" className="text-button rp-end" onClick={() => copy(row.value)}>
          复制解析值
        </button>
      </footer>
    </ReportCard>
  );
}

export default function QueryDocuments() {
  const { task, ready, busy, option, edit, copy, maximized } = useDocuments();
  const { input, options } = task;
  const output = ready ? task.output : '';
  const encode = options.mode === 'encode',
    ordered = options.mode === 'pairs';
  const [selection, choose] = useState<{ source: string; index: number }>();
  const query = encode ? output : input;
  const rows = useMemo(() => (ready ? parameters(query) : []), [ready, query]);
  const multi = rows.length > 1;
  const preview = useMemo(() => !encode && ready ? groupedQueryPreview(rows) : undefined, [rows, encode, ready]);
  const pages = usePages(rows, 40, query, '参数');
  const active = selection?.source === query ? selection.index : -1;
  const selected =
    pages.visible[active - pages.start] ?? pages.visible.find((row) => row.rawValue?.includes('+')) ?? pages.visible[0];
  const text = useMemo(() => {
    if (!ready) return { group: '', pairs: '' };
    const list = rows.map((row) => [row.key, row.value] as const);
    return {
      group: encode ? input : ordered ? JSON.stringify(groupQuery(list), null, 2) : output,
      pairs: ordered ? output : JSON.stringify(list, null, 2),
    };
  }, [rows, ready, input, output, encode, ordered]);
  const positions = useMemo(() => editorPositions(query), [query]);
  const tree = useMemo(() => (ready ? readJsonPreview(text.group) : null), [ready, text.group]);
  const queryMarks = useMemo(() => selected && positions.marks(selected), [selected, positions]);
  const jsonMarks = useMemo(() => {
    if (!selected || !tree) return;
    const field = tree.children.find((child) => child.key === selected.key)?.node;
    const node = field?.kind === 'array' ? field.children[selected.occurrence - 1]?.node : field;
    if (node) return editorPositions(text.group).marks({ from: node.start, to: node.end });
  }, [tree, selected, text.group]);
  function highlight(at: number) {
    const offset = positions.source(at);
    const index = rows.findIndex((row) => row.from <= offset && offset <= row.to);
    if (index < 0) return;
    pages.change(Math.floor(index / 40));
    choose({ source: query, index });
  }
  const showList = ready && (multi || ordered);
  const copyPairs = (
    <button type="button" className="text-button" onClick={() => copy(text.pairs)}>
      <Copy size={14} />
      复制原序键值对
    </button>
  );
  const source = (
    <DocumentCode
      side="input"
      title={encode ? 'JSON 对象' : 'Query'}
      unit={encode ? undefined : 'percent'}
      language={encode ? 'json' : 'text'}
      placeholder={encode ? '粘贴 JSON 对象' : 'q=hello+world&tag=java&tag=react'}
      marks={encode ? jsonMarks : queryMarks}
      onCursor={encode ? undefined : highlight}
      actions={
        <>
          <button type="button" className="text-button" disabled={!input} onClick={() => copy(input)}>
            复制原文
          </button>
          {ready && !showList && !encode && copyPairs}
        </>
      }
      footer={
        !encode && ready ? (
          <>
            <span>{size(rows.length)} 项参数</span>
            {rows.length === 1 && rows[0].rawValue?.includes('+') && <span>+ 解析为空格</span>}
            <span className="rp-end">{size(query.length)} 字符</span>
          </>
        ) : undefined
      }
    />
  );
  const result = ready && (
    <DocumentCode
      side="output"
      value={encode ? output : text.group}
      title={encode ? 'Query' : ordered ? 'JSON 对象 · 同名参数归组' : 'JSON 对象'}
      language={encode ? 'text' : 'json'}
      unit={encode ? 'percent' : undefined}
      copyLabel={encode ? '复制 Query' : '复制 JSON 对象'}
      marks={encode ? queryMarks : jsonMarks}
      onCursor={encode ? highlight : undefined}
      footer={
        <>
          <span>
            {encode ? size(rows.length) + ' 项参数' : size(new Set(rows.map((row) => row.key)).size) + ' 个键'}
          </span>
          <button
            type="button"
            className="text-button rp-end"
            disabled={(encode ? query : text.group).length > 2_000_000}
            onClick={() =>
              edit(
                {
                  input: encode ? query : text.group,
                  options: { ...options, mode: encode ? 'decode' : 'encode' },
                  fileName: undefined,
                  encoding: undefined,
                },
                true,
              )
            }
          >
            {encode ? '以此查询串解析' : '用归组对象生成 Query'}
          </button>
        </>
      }
    />
  );
  return (
    <DocumentFrame
      inputLabel={encode ? 'JSON 原文' : 'Query 原文'}
      outputLabel={encode ? 'Query' : '归组对象'}
      allowLayout={ready && !showList}
      settings={
        <>
          <SegmentedControl
            label="转换方向"
            disabled={busy}
            value={encode ? 'encode' : 'decode'}
            options={[
              { value: 'decode', label: 'Query → JSON' },
              { value: 'encode', label: 'JSON → Query' },
            ]}
            onChange={(mode) => {
              if ((mode === 'encode') !== encode) option({ mode });
            }}
          />
          {!encode && (
            <SegmentedControl
              label="Query 输出"
              disabled={busy}
              value={options.mode}
              options={[
                { value: 'decode', label: 'JSON 归组' },
                { value: 'pairs', label: '原序键值对' },
              ]}
              onChange={(mode) => {
                if (mode !== options.mode) option({ mode }, ready);
              }}
            />
          )}
          {ready && (
            <span className="codec-hint">整份结果为{ordered ? '原序键值对' : encode ? '查询串' : '归组对象'}</span>
          )}
        </>
      }
      description={
        !maximized && preview && (preview.reordered || preview.bare > 0) && (
          <div className="rp-line query-rewrite">
            {preview.reordered && <span>归组后回写将调整参数顺序。</span>}
            {preview.bare > 0 && <span>{preview.bare} 项没有等号，回写时会补上 =。</span>}
            <details>
              <summary>预览归组回写</summary>
              <code>{preview.query}</code>
            </details>
            {!ordered && <button type="button" className="text-button" onClick={() => option({ mode: 'pairs' }, true)}>保留原序</button>}
            <button type="button" className="text-button" onClick={() => copy(query)}>复制原始查询串</button>
          </div>
        )
      }
      help={
        <p>
          Query 按表单规则解析，+ 表示空格，%2B
          表示加号。原序模式输出键值对数组，保留交错的重复键。归组对象将同名值放进数组，反向生成时按对象键排列。
        </p>
      }
    >
      <DocumentPair single={showList || !ready} className="query-pair">
        {source}
        {!showList && result}
      </DocumentPair>
      {showList && (
        <>
          {!maximized && (
            <ReportCard
              title="原序参数"
              subtitle={size(rows.length) + ' 项'}
              className="query-list"
              actions={
                <button type="button" className="text-button" onClick={() => copy(query)}>
                  复制查询串
                </button>
              }
              footer={
                <>
                  {pages.pager}
                  <div className="rp-end">{copyPairs}</div>
                </>
              }
            >
              {rows.length ? (
                <div className="query-rows">
                  <div className="query-head">
                    <span>序号</span>
                    <span>参数名</span>
                    <span>原始值</span>
                    <span>解析值</span>
                  </div>
                  {pages.visible.map((row) => (
                    <button
                      key={row.number}
                      type="button"
                      aria-pressed={selected === row}
                      onClick={() => choose({ source: query, index: row.number - 1 })}
                    >
                      <span>{row.number}</span>
                      <b>{parameterName(row)}</b>
                      <code>{rawText(row) || '空字符串 ""'}</code>
                      <code>{parameterValue(row)}</code>
                    </button>
                  ))}
                </div>
              ) : (
                <p>没有查询参数。</p>
              )}
            </ReportCard>
          )}
          <DocumentPair single={!selected} initialRatio={54}>
            {result}
            {!maximized && selected && <Explanation row={selected} />}
          </DocumentPair>
        </>
      )}
    </DocumentFrame>
  );
}
