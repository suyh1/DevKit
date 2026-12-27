import SegmentedControl from './SegmentedControl';
import { modeSelector, sessionCaption } from './session-presentation';
import { linkedPort } from './lan-protocols';
import { useEffect, useId, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { lanRequest, type HostDraft } from './lan-api';
import { TextInput } from './TextControl';

import type { SessionProfile, SessionField } from '../shared/workspace-plugins.mjs';

type Props = { draft: HostDraft; patch: (value: Partial<HostDraft>) => void };
export function DeviceAddress({ draft, patch, profile }: Props & { profile: SessionProfile }) {
  const [devices, setDevices] = useState<{ path: string; manufacturer?: string }[]>();
  const [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0),
    list = useId();
  useEffect(() => {
    let active = true;
    setError('');
    setDevices(undefined);
    void lanRequest<NonNullable<typeof devices>>('protocol-devices', { mode: draft.mode })
      .then((rows) => {
        if (active) setDevices(rows);
      })
      .catch((error) => {
        if (active) setError(error.message);
      });
    return () => {
      active = false;
    };
  }, [draft.mode, refresh]);
  return (
    <div className="lan-field lan-address">
      <label htmlFor={list + '-input'}>{profile.name}设备</label>
      <div className="lan-device-picker">
        <TextInput
          id={list + '-input'}
          title={draft.address}
          onBlur={(e) => {
            e.target.scrollLeft = e.target.scrollWidth;
          }}
          data-modal-focus
          list={list}
          required
          value={draft.address}
          placeholder={profile.addressHint}
          onChange={(e) => patch({ address: e.target.value })}
        />
        <button
          type="button"
          className="icon-button"
          aria-label={'刷新' + profile.name + '设备'}
          onClick={() => setRefresh((i) => i + 1)}
        >
          <RefreshCw size={15} />
          刷新
        </button>
      </div>
      <datalist id={list}>
        {devices?.map((device) => (
          <option key={device.path} value={device.path}>
            {device.manufacturer}
          </option>
        ))}
      </datalist>
      {draft.address.length > 36 && <code className="lan-full-path">{draft.address}</code>}
      {error ? (
        <small role="alert">{error}</small>
      ) : (
        <small role="status">
          {devices === undefined
            ? '正在读取' + profile.name + '设备…'
            : devices.length
              ? '已发现 ' + devices.length + ' 个' + profile.name
              : '未检测到' + profile.name + '。可手填路径并保存档案，接入设备后刷新。'}
        </small>
      )}
    </div>
  );
}
export default function SessionProtocolFields({
  draft,
  patch,
  profile,
  manualPort,
  placement = 'fields',
}: Props & { profile?: SessionProfile; manualPort: boolean; placement?: 'mode' | 'fields' }) {
  if (!profile || (!profile.fields.length && !profile.login)) return null;
  const { port } = profile;
  const selector = profile.fields.find(modeSelector);
  const fields = profile.fields.filter((field) => field !== selector);
  const update = (f: SessionField, value: string | number) => {
    patch({
      options: { ...draft.options, [f.key]: value },
      ...(f.identity && { password: '', clearPassword: false }),
      port: linkedPort(draft.port, port, f.portOverride, value, manualPort),
    });
  };
  if (placement === 'mode') {
    if (!selector?.choices) return null;
    return (
      <SegmentedControl
        label={selector.label}
        className="lan-port-modes"
        options={selector.choices.map((choice) => ({ value: String(choice.value), label: choice.label }))}
        value={String(draft.options?.[selector.key] ?? selector.default)}
        onChange={(next) => update(selector, typeof selector.default === 'number' ? Number(next) : next)}
      />
    );
  }
  if (!fields.length) return null;
  return (
    <fieldset className="lan-host-section lan-session-fields">
      <legend className={profile.login ? 'visually-hidden' : undefined}>
        {profile.title}
        {profile.summary && <span className="lan-parameter-summary">{sessionCaption(profile, draft.options)}</span>}
      </legend>
      <div className="lan-host-fields lan-profile-fields" data-count={fields.length}>
        {fields.map((f) => {
          const value = draft.options?.[f.key] ?? f.default;
          return (
            <label className={!f.choices && typeof f.default === 'string' ? 'lan-field lan-span' : 'lan-field'} key={f.key}>
              <span>{f.label}</span>
              {f.choices ? (
                <select
                  value={value}
                  onChange={(e) => update(f, typeof f.default === 'number' ? Number(e.target.value) : e.target.value)}
                >
                  {f.choices.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ) : typeof f.default === 'number' ? (
                <input
                  type="number"
                  required
                  min={f.min}
                  max={f.max}
                  value={value}
                  onChange={(e) => update(f, Number(e.target.value))}
                />
              ) : (
                <TextInput
                  value={value}
                  maxLength={f.maxLength}
                  title={String(value)}
                  onBlur={(event) => {
                    event.currentTarget.scrollLeft = event.currentTarget.scrollWidth;
                  }}
                  placeholder={f.placeholder}
                  onChange={(e) => update(f, e.target.value)}
                />
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
