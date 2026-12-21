import { useState } from 'react';
import { ChevronRight, Copy, SlidersHorizontal, UsersRound } from 'lucide-react';
import { auditAction, auditOutcome } from './audit-labels';
import FloatingDetails from './FloatingDetails';
import { copyText } from './motion-primitives';
import { projectRequest, type Sharing, type SharingAudit } from './project-api';
import { Field } from './project-components';
import SegmentedControl from './SegmentedControl';
import SharingPassword from './SharingPassword';
import { serviceAudience, type SharingService } from './sharing-grants';
import { TextInput } from './TextControl';

type Props = {
  draft: Sharing;
  saved: Sharing;
  catalog: SharingService[];
  active: number;
  password: string;
  setPassword: (value: string) => void;
  change: (value: Sharing) => void;
  toggle: (item: SharingService, enabled: boolean) => void;
  openServices: (filter: string | SharingService) => void;
  openVisitors: () => void;
  feedback: (message: string, failed?: boolean) => void;
};

function AccessHistory() {
  const [audit, setAudit] = useState<SharingAudit[] | null>(null);
  const [error, setError] = useState('');
  async function load() {
    setAudit(null); setError('');
    try { setAudit(await projectRequest<SharingAudit[]>('sharing-audit')); }
    catch (error) { setError((error as Error).message); }
  }
  return <FloatingDetails className="sharing-production" onToggle={event => {
    if (event.currentTarget.open) void load();
  }}><summary>访问记录</summary>
    {error ? <p role="alert">{error} <button type="button" className="text-button" onClick={() => void load()}>重新读取</button></p>
      : audit ? <ul className="sharing-audit">{audit.map((item, index) => <li key={index}>
        <time>{new Date(item.at).toLocaleString()}</time>
        <span>{item.visitor || '通用口令'}</span>
        <span>{auditAction(item.action)}</span>
        <strong>{auditOutcome(item.outcome)}</strong>
      </li>)}</ul> : <p>正在读取审计记录…</p>}
    {audit?.length === 0 && <p>暂无访问记录。</p>}
  </FloatingDetails>;
}

export default function SharingSettings({ draft, saved, catalog, active, password, setPassword, change, toggle,
  openServices, openVisitors, feedback }: Props) {
  const visitors = draft.visitors ?? [];
  const named = draft.allowDefault === false;
  const enabled = catalog.filter(s => draft.services[s.id]?.enabled);
  const connectionChanged = draft.host !== saved.host || draft.port !== saved.port ||
    JSON.stringify(draft.tls) !== JSON.stringify(saved.tls);
  return <>
    <div className="pc-sharing-state" data-running={draft.running}>
      <strong>{draft.running ? '共享正在运行' : '共享已停止'}</strong>
      {draft.running ? <>
        {draft.addresses.map(url => <div key={url}>
          <code>{url}</code>
          <button type="button" className="text-button" onClick={() => void copyText(url)
            .then(() => feedback('共享地址已复制。')).catch(error => feedback(String(error), true))}>
            <Copy size={14} />复制地址
          </button>
        </div>)}
        {connectionChanged && <small>以上是当前地址。应用连接设置后，请重新核对地址。</small>}
      </> : <span>开启后可在这里复制访问地址。</span>}
    </div>
    <div className="sharing-setup">
      <section className="sharing-login">
        <h3>登录方式</h3>
        <SegmentedControl label="登录方式" value={named ? 'named' : 'shared'}
          options={[{ value: 'shared', label: '通用口令和访客' }, { value: 'named', label: '仅限访客' }]}
          onChange={value => change({ ...draft, allowDefault: value === 'shared' })} />
        <p>{named ? '每人使用自己的名称和口令，只能访问获授权的内容。' :
          '通用口令可使用全部开放的栏目和操作。按人限制访问时，请选「仅限访客」。'}</p>
        {!named && <SharingPassword existing={draft.hasPassword} value={password} onChange={setPassword}
          label={draft.hasPassword ? '更换访问口令（留空保留）' : '首次访问口令（至少 8 位）'} />}
        <button className="sharing-people" type="button" onClick={openVisitors}>
          <UsersRound size={17} />
          <span>{visitors.length ? active + ' / ' + visitors.length + ' 名访客已获授权' : '还没有访客账号'}</span>
          <strong>{visitors.length ? '管理访客' : '添加访客'}</strong><ChevronRight size={14} />
        </button>
      </section>
      <section className="sharing-network">
        <h3>连接设置</h3>
        <div className="pc-form-grid">
          <Field label="监听范围">
            <select value={draft.host} onChange={event => change({ ...draft, host: event.target.value })}>
              <option value="0.0.0.0">局域网（所有 IPv4 网卡）</option>
              <option value="127.0.0.1">仅本机（用于测试）</option>
            </select>
          </Field>
          <Field label="端口">
            <input type="number" required min={1} max={65535} value={draft.port || ''}
              onChange={event => change({ ...draft, port: Number(event.target.value) })} />
          </Field>
        </div>
        <label className="pc-check">
          <input role="switch" className="liquid-toggle" type="checkbox" checked={draft.autoStart}
            onChange={event => change({ ...draft, autoStart: event.target.checked })} />
          下次启动 DevKit 时自动开启共享
        </label>
        <p>{draft.host === '127.0.0.1' ? '仅本机可访问，其他设备无法连接。' :
          '其他设备通过局域网访问，系统防火墙需允许所选端口入站。'}
          {draft.tls ? '请使用客户端信任且名称匹配的证书。' : 'HTTP 使用明文连接，仅用于可信网络。'}</p>
      </section>
      <section className="sharing-quick">
        <div className="sharing-services-title">
          <h3>开放栏目 <span className="sharing-summary-pill">{enabled.length} / {catalog.length}</span></h3>
          <button className="text-button" type="button" onClick={() => openServices('')}><SlidersHorizontal size={14} />设置操作权限</button>
        </div>
        <p>勾选即可查看。发送、编辑等操作需单独开放。取消勾选会清除该栏的操作权限。</p>
        <div className="sharing-quick-list">
          {catalog.map(item => {
            const service = draft.services[item.id];
            const checked = !!service?.enabled;
            const extra = checked ? item.permissions.filter(p => service[p.key]).length : 0;
            const audience = serviceAudience(visitors, draft.services, item);
            return <div key={item.id} data-selected={checked}>
              <label title={item.description}>
                <input type="checkbox" className="form-check" data-quick-service={item.id} checked={checked}
                  onChange={event => toggle(item, event.target.checked)} />
                <span>{item.name}
                  {!!audience.paused && <small>重新开放后 {audience.paused} 人恢复访问</small>}
                </span>
              </label>
              <button type="button" className="text-button" aria-label={'设置' + item.name + '操作权限'}
                onClick={() => openServices(item)}>
                {checked ? extra ? extra + ' 项操作' : item.id === 'file-shares' ? '查看与下载' : '仅查看' : '设置'}
                <ChevronRight size={13} />
              </button>
            </div>;
          })}
        </div>
      </section>
    </div>
    <div className="sharing-advanced">
      <details className="sharing-production">
        <summary>HTTPS 与证书 <small>{draft.tls ? '已启用' : '未启用'}</small></summary>
        <label><input role="switch" className="liquid-toggle" type="checkbox" checked={!!draft.tls}
          onChange={event => change({ ...draft, tls: event.target.checked ? { cert: '', key: '', hostname: '' } : null })} />使用 HTTPS</label>
        {draft.tls && <div className="pc-form-grid">
          <Field label="PEM 证书绝对路径"><TextInput required value={draft.tls.cert} onChange={event => change({ ...draft, tls: { ...draft.tls!, cert: event.target.value } })} /></Field>
          <Field label="PEM 私钥绝对路径"><TextInput required value={draft.tls.key} onChange={event => change({ ...draft, tls: { ...draft.tls!, key: event.target.value } })} /></Field>
          <Field label="证书对应域名或 IPv4"><TextInput placeholder="留空时使用主机 IP" value={draft.tls.hostname} onChange={event => change({ ...draft, tls: { ...draft.tls!, hostname: event.target.value } })} /></Field>
        </div>}
      </details>
      <AccessHistory />
      <details className="sharing-production"><summary>数据目录</summary><code>{draft.directory}</code></details>
    </div>
  </>;
}
