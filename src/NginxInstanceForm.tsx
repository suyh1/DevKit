import { useEffect, useId, useRef, useState } from 'react';
import { FolderOpen, Plus, Search, X, Server } from 'lucide-react';
import { TextArea, TextInput } from './TextControl';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import HostPathPicker, { HostSelect } from './HostPathPicker';
import type { HostGroup, RemoteDirectory } from './lan-api';
import { targetGroup } from './lan-api';
import { remoteAccess, canOperateNginx } from './workspace-remote';
import { MotionButton, MotionGroup } from './Motion';
import { instanceHints } from './nginx-help';
import NginxHelpTip from './NginxHelpTip';
import { nginxRequest, type NginxCreation, type NginxDetection, type NginxInstance } from './nginx-api';
import { basename, dirname, groupedPaths } from './nginx-presentation';

export function Modal({
  title,
  children,
  close,
  description,
  className = '',
  busy = false,
  active = true,
}: {
  active?: boolean;
  title: string;
  children: React.ReactNode;
  close: () => void;
  description?: string;
  className?: string;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    if (!active) return;
    const previous = document.activeElement,
      dialog = ref.current;
    dialog?.showModal();
    if (className === 'ng-form-modal') dialog?.querySelector<HTMLInputElement>('input')?.focus();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected && !document.querySelector('dialog[open]'))
        previous.focus({ preventScroll: true });
    };
  }, [active]);
  return (
    <dialog
      className={`ng-modal ${className}`}
      aria-labelledby={heading}
      ref={ref}
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          event.target instanceof Element &&
          event.target.closest('dialog') === event.currentTarget &&
          !(event.target instanceof HTMLOptionElement) &&
          !event.defaultPrevented
        ) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close();
      }}
    >
      <header>
        {description && (
          <span className="ng-dialog-icon">
            <Server size={21} />
          </span>
        )}
        <div>
          <h2 id={heading}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <MotionButton busy={busy} type="button" className="icon-button" aria-label="关闭对话框" disabled={busy} onClick={close}>
          <X size={18} />
        </MotionButton>
      </header>
      <div className="ng-modal-content">{children}</div>
    </dialog>
  );
}

export default function InstanceForm({
  active,
  instance,
  platform,
  groups,
  busy,
  error,
  submit,
  create,
  close,
  task,
  initialSetup = 'existing',
}: {
  active: boolean;
  instance?: NginxInstance;
  platform: string;
  groups?: HostGroup[];
  busy: boolean;
  error: string;
  submit: (instance: Partial<NginxInstance>, hostId: string) => Promise<void>;
  create: (settings: NginxCreation, hostId: string) => Promise<void>;
  close: () => void;
  initialSetup?: 'existing' | 'create';
  task: (action: () => Promise<void>) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Partial<NginxInstance>>(
    instance
      ? { ...instance }
      : {
          name: '',
          main: '',
          prefix: '',
          executable: '',
          files: [],
          platform: platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : 'linux',
        },
  );
  type FileKind = 'main' | 'files' | 'prefix' | 'executable' | 'directory';
  const [hostId, setHostId] = useState(instance?.hostId || ''),
    [picker, setPicker] = useState<FileKind | null>(null);
  const host = targetGroup(groups, hostId),
    canPick = !!hostId || !!window.devkitNginx;
  const hostName = host?.name || (remoteAccess() ? '共享主机' : '本机');
  const [warnings, setWarnings] = useState<string[]>([]),
    [detection, setDetection] = useState('');
  const [manualFiles, setManualFiles] = useState(instance?.files.join('\n') || '');
  const [setup, setSetup] = useState<'existing' | 'create'>(initialSetup);
  const [directory, setDirectory] = useState(''),
    [mainName, setMainName] = useState('nginx.conf'),
    [commonName, setCommonName] = useState('common_proxy.conf'),
    [port, setPort] = useState('8080');
  const helpId = useId(),
    form = useRef<HTMLFormElement>(null);
  const paths = groupedPaths(manualFiles);
  const roles: Record<FileKind, string> = {
    directory: '新建配置的目录',
    prefix: 'Nginx 运行目录（prefix）',
    executable: 'nginx 程序文件',
    main: '主配置文件',
    files: '附属文件',
  };
  function restoreField(kind: FileKind) {
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[data-ng-field="${kind}"]`)?.focus());
  }
  useEffect(() => {
    if (!error || busy || !form.current) return;
    const field =
      /附属|common/i.test(error) || error.includes(commonName)
        ? 'files'
        : /端口/.test(error)
          ? 'port'
          : /目录/.test(error)
            ? 'directory'
            : 'main';
    const input = form.current.querySelector<HTMLElement>(`[data-ng-field="${field}"]`);
    (input || form.current.querySelector<HTMLElement>('[role=alert]'))?.focus();
  }, [error, busy]);
  const hintId = (key: keyof typeof instanceHints) => `${helpId}-${key}`;
  const hint = (key: keyof typeof instanceHints) => (
    <NginxHelpTip
      id={hintId(key)}
      label={
        {
          name: '实例名称',
          platform: '目标系统',
          directory: '配置目录',
          mainName: '主文件名',
          commonName: '附属文件名',
          port: '监听端口',
          main: '主配置文件',
          prefix: '运行目录',
          executable: 'nginx 程序路径',
          files: '附属文件',
        }[key]
      }
    >
      {instanceHints[key]}
    </NginxHelpTip>
  );
  const values = JSON.stringify([
    hostId,
    setup,
    draft.name,
    draft.main,
    draft.prefix,
    draft.executable,
    draft.platform,
    manualFiles,
    directory,
    mainName,
    commonName,
    port,
  ]);
  const baseline = useRef(values);
  const changed = baseline.current !== values;
  const confirm = useConfirmation();
  useBeforeUnload(changed);
  const patch = (values: Partial<NginxInstance>) => setDraft((current) => ({ ...current, ...values }));
  const closeForm = async () => {
    if (busy) return;
    if (
      !changed ||
      (await confirm({
        context: instance ? '实例设置' : '添加实例',
        title: '放弃当前编辑？',
        detail: `${hostName} · ${draft.name || '未命名实例'}\n${setup === 'create' ? '配置目录、文件名和监听设置' : '主配置、附属文件及运行设置'}尚未保存。\n放弃后不会写入文件或更改实例。`,
        cancel: '继续编辑',
        confirm: '放弃更改',
      }))
    )
      close();
  };
  async function scan(main = draft.main) {
    if (!main) throw new Error('请先选择或填写主配置文件。');
    const result = await nginxRequest<{ main: string; files: string[]; warnings: string[] }>('discover', { main, hostId });
    const files = [
      ...new Set([
        ...manualFiles
          .split(/\r?\n/)
          .map((item) => item.trim())
          .filter(Boolean),
        ...result.files,
      ]),
    ];
    setManualFiles(files.join('\n'));
    patch({ main: result.main, files });
    setWarnings(result.warnings);
  }
  async function applyPaths(kind: FileKind, files: string[]) {
    if (!files.length) return;
    if (kind === 'files') {
      setManualFiles((current) => [...new Set([...current.split('\n').filter(Boolean), ...files])].join('\n'));
    } else if (kind === 'main') {
      patch({ main: files[0], name: draft.name || basename(files[0]), prefix: draft.prefix || dirname(files[0]) });
      await scan(files[0]);
    } else if (kind === 'directory') {
      setDirectory(files[0]);
    } else patch({ [kind]: files[0] });
  }
  function pickSystem(kind: FileKind) {
    setPicker(null);
    void task(async () => applyPaths(kind, await nginxRequest<string[]>('pick', { kind }))).finally(() => restoreField(kind));
  }
  const pickKind = picker === 'directory' || picker === 'prefix' ? 'directory' : 'file';
  return (
    <Modal
      active={active}
      title={instance ? '实例设置' : '添加 Nginx 实例'}
      description={instance ? `${hostName} · ${instance.name}` : '新建一套配置，或将已有配置加入工作区。'}
      className="ng-form-modal"
      busy={busy}
      close={() => void closeForm()}
    >
      <form
        ref={form}
        className="ng-instance-form"
        onSubmit={(event) => {
          event.preventDefault();
          void task(() =>
            setup === 'create'
              ? create(
                  {
                    name: draft.name || '',
                    platform: draft.platform!,
                    executable: draft.executable || '',
                    directory,
                    mainName,
                    commonName,
                    port: Number(port),
                  },
                  hostId,
                )
              : submit(
                  {
                    ...draft,
                    files: manualFiles
                      .split(/\r?\n/)
                      .map((file) => file.trim())
                      .filter(Boolean),
                  },
                  hostId,
                ),
          );
        }}
      >
        <div className="ng-form-scroll">
          <fieldset disabled={busy}>
            {!instance && (
              <MotionGroup className="ng-setup-tabs" role="group" aria-label="配置来源">
                <button
                  type="button"
                  aria-pressed={setup === 'existing'}
                  className="text-button"
                  onClick={() => setSetup('existing')}
                >
                  使用已有文件
                </button>
                <button
                  type="button"
                  aria-pressed={setup === 'create'}
                  className="text-button"
                  onClick={() => setSetup('create')}
                >
                  新建配置
                </button>
              </MotionGroup>
            )}
            {!!groups?.length && (
              <HostSelect
                module="nginx"
                groups={groups}
                id={hostId}
                locked={!!instance}
                change={(id) => {
                  const hostPlatform = targetGroup(groups, id)?.platform ?? platform;
                  setHostId(id);
                  patch({
                    platform: hostPlatform === 'win32' ? 'win32' : hostPlatform === 'darwin' ? 'darwin' : 'linux',
                    main: '',
                    prefix: '',
                    executable: '',
                    files: [],
                  });
                  setDirectory('');
                  setManualFiles('');
                  setWarnings([]);
                  setDetection('');
                }}
              />
            )}
            {(hostId || remoteAccess()) && <p className="ng-warning">文件、目录和程序路径均属于 {hostName}。</p>}
            {error && (
              <p className="ng-error" tabIndex={-1} role="alert">
                {error}
              </p>
            )}
            <h3 className="ng-form-section">基本信息</h3>
            <div className="ng-form-grid">
              <label>
                实例名称
                <TextInput
                  required
                  maxLength={100}
                  aria-describedby={hintId('name')}
                  value={draft.name}
                  onChange={(event) => patch({ name: event.target.value })}
                />
                {hint('name')}
              </label>
              <label>
                目标系统
                <select
                  aria-describedby={hintId('platform')}
                  value={draft.platform}
                  onChange={(event) => patch({ platform: event.target.value as NginxInstance['platform'] })}
                >
                  <option value="win32">Windows</option>
                  <option value="linux">Linux</option>
                  <option value="darwin">macOS</option>
                  <option value="any">跟随本机</option>
                </select>
                {hint('platform')}
              </label>
            </div>
            <h3 className="ng-form-section">配置文件与运行目录</h3>
            {setup === 'create' && (
              <>
                <label>
                  配置目录
                  <div className="ng-path-input">
                    <TextInput
                      data-ng-field="directory"
                      required
                      aria-describedby={hintId('directory')}
                      spellCheck={false}
                      value={directory}
                      placeholder="填写存放新配置的已有目录"
                      onChange={(event) => {
                        setDirectory(event.target.value);
                      }}
                    />
                    <button type="button" hidden={!canPick} className="file-pick-button" onClick={() => setPicker('directory')}>
                      <FolderOpen size={15} />
                      选择目录
                    </button>
                  </div>
                  {hint('directory')}
                </label>
                <div className="ng-form-grid ng-new-files">
                  <label>
                    主文件名
                    <TextInput
                      required
                      data-ng-field="main"
                      aria-describedby={hintId('mainName')}
                      maxLength={100}
                      value={mainName}
                      onChange={(event) => {
                        setMainName(event.target.value);
                      }}
                    />
                    {hint('mainName')}
                  </label>
                  <label>
                    附属文件名
                    <TextInput
                      required
                      data-ng-field="files"
                      aria-describedby={hintId('commonName')}
                      maxLength={100}
                      value={commonName}
                      onChange={(event) => {
                        setCommonName(event.target.value);
                      }}
                    />
                    {hint('commonName')}
                  </label>
                  <label>
                    监听端口
                    <input
                      required
                      data-ng-field="port"
                      aria-describedby={hintId('port')}
                      type="number"
                      min={1}
                      max={65535}
                      step={1}
                      value={port}
                      onChange={(event) => {
                        setPort(event.target.value);
                      }}
                    />
                    {hint('port')}
                  </label>
                </div>
                <div className="ng-create-preview">
                  <strong>将创建并登记 · 端口 {port || '未设置'}</strong>
                  {directory && <code>{directory}</code>}
                  <pre>{`${mainName}  → include ${commonName}\n${commonName}  → /api/ 公共代理规则\nhtml/index.html  → 默认首页\nlogs/  → 日志与 PID\ntemp/  → 请求与代理临时目录`}</pre>
                </div>
              </>
            )}
            {(setup === 'create' ? (['executable'] as const) : (['main', 'prefix', 'executable'] as const)).map((key) => (
              <div className="ng-file-section" key={key}>
                <label>
                  {{ main: '主配置文件', prefix: '运行目录（-p prefix）', executable: 'nginx 程序路径（留空自动检测）' }[key]}
                  <div className="ng-path-input">
                    <TextInput
                      data-ng-field={key}
                      required={key !== 'executable'}
                      aria-describedby={hintId(key)}
                      spellCheck={false}
                      value={draft[key]}
                      onChange={(event) => patch({ [key]: event.target.value })}
                      placeholder={
                        key === 'main'
                          ? (host?.platform ?? platform) === 'win32'
                            ? 'D:\\workspace\\nginx\\nginx-win.conf'
                            : '/etc/nginx/nginx.conf'
                          : key === 'prefix'
                            ? 'nginx 安装目录或自定义运行前缀'
                            : '自动检测 PATH 与常见安装位置'
                      }
                    />
                    <button
                      type="button"
                      hidden={!canPick}
                      aria-label={`选择${roles[key]}`}
                      className="file-pick-button"
                      onClick={() => setPicker(key)}
                    >
                      <FolderOpen size={15} />
                      选择
                    </button>
                  </div>
                  {hint(key)}
                  {draft[key] && key !== 'prefix' && (
                    <span className="ng-path-chosen">
                      <strong>{basename(draft[key])}</strong>
                      <code>{dirname(draft[key])}</code>
                    </span>
                  )}
                </label>
                {key === 'main' && (
                  <>
                    {' '}
                    {setup === 'existing' && (
                      <>
                        <label>
                          附属文件（每行一个绝对路径）
                          <TextArea
                            data-ng-field="files"
                            rows={3}
                            aria-describedby={hintId('files')}
                            value={manualFiles}
                            onChange={(event) => setManualFiles(event.target.value)}
                            placeholder="可自动解析 include，也可手动添加未引用的配置文件"
                          />
                          {hint('files')}
                        </label>
                        <div className="ng-actions">
                          {setup === 'existing' && (
                            <button type="button" className="text-button" onClick={() => void task(() => scan())}>
                              <Search size={14} />
                              解析附属文件
                            </button>
                          )}
                          <button type="button" hidden={!canPick} className="file-pick-button" onClick={() => setPicker('files')}>
                            <Plus size={14} />
                            选择附属文件{!hostId && window.devkitNginx ? '（可多选）' : ''}
                          </button>
                        </div>
                        {!!paths.size && (
                          <div className="ng-associated">
                            <strong>已选 {Array.from(paths.values()).flat().length} 个附属文件</strong>
                            {[...paths].map(([dir, names]) => (
                              <div key={dir}>
                                <code>{dir}</code>
                                {names.map((name) => (
                                  <span key={name}>{name}</span>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                        {warnings.length > 0 && (
                          <div className="ng-warning">
                            {warnings.map((warning, index) => (
                              <p key={index}>{warning}</p>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            ))}
            <div className="ng-actions">
              <button
                type="button"
                className="text-button"
                disabled={!(host?.control ?? canOperateNginx())}
                onClick={() =>
                  void task(async () => {
                    const found = await nginxRequest<NginxDetection>('detect', { ...draft, hostId });
                    setDetection(found.output);
                    if (found.found)
                      patch({ executable: found.executable, ...(setup === 'existing' ? { prefix: found.prefix } : {}) });
                  })
                }
              >
                <Search size={14} />
                {setup === 'create' ? '检测 nginx' : '检测 nginx 并填入运行目录'}
              </button>
            </div>
            {detection && (
              <details className="ng-detection-panel">
                <summary>
                  {detection.split(/\r?\n/)[0]}
                  <small>查看详情</small>
                </summary>
                <pre className="ng-detection">{detection}</pre>
              </details>
            )}
          </fieldset>
        </div>
        <footer className="ng-form-footer">
          <span>保存到 {hostName}</span>
          <MotionButton busy={busy} type="button" className="secondary-button" disabled={busy} onClick={() => void closeForm()}>
            取消
          </MotionButton>
          <MotionButton busy={busy} className="run-button" disabled={busy} type="submit">
            {setup === 'create' ? '创建文件并添加实例' : '保存实例'}
          </MotionButton>
        </footer>
      </form>
      {picker && (
        <HostPathPicker
          purpose={roles[picker]}
          hint={`${draft.platform} · ${picker === 'files' ? '添加一项，主配置保持不变。系统选择器支持多选。' : picker === 'directory' ? '选择后可查看文件清单，确认创建前不会写入。' : picker === 'main' ? '主配置只选一个文件，保留已登记的附属文件。' : picker === 'prefix' ? '设置相对路径基准，保持主配置路径。' : '仅回填程序路径，不执行启动或重载。'}`}
          name={hostName}
          systemPicker={!hostId && window.devkitNginx ? () => pickSystem(picker) : undefined}
          kind={pickKind}
          request={(directory) => nginxRequest<RemoteDirectory>('browse', { hostId, directory, kind: pickKind })}
          close={() => {
            setPicker(null);
            restoreField(picker);
          }}
          select={(filename) => {
            setPicker(null);
            void task(() => applyPaths(picker, [filename])).finally(() => restoreField(picker));
          }}
        />
      )}
    </Modal>
  );
}
