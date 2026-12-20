import { TextInput } from './TextControl';
import SegmentedControl from './SegmentedControl';
import { MotionGroup } from './Motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import CodeEditor from './CodeEditor';
import HttpKeyValues from './HttpKeyValues';
import {
  basicAuthorization,
  createRequestReader,
  httpHeaderEntries,
  queryRows,
  withAuthorization,
  withHeaderRows,
  withHttpBody,
  withRequestField,
  withQueryRows
} from './http-builder';
import type { HttpRow } from './http-builder';
import './http-builder.css';

type BodyKind = 'json' | 'text' | 'form';
export default function HttpRequestInput({
  value,
  disabled,
  onChange,
  wrap,
  tabSize,
  onValidityChange,
  advanced = false
}: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  wrap: boolean;
  tabSize: number;
  onValidityChange?: (invalid: boolean) => void;
  advanced?: boolean;
}) {
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const [tab, setTab] = useState('params'),
    [error, setError] = useState('');
  const [params, setParams] = useState<HttpRow[]>([]),
    [headers, setHeaders] = useState<HttpRow[]>([]),
    [form, setForm] = useState<HttpRow[]>([]);
  const [body, setBody] = useState(''),
    [kind, setKind] = useState<BodyKind>('json');
  const [authKind, setAuthKind] = useState('bearer'),
    [token, setToken] = useState(''),
    [username, setUsername] = useState(''),
    [password, setPassword] = useState('');
  const emitted = useRef<string | null>(null);
  const read = useMemo(() => createRequestReader(advanced), [advanced]);
  const { config, reason } = useMemo(() => {
    try { return { config: read(value) }; }
    catch (error) { return { reason: error instanceof Error ? error.message : '配置无效' }; }
  }, [read, value]);
  function sync(source: string) {
    try {
      const { fields, url, headers = [] } = read(source);
      setParams(queryRows(typeof url === 'string' ? url : ''));
      setHeaders(headers);
      const raw = fields.get('body')?.raw;
      const type = headers.find(row => row.key.toLowerCase() === 'content-type')?.value ?? '';
      const nextKind = type.includes('application/x-www-form-urlencoded')
        ? 'form'
        : type.includes('json')
          ? 'json'
          : raw && raw.startsWith('"')
            ? 'text'
            : 'json';
      const text = raw ? (raw.startsWith('"') ? (JSON.parse(raw) as string) : raw) : '';
      setBody(text);
      setKind(nextKind);
      setForm(nextKind === 'form' ? formRows(text) : []);
      setToken('');
      setUsername('');
      setPassword('');
      setError('');
    } catch {
      /* Keep incomplete source untouched and expose the JSON editor. */
    }
  }
  useEffect(() => {
    if (config && value !== emitted.current) sync(value);
    emitted.current = null;
  }, [value]);
  function emit(next: string) {
    emitted.current = next;
    onChange(next);
  }
  function attempt(action: () => string) {
    try {
      emit(action());
      setError('');
    } catch (error) {
      setError((error as Error).message);
    }
  }
  function update(key: string, next: string) {
    if (config) attempt(() => withRequestField(config, key, next));
  }
  function syncHeader(source: string, name: string) {
    const active = read(source).headers?.filter(row => row.key.toLowerCase() === name.toLowerCase()) ?? [];
    // A body/auth change must not discard unrelated, temporarily invalid header rows.
    setHeaders((current) => {
      const index = current.findIndex((row) => row.enabled && row.key.toLowerCase() === name.toLowerCase());
      const next = current.filter((row) => !row.enabled || row.key.toLowerCase() !== name.toLowerCase());
      next.splice(index < 0 ? next.length : Math.min(index, next.length), 0, ...active);
      return next;
    });
  }
  function changeBody(text: string, nextKind = kind) {
    if (!config) return;
    setBody(text);
    attempt(() => {
      const next = withHttpBody(config, text, nextKind);
      syncHeader(next, 'Content-Type');
      return next;
    });
  }
  let headerProblem = '';
  try {
    httpHeaderEntries(headers);
  } catch (error) {
    headerProblem = (error as Error).message;
  }
  const bodyPending = !!error || !!headerProblem;
  useEffect(() => {
    onValidityChange?.(bodyPending);
  }, [bodyPending, onValidityChange]);
  useEffect(() => {
    if (!bodyPending) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [bodyPending]);
  function formRows(text: string): HttpRow[] {
    return [...new URLSearchParams(text)].map(([key, value]) => ({ key, value, enabled: true }));
  }
  return (
    <div className="request-builder">
      <MotionGroup className="request-input-tabs">
        <button
          aria-pressed={mode === 'form'}
          onClick={() => {
            if (mode !== 'form') sync(value);
            setMode('form');
          }}
        >
          请求表单
        </button>
        <button aria-pressed={mode === 'json'} disabled={bodyPending} onClick={() => setMode('json')}>
          配置 JSON
        </button>
      </MotionGroup>
      <div className="request-json motion-mode" hidden={mode !== 'json' && !!config} inert={mode !== 'json' && !!config}>
        {!config && <p className="preview-note">{reason} 请先在配置 JSON 中修正，原文未改动。</p>}
        <div className="editor-body">
          <CodeEditor
            label="输入内容"
            language="json"
            value={value}
            onChange={onChange}
            readOnly={disabled}
            wrap={wrap}
            tabSize={tabSize}
          />
        </div>
      </div>
      {config && (
        <div className="request-form motion-mode" hidden={mode === 'json'} inert={mode === 'json'}>
          <div className="http-address">
            <label>
              HTTP 方法
              <select
                aria-label="HTTP 方法"
                disabled={disabled}
                value={String(config.method || 'GET').toUpperCase()}
                onChange={(event) => update('method', event.target.value)}
              >
                {[
                  ...new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', String(config.method || 'GET').toUpperCase()])
                ].map((method) => (
                  <option key={method}>{method}</option>
                ))}
              </select>
            </label>
            <label>
              请求 URL
              <TextInput
                aria-label="请求 URL"
                disabled={disabled}
                value={typeof config.url === 'string' ? config.url : ''}
                onChange={(event) => {
                  const next = withRequestField(config, 'url', event.target.value);
                  setParams(queryRows(event.target.value));
                  emit(next);
                }}
                placeholder="https://example.com/api/users"
              />
            </label>
          </div>
          {advanced ? (
            <>
              <div className="http-edit-tabs" aria-label="请求编辑区域">
                {[
                  ['params', `参数 ${params.filter((row) => row.key && row.enabled).length}`],
                  ['headers', `请求头 ${headers.filter((row) => row.key && row.enabled).length}`],
                  ['auth', '鉴权'],
                  ['body', '正文']
                ].map(([id, label]) => (
                  <button className="text-button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {tab === 'params' && (
                <HttpKeyValues
                  label="参数"
                  rows={params}
                  disabled={disabled}
                  onChange={(rows) => {
                    setParams(rows);
                    update('url', withQueryRows(String(config!.url || ''), rows));
                  }}
                />
              )}
              {tab === 'headers' && (
                <HttpKeyValues
                  label="请求头"
                  rows={headers}
                  disabled={disabled}
                  onChange={(rows) => {
                    setHeaders(rows);
                    attempt(() => withHeaderRows(config, rows));
                  }}
                />
              )}
              {tab === 'auth' && (
                <div className="http-auth">
                  <div className="choice-field">
                    <span>鉴权类型</span>
                    <SegmentedControl label="鉴权类型" value={authKind} disabled={disabled}
                      options={[{ value: 'bearer', label: 'Bearer Token' }, { value: 'basic', label: 'Basic Auth' }, { value: 'none', label: '无鉴权' }]} onChange={setAuthKind} />
                  </div>
                  {authKind === 'bearer' && (
                    <label>
                      Token
                      <TextInput
                        aria-label="Bearer Token"
                        type="password"
                        autoComplete="off"
                        value={token}
                        disabled={disabled}
                        onChange={(event) => setToken(event.target.value)}
                      />
                    </label>
                  )}
                  {authKind === 'basic' && (
                    <>
                      <label>
                        用户名
                        <TextInput
                          aria-label="Basic 用户名"
                          autoComplete="off"
                          value={username}
                          disabled={disabled}
                          onChange={(event) => setUsername(event.target.value)}
                        />
                      </label>
                      <label>
                        密码
                        <TextInput
                          aria-label="Basic 密码"
                          type="password"
                          autoComplete="off"
                          value={password}
                          disabled={disabled}
                          onChange={(event) => setPassword(event.target.value)}
                        />
                      </label>
                    </>
                  )}
                  <button
                    className="secondary-button"
                    disabled={disabled}
                    onClick={() =>
                      attempt(() => {
                        const next = withAuthorization(
                          config,
                          authKind === 'bearer' ? 'Bearer ' + token : authKind === 'basic' ? basicAuthorization(username, password) : ''
                        );
                        syncHeader(next, 'Authorization');
                        return next;
                      })
                    }
                  >
                    应用到请求头
                  </button>
                  <p className="preview-note">显式应用后写入 Authorization；可在请求头中检查或修改。</p>
                </div>
              )}
              {tab === 'body' && (
                <div className="http-body">
                  <div className="feature-toolbar">
                    <div className="choice-field">
                      <span>正文类型</span>
                      <SegmentedControl label="正文类型" value={kind} disabled={disabled}
                        options={[{ value: 'json', label: 'JSON' }, { value: 'text', label: '纯文本' }, { value: 'form', label: '表单 URL Encoded' }]} onChange={nextKind => {
                        setKind(nextKind);
                        setError('');
                        if (nextKind === 'form') setForm(formRows(body));
                        if (body) changeBody(body, nextKind);
                      }} />
                    </div>
                    <button
                      className="text-button"
                      disabled={disabled}
                      onClick={() => {
                        const node = config.fields.get('body');
                        setBody('');
                        setForm([]);
                        setError('');
                        if (node) emit(value.slice(0, node.start) + '""' + value.slice(node.end));
                      }}
                    >
                      清空正文
                    </button>
                  </div>
                  {kind === 'form' ? (
                    <HttpKeyValues
                      label="表单字段"
                      rows={form}
                      disabled={disabled}
                      onChange={(rows) => {
                        setForm(rows);
                        changeBody(
                          new URLSearchParams(rows.filter((row) => row.enabled && row.key).map((row) => [row.key, row.value])).toString(),
                          'form'
                        );
                      }}
                    />
                  ) : (
                    <div className="http-body-editor">
                      <CodeEditor
                        label="HTTP 请求正文"
                        language={kind === 'json' ? 'json' : 'text'}
                        value={body}
                        onChange={changeBody}
                        readOnly={disabled}
                        wrap={wrap}
                        tabSize={tabSize}
                      />
                    </div>
                  )}
                  <p className="preview-note">JSON 保留大整数原文；GET / HEAD 请清空正文。类型会同步 Content-Type。</p>
                </div>
              )}
              {(headerProblem || error) && (
                <p className="task-error" role="alert">
                  {headerProblem || error} 请修正后继续。
                </p>
              )}
            </>
          ) : (
            <>
              <p className="preview-note">Headers 与 body 请在「配置 JSON」中编辑，内容会同步到下方预览。</p>
              <div>
                <span>Headers · 预览</span>
                <pre>{config.fields.get('headers')?.raw ?? '{}'}</pre>
              </div>
              <div>
                <span>Body · 预览</span>
                <pre>{config.fields.get('body')?.raw ?? 'null'}</pre>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
