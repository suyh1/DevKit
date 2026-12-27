import { useMemo, useState, useEffect, useId } from 'react';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { nginxFields, parseNginx, type NginxNode } from '../shared/nginx.mjs';
import { TextInput } from './TextControl';
import { MotionDetails } from './Motion';
import NginxHelpTip from './NginxHelpTip';
import { directiveHint } from './nginx-help';
import type { ArgumentChanges } from './nginx-arguments';
import { dirname } from './nginx-presentation';

export type ArgumentDraft = { value: string; error?: string };
export type FieldEditor = {
  structureLocked: boolean;
  active: number | undefined;
  target?: number;
  focus: (node: NginxNode, parent: string) => void;
  drafts: Map<string, ArgumentDraft>;
  pending: (value: boolean) => void;
  changes?: ArgumentChanges;
  commit: (node: NginxNode, value: string) => void;
};
function ArgumentField({
  node,
  field,
  editor,
  parent = '',
  paths,
}: {
  node: NginxNode;
  field: string;
  editor: FieldEditor;
  parent?: string;
  paths: { prefix: string; main: string };
}) {
  const [draft, setDraft] = useState(() => editor.drafts.get(field));
  const saved = editor.changes?.get(node.id)?.value ?? node.args;
  const value = draft?.value ?? saved,
    error = draft?.error;
  const hintId = useId(),
    help = directiveHint(node, parent);
  function update(next?: ArgumentDraft) {
    if (next) editor.drafts.set(field, next);
    else editor.drafts.delete(field);
    editor.pending(editor.drafts.size > 0);
    setDraft(next);
  }
  function commit() {
    if (!draft) return;
    try {
      editor.commit(node, value);
      update();
    } catch (failure) {
      update({ value, error: (failure as Error).message });
    }
  }
  return (
    <label className="ng-argument">
      <span>
        {node.name === 'server' && !node.block && parent.split('/').at(-1) === 'upstream'
          ? '后端节点地址'
          : nginxFields[node.name]?.[0] || (node.block ? '匹配参数' : '指令参数')}{' '}
        <span className="ng-argument-tools">
          <small>第 {node.line} 行</small>
          <NginxHelpTip id={hintId} label={`${node.name} 填写提示`}>
            {help.detail}
            {help.example && (
              <p>
                示例参数：<code>{help.example}</code>
              </p>
            )}
            {help.base && (
              <p>
                可填绝对路径；相对路径基于{help.base === 'prefix' ? '运行目录' : '主配置所在目录'}：
                <code>{help.base === 'prefix' ? paths.prefix : dirname(paths.main)}</code>。
              </p>
            )}
          </NginxHelpTip>
        </span>
      </span>
      <TextInput
        data-node={node.id}
        onFocus={() => editor.focus(node, field)}
        aria-label={`${node.name} 第${node.line}行`}
        aria-describedby={hintId}
        title={help.detail}
        placeholder={
          help.example || (node.block && node.name === 'server' ? '通常留空，在子项中配置服务' : '填写参数，保留原始 Nginx 语法')
        }
        value={value}
        spellCheck={false}
        onChange={(event) => update(event.target.value === saved ? undefined : { value: event.target.value })}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
          if (event.key === 'Escape') update();
        }}
        aria-invalid={!!error}
      />
      {error && <small className="ng-error">{error}（Esc 恢复此字段）</small>}
    </label>
  );
}

export type FieldResult = { nodes: NginxNode[]; error: string };

function parseFields(source: string): FieldResult {
  try {
    return { nodes: parseNginx(source), error: '' };
  } catch (failure) {
    return { nodes: [], error: (failure as Error).message };
  }
}

export function useConfigFields(source: string | null) {
  const background = source !== null && source.length >= 32768 && typeof Worker !== 'undefined';
  const [completed, setCompleted] = useState<{ source: string; fields: FieldResult }>();
  useEffect(() => {
    if (!background || source === null) {
      setCompleted(undefined);
      return;
    }
    let live = true,
      worker: Worker | undefined;
    const finish = (fields: FieldResult) => {
      worker?.terminate();
      if (live) setCompleted({ source, fields });
    };
    try {
      worker = new Worker(new URL('./nginx-parse.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<FieldResult>) => finish(event.data);
      worker.onerror = (event) => {
        event.preventDefault();
        if (live) finish(parseFields(source));
      };
      worker.postMessage(source);
    } catch {
      finish(parseFields(source));
    }
    return () => {
      live = false;
      worker?.terminate();
    };
  }, [source, background]);
  return useMemo(
    () =>
      source === null
        ? undefined
        : background
          ? completed?.source === source
            ? completed.fields
            : undefined
          : parseFields(source),
    [source, background, completed],
  );
}

export function ConfigTree({
  nodes,
  source,
  editor,
  add,
  remove,
  query,
  paths,
  parent = '',
  depth = 0,
  address = '',
}: {
  nodes: NginxNode[];
  source: string;
  editor: FieldEditor;
  add: (parent: NginxNode) => void;
  remove: (node: NginxNode) => void;
  address?: string;
  query: string;
  paths: { prefix: string; main: string };
  parent?: string;
  depth?: number;
}) {
  const [limit, setLimit] = useState(100);
  const [visited, setVisited] = useState<Set<number>>(() => new Set());
  // Argument edits shift offsets. Sibling positions remain stable, even
  // with repeated directives and a filter hiding preceding siblings.
  const searchable = !!query;
  const segments = useMemo(
    () => (searchable ? nodes.map((node) => source.slice(node.start, node.end).toLowerCase()) : null),
    [nodes, source, searchable],
  );
  const matches = useMemo(() => segments?.flatMap((text, index) => (text.includes(query) ? [index] : [])), [segments, query]);
  const count = matches?.length ?? nodes.length;
  const expandTo = editor.target;
  const targetIndex = expandTo === undefined ? -1 : nodes.findIndex((node) => node.start <= expandTo && expandTo < node.end);
  const visible = Math.max(limit, targetIndex + 1);
  return (
    <div className="ng-tree">
      {Array.from({ length: Math.min(visible, count) }, (_, row) => {
        const index = matches?.[row] ?? row,
          node = nodes[index],
          field = address + '/' + index;
        if (node.block) {
          const title =
            node.name === 'server'
              ? node.children
                  .filter((item) => ['listen', 'server_name'].includes(item.name))
                  .map((item) => item.args)
                  .join(' · ')
              : node.args;
          const expanded = !!query || depth < 2 || index === targetIndex;
          return (
            <MotionDetails
              className="ng-block"
              data-current={editor.active === node.id}
              key={index}
              open={expanded}
              onToggle={(event) => {
                if (event.currentTarget.open && !visited.has(index)) setVisited((old) => new Set(old).add(index));
              }}
            >
              <summary data-node={node.id} onFocus={() => editor.focus(node, field)} onClick={() => editor.focus(node, field)}>
                <small className="ng-line">{node.line}</small>
                <ChevronRight size={14} />
                <strong>{node.name}</strong>
                <span>{title || '配置块'}</span>
                <small>{node.children.length} 项</small>
              </summary>
              <div className="ng-block-body">
                {!['http', 'events', 'stream', 'types'].includes(node.name) && (
                  <ArgumentField node={node} field={field} editor={editor} paths={paths} parent={parent} />
                )}
                {(expanded || visited.has(index)) && (
                  <ConfigTree
                    nodes={node.children}
                    source={source}
                    address={field}
                    editor={editor}
                    add={add}
                    remove={remove}
                    query={query}
                    paths={paths}
                    parent={[parent, node.name].filter(Boolean).join('/')}
                    depth={depth + 1}
                  />
                )}
                <div className="ng-actions">
                  {editor.active === node.id && (
                    <button className="text-button" disabled={editor.structureLocked} onClick={() => add(node)}>
                      <Plus size={13} />
                      添加指令 / 子块
                    </button>
                  )}
                  <button className="text-button" disabled={editor.structureLocked} onClick={() => remove(node)}>
                    <Trash2 size={13} />
                    删除配置块
                  </button>
                </div>
              </div>
            </MotionDetails>
          );
        }
        return (
          <div className="ng-directive" key={index}>
            <small className="ng-line">{node.line}</small>
            <code>{node.name}</code>
            <ArgumentField node={node} field={field} editor={editor} paths={paths} parent={parent} />
            <button
              className="icon-button"
              disabled={editor.structureLocked}
              aria-label={`删除 ${node.name} 第${node.line}行`}
              onClick={() => remove(node)}
            >
              <Trash2 size={13} />
            </button>
          </div>
        );
      })}
      {count > visible && (
        <button className="text-button" onClick={() => setLimit(visible + 100)}>
          显示更多字段（还剩 {count - visible} 项）
        </button>
      )}
    </div>
  );
}
