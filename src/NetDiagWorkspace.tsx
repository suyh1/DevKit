import { useMemo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Plus, RefreshCw, Save, Trash2 } from 'lucide-react';
import { Modal } from './project-components';
import SegmentedControl from './SegmentedControl';
import { MotionButton } from './Motion';
import Skeleton from './Skeleton';
import { copyText } from './motion-primitives';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { opsRequest, isOpsDesktop } from './ops-api';
import { parseWorkspaceLink } from './workspace-link-format';
import { useInputSeed, type InputSeed } from './useInputSeed';
import { measureDirectoryRoom } from './directory-room';
import { draftHosts, type HostProfile, type HostsPreview } from './hosts-comparison';
import HostsComparison from './HostsComparison';
import HostsProfiles from './HostsProfiles';
import NetworkPorts, { filteredPorts, nextSnapshot, type PortQuery, type PortSnapshot } from './NetworkPorts';
import PathSummary from './PathSummary';
import './ops-workspaces.css';
import './network.css';

type Tab = 'hosts' | 'ports';
type SystemSnapshot = { hostsPath: string; systemHosts: string; profiles: HostProfile[]; hasBackup?: boolean };

function changed(item: HostProfile | null, profiles: HostProfile[]) {
  if (!item) return false;
  const saved = profiles.find((p) => p.id === item.id);
  return !saved || item.name !== saved.name || item.enabled !== saved.enabled || item.content !== saved.content;
}

export default function NetDiagWorkspace({
  active,
  seed,
  canEdit = true,
  canControl = true,
}: {
  active: boolean;
  seed?: InputSeed;
  canEdit?: boolean;
  canControl?: boolean;
}) {
  const confirm = useConfirmation();
  const [tab, setTab] = useState<Tab>('hosts');
  const [editing, edit] = useState(false);
  const [hosts, setHosts] = useState<SystemSnapshot>({ hostsPath: '', systemHosts: '', profiles: [] });
  const { profiles, systemHosts, hostsPath } = hosts;
  const [draft, setDraft] = useState<HostProfile | null>(null);
  const [preview, setPreview] = useState<HostsPreview | null>(null);
  const [query, setQuery] = useState<PortQuery>({ term: '' });
  const [snapshot, setSnapshot] = useState<PortSnapshot>({ ports: [], sampledAt: '' });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState({ text: '', failed: false });
  const notify = (text: string, failed = false) => setMessage({ text, failed });
  const current = profiles.find((p) => p.id === draft?.id);
  const dirty = changed(draft, profiles);
  const conflict = dirty && !!draft?.id && current?.updatedAt !== draft.updatedAt;
  useBeforeUnload(canEdit && dirty);
  const viewing = useRef({ dirty, draft });
  viewing.current = { dirty, draft };
  const area = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLTextAreaElement>(null);
  const lastField = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    inFlight.current?.abort();
    const request = new AbortController();
    inFlight.current = request;
    setLoading(true);
    notify('');
    try {
      if (tab === 'hosts') {
        const data = await opsRequest<SystemSnapshot>('net-diag', 'get', { section: 'hosts' }, request.signal);
        if (request.signal.aborted) return;
        const state = viewing.current;
        setHosts(data);
        // A refresh, including returning from ports, cannot consume an unsaved edit.
        if (!state.dirty) setDraft(data.profiles.find((p) => p.id === state.draft?.id) ?? data.profiles[0] ?? null);
      } else {
        const data = await opsRequest<PortSnapshot>('net-diag', 'get', { section: 'ports' }, request.signal);
        if (!request.signal.aborted) setSnapshot(previous => nextSnapshot(previous, data));
      }
    } catch (e) {
      if (!request.signal.aborted) {
        if (tab === 'ports') setSnapshot(previous => nextSnapshot(previous, { ports: [], sampledAt: '', sampleState: 'failed', warning: (e as Error).message }));
        else notify((e as Error).message, true);
      }
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [tab]);
  useEffect(() => {
    if (active) void load();
    return () => inFlight.current?.abort();
  }, [active, load]);
  useEffect(() => {
    if (!active) return;
    function follow() {
      const link = parseWorkspaceLink(location.hash);
      const target = link?.page === 'net-diag' && /^ports(?::(\d{1,5}))?$/.exec(link.id ?? '');
      if (!target) return;
      const port = Number(target[1]);
      setQuery(port > 0 && port <= 65535 ? { term: String(port), exact: port } : { term: '' });
      setTab('ports');
    }
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, [active]);

  function focusEditor(field?: HTMLTextAreaElement | HTMLInputElement | null) {
    requestAnimationFrame(() => {
      (field?.isConnected ? field : name.current)?.focus();
    });
  }
  async function select(item: HostProfile, intent: string) {
    if (item.id && item.id === draft?.id) {
      edit(true);
      focusEditor(lastField.current);
      return;
    }
    if (
      dirty &&
      !(await confirm({
        title: '放弃 Hosts 方案草稿？',
        context: draft?.name || '未命名方案',
        detail: <>{intent}，将丢失未保存的编辑。系统文件保持不变。</>,
        confirm: '放弃并继续',
        cancel: '返回编辑',
      }))
    ) {
      setTab('hosts');
      edit(true);
      focusEditor(lastField.current);
      return;
    }
    setTab('hosts');
    edit(true);
    setDraft(item);
    notify('');
    focusEditor();
  }
  useInputSeed(active && canEdit && !loading && !busy, seed, (text) => {
    void select({ id: '', name: '从总览带入', enabled: false, content: text, updatedAt: '' }, '带入总览中的映射');
  });
  function create() {
    void select(
      { id: '', name: '', enabled: true, content: '127.0.0.1 api.dev.local\n127.0.0.1 admin.dev.local', updatedAt: '' },
      '新建 Hosts 方案',
    );
  }
  async function removeProfile(profile: HostProfile) {
    if (
      !(await confirm({
        title: '删除 Hosts 方案「' + profile.name + '」？',
        detail: (dirty ? '未保存的编辑也会丢失。' : '') + '本次仅移除 DevKit 中的方案。重新应用前，系统 Hosts 文件保持不变。',
        confirm: '删除方案',
        cancel: '取消',
      }))
    )
      return;
    notify('');
    setBusy(true);
    try {
      const data = await opsRequest<{ profiles: HostProfile[] }>('net-diag', 'remove-profile', { id: profile.id, updatedAt: profile.updatedAt });
      setHosts({ ...hosts, profiles: data.profiles });
      const next = data.profiles[0];
      setDraft(next ?? null);
      if (next) focusEditor();
      else {
        edit(false);
        requestAnimationFrame(() =>
          area.current?.closest('.network-operations')?.querySelector<HTMLButtonElement>('.network-create')?.focus(),
        );
      }
      notify('已删除方案。系统文件未更改。');
    } catch (e) {
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  async function saveProfile(item: HostProfile, toggleOnly = false, review = false) {
    if (!item.name.trim()) {
      edit(true);
      focusEditor();
      notify('请填写 Hosts 方案名称。', true);
      return;
    }
    notify('');
    setBusy(true);
    try {
      const res = await opsRequest<{ profiles: HostProfile[] }>('net-diag', toggleOnly ? 'toggle-profile' : 'save-profile',
        toggleOnly ? { id: item.id, enabled: item.enabled } : item);
      setHosts({ ...hosts, profiles: res.profiles });
      const saved = res.profiles.find((p) => p.id === item.id) ?? res.profiles[0];
      if (toggleOnly) {
        setDraft(prev => {
          if (!prev || prev.id !== item.id || !saved) return prev;
          if (!dirty) return saved;
          const same = current?.content === saved.content && current.name === saved.name && prev.updatedAt === current.updatedAt;
          return { ...prev, enabled: saved.enabled, updatedAt: same ? saved.updatedAt : prev.updatedAt };
        });
        requestAnimationFrame(() =>
          area.current
            ?.closest('.network-operations')
            ?.querySelector<HTMLInputElement>('input[data-host-id="' + CSS.escape(item.id) + '"]')
            ?.focus({ preventScroll: true }),
        );
      } else {
        if (saved) setDraft(saved);
      }
      notify('Hosts 方案已保存。');
      if (review) await previewHosts();
    } catch (e) {
      if ((e as { status?: number }).status === 409) {
        const latest = await opsRequest<SystemSnapshot>('net-diag', 'get', { section: 'hosts' }).catch(() => null);
        if (latest) setHosts(latest);
        edit(true);
      }
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  async function previewHosts(restore = false) {
    notify('');
    setBusy(true);
    try {
      setPreview(await opsRequest<HostsPreview>('net-diag', restore ? 'preview-hosts-backup' : 'preview-hosts'));
    } catch (e) {
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  async function applyHosts() {
    if (!preview || preview.current === preview.merged) return;
    setBusy(true);
    notify('');
    try {
      const res = await opsRequest<{ systemHosts: string }>('net-diag', preview.restore ? 'restore-hosts' : 'apply-hosts', { expected: preview.merged, before: preview.current });
      setPreview(null);
      setHosts({ ...hosts, systemHosts: res.systemHosts, hasBackup: true });
      notify((preview.restore ? '已备份当前文件并恢复上一版至 ' : '已自动备份原文件并应用已启用的 Hosts 方案至 ') + preview.hostsPath);
    } catch (e) {
      notify((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  function copy(text: string, label: string) {
    void copyText(text).then(
      () => notify(label + '已复制。'),
      (reason) => notify(reason.message, true),
    );
  }
  const merged = useMemo(() => draftHosts(systemHosts, profiles, draft), [systemHosts, profiles, draft]);
  const visible = useMemo(() => filteredPorts(snapshot.ports, query), [snapshot.ports, query]);
  const blocked = busy || loading;
  const requestButton = useRef<HTMLButtonElement | null>(null);
  function runFrom(button: HTMLButtonElement, request: () => Promise<void>) {
    requestButton.current = document.activeElement === button ? button : null;
    void request();
  }
  // A disabled button loses keyboard focus during IPC. Restore it before the
  // preview dialog records its opener, unless the reader moved elsewhere.
  useLayoutEffect(() => {
    if (active && blocked) return;
    const button = requestButton.current;
    requestButton.current = null;
    if (active && button?.isConnected && document.activeElement === document.body) button.focus({ preventScroll: true });
  });
  const note = message.text && (
    <div className="ops-banner-note" role={message.failed ? 'alert' : 'status'} data-tone={message.failed ? 'error' : ''}>
      {message.text}
    </div>
  );
  const hasLoaded = tab === 'hosts' ? !!hostsPath : !!snapshot.sampledAt;
  return (
    <section className="ops-workspace network-operations">
      <header className="network-bar">
        <h1>网络配置</h1>
        <SegmentedControl
          label="网络诊断功能"
          value={tab}
          disabled={busy}
          options={[
            { value: 'hosts', label: 'Hosts 方案 ' + profiles.length },
            { value: 'ports', label: '端口排查' + (snapshot.sampledAt ? ' ' + visible.length : '') },
          ]}
          onChange={setTab}
        />
        {tab === 'hosts' && (
          <>
            <HostsProfiles
              profiles={profiles}
              draft={draft}
              canEdit={canEdit}
              busy={blocked}
              save={(p) => void saveProfile(p, true)}
              select={(p) => void select(p, '切换到「' + p.name + '」')}
            />
            {canEdit && (
              <MotionButton className="secondary-button network-create" disabled={blocked} onClick={create}>
                <Plus size={14} />
                新建方案
              </MotionButton>
            )}
          </>
        )}
        <button className="secondary-button" onClick={(event) => runFrom(event.currentTarget, load)} disabled={blocked}>
          <RefreshCw size={14} />
          刷新状态
        </button>
        {tab === 'hosts' && (
          <div className="network-primary">
            {canEdit && (
              <MotionButton
                className="secondary-button"
                disabled={blocked || !draft || !dirty || conflict}
                onClick={() => draft && void saveProfile(draft)}
              >
                <Save size={14} />
                保存方案
              </MotionButton>
            )}
            {canEdit && canControl && draft && dirty && draft.enabled && !conflict &&
              <button className="secondary-button" disabled={blocked} onClick={event => runFrom(event.currentTarget, () => saveProfile(draft, false, true))}>
                先保存再核对
              </button>}
            {canControl && (
              <MotionButton
                className="run-button"
                disabled={blocked || !hostsPath}
                onClick={(event) => runFrom(event.currentTarget, previewHosts)}
              >
                <Check size={14} />
                按已保存方案核对
              </MotionButton>
            )}
          </div>
        )}
      </header>
      {!preview && note}
      {loading && !hasLoaded && <Skeleton kind="list" label={tab === 'hosts' ? '读取系统 Hosts' : '读取监听端口'} />}
      <div className="network-main" ref={area}>
        <div hidden={tab !== 'hosts' || (!hostsPath && loading)} ref={measureDirectoryRoom}>
          <HostsComparison
            scope={draft?.id || 'new'}
            before={systemHosts}
            after={merged}
            draft={dirty}
            enabled={draft?.enabled}
            editing={editing}
            onMode={edit}
            editor={
              draft ? (
                <div className="network-form">
                  <div className="network-title">
                    <button
                      className="text-button"
                      onClick={() =>
                        area.current?.closest('.network-operations')?.querySelector<HTMLButtonElement>('.network-profiles>button')?.click()
                      }
                    >
                      <ArrowLeft size={14} />
                      返回方案列表
                    </button>
                    <span>{dirty ? '未保存' : canEdit ? '已保存' : '只读'}</span>
                    {canEdit && current && (
                      <button className="text-button" disabled={blocked} onClick={() => void removeProfile(current)}>
                        <Trash2 size={14} />
                        删除方案
                      </button>
                    )}
                  </div>
                  {conflict && <div className="network-conflict" role="alert">
                    <p>{current ? '主机版本已更新。请对照并合并后再保存。' : '此方案已被删除，可将草稿另存为新方案。'}</p>
                    <button className="text-button" onClick={() => copy(draft.content, '我的修改')}>复制我的修改</button>
                    {current ? <details>
                      <summary>查看主机最新版本</summary>
                      <p>{current.name} · {current.enabled ? '已加入应用清单' : '未启用'}</p>
                      <pre>{current.content}</pre>
                      <button className="secondary-button" disabled={blocked || !canEdit} onClick={() => setDraft({ ...draft, updatedAt: current.updatedAt })}>
                        已核对，保留合并后的草稿
                      </button>
                    </details> : <button className="secondary-button" disabled={blocked || !canEdit} onClick={() => setDraft({ ...draft, id: '', updatedAt: '' })}>转为新方案草稿</button>}
                  </div>}
                  <div className="network-fields">
                    <label className="ops-field">
                      方案名称
                      <input
                        ref={name}
                        maxLength={80}
                        readOnly={!canEdit || busy}
                        value={draft.name}
                        onFocus={(e) => {
                          lastField.current = e.currentTarget;
                        }}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                        placeholder="例如测试环境内网域名"
                      />
                    </label>
                    <label className="ops-check-row">
                      <input
                        type="checkbox"
                        className="form-check"
                        disabled={!canEdit || busy}
                        checked={draft.enabled}
                        onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                      />
                      加入系统应用清单
                    </label>
                  </div>
                  <label className="ops-field">
                    Hosts 映射规则（每行一条 IP 与域名）
                    <textarea
                      ref={content}
                      rows={5}
                      readOnly={!canEdit || busy}
                      spellCheck={false}
                      value={draft.content}
                      onFocus={(e) => {
                        lastField.current = e.currentTarget;
                      }}
                      onChange={(e) => setDraft({ ...draft, content: e.target.value })}
                    />
                  </label>
                </div>
              ) : (
                <div className="ops-empty">{canEdit ? '选择已有的 Hosts 方案，或新建方案。' : '可以在差异预览中查看系统 Hosts 内容。'}</div>
              )
            }
          />
          <div className="network-path">
            <PathSummary label="系统路径" path={hostsPath} />
            {canControl && hosts.hasBackup && <button className="text-button" disabled={blocked} onClick={event => runFrom(event.currentTarget, () => previewHosts(true))}>
              预览恢复上一版
            </button>}
            <button className="text-button" onClick={() => copy(systemHosts, '系统 Hosts')}>
              <Copy size={14} />
              复制原文
            </button>
            {!systemHosts && <span>文件为空或无读取权限</span>}
          </div>
        </div>
        <div hidden={tab !== 'ports' || (!snapshot.sampledAt && loading)}>
          <NetworkPorts
            rows={visible}
            snapshot={snapshot}
            query={query}
            onQuery={setQuery}
            canControl={canControl}
            busy={blocked}
            setBusy={setBusy}
            update={data => setSnapshot(previous => nextSnapshot(previous, data))}
            notify={notify}
            refresh={() => void load()}
          />
        </div>
      </div>
      {preview && (
        <Modal
          wide
          className="network-review"
          title={preview.restore ? '核对恢复上一版 Hosts' : '核对系统 Hosts 变更'}
          closeLabel="关闭变更预览"
          close={() => {
            notify('');
            setPreview(null);
          }}
          busy={busy}
          description={(isOpsDesktop() ? '本机' : window.location.hostname) + ' · ' + preview.hostsPath}
          footer={
            <footer>
              <button
                className="text-button"
                disabled={busy}
                onClick={() => {
                  notify('');
                  setPreview(null);
                }}
              >
                取消
              </button>
              <MotionButton
                className="run-button"
                busy={busy}
                disabled={!canControl || preview.current === preview.merged}
                onClick={(event) => runFrom(event.currentTarget, applyHosts)}
              >
                {preview.restore ? '备份当前文件并恢复' : '备份并写入系统'}
              </MotionButton>
            </footer>
          }
        >
          <div className="network-review-bar">
            {!preview.restore && <details>
              <summary>已启用 {preview.names.length} 个方案</summary>
              <ul>
                {preview.names.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </details>}
            <button
              className="text-button"
              disabled={busy}
              onClick={(event) => runFrom(event.currentTarget, () => previewHosts(!!preview.restore))}
            >
              <RefreshCw size={14} />
              重新核对
            </button>
            <button className="text-button" onClick={() => copy(preview.merged, preview.restore ? '上一版内容' : '合并内容')}>
              <Copy size={14} />
              {preview.restore ? '复制上一版内容' : '复制合并内容'}
            </button>
          </div>
          <p>仅保留上一份系统文件备份。{preview.restore ? '恢复后，当前文件将成为新的上一版，已保存方案不变。'
            : dirty ? '仅应用已保存且启用的方案，未保存的草稿不参与写入。' : '将写入已保存且启用的方案。'}</p>
          {note}
          <HostsComparison confirm before={preview.current} after={preview.merged} scope="review" />
        </Modal>
      )}
    </section>
  );
}
