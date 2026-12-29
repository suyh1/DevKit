import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Download, PencilLine } from 'lucide-react';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { delimitedRows, exportSelection, objectColumns, readObjects, sheetFilename } from './sheet-preview';
import { SheetPreview } from './SheetPreview';
import { ExportColumns, ExportMarkers } from './ExportColumns';
import { Delimiter } from './CsvImportDocuments';
import { readJsonPreview } from '../json-view-model';

export default function CsvExportDocuments() {
  const { task, ready, option, busy, download, focusDocument, maximized, onValidityChange } = useDocuments();
  const { input, output, options } = task;
  const objects = useMemo(() => readObjects(input), [input]);
  const available = useMemo(() => objectColumns(objects), [objects]);
  const { columns, missing, review, blocked } = useMemo(() => exportSelection(options, available), [available, options]);
  useLayoutEffect(() => {
    onValidityChange(blocked);
    return () => onValidityChange(false);
  }, [blocked, onValidityChange]);
  const [expanded, expand] = useState<boolean>();
  const [index, select] = useState(0);
  const [grid, showGrid] = useState<boolean>();
  const root = useMemo(() => (ready ? readJsonPreview(input) : null), [ready, input]);
  const sheet = useMemo(() => {
    if (!ready || !output || output.length > 4_000_000) return;
    try {
      const data = delimitedRows(output, options, true);
      if (objects.length && data.rows.length + 1 === objects.length && output.endsWith('\n')) {
        data.rows.push(['']);
        const line = output.split('\n').length;
        data.lines.push({ first: line, last: line });
      }
      return data;
    } catch {
      return;
    }
  }, [ready, output, options, objects.length]);
  useEffect(() => {
    expand(undefined);
    showGrid(undefined);
    select(0);
  }, [input]);
  const kind = options.delimiter === 'tab' ? 'TSV' : 'CSV';
  const table = !!sheet && (grid ?? objects.length > 1);
  const sourceOpen = !ready || !table || (expanded ?? objects.length <= 5);
  const selected = root?.children[index]?.node;
  const first = selected ? input.slice(0, selected.start).split('\n').length : undefined;
  const end = first && selected ? first + selected.raw.split('\n').length - 1 : undefined;
  const line = sheet?.lines[index];
  function reveal() {
    expand(true);
    focusDocument('input', selected?.start);
  }
  const collapse =
    table && sourceOpen ? (
      <button className="text-button" onClick={() => expand(false)}>
        收起源码
      </button>
    ) : null;
  const view = sheet && (
    <button className="text-button" onClick={() => showGrid(!table)}>
      {table ? '仅看源码' : '展开表格'}
    </button>
  );
  const additional = ready && (
    <div className="rp-line sheet-caption">
      <strong>{sheetFilename(options, task.fileName || task.originFile)}</strong>
      <span className="rp-scope">{window.devkitDesktop ? '另存时选择位置' : '浏览器下载'}</span>
      <span className="rp-scope">{objects.length.toLocaleString()} 条记录</span>
      <button type="button" className="text-button" onClick={reveal}>
        <PencilLine size={14} />
        编辑原文
      </button>
      {collapse}
      <span className="rp-end rp-scope">
        {columns.length} 个导出列 · {kind}
      </span>
      <button className="text-button" onClick={() => void download()}>
        <Download size={14} />
        另存 {kind}
      </button>
    </div>
  );
  return (
    <DocumentFrame
      accept=".json,.txt"
      outputLabel={ready ? kind + ' 结果' : '转为 ' + kind}
      allowLayout={sourceOpen}
      commands={additional}
      settings={
        <>
          <Delimiter />
          <label>
            <input
              type="checkbox"
              checked={options.excelSafe !== 'off'}
              disabled={busy}
              onChange={(e) => option({ excelSafe: e.target.checked ? 'on' : 'off' }, ready)}
            />
            公式转义
          </label>
          <ExportMarkers />
          {options.excelSafe === 'off' && <small className="rp-scope">保留公式原文</small>}
        </>
      }
      onShow={(side) => {
        if (side === 'input') {
          reveal();
          return true;
        }
      }}
      hidePrevious
      description={
        <div data-block-run={blocked}>
          {task.status === 'stale' && !blocked && (
            <div className="rp-line stale-banner">上次结果待更新，请核对导出列及顺序后重新生成。</div>
          )}
          <ExportColumns columns={columns} available={available} missing={missing} review={review} />
        </div>
      }
      help={
        <p>
          拖动列名，或在列名上按 Alt 与左右方向键调整顺序。启用公式转义时，为形如公式的文本添加单引号。表格中的缺失、null
          和空字符串提示不会写入文件。
        </p>
      }
    >
      {sheet && table && (
        <SheetPreview
          title="导出预览"
          sheet={sheet}
          kind={kind}
          selected={index}
          select={select}
          objects={objects}
          columns={columns}
          actions={view}
        />
      )}
      <DocumentPair single={!ready}>
        <DocumentCode
          side="input"
          hidden={!sourceOpen}
          title="JSON 原文"
          language="json"
          highlight={first}
          highlightEnd={end}
          placeholder="粘贴或拖入 JSON 对象数组"
          onCursor={(offset) => {
            const index = root?.children.findIndex(({ node }) => node.start <= offset && offset < node.end);
            if (index != null && index >= 0) select(index);
          }}
        />
        {ready && (
          <DocumentCode
            side="output"
            title={kind + ' 导出文本'}
            language="text"
            hidden={!sourceOpen}
            actions={!table && !maximized ? view : undefined}
            highlight={line?.first}
            highlightEnd={line?.last}
            footer={
              <>
                <span>
                  {objects.length.toLocaleString()} 条记录 · {columns.length} 列 · {kind}
                </span>
                <span className="rp-end">公式转义{options.excelSafe === 'off' ? '已关闭' : '已开启'}</span>
              </>
            }
          />
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
