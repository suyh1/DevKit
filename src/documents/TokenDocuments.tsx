import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Search, ShieldAlert } from 'lucide-react';
import { JsonTree } from '../JsonViewer';
import { ReportCard, usePages } from '../analysis/ReportControls';
import { TextInput } from '../TextControl';
import SegmentedControl from '../SegmentedControl';
import type { JsonNode } from '../result-model';
import { DocumentFrame } from './DocumentFrame';
import DocumentCode from './DocumentCode';
import { useDocuments } from './document-context';
import { useDisclosure } from './PrivateFields';
import { tokenSections, tokenRows } from './token-claims';
import './token.css';

function ClaimSection({
  node,
  title,
  query,
  tree,
  dates,
}: {
  node: JsonNode;
  title: string;
  query: string;
  tree: boolean;
  dates?: Map<string, string>;
}) {
  const { copy } = useDocuments();
  const local = useMemo(() => new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23', timeZoneName: 'shortOffset',
  }), []);
  const rows = useMemo(() => tokenRows(node, query, dates), [node, query, dates]);
  const pages = usePages(rows, 50, query, title);
  return (
    <ReportCard
      title={title}
      className="jwt-section"
      actions={
        <button
          type="button"
          className="text-button"
          aria-label={'复制 ' + title}
          onClick={() => void copy(node.raw)}
        >
          <Copy size={14} />
          复制
        </button>
      }
      footer={
        !tree && dates ? (
          <>
            <span>
              {rows.length} 个声明{query ? '匹配' : ''}
            </span>
            {pages.pager}
          </>
        ) : (
          !tree && pages.pager
        )
      }
    >
      {tree ? (
        <div className="structured-preview json-viewer">
          <JsonTree node={node} query={query} onCopy={copy} />
        </div>
      ) : (
        <div className="jwt-rows">
          {!rows.length && <p role="status">{query ? '没有匹配字段' : '没有字段'}</p>}
          {pages.visible.map((row) => (
            <div key={row.index} className="jwt-row">
              <span>{row.index}</span>
              <code>{row.key || '""'}</code>
              <div>
                <code>{row.display}</code>
                {row.when && (
                  <span className="jwt-utc">
                    {row.key === 'iat' ? '签发' : row.key === 'exp' ? '到期' : '生效'} ·{' '}
                    {row.when.endsWith('Z')
                      ? row.when.replace('T', ' ').replace(/(?:\.000)?Z$/, ' UTC')
                      : row.when}
                    {row.when.endsWith('Z') && Number.isFinite(Date.parse(row.when)) && (
                      <span className="jwt-utc">本地 · {local.format(new Date(row.when))}</span>
                    )}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={'复制 ' + title + ' 字段 ' + row.key}
                onClick={() => void copy(row.raw)}
              >
                <Copy size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </ReportCard>
  );
}

function TokenReport({ result }: { result: ReturnType<typeof tokenSections> }) {
  const [mode, setMode] = useState('fields');
  const [query, search] = useState('');
  const deferred = useDeferredValue(query.trim().toLowerCase());
  return (
    <div tabIndex={-1} className="jwt-claims output-card">
      <div className="rp-line jwt-filter">
        <SegmentedControl
          label="令牌视图"
          value={mode}
          options={[
            { value: 'fields', label: '分区' },
            { value: 'tree', label: 'JSON 字段树' },
          ]}
          onChange={setMode}
        />
        <label className="rp-line rp-end">
          <Search size={14} />
          <TextInput
            aria-label="搜索令牌字段或值"
            type="search"
            placeholder="搜索字段或值"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      </div>
      <div className="jwt-parts">
        <ClaimSection title="Header" node={result.header} query={deferred} tree={mode === 'tree'} />
        <ClaimSection
          title="Payload"
          node={result.payload}
          query={deferred}
          tree={mode === 'tree'}
          dates={result.dates}
        />
      </div>
    </div>
  );
}

export default function TokenDocuments() {
  const { task, ready, maximized, copy } = useDocuments();
  const root = useRef<HTMLSpanElement>(null);
  const [expanded, toggle] = useDisclosure(root, task.revision);
  const result = useMemo(() => {
    if (!ready) return;
    try {
      return tokenSections(task.output);
    } catch {
      return undefined;
    }
  }, [task.output, ready]);
  const marks = useMemo(() => {
    const from = task.input.indexOf('.') + 1,
      to = task.input.indexOf('.', from);
    return from && to > from && result ? [{ from, to, active: true }] : undefined;
  }, [result, task.input]);
  return (
    <DocumentFrame
      inputLabel="原始令牌"
      outputLabel={ready ? '查看声明' : '解码令牌'}
      settings={
        <>
          <span ref={root} className="rp-line jwt-warning">
            <ShieldAlert size={16} />
            仅解码 · 签名未验证
          </span>
          {result && (
            <button type="button" className="text-button" aria-expanded={expanded} onClick={toggle}>
              {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              {expanded ? '收起签名' : '展开签名'}
            </button>
          )}
          <span className="jwt-note">未验证有效期或可信性</span>
        </>
      }
    >
      {expanded && result && !maximized && (
        <div className="report-card jwt-signature">
          <div className="rp-line">
            <strong>Signature · 未验证</strong>
            {!!result.signature && (
              <button
                type="button"
                className="text-button rp-end"
                onClick={() => void copy(result.signature)}
              >
                <Copy size={14} />
                复制签名
              </button>
            )}
          </div>
          <code>{result.signature || '无签名内容'}</code>
        </div>
      )}
      <DocumentCode
        side="input"
        title="JWT 令牌"
        subtitle={maximized ? <span className="jwt-warning">仅解码 · 签名未验证</span> : undefined}
        extraClass="jwt-token"
        marks={marks}
        placeholder="粘贴令牌，可保留 Bearer 前缀"
        preserveLineEndings
        actions={
          <button
            type="button"
            className="text-button"
            disabled={!task.input}
            onClick={() => void copy(task.input)}
          >
            <Copy size={14} />
            复制原始令牌
          </button>
        }
      />
      {ready && (
        <div hidden={!!maximized}>
          {result ? <TokenReport result={result} /> : <p role="alert">无法读取声明，请重新解码原始令牌。</p>}
        </div>
      )}
    </DocumentFrame>
  );
}
