import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, FileUp } from 'lucide-react';
import { TextInput } from '../TextControl';
import SegmentedControl from '../SegmentedControl';
import { JsonViewer } from '../JsonViewer';
import { readJsonPreview } from '../json-view-model';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { describeLines, delimitedRows, resultTypes } from './sheet-preview';
import { SheetPreview } from './SheetPreview';

export function Delimiter() {
  const {
    task: { options },
    option,
    ready,
    busy,
  } = useDocuments();
  return (
    <SegmentedControl
      label="分隔符"
      value={options.delimiter}
      disabled={busy}
      options={[
        { value: 'comma', label: '逗号 CSV' },
        { value: 'tab', label: '制表符 TSV' },
      ]}
      onChange={(value) => option({ delimiter: value }, ready)}
    />
  );
}

export default function CsvImportDocuments() {
  const { task, option, ready, busy, onRun, onCancel, focusDocument, copy, inputFile, maximized } = useDocuments();
  const { input, output, options } = task;
  const [view, show] = useState<string>();
  const [index, select] = useState<number>();
  const [source, expand] = useState(true);
  const [keep, update] = useState(options.keepColumns ?? '');
  const selectHeader = useRef<HTMLInputElement>(null);
  const header = options.headers !== 'none';
  const infer = options.types === 'infer';
  const [field, setField] = useState<number>();
  useEffect(() => {
    update(options.keepColumns ?? '');
  }, [options.keepColumns]);
  useEffect(() => {
    select(undefined);
    setField(undefined);
    show(undefined);
    expand(true);
  }, [input]);
  const sheet = useMemo(() => {
    if (!ready || input.length > 2_000_000 || output.length > 4_000_000) return;
    try {
      const data = delimitedRows(input, options);
      if (data.headers.length > 2000) return;
      const types = resultTypes(output, data.headers, header);
      return { ...data, types, multiple: data.lines.findIndex((v) => v.first !== v.last) };
    } catch {
      return;
    }
  }, [input, output, options, ready, header]);
  const root = useMemo(() => (ready ? readJsonPreview(output) : null), [output, ready]);
  const selected = Math.min(index ?? Math.max(sheet?.multiple ?? -1, 0), Math.max((sheet?.rows.length ?? 1) - 1, 0));
  const lines = sheet?.lines[selected];
  const compact = sheet?.rows.length === 1 && sheet.multiple < 0;
  const current = !sheet ? 'json' : view === 'tree' && !root ? 'json' : (view ?? (compact ? 'json' : 'table'));
  const table = current === 'table';
  const settings = (
    <>
      <button className="secondary-button" disabled={busy} onClick={() => inputFile.current?.click()}>
        <FileUp size={15} />
        打开文件
      </button>
      <Delimiter />
      <label>
        <input
          ref={selectHeader}
          type="checkbox"
          checked={header}
          disabled={busy}
          onChange={(e) => option({ headers: e.target.checked ? 'first' : 'none' }, ready)}
        />
        首行作为表头
      </label>
      <select
        value={options.types}
        aria-label="类型策略"
        disabled={busy}
        onChange={(e) => option({ types: e.target.value }, ready)}
      >
        <option value="strings">全部字符串</option>
        <option value="infer">推断类型</option>
      </select>
      {infer && (
        <form
          className="rp-line sheet-columns"
          onSubmit={(e) => {
            e.preventDefault();
            option({ keepColumns: keep }, ready);
          }}
        >
          <label>
            保留字符串列号
            <TextInput placeholder="如 1,3" disabled={busy} value={keep} onChange={(e) => update(e.target.value)} />
          </label>
          <button type="submit" className="text-button" disabled={busy || keep === (options.keepColumns ?? '')}>
            应用列号
          </button>
        </form>
      )}
    </>
  );
  const switcher = sheet && (
    <SegmentedControl
      label="转换预览"
      options={[
        ...(!maximized ? [{ value: 'table', label: '表格' }] : []),
        ...(root ? [{ value: 'tree', label: '结构' }] : []),
        { value: 'json', label: 'JSON' },
      ]}
      value={current}
      onChange={(value) => {
        show(value);
        setField(undefined);
      }}
    />
  );
  function reveal(row: number) {
    select(row);
    expand(true);
    focusDocument('input');
  }
  function jumpOutput() {
    if (table) {
      const root = selectHeader.current?.closest('.document-desk')?.querySelector<HTMLElement>('.sheet-preview');
      root?.focus({ preventScroll: true });
      root?.scrollIntoView({ block: 'start' });
    } else focusDocument('output');
  }
  const inputPane = (
    <DocumentCode
      side="input"
      title={table ? '源文件对照' : '源文件'}
      language="text"
      placeholder="粘贴 CSV、TSV 或拖入表格文件"
      hidden={table && !source}
      hideTools
      highlight={lines?.first}
      highlightEnd={lines?.last}
      onCursor={(_from, _to, line) => {
        const item = sheet?.lines.findIndex((i) => i.first <= line && i.last >= line);
        if (item !== undefined && item >= 0) {
          select(item);
          setField(root?.children[item]?.node.start);
        }
      }}
      footer={
        lines ? (
          <span>
            记录 {selected + 1} · {describeLines(lines)}
          </span>
        ) : undefined
      }
      actions={
        table && !maximized && (
          <button className="text-button" onClick={() => expand(false)}>
            收起原文
          </button>
        )
      }
    />
  );
  const pick = (pointer: string) => {
    const value = /^\/(\d+)/.exec(pointer);
    if (value) select(+value[1]);
  };
  const entry = root?.children[selected]?.node;
  const line = entry ? output.slice(0, entry.start).split('\n').length : undefined;
  const short = compact && current === 'json' && view === undefined && output.length <= 600;
  const body =
    current === 'tree' && root ? (
      <JsonViewer
        key={output.length}
        node={root}
        text={output}
        treeOnly
        externalCopy
        onCopy={copy}
        initialPointer={'/' + selected}
        selectedStart={field}
        onInspect={(item) => {
          if (item) pick(item.pointer);
        }}
      />
    ) : short ? (
      <button className="sheet-inline-json" title="展开完整 JSON" onClick={() => show('json')}>
        <code>{JSON.stringify(JSON.parse(output))}</code>
        <ArrowDown size={14} />
      </button>
    ) : null;
  return (
    <DocumentFrame
      settings={settings}
      accept=".csv,.tsv,.txt"
      inputLabel="表头设置"
      outputLabel="JSON 结果"
      allowLayout={!table}
      onShow={(side) => {
        if (side === 'input' && !source) expand(true);
      }}
      help={<p>推断会保留 001 等带前导零的文本。要固定某列为字符串，请从 1 开始填写列号，以逗号分隔。</p>}
      footer={
        <>
          <button onClick={() => selectHeader.current?.focus()}>表头设置</button>
          <button onClick={() => reveal(selected)}>原文</button>
          {task.status === 'running' ? (
            <button onClick={onCancel}>取消处理</button>
          ) : (
            <button disabled={busy} onClick={ready ? jumpOutput : onRun}>
              {ready ? '结果' : '转为 JSON'}
            </button>
          )}
        </>
      }
    >
      {table && sheet && (
        <SheetPreview
          title="转换预览"
          sheet={sheet}
          kind="JSON"
          selected={selected}
          select={select}
          types={sheet.types}
          actions={switcher}
          toSource={reveal}
        />
      )}
      {table && !source && (
        <button className="text-button sheet-open" onClick={() => reveal(selected)}>
          展开原文 · {describeLines(lines)}
        </button>
      )}
      <DocumentPair single={!ready || table}>
        {inputPane}
        {ready && !table && (
          <DocumentCode
            title="转换结果"
            side="output"
            language="json"
            actions={switcher}
            body={body}
            highlight={line}
            footer={
              <>
                <span>
                  {sheet ? sheet.rows.length.toLocaleString() + ' 条记录 · ' + sheet.headers.length + ' 列' : '整份 JSON'}
                </span>
                {sheet && sheet.headers.length <= 5 && (
                  <span className="rp-scope">{sheet.headers.map((v, i) => v + ' · ' + sheet.types[i]).join('　')}</span>
                )}
                {short && (
                  <button className="text-button rp-end" onClick={() => show('json')}>
                    展开 JSON
                  </button>
                )}
              </>
            }
          />
        )}
      </DocumentPair>
    </DocumentFrame>
  );
}
