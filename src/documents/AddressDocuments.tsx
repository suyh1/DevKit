import { useLayoutEffect, useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import { ReportCard, usePages } from '../analysis/ReportControls';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import { DocumentFrame } from './DocumentFrame';
import { addressParts, parameters, parameterName, parameterValue } from './query-links';
import { editorPositions, type Span } from './codec-links';
import './query.css';

type Parsed = {
  href: string;
  protocol: string;
  origin: string;
  hostname: string;
  port: string;
  pathname: string;
  username: string;
  password: string;
  search: string;
  hash: string;
  query: { name: string; value: string }[];
};
const properties = {
  protocol: '协议',
  hostname: '主机',
  port: '端口',
  pathname: '路径',
  hash: '片段',
  search: '查询串',
};
type Attribute = keyof typeof properties;
export default function AddressDocuments() {
  const { task, ready, copy, focusDocument, maximized, onSend, busy, onRun } = useDocuments();
  const { input, output } = task;
  const parsed = useMemo<Parsed | undefined>(() => (ready ? JSON.parse(output) : undefined), [ready, output]);
  const parts = useMemo(() => addressParts(input), [input]);
  const positions = useMemo(() => editorPositions(input), [input]);
  const [raw, showRaw] = useState(false);
  const [details, expand] = useState(false);
  const [picked, select] = useState<Span>();
  const rows = useMemo(() => {
    if (!parsed?.query.length) return [];
    return parameters(input, true).map((r, i) => {
      const normalized = parsed.query[i];
      return normalized ? { ...r, key: normalized.name, value: normalized.value } : r;
    });
  }, [parsed, input]);
  const pages = usePages(rows, 24, input, '查询参数');
  const marks = useMemo(() => (picked && parsed ? positions.marks(picked) : undefined), [positions, picked, parsed]);
  useLayoutEffect(() => {
    select(undefined);
    if (!ready) {
      showRaw(false);
      expand(false);
    }
  }, [ready]);
  function locate(span?: Span) {
    if (!span) return;
    select(span);
    focusDocument('input', positions.doc(span.from));
  }
  function copyButton(label: string, value: string, full = false) {
    return (
      <button
        type="button"
        className={full ? 'text-button' : 'icon-button'}
        title={'复制' + label}
        aria-label={'复制' + label}
        onClick={() => copy(value)}
      >
        <Copy size={14} />
        {full && '复制' + label}
      </button>
    );
  }
  const property = (name: Attribute) => {
    if (!parsed?.[name]) return null;
    const value = parsed[name];
    return (
      <div className="address-field" key={name}>
        <button
          type="button"
          onClick={() => locate(parts[name])}
          disabled={!parts[name]}
          title={'定位' + properties[name]}
        >
          <span>{properties[name]}</span>
          <code>{value}</code>
        </button>
        {copyButton(properties[name], value)}
      </div>
    );
  };
  return (
    <DocumentFrame
      inputLabel="网址"
      outputLabel="地址属性"
      settings={
        <>
          {parsed && (
            <>
              <span className="rp-line">
                {copyButton('规范地址', parsed.href, true)}
                {(parsed.username || parsed.password) && <span className="rp-warn">已移除登录信息</span>}
              </span>
              {copyButton('Origin', parsed.origin, true)}
              <button type="button" className="text-button" aria-pressed={raw} onClick={() => showRaw(!raw)}>
                {raw ? '查看地址属性' : '结果 JSON'}
              </button>
            </>
          )}
        </>
      }
      help={
        <p>
          粘贴绝对地址，按 Enter 解析。用户名和密码在结果中隐藏，规范地址不包含登录信息。仅在本地拆分，不请求该网址。
        </p>
      }
    >
      <div
        className="address-source"
        onKeyDown={(e) => {
          if (
            !busy &&
            e.key === 'Enter' &&
            !e.shiftKey &&
            !e.ctrlKey &&
            !e.altKey &&
            !e.metaKey &&
            !e.nativeEvent.isComposing &&
            !e.defaultPrevented &&
            e.target instanceof Element &&
            e.target.closest('.cm-content')
          ) {
            e.preventDefault();
            onRun();
          }
        }}
      >
        <DocumentCode
          side="input"
          title="完整 URL"
          language="text"
          label="完整 URL"
          placeholder="https://example.org/users"
          marks={marks}
          unit="percent"
          onCursor={(from) => {
            if (!ready) return;
            const at = positions.source(from);
            const row = rows.find((row) => row.from <= at && at < row.to);
            if (row) pages.change(Math.floor((row.number - 1) / 24));
            select(row || Object.values(parts).find((part) => part && part.from <= at && at < part.to));
          }}
          footer={
            parsed && !maximized ? (
              <div className="address-attributes">
                {(['protocol', 'hostname', 'port', 'pathname', 'hash'] as const).map(property)}
                {parsed.search && (
                  <button className="text-button" type="button" onClick={() => locate(parts.search)}>
                    定位查询串
                  </button>
                )}
                <button
                  type="button"
                  className="text-button rp-end"
                  aria-expanded={details}
                  onClick={() => {
                    expand(!details);
                    showRaw(false);
                  }}
                >
                  {details ? '收起属性' : '全部属性'}
                </button>
              </div>
            ) : undefined
          }
        />
      </div>
      {parsed && raw && <DocumentCode side="output" title="解析结果" language="json" copyLabel="复制完整 JSON" />}
      {parsed && !raw && !maximized && (
        <div className="address-report output-card" tabIndex={-1}>
          {(parsed.username || parsed.password) && (
            <p className="rp-scope">原文仍含登录信息，解析结果只保留掩码。规范地址保留查询参数和片段。</p>
          )}
          {!rows.length ? (
            <p className="rp-scope">{parsed.hash ? '无查询参数' : '无查询参数与片段'}</p>
          ) : (
            <ReportCard
              title="查询参数"
              subtitle={rows.length + ' 项'}
              actions={
                <>
                  {copyButton('查询串', parsed.search, true)}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onSend('query-string', parsed.search.slice(1), { mode: 'decode' })}
                  >
                    Query 转换
                  </button>
                </>
              }
              footer={
                rows.some((row) => row.total > 1) || pages.pager ? (
                  <>
                    {rows.some((row) => row.total > 1) && <span>同名参数按地址中的次序编号。</span>}
                    {pages.pager}
                  </>
                ) : undefined
              }
            >
              <div className="address-params">
                {pages.visible.map((row) => (
                  <div key={row.number} data-active={picked === row}>
                    <button type="button" onClick={() => locate(row)} aria-pressed={picked === row}>
                      <span className="rp-line">
                        {parameterName(row)} <small className="rp-end">#{row.number}</small>
                      </span>
                      <strong>{parameterValue(row)}</strong>
                    </button>
                    {copyButton('第 ' + row.number + ' 项参数值', row.value)}
                  </div>
                ))}
              </div>
            </ReportCard>
          )}
          {(details || !!rows.length) && (
            <ReportCard title="地址属性">
              <div className="address-properties">
                {(['protocol', 'hostname', 'port'] as const).map(property)}
                {details && (['pathname', 'hash', 'search'] as const).map(property)}
                <div className="address-field">
                  <div>
                    <span>Origin</span>
                    <code>{parsed.origin}</code>
                  </div>
                  {copyButton('Origin 值', parsed.origin)}
                </div>
                {details && (
                  <div className="address-field">
                    <div>
                      <span>规范地址{(parsed.username || parsed.password) && ' · 已移除登录信息'}</span>
                      <code>{parsed.href}</code>
                    </div>
                    {copyButton('完整规范地址', parsed.href)}
                  </div>
                )}
              </div>
              <footer className="rp-line">
                <span>用户名 {parsed.username || '未提供'}</span>
                <span>密码 {parsed.password || '未提供'}</span>
                {!parsed.port && <span>无独立端口</span>}
              </footer>
            </ReportCard>
          )}
        </div>
      )}
    </DocumentFrame>
  );
}
