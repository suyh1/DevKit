import { useState, useId, useEffect, useRef, type ReactNode } from 'react';
import { Plus, ServerCog, Server, Check, Cable, Eye, EyeOff, ShieldCheck, Search } from 'lucide-react';
import { Modal, ModalCancel } from './project-components';
import { lanRequest, type HostDraft, type LanHost } from './lan-api';
import { TextInput } from './TextControl';
import { connectLabel, sessionCaption } from './session-presentation';
import { defaultPort, displayEndpoint } from './lan-protocols';
import { empty, titles, useSessionProfiles } from './lan-session-profiles';
import SessionProtocolFields, { DeviceAddress } from './SessionProtocolFields';
import SegmentedControl from './SegmentedControl';
import './lan-hosts.css';
import './lan-editor.css';

function OptionalSection({ title, summary, children }: { title: string; summary: string; children: ReactNode }) {
  return (
    <details className="lan-optional">
      <summary>
        {title}
        <span title={summary}>{summary || '未设置'}</span>
      </summary>
      {children}
    </details>
  );
}

export default function HostEditor({
  active,
  host,
  seed,
  hosts,
  protocols,
  close,
  save,
  canConnect,
  busy,
  error,
  portal,
  newJump,
}: {
  active: boolean;
  newJump?: (select: (id: string) => void) => void;
  host?: LanHost;
  seed?: Partial<HostDraft>;
  hosts: LanHost[];
  protocols: HostDraft['mode'][];
  close: () => void;
  save: (value: HostDraft, connect?: boolean) => void;
  canConnect?: (mode: HostDraft['mode']) => boolean;
  busy: boolean;
  error: string;
  portal: boolean;
}) {
  const [draft, setDraft] = useState<HostDraft>({ ...empty, ...seed, ...host, password: '' });
  const [filter, setFilter] = useState('');
  const [manualPort, setManualPort] = useState(false);
  const [numberMode, setNumberMode] = useState(false);
  const readVersion = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);
  const [tags, setTags] = useState(host?.tags?.join('，') || '');
  const [keyError, setKeyError] = useState('');
  const [keyName, setKeyName] = useState('');
  const [readingKey, setReadingKey] = useState(false);
  const keyPicker = useRef<HTMLInputElement>(null);
  const modeName = useId(),
    formError = useRef<HTMLParagraphElement>(null);
  const patch = (values: Partial<HostDraft>) => setDraft((current) => ({ ...current, ...values }));
  const ssh = draft.mode === 'ssh' || draft.mode === 'sftp';
  const { profiles, protocolIcon, protocolName, protocolDetail } = useSessionProfiles();
  const profile = profiles[draft.mode],
    login = profile?.login,
    device = profile?.kind === 'device';
  const displayNumbers = profile?.displayNumbers ?? 0;
  const displayTarget = displayNumbers ? displayEndpoint(draft.address, profile.port, displayNumbers) : undefined;
  const showNumber = displayNumbers > 0 && numberMode && !displayTarget;
  const effectivePort = displayTarget?.port ?? draft.port;
  const optionsSummary = sessionCaption(profile, draft.options);
  const share = draft.mode === 'share',
    management = share || draft.mode === 'ssh';
  const ProtocolIcon = protocolIcon[draft.mode] ?? Cable;
  const sameIdentity =
    !!host &&
    host.mode === draft.mode &&
    host.address === (displayTarget?.address ?? draft.address.trim()) &&
    (profile?.passwordLabel
      ? host.port === effectivePort
      : login
        ? host.user === (draft.user.trim() || login.user) &&
          host.port === draft.port &&
          profile.fields.every((f) => !f.identity || host.options?.[f.key] === draft.options?.[f.key])
        : ssh
          ? host.user === draft.user.trim() &&
            host.port === draft.port &&
            host.auth === draft.auth &&
            host.keyPath === draft.keyPath &&
            host.jumpHostId === draft.jumpHostId
          : (host.visitor || '') === (draft.visitor || '').trim());
  const savedKey = sameIdentity && !!host?.hasStoredKey && !draft.clearKey;
  const customKey = ssh && draft.auth === 'key' && (!!draft.keyPath || !!draft.privateKey || savedKey);
  const hasCredential = sameIdentity && !!host?.hasPassword && !draft.privateKey && !draft.clearKey;
  const managesApps = draft.modules.jar || draft.modules.nginx;
  const jumps = hosts.filter((candidate) => candidate.mode === 'ssh' && candidate.id !== host?.id);
  const available = protocols.includes(draft.mode);
  const showConnect = canConnect?.(draft.mode);
  const preferConnect = !host && draft.mode === 'sftp' && showConnect;
  const desktopPort = management && protocols.map((id) => profiles[id]).find((p) => p?.secondary);

  const choices = protocols.filter(
    (value) =>
      protocols.length <= 3 ||
      [value, protocolDetail[value], protocolName[value]].join(' ').toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const summaryName = ssh || login ? draft.user.trim() || login?.user : share ? draft.visitor?.trim() : '';
  const target = displayTarget?.address || (share || device ? draft.address.trim() : draft.address.trim().replace(/^\[|\]$/g, ''));
  const endpoint = !target
    ? '待填写目标'
    : device || share
      ? target
      : `${target.includes(':') ? '[' + target + ']' : target}:${displayTarget?.port ?? draft.port}`;
  const identity = [draft.name.trim() || protocolName[draft.mode], summaryName, endpoint, optionsSummary]
    .filter(Boolean)
    .join(' · ');
  const networkChange = (update: Partial<HostDraft>) => {
    // A saved credential (and a newly typed password) belongs to one target.
    // Converting the display-number notation without changing the endpoint is safe.
    const newTarget = displayNumbers && update.address ? displayEndpoint(update.address, profile.port, displayNumbers) : undefined;
    const changed =
      (newTarget?.address ?? update.address?.trim() ?? target) !== target ||
      (newTarget?.port ?? update.port ?? draft.port) !== effectivePort;
    if ((profile?.passwordLabel || login) && changed) {
      setRevealed(false);
      patch({ ...update, password: '', clearPassword: false });
    } else patch(update);
  };
  function choosePortMode(value: 'number' | 'port') {
    const byNumber = value === 'number';
    setNumberMode(byNumber);
    const nextPort =
      byNumber && (effectivePort < profile.port || effectivePort >= profile.port + displayNumbers) ? profile.port : effectivePort;
    networkChange({ ...(displayTarget && { address: displayTarget.address }), port: nextPort });
  }
  const fingerprint =
    !!host?.fingerprint && host.address === target && host.port === draft.port && host.jumpHostId === draft.jumpHostId;
  const heading = host ? '编辑主机连接' : !newJump ? '新建跳板机' : draft.mode === 'sftp' ? '添加文件连接 · SFTP' : '添加主机连接';
  const cancelKeyRead = () => {
    readVersion.current++;
    setReadingKey(false);
    setRevealed(false);
    setKeyName('');
    setKeyError('');
  };
  useEffect(() => {
    if (error) formError.current?.focus();
  }, [error]);

  return (
    <Modal
      active={active}
      title={heading}
      closeLabel="关闭主机设置"
      close={close}
      busy={busy}
      draft={{ ...draft, tags }}
      className={
        newJump ? 'lan-host-dialog lan-main-editor' + (protocols.length <= 3 ? ' lan-basic-editor' : '') : 'lan-host-dialog'
      }
      icon={<ProtocolIcon size={19} />}
    >
      <form
        className="lan-host-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (available && !readingKey)
            save(
              {
                ...draft,
                ...displayTarget,
                tags: tags
                  .split(/[,，]/)
                  .map((tag) => tag.trim())
                  .filter(Boolean),
              },
              ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === 'connect',
            );
        }}
      >
        <div className="lan-form-grid">
          {!!newJump && (
            <fieldset className="lan-host-section lan-methods">
              <legend>
                连接方式 <small>{choices.length} 种</small>
              </legend>
              {protocols.length > 3 && (
                <label className="lan-search">
                  <Search size={15} />
                  <TextInput
                    embedded
                    aria-label="搜索连接方式"
                    placeholder="搜索连接方式"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        const match = event.currentTarget
                          .closest('fieldset')
                          ?.querySelector<HTMLInputElement>('.lan-protocol input');
                        if (choices.length === 1 && match) {
                          match.click();
                          requestAnimationFrame(() => body.current?.querySelector<HTMLInputElement>('.lan-address input')?.focus());
                        } else match?.focus();
                      }
                    }}
                  />
                </label>
              )}
              <div className="lan-host-choices">
                {!choices.length && (
                  <p className="lan-note" role="status">
                    没有匹配的协议
                  </p>
                )}
                {choices.map((value) => {
                  const Icon = protocolIcon[value];
                  return (
                    <label className="lan-choice lan-protocol" key={value}>
                      <input
                        type="radio"
                        name={modeName}
                        value={value}
                        checked={draft.mode === value}
                        onChange={() => {
                          cancelKeyRead();
                          setManualPort(false);
                          setNumberMode(false);
                          body.current?.scrollTo({ top: 0 });
                          patch({
                            mode: value,
                            options: undefined,
                            port: profiles[value]?.port ?? defaultPort[value],
                            address:
                              share || device || value === 'share' || profiles[value]?.kind === 'device' ? '' : draft.address,
                            user: '',
                            visitor: undefined,
                            displayPort: undefined,
                            modules: { jar: false, nginx: false },
                            password: '',
                            keyPath: undefined,
                            privateKey: undefined,
                            clearKey: false,
                            jumpHostId: undefined,
                            clearPassword: false,
                          });
                        }}
                      />
                      <span className="lan-choice-icon">
                        <Icon size={17} />
                      </span>
                      <span className="lan-protocol-copy">
                        <strong>{protocolName[value]}</strong>
                        <small>{protocolDetail[value]}</small>
                      </span>
                      <span className="lan-choice-mark" aria-hidden="true">
                        <Check size={12} />
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
          <div className="lan-form-stack">
            <div className="lan-host-body" ref={body}>
              {!available ? (
                <p className="lan-note" role="status">
                  当前连接方式已停用，已保留填写的内容。
                </p>
              ) : (
                <>
                  <div className="lan-profile-heading">
                    <ProtocolIcon size={18} />
                    <label className="lan-host-name">
                      <span className="lan-screen-reader">
                        显示名称 <small>选填</small>
                      </span>
                      <TextInput
                        value={draft.name}
                        onChange={(event) => patch({ name: event.target.value })}
                        maxLength={120}
                        placeholder="显示名称（选填）"
                      />
                    </label>

                    <span>
                      {protocolName[draft.mode]} · {device ? '交互终端' : profile?.detail || protocolDetail[draft.mode]}
                    </span>
                  </div>
                  <fieldset className="lan-host-section lan-main-address">
                    <legend>{device ? '设备' : share ? '共享工作台' : '连接目标'}</legend>
                    <SessionProtocolFields manualPort={manualPort} placement="mode" profile={profile} draft={draft} patch={patch} />
                    {!!displayNumbers && (
                      <SegmentedControl
                        label="地址写法"
                        className="lan-port-modes"
                        value={showNumber ? 'number' : 'port'}
                        options={[
                          { value: 'number', label: '使用显示号' },
                          { value: 'port', label: '指定端口' },
                        ]}
                        onChange={choosePortMode}
                      />
                    )}
                    <div className={`lan-host-fields ${!share && !device ? 'lan-host-fields-ssh' : 'lan-single-fields'}`}>
                      {device ? (
                        <DeviceAddress profile={profile} draft={draft} patch={patch} />
                      ) : (
                        <label className="lan-field lan-address">
                          <span>{!share ? '主机名或 IP' : '共享地址'}</span>
                          <TextInput
                            data-modal-focus
                            required
                            autoComplete="off"
                            spellCheck={false}
                            value={draft.address}
                            onChange={(event) => networkChange({ address: event.target.value })}
                            placeholder={
                              displayNumbers
                                ? '192.168.1.20 或 192.168.1.20:1'
                                : !share
                                  ? '192.168.1.20'
                                  : 'http://192.168.1.20:8765'
                            }
                          />
                        </label>
                      )}
                      {!share && !device && (
                        <label className="lan-field lan-port">
                          <span>{showNumber ? '显示号' : displayNumbers ? 'TCP 端口' : '端口'}</span>
                          <input
                            required
                            type="number"
                            min={showNumber ? 0 : 1}
                            max={showNumber ? displayNumbers - 1 : 65535}
                            readOnly={!!displayTarget}
                            value={showNumber ? (draft.port === 0 ? '' : draft.port - profile.port) : effectivePort || ''}
                            onChange={(event) => {
                              setManualPort(true);
                              networkChange({
                                port: event.target.value === '' ? 0 : Number(event.target.value) + (showNumber ? profile.port : 0),
                              });
                            }}
                          />
                        </label>
                      )}
                      {!!displayNumbers && target && (
                        <span className="lan-display-port" role="status">
                          {displayTarget && '从地址换算 · '}实际连接 <bdi>{endpoint}</bdi>
                          {displayTarget && (
                            <button type="button" className="text-button" onClick={() => choosePortMode('port')}>
                              分开填写
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                  </fieldset>

                  {displayNumbers > 0 && !displayTarget && draft.port > 0 && draft.port < displayNumbers && (
                    <p className="lan-note">
                      当前将连接 TCP 端口 {draft.port}。如果系统客户端填写的是显示号 :{draft.port}，
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => networkChange({ port: profile.port + draft.port })}
                      >
                        改用端口 {profile.port + draft.port}
                      </button>
                      。
                    </p>
                  )}
                  {profile?.launch && (
                    <p className="lan-client-note">
                      <ProtocolIcon size={16} />
                      {portal
                        ? '将在共享网页通过网关连接。进入会话时填写登录凭据。'
                        : '使用本机系统客户端。用户名和密码在客户端中填写。'}
                    </p>
                  )}
                  {(ssh || share || login || (profile?.passwordLabel && !portal)) && (
                    <fieldset className="lan-host-section">
                      <legend>{login ? '登录信息' : '登录凭据'}</legend>
                      <div className="lan-host-fields" data-login={!!login}>
                        {login && (
                          <label className="lan-field">
                            <span>用户名</span>
                            <TextInput
                              value={draft.user || ''}
                              autoComplete="off"
                              placeholder={login.user}
                              onChange={(event) => patch({ user: event.target.value, password: '', clearPassword: false })}
                              maxLength={120}
                            />
                          </label>
                        )}
                        {share && (
                          <label className="lan-field lan-span">
                            <span>访客名称（选填）</span>
                            <TextInput
                              autoComplete="off"
                              value={draft.visitor || ''}
                              maxLength={48}
                              onChange={(event) => patch({ visitor: event.target.value })}
                            />
                          </label>
                        )}
                        {ssh && (
                          <>
                            <label className="lan-field">
                              <span>用户名</span>
                              <TextInput
                                required
                                autoComplete="off"
                                value={draft.user}
                                maxLength={120}
                                onChange={(event) => patch({ user: event.target.value })}
                              />
                            </label>
                            <label className="lan-field">
                              <span>认证方式</span>
                              <select
                                value={draft.auth}
                                onChange={(event) => {
                                  cancelKeyRead();
                                  patch({
                                    auth: event.target.value as HostDraft['auth'],
                                    keyPath: undefined,
                                    privateKey: undefined,
                                    clearKey: false,
                                    password: '',
                                    clearPassword: false,
                                  });
                                }}
                              >
                                <option value="password">用户名与密码</option>
                                <option value="key">{portal ? 'SSH 私钥' : 'SSH Agent 或私钥'}</option>
                              </select>
                            </label>
                          </>
                        )}
                        {ssh && draft.auth === 'key' && (
                          <div className="lan-key-picker">
                            <span className="lan-note" role="status" title={draft.keyPath}>
                              {keyName ? (
                                `已读取 ${keyName}`
                              ) : draft.keyPath ? (
                                <>
                                  私钥文件 · <bdi>{draft.keyPath.split(/[\\/]/).pop()}</bdi>
                                </>
                              ) : savedKey ? (
                                '已配置私钥'
                              ) : portal || host?.explicitKeyOnly ? (
                                '选择私钥文件'
                              ) : (
                                '使用 SSH Agent 或默认密钥'
                              )}
                              {portal && ' · 最多 256 KiB'}
                            </span>
                            {portal && (
                              <input
                                type="file"
                                hidden
                                ref={keyPicker}
                                onChange={(event) => {
                                  const input = event.currentTarget,
                                    file = input.files?.[0];
                                  input.value = '';
                                  if (!file) return;
                                  if (file.size > 262144) {
                                    setKeyError('私钥文件最多 256 KiB。');
                                    return;
                                  }
                                  const version = ++readVersion.current;
                                  setReadingKey(true);
                                  setKeyError('');
                                  void file
                                    .text()
                                    .then((privateKey) => {
                                      if (version !== readVersion.current) return;
                                      if (!privateKey.trim()) throw new Error('私钥文件为空。');
                                      setKeyName(file.name);
                                      patch({ privateKey, clearKey: false, password: '', clearPassword: false });
                                    })
                                    .catch((failure) => {
                                      if (version === readVersion.current) setKeyError(failure.message);
                                    })
                                    .finally(() => {
                                      if (version === readVersion.current) setReadingKey(false);
                                    });
                                }}
                              />
                            )}
                            <button
                              type="button"
                              className="secondary-button"
                              disabled={readingKey}
                              onClick={() => {
                                setKeyError('');
                                if (portal) keyPicker.current?.click();
                                else {
                                  const version = ++readVersion.current;
                                  setReadingKey(true);
                                  void lanRequest<string | null>('pick-ssh-key')
                                    .then((keyPath) => {
                                      if (keyPath && version === readVersion.current)
                                        patch({ keyPath, clearKey: false, password: '', clearPassword: false });
                                    })
                                    .catch((error) => {
                                      if (version === readVersion.current) setKeyError(error.message);
                                    })
                                    .finally(() => {
                                      if (version === readVersion.current) {
                                        setReadingKey(false);
                                        requestAnimationFrame(() =>
                                          body.current?.querySelector<HTMLButtonElement>('.lan-key-picker button')?.focus(),
                                        );
                                      }
                                    });
                                }
                              }}
                            >
                              选择私钥文件
                            </button>
                            {customKey && (
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => {
                                  cancelKeyRead();
                                  patch({
                                    keyPath: undefined,
                                    privateKey: undefined,
                                    clearKey: true,
                                    password: '',
                                    clearPassword: false,
                                  });
                                }}
                              >
                                移除指定私钥
                              </button>
                            )}
                            {keyError && <small role="alert">{keyError}</small>}
                          </div>
                        )}
                        {(!ssh || draft.auth === 'password' || customKey) && (
                          <div className="lan-password-row">
                            <label className="lan-field">
                              <span>
                                {customKey
                                  ? '私钥解锁口令（选填）'
                                  : ssh
                                    ? 'SSH 密码'
                                    : login
                                      ? login.passwordLabel
                                      : (profile?.passwordLabel ?? '目标共享口令')}
                              </span>
                              <span className="lan-password">
                                <TextInput
                                  type={revealed ? 'text' : 'password'}
                                  autoComplete="new-password"
                                  spellCheck={false}
                                  value={draft.password}
                                  maxLength={share ? 128 : 4096}
                                  onChange={(event) => patch({ password: event.target.value, clearPassword: false })}
                                  placeholder={hasCredential && !draft.clearPassword ? '已保存，留空沿用' : undefined}
                                />
                              </span>
                            </label>
                            <button
                              type="button"
                              className="icon-button lan-password-toggle"
                              aria-label={revealed ? '隐藏密码' : '显示密码'}
                              onClick={() => setRevealed((value) => !value)}
                            >
                              {revealed ? <EyeOff size={16} /> : <Eye size={16} />}
                            </button>
                          </div>
                        )}
                        {hasCredential && (
                          <label className="lan-clear-credential">
                            <input
                              className="form-check"
                              type="checkbox"
                              checked={!!draft.clearPassword}
                              onChange={(event) => {
                                setRevealed(false);
                                patch({ clearPassword: event.target.checked, password: '' });
                              }}
                            />
                            清除已保存的凭据
                          </label>
                        )}
                        {ssh && (
                          <div className="lan-system-row lan-span">
                            <div className="lan-jump-row">
                              <label className="lan-field">
                                <span>
                                  SSH 跳板机 <small>选填</small>
                                </span>
                                <select
                                  value={draft.jumpHostId || ''}
                                  onChange={(event) => patch({ jumpHostId: event.target.value || undefined })}
                                >
                                  <option value="">直接连接</option>
                                  {draft.jumpHostId && !jumps.some((candidate) => candidate.id === draft.jumpHostId) && (
                                    <option value={draft.jumpHostId}>原跳板机已移除</option>
                                  )}
                                  {jumps.map((candidate) => (
                                    <option key={candidate.id} value={candidate.id}>
                                      {candidate.name}
                                      {candidate.fingerprint ? '' : '（待验证指纹）'}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {newJump && (
                                <button
                                  type="button"
                                  className="secondary-button"
                                  onClick={() => newJump((id) => patch({ jumpHostId: id }))}
                                >
                                  <Plus size={14} />
                                  新建跳板机
                                </button>
                              )}
                            </div>{' '}
                            {ssh && (
                              <div className="lan-field lan-platform">
                                <span>目标系统</span>
                                <SegmentedControl
                                  label="目标系统"
                                  value={draft.platform}
                                  options={[
                                    { value: 'linux', label: 'Linux' },
                                    { value: 'win32', label: 'Windows' },
                                    { value: 'darwin', label: 'macOS' },
                                  ]}
                                  onChange={(platform) => patch({ platform })}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </fieldset>
                  )}

                  <SessionProtocolFields manualPort={manualPort} profile={profile} draft={draft} patch={patch} />
                  {management && (
                    <fieldset className="lan-host-section lan-module-settings">
                      <legend>
                        显示在管理列表 <small>选填</small>
                      </legend>
                      <div className="lan-host-choices">
                        {(
                          [
                            ['jar', ServerCog],
                            ['nginx', Server],
                          ] as const
                        ).map(([module, Icon]) => (
                          <label className="lan-choice lan-module" key={module}>
                            <input
                              type="checkbox"
                              checked={draft.modules[module]}
                              onChange={(event) => patch({ modules: { ...draft.modules, [module]: event.target.checked } })}
                            />
                            <span className="lan-choice-icon">
                              <Icon size={16} />
                            </span>
                            <strong>{titles[module]}</strong>
                            <span className="lan-choice-mark" aria-hidden="true">
                              <Check size={12} />
                            </span>
                          </label>
                        ))}
                      </div>
                      {managesApps && (
                        <p className="lan-host-hint">
                          {ssh ? (
                            <>
                              首次托管时优先复用便携版本或目标机已有的 Node.js 24+。
                              {draft.platform === 'darwin'
                                ? 'macOS 需要预装 Node.js 24+。'
                                : '仅在缺少兼容环境时，为 Windows x64、Linux x64 或 Linux ARM64 准备便携版本。'}
                              {draft.modules.jar && ' JAR 需要 Java，npm 项目需要 Node.js 和 npm。'}
                              {draft.modules.nginx && ' Nginx 配置需要目标机安装 nginx。'}
                            </>
                          ) : (
                            '请在目标 DevKit 开放对应栏目，并授予所需权限。'
                          )}
                        </p>
                      )}
                    </fieldset>
                  )}
                  <OptionalSection
                    title={device ? '分组与标签' : '分组、标签与网络唤醒'}
                    summary={[draft.group, tags, !device && draft.mac].filter(Boolean).join(' · ')}
                  >
                    <fieldset className="lan-host-section">
                      <legend>
                        分组与标签 <small>选填</small>
                      </legend>
                      <div className="lan-host-fields lan-group-fields">
                        <label className="lan-field">
                          <span>分组</span>
                          <TextInput
                            value={draft.group || ''}
                            maxLength={60}
                            onChange={(event) => patch({ group: event.target.value })}
                            placeholder="例如：生产环境"
                          />
                        </label>
                        <label className="lan-field">
                          <span>标签</span>
                          <TextInput
                            value={tags}
                            maxLength={490}
                            onChange={(event) => setTags(event.target.value)}
                            placeholder="以逗号分隔"
                          />
                        </label>
                        {!device && (
                          <label className="lan-field">
                            <span>设备 MAC 地址</span>
                            <TextInput
                              value={draft.mac || ''}
                              onChange={(event) => patch({ mac: event.target.value })}
                              maxLength={17}
                              spellCheck={false}
                              placeholder="00:11:22:33:44:55"
                            />
                          </label>
                        )}
                      </div>
                    </fieldset>
                  </OptionalSection>
                  {desktopPort && (
                    <OptionalSection title="远程桌面" summary={draft.displayPort ? `端口 ${draft.displayPort}` : ''}>
                      <div className="lan-host-fields">
                        <label className="lan-field">
                          <span>远程桌面端口</span>
                          <input
                            type="number"
                            min={1}
                            max={65535}
                            value={draft.displayPort || ''}
                            onChange={(event) => patch({ displayPort: Number(event.target.value) || undefined })}
                            placeholder={
                              (ssh && draft.platform === desktopPort.secondary?.platform ? '默认 ' : '例如：') + desktopPort.port
                            }
                          />
                        </label>
                      </div>
                    </OptionalSection>
                  )}
                  {error && (
                    <p className="lan-host-error" ref={formError} tabIndex={-1} role="alert">
                      {error}
                    </p>
                  )}
                </>
              )}
            </div>
            <footer className="lan-host-footer">
              <span className="lan-endpoint" title={identity}>
                <ProtocolIcon size={15} />
                <span>
                  <bdi>{identity}</bdi>
                  {ssh && (
                    <small className="lan-host-security">
                      <ShieldCheck size={14} />
                      {fingerprint ? '已信任当前目标指纹' : '首次连接需核对 SSH 指纹'}
                    </small>
                  )}
                </span>
              </span>
              <div className="lan-host-actions">
                <ModalCancel />
                {/* The first submitter keeps Enter save-only, even when the file connection action is emphasized. */}
                <button type="submit" className={preferConnect ? 'secondary-button' : 'run-button'} disabled={!available || readingKey}>
                  {busy ? '保存中…' : '保存连接'}
                </button>
                {showConnect && (
                  <button
                    type="submit"
                    value="connect"
                    className={preferConnect ? 'run-button' : 'secondary-button'}
                    disabled={!available || readingKey}
                  >
                    {connectLabel(profile, portal)}
                  </button>
                )}
              </div>
            </footer>
          </div>
        </div>
      </form>
    </Modal>
  );
}
