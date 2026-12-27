import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, LocateFixed, Trash2 } from 'lucide-react';
import { readJsonPreview, jsonPointerSelection } from '../json-view-model';
import { RecordDetail, usePages } from '../analysis/ReportControls';
import { DocumentFrame, DocumentPair } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode, { EditorBody } from './DocumentCode';
import { schemaFields, schemaProblems, presence, type SchemaField } from './schema-fields';
import { lineIndex } from './source-range';
import SegmentedControl from '../SegmentedControl';
import { changeToolOption } from '../workbench';

function SchemaList({
  rows,
  selected,
  change,
  locate,
}: {
  rows: SchemaField[];
  selected?: SchemaField;
  change: (row: SchemaField) => void;
  locate: (node: { start: number }) => void;
}) {
  const [collapsed, toggle] = useState(new Set<string>());
  const shown = useMemo(() => {
    const hide = new Set(collapsed);
    return rows.filter((row) => {
      if (!row.parent || !hide.has(row.parent)) return true;
      hide.add(row.id);
      return false;
    });
  }, [rows, collapsed]);
  const pages = usePages(shown, 80, undefined, '字段');
  const [sample, view] = useState(0);
  const value = selected?.values[sample] ?? selected?.values[0];
  return (
    <div className="schema-fields">
      <div className="schema-rows">
        {pages.visible.map((row) => (
          <div
            className="rp-line"
            key={row.id}
            style={{ paddingInlineStart: 10 + Math.min(row.depth, 8) * 17 }}
            data-selected={row.id === selected?.id}
          >
            {row.nested ? (
              <button
                className="icon-button"
                aria-label={(collapsed.has(row.id) ? '展开 ' : '折叠 ') + row.name}
                aria-expanded={!collapsed.has(row.id)}
                onClick={() => {
                  const changed = new Set(collapsed);
                  if (changed.has(row.id)) changed.delete(row.id);
                  else {
                    changed.add(row.id);
                    change(row);
                    view(0);
                  }
                  toggle(changed);
                }}
              >
                {collapsed.has(row.id) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
              </button>
            ) : (
              <span className="schema-leaf" />
            )}
            <button
              className="schema-name"
              type="button"
              aria-label={row.path}
              aria-pressed={row.id === selected?.id}
              onClick={() => {
                change(row);
                view(0);
              }}
            >
              <code>{row.name || '空键名'}</code>
              <small>{row.type}</small>
              <span className="rp-end" data-required={row.required}>
                {row.required ? '必填' : '可选'}
              </span>
            </button>
          </div>
        ))}
      </div>
      {pages.pager}
      {selected && (
        <div className="schema-cause rp-line">
          <div>
            <code>{selected.path}</code>
            {!selected.required && <p>{presence(selected)}</p>}
          </div>
          {selected.values.length > 1 && (
            <select value={sample} aria-label="字段出现位置" onChange={(e) => view(+e.target.value)}>
              {selected.values.map((occurrence, i) => (
                <option key={i} value={i}>
                  样本 {occurrence.sample}
                </option>
              ))}
            </select>
          )}
          {value && (
            <button type="button" className="text-button rp-end" onClick={() => locate(value.node)}>
              <LocateFixed size={14} />
              定位样本
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function SchemaDocuments() {
  const { task, ready, edit, option, copy, busy, focusDocument } = useDocuments();
  const { input, output, options } = task;
  const validating = options.mode === 'validate';
  const [generated, remember] = useState(!validating && ready ? output : '');
  const [review, reviewLast] = useState(false);
  const [path, setPath] = useState('');
  const [active, setOffset] = useState<number>();
  const [mode, setMode] = useState('tree');
  const root = useMemo(() => readJsonPreview(input), [input]);
  const locations = useMemo(() => lineIndex(input), [input]);
  const rows = useMemo(() => {
    if (!root || validating || !ready) return [];
    try {
      return schemaFields(root, output);
    } catch {
      return [];
    }
  }, [validating, root, ready, output]);
  useEffect(() => {
    if (!validating && ready) remember(output);
  }, [validating, ready, output]);
  useEffect(() => {
    setOffset(undefined);
    setPath('');
    setMode('tree');
  }, [input]);
  const selected = rows.find((row) => row.path === path) ?? rows.find((row) => !row.required) ?? rows[0];
  const location = active ?? selected?.values[0]?.node.start;
  const selection = location === undefined ? undefined : locations.line(location);
  const matches = !!generated && options.schema === generated;
  useEffect(()=>{if(validating&&!matches){setOffset(undefined);setPath('')}},[options.schema,validating,matches]);
  const message = validating && ready ? output.split('\n') : [];
  function locate({ start }: { start: number }) {
    setOffset(start);
    focusDocument('input', start);
  }
  function useDefinition(run = false) {
    if (selected) {
      setPath(selected.path);
      setOffset(selected.values[0]?.node.start);
    }
    edit(
      {
        options: {
          ...options,
          schema: validating ? generated : output,
          mode: 'validate',
          targetFileName: '',
          targetEncoding: '',
        },
      },
      run,
    );
  }
  const actions = (
    <SegmentedControl
      label="定义视图"
      value={mode}
      options={[
        { value: 'tree', label: '字段' },
        { value: 'source', label: '源码' },
      ]}
      onChange={setMode}
    />
  );
  const settings = (
    <>
      <SegmentedControl
        label="处理方式"
        value={options.mode}
        disabled={busy}
        options={[
          { value: 'infer', label: '生成定义' },
          { value: 'validate', label: '校验样本' },
        ]}
        onChange={(mode) => {
          if (mode === 'validate' && !options.schema && ready) useDefinition();
          else edit(changeToolOption(task, 'mode', mode));
        }}
      />
      {validating && (
        <span className="rp-scope">
          {matches
            ? '来自上一次推断'
            : options.targetFileName
              ? '来自定义文件'
              : options.schema
                ? '当前编辑定义'
                : '等待输入定义'}
        </span>
      )}
      {validating && generated && (
        <button className="text-button" onClick={() => reviewLast(true)}>
          回看上次推断
        </button>
      )}
      {validating && !matches && generated && (
        <button className="secondary-button" disabled={busy} onClick={() => useDefinition()}>
          带入上次推断
        </button>
      )}
      {!validating && ready && (
        <button className="secondary-button" onClick={() => useDefinition(true)}>
          使用定义校验
        </button>
      )}
    </>
  );
  const definition = validating ? (
    <DocumentCode
      side="target"
      title="校验定义"
      language="json"
      value={options.schema || ''}
      label="JSON Schema"
      onChange={(schema) => option({ schema, targetFileName: '', targetEncoding: '' })}
      actions={
        <button
          className="text-button"
          type="button"
          disabled={busy || !options.schema}
          onClick={() => {
            edit({ options: { ...options, schema: '', targetFileName: '', targetEncoding: '' } });
            focusDocument('target');
          }}
        >
          <Trash2 size={14} />
          清空定义
        </button>
      }
      placeholder="输入或导入 Draft 2020-12 JSON Schema"
    />
  ) : (
    ready && (
      <DocumentCode
        side="output"
        title="当前推断定义"
        language="json"
        actions={!!rows.length && actions}
        label="推断的 JSON Schema"
        body={
          mode === 'tree' && rows.length ? (
            <SchemaList
              rows={rows}
              selected={selected}
              change={(row) => {
                setPath(row.path);
                setOffset(row.values[0]?.node.start);
              }}
              locate={locate}
            />
          ) : null
        }
        footer={
          rows.length ? (
            <span>
              共 {rows.length} 个字段 · {rows.filter((row) => !row.required).length} 个可选
            </span>
          ) : undefined
        }
      />
    )
  );
  return (
    <DocumentFrame
      accept=".json,.txt"
      allowLayout
      inputLabel="样本"
      second={validating ? '定义' : undefined}
      outputLabel={ready ? (validating ? '校验报告' : '推断定义') : validating ? '校验样本' : '推断 Schema'}
      settings={settings}
      problem={
        validating && task.error?.startsWith('Schema') && <button onClick={() => focusDocument('target')}>返回定义</button>
      }
    >
      <DocumentPair single={!ready && !validating}>
        <DocumentCode
          side="input"
          title="JSON 样本"
          language="json"
          highlight={selection}
          placeholder="粘贴 JSON 样本或拖入文件"
          footer={
            selection ? (
              <>
                <span>第 {selection} 行</span>
                <code className="doc-element-path">{path || selected?.path}</code>
              </>
            ) : undefined
          }
        />
        {definition}
      </DocumentPair>
      {ready && validating && (
        <section className="report-card output-card schema-result" tabIndex={-1}>
          <header className="rp-line">
            <h2>{message[0]}</h2>
            <small>{matches ? '使用上次推断的定义' : '使用当前校验定义'}</small>
            <button className="text-button rp-end" onClick={() => copy(output)}>
              复制报告
            </button>
          </header>
          {schemaProblems(message.slice(1)).map(({issue,pointer}, i) => {
            const location = root && pointer !== undefined ? jsonPointerSelection(root, pointer) : undefined;
            return (
              <div className="rp-line schema-issue" key={i}>
                <code>{issue}</code>
                {location && (
                  <button
                    type="button"
                    className="text-button rp-end"
                    onClick={() => {
                      locate(location);
                      setPath(pointer || '$');
                    }}
                  >
                    定位问题 {i + 1}
                  </button>
                )}
              </div>
            );
          })}
          {matches && path && active != null && (
            <div className="rp-line schema-issue">
              <code>{path}</code>
              <button className="text-button" onClick={() => locate({ start: active })}>
                返回此字段
              </button>
            </div>
          )}
        </section>
      )}
      {review && (
        <RecordDetail title="上一次推断的定义" subtitle="只读回看，当前样本与校验定义保持不变。" close={() => reviewLast(false)}>
          <EditorBody className="patch-editor" label="上一次推断的 JSON Schema" language="json" value={generated} readOnly />
        </RecordDetail>
      )}
    </DocumentFrame>
  );
}
