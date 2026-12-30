import { useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, Copy, SlidersHorizontal, UsersRound } from 'lucide-react';
import { auditAction, auditOutcome } from './audit-labels';
import { useConfirmation } from './Confirmation';
import FloatingDetails from './FloatingDetails';
import { copyText } from './motion-primitives';
import { projectRequest, type Sharing, type SharingAudit } from './project-api';
import { Field } from './project-components';
import SegmentedControl from './SegmentedControl';
import SharingPassword from './SharingPassword';
import { passwordAdminAvailable, visitorGrantState, type SharingService } from './sharing-grants';
import { TextInput } from './TextControl';

type Props = {
  draft: Sharing;
  saved: Sharing;
  catalog: SharingService[];
  active: number;
  password: string;
  setPassword: (value: string) => void;
  change: (value: Sharing) => void;
  openServices: (filter: string | SharingService) => void;
  openVisitors: () => void;
  visible: boolean;
};

const auditDay = (at: string) => new Date(at).toLocaleDateString();
const auditKey = (item: SharingAudit) => [item.at, item.visitor, item.action].join('|');
const auditName = (item: SharingAudit) => item.visitor ||
  (item.action === 'session.login' && item.outcome === 'denied' ? '未核实身份' :
   item.action === 'projects.scope-migration' ? '主机' : '通用口令');

export function AccessHistory({ saved, draft, catalog, locate, opened }: Pick<Props, 'saved' | 'draft' | 'catalog'> & {
  locate: (index: number) => void; opened: () => void;
}) {
  const [audit, setAudit] = useState<SharingAudit[] | null>(null);
  const [error, setError] = useState('');
  const records = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const [day, setDay] = useState(''), [filter, setFilter] = useState('');
  const anchor = useRef<{ key: string; top: number } | null>(null);
  const dates = [...new Set(audit?.map(row => auditDay(row.at)))];
  const matches = audit?.filter(item => (!day || auditDay(item.at) === day) &&
    [auditName(item), auditAction(item.action), auditOutcome(item.outcome)].join(' ')
      .toLowerCase().includes(filter.trim().toLowerCase()));
  useLayoutEffect(() => {
    if (!audit || !anchor.current) return;
    const list = records.current?.querySelector('ul');
    const target = Array.from(list?.querySelectorAll<HTMLButtonElement>('[data-audit-visitor]') ?? [])
      .find(button => button.dataset.auditVisitor === anchor.current!.key);
    if (list) list.scrollTop = anchor.current.top;
    (target ?? records.current)?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
    anchor.current = null;
  }, [audit]);
  async function load() {
    const request = ++generation.current;
    setAudit(null);
    setError('');
    try {
      const result = await projectRequest<SharingAudit[]>('sharing-audit');
      if (generation.current === request) setAudit(result);
    } catch (error) {
      if (generation.current === request) setError((error as Error).message);
    }
  }
  return <FloatingDetails className="sharing-production sharing-history" onToggle={event => {
    if (event.currentTarget.open) { opened(); void load(); }
    else {
      // Forget addresses on dismissal, including results still in flight.
      generation.current++;
      if (!anchor.current) { setDay(''); setFilter(''); }
      setAudit(null);
      setError('');
    }
  }}><summary>访问记录</summary>
    <div className="sharing-audit-content" ref={records} tabIndex={-1}>
    {error ? <p role="alert">{error} <button type="button" className="text-button" onClick={() => {
      // The retry control is removed while loading. Keep Escape and the
      // subsequent Tab inside the history popover.
      records.current?.focus();
      void load();
    }}>重新读取</button></p>
      : audit?.length ? <>
        <div className="sharing-audit-filter">
          <select aria-label="按本地日期筛选访问记录" value={day} onChange={event => setDay(event.target.value)}>
            <option value="">全部日期</option>
            {[...new Set([...dates, ...(day ? [day] : [])])].map(date => <option key={date}>{date}</option>)}
          </select>
          <TextInput type="search" value={filter} aria-label="搜索访问记录" placeholder="访客、操作或结果"
            onChange={event => setFilter(event.target.value)} />
        </div>
        <p className="pc-hint">本地时间 · 匹配 {matches?.length} / {audit.length} 条。来源地址只表示本次连接。</p>
        <ul className="sharing-audit" tabIndex={0} aria-label="最近访问记录">{matches?.map((item, index) => {
        const account = saved.visitors?.find(row => row.name === item.visitor);
        const target = item.visitor ? draft.visitors?.findIndex(row => row.hasPassword && row.name === item.visitor) ?? -1 : -1;
        const state = !item.visitor ? auditName(item) !== '通用口令' ? '' :
          saved.allowDefault === false ? '已停用' : !saved.running ? '共享未开启' :
            saved.passwordRemoteAdmin ? '完整远程管理' : '可用全部开放权限'
          : !account ? '账号已移除' : !saved.running ? '共享未开启'
          : '当前授权 ' + catalog.filter(service => visitorGrantState(account, saved.services, service).active).length + ' 栏';
        return <li key={auditKey(item) + index}>
        <div>
          <time dateTime={item.at}>{new Date(item.at).toLocaleString()}</time>
          <strong>{auditOutcome(item.outcome)}</strong>
        </div>
        <div>
          <span>{auditName(item)}</span>
          {state && <small>{state}</small>}
          <span>{auditAction(item.action)}</span>
          {target >= 0 && <button type="button" className="text-button" data-audit-visitor={auditKey(item)}
            onClick={event => {
              anchor.current = { key: auditKey(item), top: event.currentTarget.closest('ul')?.scrollTop ?? 0 };
              const parent = records.current?.closest('details');
              if (parent) parent.open = false;
              locate(target);
            }}>核对访客权限</button>}
        </div>
        {item.sourceAddress ? <details onToggle={event => {
          if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'nearest' });
        }}>
          <summary>来源地址</summary>
          <code dir="ltr">{item.sourceAddress}</code>
        </details> : <small>来源未记录</small>}
      </li>})}</ul>
      {!matches?.length && <button className="text-button" type="button" onClick={() => { setFilter(''); setDay(''); }}>清除筛选</button>}
      </> : <p role="status">{audit ? '暂无访问记录。' : '正在读取审计记录…'}</p>}
    </div>
  </FloatingDetails>;
}

function LiveAddresses({ addresses, changed }: { addresses: string[]; changed: boolean }) {
  const [notice, setNotice] = useState<{ text: string; failed?: boolean }>();
  const latest = useRef(0);
  async function copy(url: string) {
    const current = ++latest.current;
    setNotice(undefined);
    try {
      await copyText(url);
      if (current === latest.current) setNotice({ text: '共享地址已复制。' });
    } catch (error) {
      if (current === latest.current) setNotice({ text: String(error), failed: true });
    }
  }
  return <div className="pc-sharing-state" data-running>
    {addresses.map(url => <div key={url}>
      <code>{url}</code>
      <button type="button" className="text-button" onClick={() => void copy(url)}>
        <Copy size={14} />复制地址
      </button>
    </div>)}
    {notice && <small role={notice.failed ? 'alert' : 'status'}>{notice.text}</small>}
    {changed && <small>以上是当前地址。应用连接设置后，请重新核对地址。</small>}
  </div>;
}

export default function SharingSettings({ draft, saved, catalog, active, password, setPassword, change,
  openServices, openVisitors, visible }: Props) {
  const visitors = draft.visitors ?? [];
  const named = draft.allowDefault === false;
  const confirm = useConfirmation();
  const risk = useId();
  const available = passwordAdminAvailable(draft, password);
  async function setPasswordAdmin(enable: boolean) {
    if (enable && (!available || !await confirm({
      title: '为通用口令开启完整远程管理？',
      detail: <>
        <p>所有持有通用口令的人都能在已开放的栏目和操作范围内直接访问主机目录，无需逐个授权目录。部分操作可修改或删除文件。</p>
        <p>使用同一口令时无法区分操作者。请只将口令交给可信管理员。独立访客账号的权限保持不变。</p>
      </>,
      confirm: '确认授予', cancel: '取消',
    }))) return;
    change({ ...draft, passwordRemoteAdmin: enable });
  }
  const enabled = catalog.filter(s => draft.services[s.id]?.enabled);
  const connectionChanged = draft.host !== saved.host || draft.port !== saved.port ||
    JSON.stringify(draft.tls) !== JSON.stringify(saved.tls);
  return <>
    <div className="sharing-setup">
      <section className="sharing-login">
        <h3>登录方式</h3>
        <SegmentedControl label="登录方式" value={named ? 'named' : 'shared'}
          options={[{ value: 'shared', label: '通用口令和访客' }, { value: 'named', label: '仅限访客' }]}
          onChange={value => change({ ...draft, allowDefault: value === 'shared' })} />
        {!named && <SharingPassword existing={draft.hasPassword} value={password} onChange={setPassword}
          label={draft.hasPassword ? '更换访问口令（留空保留）' : '首次访问口令'} />}
        {!named && <label className="sharing-password-admin">
          <input type="checkbox" role="switch" className="liquid-toggle" aria-label="通用口令完整远程管理"
            aria-describedby={risk} disabled={!available} checked={available && draft.passwordRemoteAdmin === true}
            onChange={event => void setPasswordAdmin(event.target.checked)} />
          <span><strong>通用口令完整远程管理</strong>
            <small id={risk}>{!available && '请先设置至少 8 位口令。'}开启后，所有口令持有者都可在开放权限内读写主机文件，无需逐个授权目录。</small>
          </span>
        </label>}
        <p>{named ? '每人使用自己的名称和口令，只能访问获授权的内容。' :
          '通用口令可使用全部开放的栏目和操作。按人限制访问时，请选「仅限访客」。'}</p>
        <button className="sharing-people" type="button" onClick={openVisitors}>
          <UsersRound size={17} />
          <span>{visitors.length ? active + ' / ' + visitors.length + ' 名访客已获授权' : '还没有访客账号'}</span>
          <strong>{visitors.length ? '管理访客' : '添加访客'}</strong><ChevronRight size={14} />
        </button>
      </section>
      <section className="sharing-network">
        <h3>连接设置</h3>
        {visible && draft.running &&
          <LiveAddresses key={draft.addresses.join(' ')} addresses={draft.addresses} changed={connectionChanged} />}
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
          {draft.tls ? '请使用客户端信任且名称匹配的证书。' : 'HTTP 明文传输口令、会话和内容，仅用于可信局域网。'}</p>
      </section>
      <section className="sharing-quick">
        <div className="sharing-services-title">
          <h3>开放栏目 <span className="sharing-summary-pill">{enabled.length} / {catalog.length}</span></h3>
          <button className="secondary-button" type="button" onClick={() => openServices('')}><SlidersHorizontal size={14} />选择栏目</button>
        </div>
        <p>{enabled.length
          ? `${enabled.slice(0, 4).map(item => item.name).join('、')}${enabled.length > 4 ? '等 ' + enabled.length + ' 个栏目' : ''}。查看、编辑和其他操作可分别授权。`
          : '尚未开放栏目。查看、编辑和其他操作可分别授权。'}</p>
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
      <details className="sharing-production"><summary>数据目录</summary><code>{draft.directory}</code></details>
    </div>
  </>;
}
