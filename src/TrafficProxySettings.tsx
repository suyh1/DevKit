import { useState } from 'react';
import { Save, Trash2 } from 'lucide-react';
import { Modal, ModalCancel } from './project-components';
import { useConfirmation } from './Confirmation';
import { opsRequest } from './ops-api';
import { MotionButton } from './Motion';
import type { ProxyProfile, ProxyState } from './TrafficProxyWorkspace';

function draftFor(profile?: ProxyProfile) {
  return profile ? { name: profile.name, ...profile.config }
    : { name: '', listenHost: '127.0.0.1', port: 0, targetOrigin: 'http://127.0.0.1:8080', stripPrefix: '' };
}

export default function ProxySettings({ state, canEdit, canControl, close, onSaved }: {
  state: ProxyState; canEdit: boolean; canControl: boolean; close: () => void;
  onSaved: (state: ProxyState, message: string) => void;
}) {
  const [id, setId] = useState(state.proxyId);
  const profile = state.proxies.find(p => p.id === id);
  const [draft, setDraft] = useState(() => draftFor(profile));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const confirm = useConfirmation();
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftFor(profile));

  async function choose(nextId: string) {
    if (dirty && !await confirm({ title: '放弃未保存的代理设置？', detail: '切换后将载入所选代理的设置。', confirm: '放弃更改', cancel: '继续编辑' })) return;
    setId(nextId);
    setDraft(draftFor(state.proxies.find(p => p.id === nextId)));
    setError('');
  }

  async function submit(remove = false) {
    if (remove && !await confirm({ title: `删除代理「${profile?.name}」？`, detail: '此代理的监听、故障规则和抓包记录将一并移除。', confirm: '删除代理', cancel: '取消' })) return;
    setBusy(true); setError('');
    try {
      const action = remove ? 'remove-proxy' : id ? 'save-config' : 'create-proxy';
      const next = await opsRequest<ProxyState>('traffic-proxy', action, { ...draft, proxyId: id, view: 'list' });
      onSaved(next, remove ? '代理已删除。' : '代理设置已保存。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return <Modal title="代理管理" closeLabel="关闭代理管理" close={close} busy={busy} draft={dirty} wide
    footer={<footer>
      {canEdit && profile && (!profile.running || canControl) && <button className="text-button" onClick={() => void submit(true)}><Trash2 size={14} />删除代理</button>}
      <ModalCancel>{canEdit ? '取消' : '关闭'}</ModalCancel>
      {canEdit && <MotionButton className="run-button" busy={busy} onClick={() => void submit()}><Save size={14} />{id ? '保存设置' : '创建代理'}</MotionButton>}
    </footer>}>
    <div className="ops-form-grid">
      <label className="ops-field full">选择代理
        <select value={id} onChange={e => void choose(e.target.value)}>
          {state.proxies.map(p => <option key={p.id} value={p.id}>{p.name} · {p.running ? '运行中' : '已停止'}{p.port ? ' :' + p.port : ''}</option>)}
          {canEdit && <option value="">＋ 新增代理</option>}
        </select>
      </label>
      {(canEdit || profile) && <>
        <label className="ops-field">代理名称<input readOnly={!canEdit} maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <label className="ops-field">上游目标地址<input readOnly={!canEdit} value={draft.targetOrigin} onChange={e => setDraft({ ...draft, targetOrigin: e.target.value })} /></label>
        <label className="ops-field">监听网卡
          <select disabled={!canEdit} value={draft.listenHost} onChange={e => setDraft({ ...draft, listenHost: e.target.value })}>
            <option value="127.0.0.1">仅本机 (127.0.0.1)</option><option value="0.0.0.0">局域网开放 (0.0.0.0)</option>
          </select>
        </label>
        <label className="ops-field">代理端口（0 为自动分配）<input type="number" min="0" max="65535" readOnly={!canEdit} value={draft.port} onChange={e => setDraft({ ...draft, port: Number(e.target.value) })} /></label>
        <label className="ops-field full">移除路径前缀<input readOnly={!canEdit} value={draft.stripPrefix} placeholder="可选，如 /api" onChange={e => setDraft({ ...draft, stripPrefix: e.target.value })} /></label>
      </>}
      {profile?.running && <small className="full traffic-body-note">当前接入地址：{profile.addresses.join(' · ')}。更改监听网卡或端口后，请重新启动此代理。</small>}
      {error && <div className="full ops-banner-note" data-tone="error" role="alert">{error}</div>}
    </div>
  </Modal>;
}
