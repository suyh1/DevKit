import { JsonValuePreview } from './JsonViewer';
import { useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import { Modal } from './project-components';
import { Fragment, useLayoutEffect, useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Database, FolderOpen, Play, Plus, RefreshCw, Save, Search, Trash2, Zap } from 'lucide-react';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import { OpsEditor, EditorInput, EditorAction } from './OpsEditor';
import Skeleton from './Skeleton';
import { copyText } from './motion-primitives';
import { isOpsDesktop, opsRequest } from './ops-api';
import { saveText } from './files';
import { csv } from './analysis/tabular';
import { useInputSeed, type InputSeed } from './useInputSeed';
import './ops-workspaces.css';

type Connection = {
  id: string; name: string; engine: 'redis' | 'sqlite' | 'mysql' | 'postgresql';
  host: string; port: number; username: string; database: string; filePath: string;
  db: number; tls: boolean; project: string; readOnly: boolean; hasPassword: boolean; updatedAt: string;
};
type SavedQuery = { id: string; title: string; connectionId: string; sql: string; updatedAt: string };
type SchemaResult = { engine: string; dbsize?: number; cursor?: string; keys?: { key: string; type: string; ttl: number }[]; tables?: { name: string; type: string; sql?: string; schema?: string; table?: string }[] };
type QueryResult = { elapsedMs: number; columns: string[]; rows: string[][]; total?: number; truncated?: boolean };

const emptyDraft = {
  id: '', name: '', engine: 'sqlite' as Connection['engine'], host: '127.0.0.1', port: 6379,
  username: '', password: '', clearPassword: false, database: '', filePath: '', db: 0, tls: false, project: '', readOnly: true,
};

export default function DbWorkbench({ active, seed, canEdit = true, canQuery = true, canWrite = true }: {
  active: boolean; seed?: InputSeed; canEdit?: boolean; canQuery?: boolean; canWrite?: boolean;
}) {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>([]);
  const directory = useDirectoryDetail('连接列表');
  const [selectedId, setSelectedId] = useState('');
  const [tab, setTab] = useState<'browse' | 'query'>('browse');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  const [pattern, setPattern] = useState('*');
  const [schema, setSchema] = useState<SchemaResult | null>(null);
  const [tableDetails, setTableDetails] = useState<{ title: string; columns: string[][]; indexes: string[][] } | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const [redisItem, setRedisItem] = useState<{ key: string; type: string; ttl: number; value: unknown } | null>(null);

  const [keyError, setKeyError] = useState<{ key:string; message:string } | null>(null);
  const keyTrigger = useRef<HTMLButtonElement | null>(null);
  const inlineValue = useRef<HTMLTableRowElement>(null);
  const valueText = redisItem ? typeof redisItem.value === 'string' ? redisItem.value : JSON.stringify(redisItem.value, null, 2) ?? '' : '';
  const expandedValue = !!redisItem && (typeof redisItem.value === 'object' && redisItem.value !== null || valueText.length > 180 || valueText.split('\n').length > 3);
  useLayoutEffect(() => {
    if (document.activeElement === keyTrigger.current) inlineValue.current?.scrollIntoView({ block:'nearest' });
  }, [redisItem, keyError]);

  const [sql, setSql] = useState('SELECT name, type FROM sqlite_master LIMIT 50;');
  const pendingSql = useRef('');
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [page, setPage] = useState(1);

  const [editing, setEditing] = useState<typeof emptyDraft | null>(null);
  const [saveTitle, setSaveTitle] = useState('');

  const confirm = useConfirmation();
  const selected = useRef<Connection | undefined>(undefined);
  const readVersion = useRef(0);
  const listVersion = useRef(0);
  const [reading, setReading] = useState(false);
  const selectConnection = useCallback((connection?: Connection, query?: string) => {
    readVersion.current++;
    selected.current = connection;
    setSelectedId(connection?.id || '');
    setReading(false);
    setSchema(null); setTableDetails(null);
    setRedisItem(null); setKeyError(null);
    setQueryResult(null);
    setPage(1);
    setPattern('*');
    setSaveTitle('');
    setError('');
    setNotice('');
    const incoming = query ?? (pendingSql.current || undefined);
    setSql(incoming ?? (connection?.engine === 'redis' ? 'INFO server' : 'SELECT 1;'));
    if (connection) pendingSql.current = '';
    if (incoming !== undefined) setTab('query');
  }, []);
  const load = useCallback(async () => {
    const version = ++listVersion.current;
    setLoading(true);
    try {
      const data = await opsRequest<{ connections: Connection[]; savedQueries: SavedQuery[] }>('db-workbench', 'get');
      if (version !== listVersion.current) return;
      setConnections(data.connections);
      setSavedQueries(data.savedQueries);
      const next = data.connections.find(c => c.id === selected.current?.id) || data.connections[0];
      if (next?.id !== selected.current?.id || next?.updatedAt !== selected.current?.updatedAt) selectConnection(next);
      setError('');
    } catch (e) { if (version === listVersion.current) setError((e as Error).message); }
    finally { if (version === listVersion.current) setLoading(false); }
  }, [selectConnection]);

  useEffect(() => {
    if (active) void load();
    else { ++readVersion.current; setReading(false); setRedisItem(null); }
  }, [active, load]);
  useInputSeed(active && !loading && !editing, seed, text => {
    if (/^(?:postgres(?:ql)?|mysql|redis|rediss):\/\//i.test(text)) {
      try {
        const url = new URL(text);
        const engine = url.protocol.startsWith('postgres') ? 'postgresql' : url.protocol.startsWith('redis') ? 'redis' : 'mysql';
        const path = decodeURIComponent(url.pathname.slice(1));
        setEditing({ ...emptyDraft, engine, name: url.hostname, host: url.hostname,
          port: Number(url.port) || { postgresql: 5432, mysql: 3306, redis: 6379 }[engine],
          username: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
          database: engine === 'redis' ? '' : path, db: engine === 'redis' ? Number(path) || 0 : 0, tls: url.protocol === 'rediss:' });
      } catch { setError('数据库连接地址无法解析。'); }
    } else {
      if (!selected.current) pendingSql.current = text;
      setSql(text); setQueryResult(null); setTab('query');
      setNotice(selected.current ? '已将查询带入编辑器。' : '已带入查询。选择或创建连接后可执行。');
    }
  });

  const current = connections.find((c) => c.id === selectedId);
  const visibleConnections = connections.filter((c) => `${c.name} ${c.engine} ${c.host} ${c.project}`.toLowerCase().includes(filter.trim().toLowerCase()));

  async function readConnection<T>(action: string, payload: Record<string, unknown>, apply: (data: T) => void, fail: (message: string) => void = setError) {
    if (!canQuery || !selected.current) return;
    const version = ++readVersion.current;
    setReading(true); setError(''); setNotice('');
    try {
      const data = await opsRequest<T>('db-workbench', action, { ...payload, id: selected.current.id });
      if (version === readVersion.current) apply(data);
    } catch (e) {
      if (version === readVersion.current) fail((e as Error).message);
    } finally {
      if (version === readVersion.current) setReading(false);
    }
  }

  function loadSchema(cursor?: string) {
    setRedisItem(null); setKeyError(null);
    setSchema(null);
    return readConnection<SchemaResult>('schema', { pattern, cursor }, setSchema);
  }

  function runQuery(customSql?: string) {
    if (busy || reading) return;
    return readConnection<QueryResult>('query', { sql: customSql ?? sql }, result => {
      setQueryResult(result); setPage(1); setTab('query');
    });
  }

  async function saveConnection() {
    if (!editing) return;
    const res = await opsRequest<{ connections: Connection[]; savedQueries: SavedQuery[] }>('db-workbench', 'save-connection', editing);
    ++listVersion.current;
    setLoading(false);
    setConnections(res.connections);
    setEditing(null);
    if (!selected.current || editing.id === selected.current.id) selectConnection(res.connections.find(c => c.id === editing.id) || res.connections[0]);
    setNotice('连接档案已保存。');
  }

  async function removeConnection(connection: Connection) {
    const { id, name } = connection;
    if (!await confirm({ title: "移除连接档案「" + name + "」？", detail: "将删除 DevKit 保存的连接配置。数据库文件和数据会保留，关联收藏将显示原连接已移除。", confirm: "移除连接档案", cancel: "取消" })) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ connections: Connection[] }>('db-workbench', 'remove-connection', { id });
      ++listVersion.current;
      setLoading(false);
      setConnections(res.connections);
      if (selected.current?.id === id) selectConnection(res.connections[0]);
      setNotice('已删除连接档案。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function saveCurrentQuery() {
    if (busy || !saveTitle.trim() || !sql.trim()) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ savedQueries: SavedQuery[] }>('db-workbench', 'save-query', { title: saveTitle, connectionId: selectedId, sql });
      setSavedQueries(res.savedQueries);
      setSaveTitle('');
      setNotice('查询已收藏。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const pageSize = 50;
  const pageRows = queryResult ? queryResult.rows.slice((page - 1) * pageSize, page * pageSize) : [];
  const totalPages = queryResult ? Math.max(1, Math.ceil(queryResult.rows.length / pageSize)) : 1;

  return (
    <section className="ops-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><Database size={20} /></span>
          <div>
            <h1>数据库与缓存工作台</h1>
            <p>浏览当前连接的结构、键值与查询结果。</p>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={() => void load()} disabled={busy}><RefreshCw size={14} />刷新</button>
          {canEdit && <MotionButton className="run-button" onClick={() => setEditing({ ...emptyDraft })}><Plus size={14} />新增连接</MotionButton>}
        </div>
      </header>

      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <div className="ops-split" {...directory.split}>
        <aside className="ops-card">
          <div className="ops-search">
            <Search size={14} />
            <input placeholder="筛选连接档案…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          {loading ? <Skeleton kind="list" label="加载数据库连接" /> : visibleConnections.length ? (
            <div className="ops-list">
              {visibleConnections.map((c) => (
                <button key={c.id} className="ops-list-item" aria-current={c.id === selectedId} disabled={busy} onClick={(e) => {
                  directory.open(e.currentTarget);
                  selectConnection(c);
                }}>
                  <div className="ops-list-item-head">
                    <strong>{c.name}</strong>
                    <span className="ops-badge" data-tone="accent">{c.engine.toUpperCase()}</span>
                  </div>
                  <small>{c.engine === 'sqlite' ? c.filePath : `${c.host}:${c.port}${c.database ? '/' + c.database : ''}`}</small>
                  <div className="ops-row-actions">
                    <span className="ops-badge" data-tone={c.readOnly ? 'ok' : 'warn'}>{c.readOnly ? '只读保护' : '允许写入'}</span>
                    {c.project && <span className="ops-badge">{c.project}</span>}
                  </div>
                </button>
              ))}
            </div>
          ) : <div className="ops-empty">{filter.trim() ? <>没有匹配的连接档案。<button type="button" className="text-button" onClick={() => setFilter('')}>清除筛选</button></> : canEdit ? '暂无连接档案。选择「新增连接」保存第一个连接。' : '当前没有可查看的数据库连接。'}</div>}

          {savedQueries.length > 0 && (
            <>
              <strong style={{ fontSize: 12, color: 'var(--muted)' }}>已收藏查询 ({savedQueries.length})</strong>
              <div className="ops-list">
                {savedQueries.map((q) => (
                  <div key={q.id} className="ops-list-item">
                    <div className="ops-list-item-head">
                      <button type="button" className="text-button" disabled={busy || !(q.connectionId ? connections.some(c => c.id === q.connectionId) : current)} onClick={(e) => {
                        directory.open(e.currentTarget);
                        selectConnection(connections.find(c => c.id === (q.connectionId || selectedId)), q.sql);
                      }}>{q.title}</button>
                      {canEdit && <button type="button" className="icon-button" aria-label="删除收藏" onClick={(e) => {
                        e.stopPropagation();
                        void opsRequest<{ savedQueries: SavedQuery[] }>('db-workbench', 'remove-query', { id: q.id }).then((r) => setSavedQueries(r.savedQueries)).catch(e => setError(String(e)));
                      }}><Trash2 size={13} /></button>}
                    </div>
                    <small>{q.connectionId ? connections.find((c) => c.id === q.connectionId)?.name || '原连接已移除' : '未绑定连接 · ' + (current?.name || '请先选择连接')} · {q.sql.slice(0, 60)}</small>
                  </div>
                ))}
              </div>
            </>
          )}
        </aside>

        <div className="ops-card">
            {directory.back}
          {!current ? <div className="ops-empty">{canEdit ? '保存连接档案后，可在这里检查连接信息。' : '主机添加数据库连接后，可在这里查看连接信息。'}</div> : (
            <>
              <div className="ops-toolbar">
                <div>
                  <strong>{current.name}</strong>{' '}
                  <span className="ops-badge" data-tone="accent">{current.engine.toUpperCase()}</span>{' '}
                  <span className="ops-badge">{current.readOnly || !canWrite ? '只读执行' : '可读写'}</span>
                </div>
                <div className="ops-row-actions">
                  {canQuery && <button className="secondary-button" disabled={busy || reading} onClick={() => void readConnection<{ detail: string }>('test', {}, result => setNotice(result.detail))}><Zap size={14} />测试连通</button>}
                  {canEdit && <button className="secondary-button" onClick={() => setEditing({ ...current, password: '', clearPassword: false })}>编辑档案</button>}
                  {canEdit && <button className="text-button" onClick={() => void removeConnection(current)}><Trash2 size={14} />移除连接档案</button>}
                </div>
              </div>

              <SegmentedControl label="数据库工作台视图" value={tab}
                options={[{ value: 'browse', label: current.engine === 'redis' ? 'Key 浏览器' : '表结构浏览' }, { value: 'query', label: current.engine === 'redis' ? 'Redis 命令台' : 'SQL 查询台' }]}
                onChange={v => {
                  ++readVersion.current;
                  setReading(false);
                  setRedisItem(null);
                  setKeyError(null);
                  setTab(v as 'browse' | 'query');
                }} />

              {tab === 'browse' ? (
                <>
                  <div className="ops-toolbar">
                    {current.engine === 'redis' && (
                      <div className="ops-search"><Search size={14} /><input value={pattern} onChange={(e) => { setPattern(e.target.value); setSchema(null); ++readVersion.current; setReading(false); }} placeholder="Key 前缀通配，如 user:*" /></div>
                    )}
                    <MotionButton className="run-button" disabled={busy || reading || !canQuery} onClick={() => void loadSchema()}>
                      <RefreshCw size={14} />{current.engine === 'redis' ? '扫描 Key' : '读取表清单'}
                    </MotionButton>
                    {schema?.cursor && schema.cursor !== '0' && <button className="secondary-button" disabled={reading} onClick={() => void loadSchema(schema.cursor)}>扫描下一批</button>}
                  </div>
                  {schema?.keys?.length === 0 && <p role="status">{schema.cursor === '0' ? '没有匹配的 Key。' : '本批没有匹配的 Key，可继续扫描。'}</p>}
                  {schema?.keys && (
                    <div className="ops-table-wrap">
                      <table className="ops-table">
                        <thead><tr><th>Key</th><th>类型</th><th>TTL (秒)</th></tr></thead>
                        <tbody>
                          {schema.keys.map((item) => (
                            <Fragment key={item.key}><tr>
                              <td><code>{item.key}</code><button className="text-button redis-value-toggle"
                                aria-expanded={redisItem?.key === item.key} aria-label={(redisItem?.key === item.key ? '收起值 ' : '查看值 ') + item.key}
                                onClick={event => {
                                  keyTrigger.current = event.currentTarget;
                                  setKeyError(null); setRedisItem(null);
                                  if (redisItem?.key !== item.key) void readConnection<NonNullable<typeof redisItem>>('redis-get', { key:item.key }, setRedisItem, message => setKeyError({ key:item.key, message }));
                                }}>{redisItem?.key === item.key ? '收起值' : '查看值'}</button></td>
                              <td><span className="ops-badge">{item.type}</span></td>
                              <td>{item.ttl === -1 ? '永不过期' : item.ttl}</td>
                            </tr>
                            {keyError?.key === item.key && <tr ref={inlineValue}><td colSpan={3} role="alert">{keyError.message}</td></tr>}
                            {redisItem?.key === item.key && !expandedValue && <tr ref={inlineValue}><td colSpan={3}>
                              <JsonValuePreview text={valueText}><code className="redis-inline-value">{valueText || '（空字符串）'}</code></JsonValuePreview>
                              <button className="text-button" onClick={() => void copyText(valueText)}><Copy size={13}/>复制值</button>
                            </td></tr>}</Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {expandedValue && redisItem && <Modal title={'Redis 值 · ' + redisItem.key} active={active} closeLabel="关闭值详情" close={() => {
                    setRedisItem(null); requestAnimationFrame(() => keyTrigger.current?.focus());
                  }} wide>
                    <button type="button" className="secondary-button" onClick={() => void copyText(valueText)}><Copy size={14}/>复制值</button>
                    <JsonValuePreview text={valueText}><pre className="ops-pre" tabIndex={0}>{valueText}</pre></JsonValuePreview>
                  </Modal>}
                  {schema?.tables && (
                    <section>
                    <label className="ops-field">筛选表和视图<input value={tableSearch} onChange={event => setTableSearch(event.target.value)} /></label>
                    <div className="ops-table-wrap">
                      <table className="ops-table">
                        <thead><tr><th>对象名称</th><th>类型</th><th>操作</th></tr></thead>
                        <tbody>
                          {schema.tables.filter(table => table.name.toLowerCase().includes(tableSearch.trim().toLowerCase())).map((t) => (
                            <tr key={t.name}>
                              <td><code>{t.name}</code></td>
                              <td>{t.type}</td>
                              <td><button className="text-button" onClick={() => {
                                const quote = current.engine === 'mysql' ? '`' : '"';
                                const identifier = (name: string) => quote + name.replaceAll(quote, quote + quote) + quote;
                                const table = t.schema && t.table ? identifier(t.schema) + '.' + identifier(t.table) : identifier(t.name);
                                const q = `SELECT * FROM ${table} LIMIT 100;`;
                                setSql(q);
                                void runQuery(q);
                              }}>预览前 100 行</button>
                                <button className="text-button" disabled={reading} onClick={() => void readConnection<{ columns: string[][]; indexes: string[][] }>(
                                  'table-details', { table: t.table || t.name, schema: t.schema }, result => setTableDetails({ title: t.name, ...result }),
                                )}>字段与索引</button></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    </section>
                  )}
                </>
              ) : (
                <>
                  <label className="ops-field">
                    {current.engine === 'redis' ? 'Redis 命令（如 GET key、HGETALL user:1、INFO memory）' : 'SQL 查询（只读模式仅放行单条 SELECT / PRAGMA / EXPLAIN / SHOW / WITH）'}
                    <textarea value={sql} onChange={(e) => setSql(e.target.value)} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void runQuery(); } }} />
                  </label>
                  <div className="ops-toolbar">
                    <MotionButton className="run-button" busy={reading} disabled={busy || reading || !canQuery} onClick={() => void runQuery()}><Play size={14} />执行</MotionButton>
                    {canEdit && (
                      <div className="ops-row-actions">
                        <input style={{ padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)', color: 'var(--text)', fontSize: 12 }} placeholder="收藏名称…" value={saveTitle} onChange={(e) => setSaveTitle(e.target.value)} />
                        <button className="secondary-button" disabled={busy || !saveTitle.trim()} onClick={() => void saveCurrentQuery()}><Save size={14} />收藏查询</button>
                      </div>
                    )}
                  </div>
                  {queryResult && (
                    <>
                      <div className="ops-pager">
                        <span>来源：{current.name} · 耗时 {queryResult.elapsedMs} ms · 返回 {queryResult.rows.length} 行{queryResult.truncated ? '（已按 500 行截断）' : ''}</span>
                        <div className="ops-row-actions">
                          <button className="secondary-button" onClick={() => {
                            const safe = (cell: string) => /^\s*[=+\-@]/.test(cell) && !/^[+-]?\d+(?:\.\d+)?$/.test(cell) ? "'" + cell : cell;
                            void saveText(csv([queryResult.columns, ...queryResult.rows].map(row => row.map(safe))), `查询结果-${new Date().toLocaleDateString('sv-SE')}.csv`)
                              .then(setNotice, error => setError(error.message));
                          }}>导出返回结果 CSV</button>
                          <button className="secondary-button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</button>
                          <span>{page} / {totalPages}</span>
                          <button className="secondary-button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>下一页</button>
                        </div>
                      </div>
                      <div className="ops-table-wrap">
                        <table className="ops-table">
                          <thead><tr>{queryResult.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
                          <tbody>
                            {pageRows.map((row, ri) => <tr key={ri}>{row.map((cell, ci) => <td key={ci}><code>{cell}</code></td>)}</tr>)}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {tableDetails && <Modal title={tableDetails.title + ' · 字段与索引'} wide closeLabel="关闭结构" close={() => setTableDetails(null)}>
        {[
          { name: '字段', headers: ['名称', '类型', '必填', '默认值'], rows: tableDetails.columns },
          { name: '索引', headers: ['名称', '唯一', '字段或定义'], rows: tableDetails.indexes },
        ].map(section => <section key={section.name}>
          <h3>{section.name}</h3>
          {section.rows.length ? <div className="ops-table-wrap"><table className="ops-table">
            <thead><tr>{section.headers.map(header => <th key={header}>{header}</th>)}</tr></thead>
            <tbody>{section.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
          </table></div> : <p className="preview-note">暂无记录</p>}
        </section>)}
      </Modal>}
      {editing && (
        <OpsEditor title={editing.id ? '编辑数据库连接' : '新增数据库连接'} draft={editing} save={saveConnection} saveLabel="保存连接" fieldForError={message => message.includes("连接名称") ? "name" : message.includes("文件路径") ? "filePath" : undefined} close={() => setEditing(null)} wide>
          <div className="ops-form-grid">
            <EditorInput label="连接名称" name="name" required data-required="请填写连接名称。" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="例如：测试环境 Redis" />
            <label className="ops-field">引擎类型
              <select value={editing.engine} onChange={(e) => {
                const eng = e.target.value as Connection['engine'];
                const port = eng === 'redis' ? 6379 : eng === 'mysql' ? 3306 : eng === 'postgresql' ? 5432 : 0;
                setEditing({ ...editing, engine: eng, port });
              }}>
                <option value="redis">Redis (原生 RESP)</option>
                <option value="sqlite">SQLite (内置引擎)</option>
                <option value="mysql">MySQL</option>
                <option value="postgresql">PostgreSQL</option>
              </select>
            </label>
            {editing.engine === 'sqlite' ? (
              <EditorInput label="数据库文件绝对路径" full name="filePath" required data-required="请填写 SQLite 数据库文件路径。" style={{ flex: 1 }} value={editing.filePath} onChange={(e) => setEditing({ ...editing, filePath: e.target.value })} placeholder="/path/to/app.sqlite"
                action={isOpsDesktop() && <EditorAction className="secondary-button" run={() => opsRequest<string>('db-workbench', 'pick-sqlite').then((p) => { if (p) setEditing((old) => old && { ...old, filePath: p }); })}><FolderOpen size={14} />选择文件</EditorAction>} />
            ) : (
              <>
                <label className="ops-field">主机地址<input value={editing.host} onChange={(e) => setEditing({ ...editing, host: e.target.value })} /></label>
                <label className="ops-field">端口<input type="number" value={editing.port} onChange={(e) => setEditing({ ...editing, port: Number(e.target.value) })} /></label>
                <label className="ops-field">用户名（可选）<input value={editing.username} onChange={(e) => setEditing({ ...editing, username: e.target.value })} /></label>
                <label className="ops-field">密码（留空则保留原密码）<input type="password" value={editing.password} disabled={editing.clearPassword} onChange={(e) => setEditing({ ...editing, password: e.target.value })} /></label>
                {!!editing.id && <label className="ops-check-row"><input type="checkbox" checked={editing.clearPassword} onChange={event => setEditing({ ...editing, clearPassword: event.target.checked })} />清除已保存的密码</label>}
                {editing.engine === 'redis' && <label className="ops-check-row"><input type="checkbox" checked={editing.tls} onChange={event => setEditing({ ...editing, tls: event.target.checked })} />使用 TLS</label>}
                <p className="full">连接凭据以明文保存在主机上，并随完整配置备份导出。</p>
                {editing.engine === 'redis'
                  ? <label className="ops-field">DB 编号 (0–15)<input type="number" min="0" max="15" value={editing.db} onChange={(e) => setEditing({ ...editing, db: Number(e.target.value) })} /></label>
                  : <label className="ops-field">默认库名<input value={editing.database} onChange={(e) => setEditing({ ...editing, database: e.target.value })} /></label>}
              </>
            )}
            <label className="ops-field">关联项目（可选）<input value={editing.project} onChange={(e) => setEditing({ ...editing, project: e.target.value })} /></label>
            <label className="ops-check-row full">
              <input type="checkbox" className="form-check" checked={editing.readOnly} onChange={(e) => setEditing({ ...editing, readOnly: e.target.checked })} />
              <span>启用只读保护（阻止写操作与 DDL 变更）</span>
            </label>
          </div>
        </OpsEditor>
      )}
    </section>
  );
}
