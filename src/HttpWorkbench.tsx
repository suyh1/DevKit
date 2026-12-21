import { JsonViewer } from './JsonViewer';
import { useResponseView } from './useResponseView';
import { OptionalPanel } from './project-components';
import ResultPager from './ResultPager';
import { TextInput } from './TextControl';
import type { Notify } from './ToastStack';
import { navigateTabList } from './tab-navigation';
import { canSendHttp, remoteAccess } from './workspace-remote';
import { newProjectId } from './project-api';
import { MotionReveal, MotionGroup, useMotionList, MotionButton, MotionPresence } from './Motion';
import { buttonFeedback, copyText } from './motion-primitives';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Send, Square, Save, Plus, Trash2, Download, Upload, Copy, ChevronDown } from 'lucide-react';
import ApiWorkspace from './ApiWorkspace';
import HttpRequestInput from './HttpRequestInput';
import HttpMultipart, { multipartIssue, withMultipart } from './HttpMultipart';
import type { MultipartField } from './HttpMultipart';
import { useWorkspaceResource } from './workspace-links';
import CodeEditor from './CodeEditor';
import { parseHttpConfig, savedHttpConfig, readHttpCollection, collectionText } from './http-model';
import type { HttpDraft, HttpEntry, HttpResponse } from './http-model';
import { sendHttp, cancelHttp } from './http-api';
import { saveText } from './files';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { modShortcut } from './platform-keys';
import './features.css';

const example = '{\n  "method": "GET",\n  "url": "http://127.0.0.1:8080/",\n  "headers": {}\n}';
const storageKey = 'devkit:http-collection';
const collectionPageSize = 10;
function initialCollection() {
  try {
    const text = localStorage.getItem(storageKey);
    return { entries: text ? readHttpCollection(text) : [], error: '' };
  } catch {
    return { entries: [] as HttpEntry[], error: '本地请求集合无法读取，原记录已保留；请导入备份或检查浏览器存储。' };
  }
}
// The collection is validated at save/import. Read just the visible entries
// once per config, even when the request body editor changes on every key.
function SavedMethod({ config }: { config: string }) {
  const method = useMemo(() => {
    try {
      const value: unknown = JSON.parse(config).method ?? 'GET';
      return typeof value === 'string' ? value : '';
    } catch { return ''; }
  }, [config]);
  return <span className="http-saved-method">{method}</span>;
}

export default function HttpWorkbench({
  active,
  initial,
  onNotice,
  onGenerate
}: {
  active: boolean;
  initial: HttpDraft | null;
  onNotice: Notify;
  onGenerate: (config: string) => void;
}) {
  const [openedQuick, setOpenedQuick] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<'api'|'quick'>('api');
  const linked = useWorkspaceResource('http');
  useEffect(() => { if (linked) setWorkspaceMode('api'); }, [linked]);
  const [multipart, setMultipart] = useState<MultipartField[] | null>(null);
  const uploadIssue = useMemo(() => multipart && multipartIssue(multipart), [multipart]);
  const [apiBusy, setApiBusy] = useState(false);
  const [loaded] = useState(initialCollection);
  const [entries, setEntries] = useState(loaded.entries),
    [error, setError] = useState(loaded.error);
  const [config, setConfig] = useState(example),
    [name, setName] = useState('新请求'),
    [timeout, setTimeoutValue] = useState(15000);
  const [selected, setSelected] = useState(''),
    [includeSensitive, setIncludeSensitive] = useState(false),
    [response, setResponse] = useState<HttpResponse | null>(null),
    [cancelled, setCancelled] = useState(false),
    [running, setRunning] = useState('');
  const [responseTab, setResponseTab] = useState<'body' | 'headers'>('body'),
    [baseline, setBaseline] = useState({ config: example, name: '新请求', timeout: 15000, includeSensitive: false, multipart: null as MultipartField[] | null });
  const [editorKey, setEditorKey] = useState(0);
  const [stale, setStale] = useState(false),
    [invalidDraft, setInvalidDraft] = useState(false);
  const [pretty, setPretty] = useState(true),
    [headerFilter, setHeaderFilter] = useState(''),
    [search, setSearch] = useState('');
  const [history, setHistory] = useState<
    { id: string; config: string; name: string; timeout: number; method: string; url: string; status: string; time: string }[]
  >([]);
  const { json: responseJson, body: responseBody, headers: responseHeaders, pending } = useResponseView(response, pretty, headerFilter, responseTab === 'body');
  const editor = useRef<HTMLDivElement>(null);
  const recordCancellation = useRef<(() => void) | null>(null);
  const liveRequest = useRef(''),
    mounted = useRef(true),
    file = useRef<HTMLInputElement>(null);
  const collection = useRef<HTMLElement>(null);
  const collectionId = useId();
  const collectionToggle = useRef<HTMLButtonElement>(null);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [requestedPage, setRequestedPage] = useState(0);
  const collectionBody = useRef<HTMLElement>(null);
  const confirm = useConfirmation();
  const dirty =
    invalidDraft || multipart !== baseline.multipart ||
    config !== baseline.config ||
    name !== baseline.name ||
    timeout !== baseline.timeout ||
    includeSensitive !== baseline.includeSensitive;
  useBeforeUnload(dirty || !!running);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (liveRequest.current) void cancelHttp(liveRequest.current).catch(() => {});
      liveRequest.current = '';
    };
  }, []);
  function reset(config: string, name = '新请求', timeout = 15000, id = '', sensitive = false, fields: MultipartField[] | null = null) {
    if (collection.current?.contains(document.activeElement) && collectionToggle.current?.getClientRects().length) {
      collectionToggle.current.focus({ preventScroll: true });
    }
    setCollectionOpen(false);
    setMultipart(fields);
    setEditorKey((key) => key + 1);
    setInvalidDraft(false);
    setConfig(config);
    setName(name);
    setTimeoutValue(timeout);
    setSelected(id);
    setIncludeSensitive(sensitive);
    setResponse(null);
    setCancelled(false);
    setStale(false);
    setError('');
    onNotice('');
    setBaseline({ config, name, timeout, includeSensitive: sensitive, multipart: fields });
  }
  const latest = useRef({ dirty, running });
  latest.current = { dirty, running };
  async function allowReplace() {
    if (latest.current.running) {
      onNotice('请先取消或等待当前请求完成。');
      return false;
    }
    return (
      !latest.current.dirty ||
      confirm({
        title: '放弃当前请求草稿？',
        detail: '未保存的请求配置会被替换；响应不会写入请求集合。',
        confirm: '放弃草稿',
        cancel: '继续编辑',
        context: 'HTTP 调试'
      })
    );
  }
  useEffect(() => {
    if (!initial) return;
    if (apiBusy) { onNotice('请先完成当前接口操作。'); return; }
    void allowReplace().then(allow => {
      if (!allow) return;
      setOpenedQuick(true);
      setWorkspaceMode('quick');
      reset(initial.config, initial.name);
    });
  }, [initial]);
  function persist(next: HttpEntry[]) {
    const text = collectionText(next);
    readHttpCollection(text);
    localStorage.setItem(storageKey, text);
    setEntries(next);
  }
  async function send() {
    if (liveRequest.current) return;
    setCancelled(false);
    setError('');
    let request;
    try {
      request = parseHttpConfig(config, timeout);
    } catch (error) {
      setError((error as Error).message);
      return;
    }
    const sent = {
      id: newProjectId(),
      config,
      name,
      timeout,
      method: request.method,
      url: request.url,
      time: new Date().toLocaleTimeString()
    };
    const record = (status: string) => {
      if (mounted.current)
        setHistory((current) => {
          let budget = 0;
          return [{ ...sent, status }, ...current].filter((item) => (budget += item.config.length) <= 4_000_000).slice(0, 20);
        });
    };
    const id = sent.id;
    liveRequest.current = id;
    recordCancellation.current = () => record('已取消');
    setRunning(id);
    setResponse(null);
    setStale(false);
    try {
      const next = await withMultipart(request, multipart, () => liveRequest.current === id);
      if (liveRequest.current !== id) return;
      const result = await sendHttp(id, next);
      if (mounted.current && liveRequest.current === id) {
        setResponseTab('body');
        setResponse(result);
        record(String(result.status));
      }
    } catch (error) {
      if (mounted.current && liveRequest.current === id) {
        setError((error as Error).message);
        record('失败');
      }
    } finally {
      if (liveRequest.current === id) {
        liveRequest.current = '';
        recordCancellation.current = null;
        if (mounted.current) setRunning('');
      }
    }
  }
  function save() {
    const feedback = buttonFeedback();
    try {
      if (!name.trim() || name.trim().length > 100) throw new Error('请求名称需要 1–100 字符。');
      const stored = savedHttpConfig(config, includeSensitive),
        id = selected || newProjectId();
      const entry: HttpEntry = {
        id, name: name.trim(), config: stored, timeout, sensitive: includeSensitive,
        ...(multipart && { multipart: multipart.map(({ name, kind, value }) => ({ name, kind, value: includeSensitive && kind === 'text' ? value : '' })) }),
      };
      const next = entries.some((item) => item.id === id) ? entries.map((item) => (item.id === id ? entry : item)) : [...entries, entry];
      persist(next);
      setSelected(id);
      setError('');
      setBaseline({ config, name, timeout, includeSensitive, multipart });
      const scope = includeSensitive ? '包含明文请求头、正文和参数。' : '已排除鉴权头、敏感参数和正文。';
      onNotice('请求已保存。' + scope + (multipart?.some(part => part.kind === 'file') ? '再次打开时需要重新选择附件。' : ''), 'success');
      feedback(true);
    } catch (error) {
      setError((error as Error).message);
      feedback(false);
    }
  }
  async function remove(entry: HttpEntry) {
    if (
      !(await confirm({
        title: `删除请求“${entry.name}”？`,
        detail: '仅删除本地集合中的这一项。',
        confirm: '删除请求',
        context: 'HTTP 调试'
      }))
    )
      return;
    try {
      persist(entries.filter((item) => item.id !== entry.id));
      if (selected === entry.id) {
        setSelected('');
        setBaseline({ config: '', name, timeout, includeSensitive, multipart: null });
      }
    } catch (error) {
      setError(String(error));
    }
  }
  const entryIndex = useMemo(() => entries.map(entry => (entry.name + '\n' + entry.config).toLowerCase()), [entries]);
  const matchingEntries = useMemo(() => {
    if (!search) return entries;
    const term = search.toLowerCase();
    return entries.filter((_, index) => entryIndex[index].includes(term));
  }, [entries, search, entryIndex]);
  const pages = Math.max(1, Math.ceil(matchingEntries.length / collectionPageSize));
  const page = Math.min(requestedPage, pages - 1);
  const pageEntries = matchingEntries.slice(page * collectionPageSize, (page + 1) * collectionPageSize);
  useMotionList(collectionBody, pageEntries.map((entry) => entry.id).join('|'), !!search);
  useEffect(() => {
    if (collectionBody.current) collectionBody.current.scrollTop = 0;
  }, [page, search]);
  return (
    <><div className="http-workspace-topline"><div className="http-product-tabs" role="tablist" onKeyDown={navigateTabList} aria-label="HTTP工作台模式"><button role="tab" aria-selected={workspaceMode==='api'} tabIndex={workspaceMode==='api' ? 0 : -1} disabled={!!running} onClick={()=>setWorkspaceMode('api')}>接口项目</button><button role="tab" aria-selected={workspaceMode==='quick'} tabIndex={workspaceMode==='quick' ? 0 : -1} disabled={apiBusy} onClick={()=>{setOpenedQuick(true); setWorkspaceMode('quick');}}>快速请求</button></div></div><div hidden={workspaceMode!=='api'} inert={workspaceMode!=='api'}><ApiWorkspace active={active} showApi={() => setWorkspaceMode('api')} onBusy={setApiBusy} onGenerate={onGenerate} onNotice={onNotice}/></div>{openedQuick && <section className="http-workbench" hidden={workspaceMode!=='quick'} inert={workspaceMode!=='quick'}>
      <div className="page-heading workspace-banner">
        <div className="page-title">
          <h1>HTTP 调试</h1>
        </div>
        <button
          className="secondary-button"
          disabled={!!running}
          onClick={() =>
            void allowReplace().then((allow) => {
              if (allow) reset(example);
            })
          }
        >
          <Plus size={14} />
          新请求
        </button>
      </div>
      <div className="http-layout">
        <button
          ref={collectionToggle}
          className="http-collection-toggle"
          aria-expanded={collectionOpen}
          aria-controls={collectionId}
          onClick={() => setCollectionOpen(!collectionOpen)}
        >
          <span>请求集合 <small>{entries.length}/100</small></span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <OptionalPanel open={collectionOpen} title="请求集合" close={() => setCollectionOpen(false)}><aside ref={collection} id={collectionId} className="http-collection" aria-label="请求集合" data-open={collectionOpen}>
          <h2>
            请求集合 <small>{entries.length}/100</small>
          </h2>
          <TextInput
            className="http-collection-search"
            aria-label="搜索请求集合"
            placeholder="搜索集合…"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setRequestedPage(0);
            }}
          />
          <div className="feature-toolbar">
            <button
              className="text-button"
              disabled={!entries.length}
              onClick={() =>
                void saveText(collectionText(entries), 'devkit-http-collection.json', onNotice).catch((error) => setError(String(error)))
              }
            >
              <Download size={14} />
              导出
            </button>
            <button className="file-pick-button" disabled={!!running} onClick={() => file.current?.click()}>
              <Upload size={14} />
              导入
            </button>
          </div>
          <input
            hidden
            type="file"
            accept=".json"
            aria-label="导入请求集合"
            ref={file}
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              event.target.value = '';
              if (!chosen) return;
              void (async () => {
                try {
                  if (chosen.size > 4_000_000) throw new Error('请求集合文件超过 4MB。');
                  const imported = readHttpCollection(await chosen.text());
                  if (
                    !(await confirm({
                      title: '合并导入请求集合？',
                      detail: `导入 ${imported.length} 项，使用新标识保留现有条目。文件中的明文请求数据会保存在本机。`,
                      confirm: '合并导入',
                      context: 'HTTP 调试'
                    }))
                  )
                    return;
                  persist([...entries, ...imported.map((entry) => ({ ...entry, id: newProjectId() }))]);
                  setError('');
                  onNotice('请求集合已合并导入。', 'success');
                } catch (error) {
                  setError(String(error));
                }
              })();
            }}
          />
          <ResultPager page={page} pages={pages} onPage={setRequestedPage} label="请求集合分页" />
          <section ref={collectionBody} className="http-collection-body" aria-label="保存的请求与会话历史">
            {pageEntries.map((entry) => (
              <div className={selected === entry.id ? 'selected' : ''} key={entry.id} data-motion-key={entry.id}>
                <button
                  aria-current={selected === entry.id || undefined}
                  disabled={!!running}
                  onClick={() =>
                    void allowReplace().then((allow) => {
                      if (allow) reset(entry.config, entry.name, entry.timeout, entry.id, entry.sensitive, entry.multipart ?? null);
                    })
                  }
                >
                  <SavedMethod config={entry.config} />
                  <span>{entry.name}</span>
                  <small data-sensitive={entry.sensitive}>{entry.sensitive ? '含明文请求数据' : '已排除鉴权与正文'}</small>
                </button>
                <button
                  className="icon-button"
                  aria-label={`删除请求 ${entry.name}`}
                  disabled={!!running}
                  onClick={() => void remove(entry)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {!!entries.length && !matchingEntries.length && <p role="status" className="preview-note">没有匹配的请求。</p>}
            {!entries.length && <p className="preview-note">保存常用请求后，可在这里切换。</p>}
            <section className="http-history">
              <h3>
                会话历史 <small>{history.length}/20 · 仅内存，配置合计最多 400 万字符</small>
              </h3>
              {history.length > 0 && (
                <button className="text-button" onClick={() => setHistory([])}>
                  清空历史
                </button>
              )}
              {history.map((item) => (
                <button
                  key={item.id}
                  disabled={!!running}
                  onClick={() =>
                    void allowReplace().then((allow) => {
                      if (allow) reset(item.config, item.name, item.timeout);
                    })
                  }
                >
                  <strong>
                    {item.method} · {item.status}
                  </strong>
                  <small>{item.url}</small>
                  <small>{item.time} · 点击恢复请求</small>
                </button>
              ))}
              {!history.length && <p className="preview-note">发送后记录最近 20 次请求。</p>}
            </section>
          </section>
        </aside></OptionalPanel>
        <div className="http-main">
          <div className="feature-toolbar">
            <label>
              请求名称
              <TextInput
                aria-label="请求名称"
                disabled={!!running}
                value={name}
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              超时（毫秒）
              <input
                aria-label="HTTP 超时"
                disabled={!!running}
                type="number"
                min={100}
                max={120000}
                value={timeout}
                onChange={(event) => setTimeoutValue(Number(event.target.value))}
              />
            </label>
            <MotionButton className="secondary-button" disabled={!!running || invalidDraft} onClick={save}>
              <Save size={14} />
              保存请求
            </MotionButton>
            <button
              className="secondary-button"
              disabled={!!running || invalidDraft || !!multipart}
              onClick={() => {
                try {
                  parseHttpConfig(config);
                  onGenerate(config);
                } catch (error) {
                  setError(String(error));
                }
              }}
            >
              生成请求代码
            </button>
            <small className="http-execution-host">请求发起方 <strong>{remoteAccess() ? location.host : '桌面本机'}</strong></small>
            <MotionButton
              trackBusy
              cancellable
              className="run-button"
              busy={!!running}
              outcome={error ? 'error' : response ? 'success' : ''}
              disabled={!running && (!canSendHttp() || (!window.devkitHttp && !remoteAccess()) || invalidDraft || !!uploadIssue)}
              onClick={() => {
                if (running) {
                  liveRequest.current = '';
                  recordCancellation.current?.();
                  recordCancellation.current = null;
                  setRunning('');
                  setCancelled(true);
                  void cancelHttp(running).catch(() => onNotice('已停止等待，未能确认服务端是否中止。'));
                }
                else void send();
              }}
            >
              {running ? <Square size={14} /> : <Send size={14} />}
              {running ? '取消请求' : '发送请求'}
            </MotionButton>
          </div>
          <label className="http-sensitive">
            <input
              className="form-check" type="checkbox"
              checked={includeSensitive}
              disabled={!!running}
              onChange={(event) => setIncludeSensitive(event.target.checked)}
            />
            保存时包含完整 Headers、正文与敏感参数（明文）
          </label>
          {dirty && <p className="preview-note">请求草稿尚未保存。</p>}
          {!window.devkitHttp && !remoteAccess() && <p>请在桌面端或已登录的共享工作台发送请求。</p>}
          {remoteAccess() && !canSendHttp() && <p className="preview-note">当前访客缺少发送 HTTP 请求的权限。</p>}
          <div className="http-request" ref={editor} tabIndex={-1}>
            <HttpRequestInput
              advanced
              key={editorKey}
              onValidityChange={setInvalidDraft}
              value={config}
              onChange={(value) => {
                setConfig(value);
                if (response) setStale(true);
              }}
              disabled={!!running}
              wrap
              tabSize={2}
            />
          </div>
          <HttpMultipart fields={multipart} issue={uploadIssue} change={rows => { setMultipart(rows); if (response) setStale(true); }} disabled={!!running} />
          <MotionReveal>
            <MotionPresence kind="panel" present={!!error}>
              {error && (
                <p className="task-error" role="alert">
                  {error}
                </p>
              )}
            </MotionPresence>
            {running && <p role="status">正在等待响应…</p>}
            {cancelled && !error && <p className="http-cancelled preview-note" role="status">请求已取消。</p>}
            <MotionPresence present={!!response}>
              {response && (
                <section className="http-response">
                  <button type="button" className="text-button" onClick={() => {
                    editor.current?.focus();
                    editor.current?.scrollIntoView({ block: 'start' });
                  }}>返回请求编辑</button>
                  {pending && <p role="status">正在格式化，当前显示原始正文。</p>}
                  <div className="http-response-summary">
                    <strong className={response.status >= 400 ? 'pc-invalid' : 'success-text'}>
                      {response.status} {response.statusText}
                    </strong>
                    <span>
                      {response.elapsed} ms · {response.bytes.toLocaleString()} 字节
                    </span>
                    {response.status >= 300 && response.status < 400 && <span>未跟随重定向</span>}
                  </div>
                  <div className="feature-toolbar">
                    <MotionGroup className="http-response-tabs">
                      <button className="text-button" aria-pressed={responseTab === 'body'} onClick={() => setResponseTab('body')}>
                        响应正文
                      </button>
                      <button className="text-button" aria-pressed={responseTab === 'headers'} onClick={() => setResponseTab('headers')}>
                        响应头
                      </button>
                    </MotionGroup>
                    {responseTab === 'body' && responseBody !== response.body && <button className="text-button"
                      onClick={() => void copyText(response.body).then(() => onNotice('已复制原始正文。', 'success'), error => setError(String(error)))}>
                      复制原始正文
                    </button>}
                    <MotionButton
                      variant="copy"
                      className="text-button"
                      onClick={() =>
                        void copyText(responseTab === 'body' ? responseBody : responseHeaders.map((row) => row.join(': ')).join('\n'))
                          .then(() => onNotice('响应已复制。', 'success'))
                          .catch((error) => setError(String(error)))
                      }
                    >
                      <Copy size={14} />
                      复制{responseTab === 'body' ? '当前正文' : '筛选后的响应头'}
                    </MotionButton>
                    <button
                      className="text-button"
                      onClick={() =>
                        void saveText(
                          responseTab === 'body' ? responseBody : responseHeaders.map((row) => row.join(': ')).join('\n'),
                          responseTab === 'body' && response.binary ? 'http-response.base64.txt' : 'http-response.txt',
                          onNotice,
                        ).catch((error) => setError(String(error)))
                      }
                    >
                      导出{responseTab === 'body' ? '当前正文' : '筛选后的响应头'}
                    </button>
                  </div>
                  <MotionPresence kind="panel" present={!!stale}>
                    {stale && <p className="stale-banner">请求已修改，此处为上次发送的响应。</p>}
                  </MotionPresence>
                  {response.binary && responseTab === 'body' && <p className="preview-note">二进制或无法解码的正文以 Base64 展示。</p>}
                  {responseTab === 'body' && !response.binary && response.body && !responseJson && response.headers.some(([name, value]) => name.toLowerCase() === 'content-type' && /json/i.test(value)) &&
                    <p className="preview-note">此正文无法生成字段树，已显示文本。</p>}
                  {(!responseJson || responseTab === 'headers') && <div className="http-response-controls">
                    {responseTab === 'body' ? (
                      <>
                        <button className="text-button" aria-pressed={pretty} onClick={() => setPretty(true)}>
                          格式化
                        </button>
                        <button className="text-button" aria-pressed={!pretty} onClick={() => setPretty(false)}>
                          原始正文
                        </button>
                        <span className="preview-note">{modShortcut('F')} 搜索正文</span>
                      </>
                    ) : (
                      <TextInput
                        aria-label="筛选响应头"
                        placeholder="筛选响应头…"
                        value={headerFilter}
                        onChange={(event) => setHeaderFilter(event.target.value)}
                      />
                    )}
                  </div>}
                  {responseTab === 'headers' ? (
                    <div className="http-headers-table">
                      <table aria-label="HTTP 响应头">
                        <tbody>
                          {responseHeaders.map(([key, value], index) => (
                            <tr key={index}>
                              <td>{key}</td>
                              <td>{value}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {!responseHeaders.length && <p className="preview-note">没有匹配的响应头。</p>}
                    </div>
                  ) : responseJson ? (
                    <JsonViewer key={response.body} node={responseJson} text={response.body} formattedText={responseBody} format label="HTTP 响应正文" onModeChange={mode => setPretty(mode !== 'raw')} />
                  ) : (
                    <div className="http-response-editor">
                      <CodeEditor
                        label={responseTab === 'body' ? 'HTTP 响应正文' : 'HTTP 响应头'}
                        value={responseBody}
                        language={
                          responseTab === 'body' &&
                          response.headers.some(([key, value]) => key.toLowerCase() === 'content-type' && value.includes('json')) &&
                          !response.binary
                            ? 'json'
                            : 'text'
                        }
                        readOnly
                        wrap
                      />
                    </div>
                  )}
                </section>
              )}
            </MotionPresence>
          </MotionReveal>
        </div>
      </div>
    </section>}</>
  );
}
