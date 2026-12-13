import { useEffect, useId, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { lanRequest, type HostDraft } from './lan-api';
import { TextInput } from './TextControl';

import type { SessionProfile, SessionField } from '../shared/workspace-plugins.mjs';

type Props = { draft: HostDraft; patch: (value: Partial<HostDraft>) => void };
export function DeviceAddress({ draft, patch, profile }: Props & {profile:SessionProfile}) {
  const [devices, setDevices] = useState<{ path: string; manufacturer?: string }[]>();
  const [error, setError] = useState(''), [refresh, setRefresh] = useState(0), list = useId();
  useEffect(() => {
    let active = true;
    setError(''); setDevices(undefined);
    void lanRequest<NonNullable<typeof devices>>('protocol-devices', { mode: draft.mode }).then(rows => { if (active) setDevices(rows); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [draft.mode, refresh]);
  return <div className="lan-field lan-address"><label htmlFor={list + '-input'}>{profile.name}设备</label>
    <div className="lan-device-picker"><TextInput id={list + '-input'} data-modal-focus list={list} required value={draft.address} placeholder={profile.addressHint} onChange={e => patch({ address: e.target.value })} />
      <button type="button" className="icon-button" aria-label={'刷新'+profile.name+'设备'} onClick={() => setRefresh(i => i + 1)}><RefreshCw size={15} /></button></div>
    <datalist id={list}>{devices?.map(device => <option key={device.path} value={device.path}>{device.manufacturer}</option>)}</datalist>
    {error ? <small role="alert">{error}</small> : <small role="status">{devices === undefined ? '正在读取'+profile.name+'设备…' :
      devices.length ? '已发现 ' + devices.length + ' 个'+profile.name : '未检测到'+profile.name+'。可先保存档案，接入设备后刷新。'}</small>}
  </div>;
}
export default function SessionProtocolFields({ draft, patch, profile }: Props & {profile?:SessionProfile}) {
  if (!profile || (!profile.fields.length && !profile.login)) return null;
  const { login, fields, port } = profile;
  const update = (f:SessionField, value:string|number) => {
    const override=f.portOverride;
    const automatic=override && (draft.port===port || draft.port===override.port);
    patch({options:{...draft.options,[f.key]:value}, ...(f.identity && {password:''}),
      ...(automatic && {port:value===override.value ? override.port : port})});
  };
  return <fieldset className="lan-host-section"><legend>{profile.title}</legend><div className="lan-host-fields">
    {login && <label className="lan-field">用户名<TextInput value={draft.user || ''} placeholder={login.user} onChange={e=>patch({user:e.target.value})} maxLength={120} /></label>}
    {fields.map(f=>{
      const value=draft.options?.[f.key] ?? f.default;
      return <label className="lan-field" key={f.key}>{f.label}
        {f.choices ? <select value={value} onChange={e=>update(f,typeof f.default==='number'?Number(e.target.value):e.target.value)}>
          {f.choices.map(opt=><option key={opt.value} value={opt.value}>{opt.label}</option>)}
        </select> : typeof f.default==='number' ?
          <input type="number" required min={f.min} max={f.max} value={value} onChange={e=>update(f,Number(e.target.value))}/> :
          <TextInput value={value} maxLength={f.maxLength} placeholder={f.placeholder} onChange={e=>update(f,e.target.value)}/>}
      </label>;
    })}
  </div></fieldset>;
}
