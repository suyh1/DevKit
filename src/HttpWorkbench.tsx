import ActionPopover from './ActionPopover';
import HttpResponsePanel from './HttpResponsePanel';
import { Modal, ModalForm, ModalCancel } from './project-components';
import ResultPager from './ResultPager';
import { TextInput } from './TextControl';
import type { Notify } from './ToastStack';
import { navigateTabList } from './tab-navigation';
import { canSendHttp, remoteAccess } from './workspace-remote';
import { newProjectId } from './project-api';
import { useMotionList, MotionButton } from './Motion';
import { buttonFeedback } from './motion-primitives';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Send, Square, Save, Plus, Trash2, Download, Upload, FolderOpen, History, BookOpen, SlidersHorizontal } from 'lucide-react';
import ApiWorkspace from './ApiWorkspace';
import HttpRequestInput from './HttpRequestInput';
import HttpMultipart, { multipartIssue, withMultipart } from './HttpMultipart';
import type { MultipartField } from './HttpMultipart';
import { useWorkspaceResource } from './workspace-links';
import { parseHttpConfig, savedHttpConfig, readHttpCollection, collectionText, exportHttpCollection } from './http-model';
import type { HttpDraft, HttpEntry, HttpResponse } from './http-model';
import { sendHttp, cancelHttp } from './http-api';
import { saveText } from './files';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import './features.css';
import './http-workbench.css';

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
function SavedRequest({ entry }: { entry: HttpEntry }) {
  const { method, url } = useMemo(() => parseHttpConfig(entry.config), [entry.config]);
  return <>
    <span className="http-saved-method">{method}</span>
    <span>{entry.name}</span>
    <small>{url}</small>
  </>;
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
  const [workspaceMode, setWorkspaceMode] = useState<'api'|'quick'>(() => {
    if (initial) return 'quick';
    try { return localStorage.getItem('devkit:api-project') ? 'api' : 'quick'; }
    catch { return 'quick'; }
  });
  const [apiToolbar, setApiToolbar] = useState<HTMLDivElement | null>(null);
  const [directoryRequest, setDirectoryRequest] = useState(0);
  const [saveDraft, setSaveDraft] = useState<{name: string; sensitive: boolean}>();
  const [saveError, setSaveError] = useState('');
  const [fileStatus, setFileStatus] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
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
  const [baseline, setBaseline] = useState({ config: example, name: '新请求', timeout: 15000, includeSensitive: false, multipart: null as MultipartField[] | null });
  const [editorKey, setEditorKey] = useState(0);
  const [stale, setStale] = useState(false),
    [invalidDraft, setInvalidDraft] = useState(false);
  const [search, setSearch] = useState('');
  const [history, setHistory] = useState<
    { id: string; config: string; name: string; timeout: number; method: string; url: string; status: string; time: string }[]
  >([]);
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
  const lastInput = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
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
    setWorkspaceMode('quick');
    setHistoryOpen(false);
    setMultipart(fields);
    setEditorKey((key) => key + 1);
    setInvalidDraft(false);
    setConfig(config);
    setName(name);
    setTimeoutValue(timeout);
    setSelected(id);
    setIncludeSensitive(sensitive);
    setCancelled(false);
    setStale(!!response);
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
    if (!latest.current.dirty) return true;
    const replace = await confirm({
        title: '放弃当前请求草稿？',
        detail: <><strong>当前请求的未保存配置将被替换。</strong>
          <p>上次响应留在调试区，标为旧结果，不会写入集合。</p></>,
        confirm: '放弃草稿',
        cancel: '继续编辑',
        context: 'HTTP 调试'
    });
    if (!replace && active && workspaceMode === 'quick') {
      setCollectionOpen(false);
      requestAnimationFrame(() => {
        const target = lastInput.current;
        if (target?.isConnected && !target.disabled) target.focus({ preventScroll:true });
      });
    }
    return replace;
  }
  useEffect(() => {
    if (!initial) return;
    if (apiBusy) { onNotice('请先完成当前接口操作。'); return; }
    void allowReplace().then(allow => {
      if (!allow) return;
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
  const selectedEntry = entries.find(item => item.id === selected);
  const renamed = !!selectedEntry && saveDraft?.name.trim() !== selectedEntry.name;
  const full = entries.length >= 100;
  function save(name: string, includeSensitive: boolean, copy = false) {
    const feedback = buttonFeedback();
    try {
      if (!name.trim() || name.trim().length > 100) throw new Error('请求名称需要 1–100 字符。');
      const stored = savedHttpConfig(config, includeSensitive),
        id = copy || !selectedEntry ? newProjectId() : selectedEntry.id;
      const entry: HttpEntry = {
        id, name: name.trim(), config: stored, timeout, sensitive: includeSensitive,
        ...(multipart && { multipart: multipart.map(({ name, kind, value }) => ({ name, kind, value: includeSensitive && kind === 'text' ? value : '' })) }),
      };
      const next = entries.some((item) => item.id === id) ? entries.map((item) => (item.id === id ? entry : item)) : [...entries, entry];
      persist(next);
      setSelected(id);
      setName(name.trim());
      setIncludeSensitive(includeSensitive);
      setSaveDraft(undefined);
      setError('');
      setBaseline({ config, name: name.trim(), timeout, includeSensitive, multipart });
      const scope = includeSensitive ? '包含明文请求头、正文和参数。' : '已排除鉴权头、敏感参数和正文。';
      onNotice('请求已保存。' + scope + (multipart?.some(part => part.kind === 'file') ? '再次打开时需要重新选择附件。' : ''), 'success');
      feedback(true);
    } catch (error) {
      setSaveError((error as Error).message);
      feedback(false);
    }
  }
  async function remove(entry: HttpEntry) {
    if (
      !(await confirm({
        title: `删除请求“${entry.name}”？`,
        detail: <><code className="http-remove-url">{parseHttpConfig(entry.config).url}</code><p>仅删除本机请求集合中的这一项，会话历史保留。</p></>,
        confirm: '删除请求',
        context: 'HTTP 调试'
      }))
    )
      return;
    try {
      const index = pageEntries.indexOf(entry);
      persist(entries.filter((item) => item.id !== entry.id));
      requestAnimationFrame(() => {
        const buttons = collectionBody.current?.querySelectorAll<HTMLButtonElement>('[data-motion-key] > button:first-child');
        const next = buttons && buttons[Math.min(index,buttons.length-1)];
        (next ?? collection.current?.querySelector<HTMLInputElement>('.http-collection-search'))?.focus();
      });
      if (selected === entry.id) {
        setSelected('');
        setBaseline({ config: '', name, timeout, includeSensitive, multipart: null });
      }
    } catch (error) {
      setFileStatus(String(error));
    }
  }
  const entryIndex = useMemo(() => entries.map(entry => (entry.name + '\n' + entry.config).toLowerCase()), [entries]);
  const matchingEntries = useMemo(() => {
    if (!search) return entries;
    const term = search.toLowerCase();
    return entries.filter((_, index) => entryIndex[index].includes(term));
  }, [entries, search, entryIndex]);
  const pages = Math.max(1, Math.ceil(matchingEntries.length / collectionPageSize));
  async function exportEntries(rows: HttpEntry[], filtered: boolean) {
    const sensitive = rows.filter(item => item.sensitive).length;
    let exclude = false;
    const filename = filtered ? 'devkit-http-matches.json' : 'devkit-http-collection.json';
    if (!(await confirm({
      title: filtered ? '导出当前匹配的请求？' : '导出全部已保存请求？',
      detail: <><p>共 {rows.length} 条，其中 {sensitive} 条可能包含明文请求头、正文或敏感参数。不含历史记录和附件内容。</p>
        <p>{filename} · {window.devkitDesktop ? '另存时选择位置' : '浏览器下载'}</p>
        <small>排除敏感内容会移除正文、表单值和常见敏感字段，请另行核对自定义字段。</small></>,
      confirm: '导出已存内容', cancel: '取消', alternative: { label: '排除敏感内容后导出', choose: () => { exclude = true; } },
    }))) return;
    try { setFileStatus(await saveText(exportHttpCollection(rows, exclude), filename, onNotice)); }
    catch (error) { setFileStatus(String(error)); }
  }
  const page = Math.min(requestedPage, pages - 1);
  const pageEntries = matchingEntries.slice(page * collectionPageSize, (page + 1) * collectionPageSize);
  useMotionList(collectionBody, pageEntries.map((entry) => entry.id).join('|'), !!search);
  useEffect(() => {
    if (collectionBody.current) collectionBody.current.scrollTop = 0;
  }, [page, search]);
  const recent = (
            <section className="http-history">
              <h3>
                会话历史 <small>{history.length}/20 · 仅内存，配置合计最多 400 万字符</small>
              </h3>
              {history.length > 0 && (
                <div><button className="text-button" onClick={() => setHistory([])}>
                  清空历史
                </button></div>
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
                  <time>{item.time}</time>
                  <strong>{item.method}</strong>
                  <span>{item.url}</span>
                  <small>{item.status}</small>
                </button>
              ))}
              {!history.length && <p className="preview-note">发送后记录最近 20 次请求。</p>}
            </section>
  );
  const submit = (
    <MotionButton
              trackBusy
              cancellable
              className="run-button http-submit"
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
  );
  const settings = (
    <ActionPopover className="http-settings" triggerClassName="text-button" label="请求设置"
      trigger={<><SlidersHorizontal size={14}/><span>设置</span></>}>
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
      {multipart && <small>包含附件的请求不能生成代码。</small>}
    </ActionPopover>
  );
  const quick = workspaceMode === 'quick';
  function openCollection(history = false) {
    setHistoryOpen(history);
    setCollectionOpen(true);
  }
  return <div className="http-studio">
    <header className="http-workspace-topline">
      <h1 className="sr-only">HTTP 调试</h1>
      <div className="http-product-tabs" role="tablist" onKeyDown={navigateTabList} aria-label="HTTP工作台模式">
        <button role="tab" aria-selected={quick} tabIndex={quick ? 0 : -1} disabled={apiBusy} onClick={() => setWorkspaceMode('quick')}>快速请求</button>
        <button role="tab" aria-selected={!quick} tabIndex={quick ? -1 : 0} disabled={!!running} onClick={() => setWorkspaceMode('api')}>接口项目</button>
      </div>
      <button ref={collectionToggle} className="secondary-button http-collection-toggle" aria-expanded={collectionOpen && !historyOpen}
        aria-haspopup="dialog" aria-controls={collectionOpen ? collectionId : undefined}
        disabled={apiBusy || !!running} onClick={() => openCollection()}>
        <FolderOpen size={15}/>请求集合
      </button>
      {quick && <button className="secondary-button" disabled={!!running || apiBusy}
        onClick={() => { setWorkspaceMode('api'); setDirectoryRequest(value => value + 1); }}>
        <BookOpen size={15}/>接口目录
      </button>}
      <div ref={setApiToolbar} hidden={quick} className="http-api-toolbar"/>
      {quick && <div className="http-quick-actions">
        <span className="http-draft-name"><span title={name}>{name}</span>{dirty && <small>未保存</small>}</span>
        <button className="secondary-button" disabled={!!running} onClick={() => {
          void allowReplace().then(allow => { if (allow) reset(example); });
        }}><Plus size={14}/>新请求</button>
        <button className="secondary-button http-history-toggle" aria-haspopup="dialog"
          disabled={!!running} onClick={() => openCollection(true)}><History size={14}/>请求历史{history.length ? ' · ' + history.length : ''}</button>
        <button className="secondary-button" disabled={!!running || invalidDraft}
          onClick={() => { setSaveError(''); setSaveDraft({name, sensitive: includeSensitive}); }}>
          <Save size={14}/>保存请求
        </button>
      </div>}
    </header>
    <div hidden={quick} inert={quick}>
      <ApiWorkspace active={active} showApi={() => setWorkspaceMode('api')} directoryRequest={directoryRequest} toolbar={apiToolbar}
        onBusy={setApiBusy} onGenerate={onGenerate} onNotice={onNotice}/>
    </div>
    {collectionOpen && <Modal title={historyOpen ? '会话历史' : '请求集合'} className="http-library-dialog"
      closeLabel={historyOpen ? "关闭会话历史" : "关闭请求集合"}
      close={() => setCollectionOpen(false)}>
      {historyOpen ? recent : (
        <aside ref={collection} id={collectionId} className="http-collection" aria-label="请求集合" data-open={collectionOpen}>
          <div className="http-collection-heading">
            <strong>已保存 · {entries.length}/100</strong>
            <small>本机存储 · {entries.filter(item => item.sensitive).length} 条可能含明文请求数据 · 不含历史</small>
          </div>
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
              onClick={() => void exportEntries(entries, false)}
            >
              <Download size={14} />
              导出全部 · {entries.length}
            </button>
            {!!search.trim() && <button className="text-button" disabled={!matchingEntries.length}
              onClick={() => void exportEntries(matchingEntries, true)}>仅导出当前匹配 · {matchingEntries.length}</button>}
            <button className="file-pick-button" disabled={!!running} onClick={() => file.current?.click()}>
              <Upload size={14} />
              导入 JSON · ≤4 MB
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
                  setFileStatus('正在读取 ' + chosen.name);
                  if (chosen.size > 4_000_000) throw new Error('请求集合文件超过 4MB。');
                  const imported = readHttpCollection(await chosen.text());
                  setFileStatus(chosen.name);
                  if (
                    !(await confirm({
                      title: '合并导入请求集合？',
                      detail: <>
                        <strong>新增 {imported.length} 项 · 保留现有 {entries.length} 项</strong>
                        <p>为导入项分配新标识。{chosen.name} 中的明文请求数据会保存在本机。</p>
                      </>,
                      confirm: '合并导入',
                      context: 'HTTP 调试'
                    }))
                  )
                    return;
                  persist([...entries, ...imported.map((entry) => ({ ...entry, id: newProjectId() }))]);
                  setFileStatus(`已从 ${chosen.name} 导入 ${imported.length} 项`);
                  setSearch('');
                  setRequestedPage(Math.floor(entries.length / collectionPageSize));
                  onNotice('请求集合已合并导入。', 'success');
                } catch (error) {
                  setFileStatus(chosen.name + " · " + String(error));
                }
              })();
            }}
          />
          {fileStatus && <p className="http-file-status" role="status">{fileStatus}</p>}
          <ResultPager jumpLabel="跳至集合页" page={page} pages={pages} onPage={setRequestedPage} label="请求集合分页" />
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
                  <SavedRequest entry={entry} />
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
        {recent}
          </section>
        </aside>
      )}
    </Modal>}
    {saveDraft && <Modal title="保存请求" close={() => setSaveDraft(undefined)} className="http-save-dialog" closeLabel="取消保存请求">
      <ModalForm onSubmit={event => {
        event.preventDefault();
        save(saveDraft.name, saveDraft.sensitive, renamed && !full);
      }} footer={<footer><ModalCancel/>
        {selectedEntry && <button className="secondary-button" type="button" disabled={full}
          onClick={() => save(saveDraft.name, saveDraft.sensitive, !renamed)}>
          {renamed && !full ? '更新原请求' : '另存副本'}
        </button>}
        <MotionButton className="run-button" disabled={!selectedEntry && full}>
          {!selectedEntry ? '保存到集合' : renamed && !full ? '另存副本' : '更新原请求'}
        </MotionButton></footer>}>
        {selectedEntry && <p className="preview-note">更新会替换「{selectedEntry.name}」。另存副本会保留原请求。</p>}
        {full && <p className="preview-note">集合已有 100 条。可更新原请求，新增前请先移除不需要的记录。</p>}
        <label className="pc-field">请求名称
          <TextInput aria-label="请求名称" value={saveDraft.name} data-modal-focus maxLength={100} autoComplete="off"
            onFocus={event => event.currentTarget.select()}
            onChange={event => setSaveDraft({ ...saveDraft, name: event.target.value })} />
        </label>
        <label className="http-sensitive">
          <input className="form-check" type="checkbox" checked={saveDraft.sensitive}
            onChange={event => setSaveDraft({ ...saveDraft, sensitive: event.target.checked })}/>
          保存时包含完整 Headers、正文与敏感参数（明文）
        </label>
        <p className="preview-note">保存在本机。{saveDraft.sensitive ? '包含明文请求数据。' : '保留方法、地址、非敏感请求头和超时。排除鉴权、常见敏感参数、正文与表单值。'}附件只保留字段结构，重新打开时需要另选文件。</p>
        {saveError && <p className="task-error" role="alert">{saveError}</p>}
      </ModalForm>
    </Modal>}
    <section className="http-workbench" hidden={!quick} inert={!quick}>
      <div className="http-main">
        <div className="http-request" tabIndex={-1} onFocusCapture={event => {
          if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
            lastInput.current = event.target;
        }}>
          <HttpRequestInput advanced key={editorKey} value={config} onValidityChange={setInvalidDraft}
            quick={{
              submit, settings, attachment: !!multipart,
              upload: <HttpMultipart fields={multipart} issue={uploadIssue} disabled={!!running}
                change={rows => { setMultipart(rows); if (response) setStale(true); }}/>,
              feedback: <>
                {!window.devkitHttp && !remoteAccess() && <p className="preview-note">请在桌面端或已登录的共享工作台发送请求。</p>}
                {remoteAccess() && <p className="preview-note"><bdi>{remoteAccess()?.visitor || '共享口令访客'}</bdi>
                  {' · '}{canSendHttp() ? '请求由共享主机 ' + location.host + ' 发出。' : '当前访客缺少发送 HTTP 请求的权限。'}
                  导出文件请在当前浏览器的下载记录中查看。</p>}
                {error && <p className="task-error" role="alert">{error}</p>}
                {uploadIssue && <p className="preview-note" role="status">{uploadIssue}</p>}
              </>,
              response: <HttpResponsePanel key={running || 'idle'} response={response} running={!!running}
                stale={stale} cancelled={cancelled} onNotice={onNotice} onError={setError} />,
            }}
            onChange={value => { setConfig(value); if (response) setStale(true); }}
            disabled={!!running} wrap tabSize={2}/>
        </div>
      </div>
    </section>
  </div>;
}
