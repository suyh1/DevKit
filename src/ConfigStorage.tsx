import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Copy, Download, FolderDown, FolderOpen, FolderCog, Upload } from 'lucide-react';
import { configGuide } from '../shared/config-directory.mjs';
import { Modal, ModalCancel } from './project-components';
import { useConfirmation } from './Confirmation';
import { copyText } from './motion-primitives';
import { downloadBlob } from './files';
import { isProjectDesktop, projectRequest, type ConfigRestorePreview, type ProjectStorage } from './project-api';
import { useOfficialPlugins, openPluginManager, refreshOfficialPlugins, type PluginView } from './official-plugins';
import ConfigPluginReview from './ConfigPluginReview';

export default function ConfigStorage({ portal = false, canDownload = true } = {}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (portal || !isProjectDesktop()) return;
    let active = true;
    const showStorage = () => setOpen(true);
    window.addEventListener('devkit:open-config-storage', showStorage);
    void projectRequest<ProjectStorage>('storage').then(storage => {
      if (active && (storage.restoredConfig || (storage.pending && storage.error))) setOpen(true);
    }, () => {});
    return () => { active = false; window.removeEventListener('devkit:open-config-storage', showStorage); };
  }, [portal]);
  if (!portal && !isProjectDesktop()) return null;
  return <><button type="button" className="text-button config-storage-trigger" aria-haspopup="dialog" title="配置文件" aria-label="配置文件" onClick={() => setOpen(true)}>
    <FolderCog size={16} /><span>配置文件</span>
  </button>{open && createPortal(<StoragePanel portal={portal} canDownload={canDownload} close={() => setOpen(false)} />, document.body)}</>;
}

type LockedBackup = { locked: true; filename: string; selection: string };

function StoragePanel({ portal, canDownload, close }: { portal: boolean; canDownload: boolean; close: () => void }) {
  const { plugins, ready } = useOfficialPlugins();
  const [storage, setStorage] = useState<ProjectStorage>();
  const [directoryError, setDirectoryError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [savingTo, setSavingTo] = useState<'file' | 'folder'>();
  const saving = !!savingTo;
  const passwordField = useRef<HTMLInputElement>(null);
  const repeatField = useRef<HTMLInputElement>(null);
  const saveTrigger = useRef<HTMLButtonElement>(null);
  const [protectedArchive, setProtectedArchive] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  function clearSecret() { setPassword(''); setRepeat(''); }
  const protectedMode = !portal && protectedArchive;
  const invalidPassword = !password.trim() || password.length < 12 || password.length > 256;
  const [restoring, setRestoring] = useState(false);
  const [restartRequested, setRestartRequested] = useState(false);
  const restoreInProgress = useRef(false);
  const [lockedFile, setLockedFile] = useState<LockedBackup>();
  const [restorePassword, setRestorePassword] = useState('');
  const restoreSecret = useRef<HTMLInputElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const pendingButton = useRef<HTMLButtonElement>(null);
  const returnToRestore = useRef<'button' | 'password' | null>(null);
  useEffect(() => {
    if (restoring) return;
    const destination = returnToRestore.current;
    if (!destination) return;
    returnToRestore.current = null;
    // The form must be enabled and the confirmation must have left the native
    // modal layer. Finishing an animation doesn't guarantee either condition.
    const modal = document.querySelector<HTMLDialogElement>('.confirm-dialog[open]');
    const focus = () => {
      if (restoreInProgress.current) return;
      if (destination === 'password') { restoreSecret.current?.focus(); return; }
      (restoreButton.current?.disabled ? pendingButton.current : restoreButton.current)?.focus({ preventScroll: true });
    };
    if (!modal) { focus(); return; }
    // A background window can defer the native close event until its next
    // frame. The open attribute changes synchronously even in that case.
    const observer = new MutationObserver(() => {
      if (!modal.open) { observer.disconnect(); focus(); }
    });
    observer.observe(modal, { attributes: true, attributeFilter: ['open'] });
    return () => observer.disconnect();
  }, [restoring]);
  const confirm = useConfirmation();
  const lastRestore = storage?.restoredConfig ?? (storage?.pluginInventory || storage?.pluginWarning ? storage : undefined);
  function reviewPlugin(id: string, view: PluginView) {
    close();
    requestAnimationFrame(() => openPluginManager(id, view));
  }
  useEffect(() => {
    if (portal) return;
    let active = true;
    void projectRequest<ProjectStorage>('storage').then(
      data => { if (active) setStorage(data); },
      error => { if (active) setFeedback(error.message); },
    );
    return () => { active = false; };
  }, [portal]);
  const download = useRef<AbortController | null>(null);
  useEffect(() => () => download.current?.abort(), [canDownload]);
  useLayoutEffect(() => {
    if (saving || !saveTrigger.current) return;
    const trigger = saveTrigger.current;
    saveTrigger.current = null;
    if (document.activeElement === document.body || document.activeElement?.matches('dialog')) trigger.focus();
  }, [saving]);
  async function save(trigger: HTMLButtonElement, target: 'file' | 'folder' = 'file') {
    if (!canDownload || saving || restoring) return;
    if (protectedMode && (invalidPassword || repeat !== password)) {
      (invalidPassword ? passwordField : repeatField).current?.focus();
      setFeedback(invalidPassword ? '请填写 12 至 256 个字符的口令。' : '两次口令不同，请重新核对。'); return;
    }
    saveTrigger.current = trigger;
    setSavingTo(target);
    setFeedback('');
    try {
      if (!portal) {
        const options = protectedMode ? { password } : { folder: target === 'folder' };
        setFeedback(await projectRequest<string>('download-configs', options));
      }
      else {
        const controller = new AbortController();
        download.current = controller;
        const response = await fetch('/api/sharing/configs.zip', { cache: 'no-store', signal: controller.signal });
        if (response.status === 401) throw new Error('请重新登录后下载配置备份。');
        if (response.status === 403) throw new Error('主机未授予下载配置备份的权限。');
        if (!response.ok || !response.headers.get('content-type')?.startsWith('application/zip'))
          throw new Error('配置备份下载失败，请重试。');
        const filename = /filename="([^"]+)"/i.exec(response.headers.get('content-disposition') || '')?.[1] || 'DevKit-configs.zip';
        const blob = await response.blob();
        if (!controller.signal.aborted) setFeedback(downloadBlob(blob, filename) +
          (response.headers.get('X-DevKit-Plugin-Inventory') === 'partial'
            ? ' 插件历史提醒未完整导出，工作台配置不受影响。请在原主机核对插件清单。' : ''));
      }
    }
    catch (error) { setFeedback((error as Error).message); }
    finally {
      download.current = null;
      clearSecret();
      setSavingTo(undefined);
    }
  }
  async function restore(action: 'select' | 'unlock' | 'retry' | 'cancel' = 'select') {
    if (restoreInProgress.current) return;
    if (action === 'unlock' && (!lockedFile || !restorePassword.trim() || restorePassword.length < 12 || restorePassword.length > 256)) {
      restoreSecret.current?.focus();
      setFeedback('请输入此备份的口令，长度为 12 至 256 个字符。'); return;
    }
    if (action === 'select') setLockedFile(undefined);
    returnToRestore.current = action === 'unlock' ? 'password' : 'button';
    restoreInProgress.current = true;
    setRestoring(true);
    setFeedback('');
    try {
      let message: string;
      if (action === 'cancel') message = await projectRequest('cancel-restore-configs');
      else {
        const preview = action === 'retry'
          ? storage?.pending && { ...storage.pending, destination: storage.directory }
          : await projectRequest<ConfigRestorePreview | LockedBackup | null>('preview-config-restore',
              action === 'unlock' ? { selection: lockedFile?.selection, password: restorePassword } : undefined);
        if (preview && 'locked' in preview) {
          setLockedFile(preview);
          returnToRestore.current = 'password';
          return;
        }
        setLockedFile(undefined);
        returnToRestore.current = 'button';
        clearSecret();
        if (!preview) return;
        const approved = await confirm({
          context: '恢复工作台配置',
          title: '恢复配置并重启 DevKit？',
          detail: <>
            <strong>{preview.filename}</strong> · {preview.files} 个文件
            {action !== 'retry' && <span>{action === 'unlock' ? '加密备份 v1 · 完整性校验通过' : 'ZIP 备份'}</span>}
            <span className="restore-locations">
              <span className="confirm-path">将替换 <code>{preview.destination}</code></span>
              <span className="confirm-path">原配置将保留在 <code>{preview.backup}</code></span>
            </span>
            DevKit 会自动重启，当前共享连接会断开。本机已启用的服务和插件可能按恢复后的配置运行。备份可能包含凭据，请确认来源可信。
            <span className="config-restore-impact">离线库和插件包不随配置迁移。若缺少插件，已保存的业务数据仍会恢复。备份中的启停状态仅供参考，不会自动安装插件或改变本机插件状态。</span>
            <strong>请先另存未保存的工作。</strong>
            <ConfigPluginReview snapshot={preview} />
          </>,
          cancel: '取消',
          confirm: '恢复并重启',
        });
        if (approved) setRestartRequested(true);
        message = 'id' in preview
          ? await projectRequest('finish-config-restore', { id: preview.id, approved })
          : approved ? await projectRequest('retry-config-restore', { backup: preview.backup }) : '';
        if (!approved) return;
      }
      setStorage(await projectRequest<ProjectStorage>('storage'));
      setFeedback(message);
    } catch (error) { setFeedback((error as Error).message); }
    finally {
      setRestorePassword('');
      restoreInProgress.current = false;
      setRestoring(false);
      setRestartRequested(false);
    }
  }
  async function openDirectory(backup = false) {
    setDirectoryError('');
    setFeedback('');
    try { await projectRequest('open-configs', { backup }); }
    catch (error) { setDirectoryError((error as Error).message); }
  }
  const entries = configGuide(plugins);
  const pluginFiles = entries.filter(entry => entry.provider);
  return <Modal title="工作台配置目录" closeLabel="关闭工作台配置目录" icon={<FolderCog size={19} />} close={close} busy={restoring || (!portal && saving)} className="config-storage-dialog" feedback={restartRequested ? '正在准备重启 DevKit…' : feedback}
    footer={<footer>{!portal && <small>文本任务请在“工作区”菜单另存。</small>}<ModalCancel>完成</ModalCancel></footer>}>
    {storage?.error && <p className="pc-error" role="alert">{storage.error}</p>}
    <section className="config-section">
      <div className="config-section-heading">
        <h3>配置目录</h3>
        {!portal && <div className="config-path-actions">
          <button className="text-button" disabled={!storage} onClick={() => void openDirectory()}><FolderOpen size={15} />打开目录</button>
          <button className="text-button" disabled={!storage} onClick={() => void copyText(storage!.directory).then(() => setFeedback('路径已复制'), e => setFeedback(e.message))}><Copy size={15} />复制路径</button>
        </div>}
      </div>
      <code dir="auto">{portal ? '共享主机 / configs/' : storage?.directory}</code>
      {directoryError && <div className="pc-error" role="alert">{directoryError}</div>}
      {storage?.migratedFrom && <p>已从 {storage.migratedFrom} 迁入旧版项目。</p>}
    </section>
    <section className="config-section config-backup">
      <div className="config-section-heading">
        <h3>备份配置</h3>
        {!portal && <label className="backup-protection">
          <input type="checkbox" className="form-check" checked={protectedArchive} disabled={saving || restoring}
            onChange={e => { setProtectedArchive(e.target.checked); clearSecret(); setFeedback(''); }} />
          使用口令保护的备份
        </label>}
      </div>
      <p>包含已保存的工作台数据、凭据和密钥，不含程序及外部文件。离线插件库请单独备份。请先保存修改。</p>
      {protectedMode && <div className="config-secrets">
        <p>加密备份 .dkcfg，压缩后最多 64 MiB。口令为 12 至 256 个字符，无法找回。</p>
        <label>备份口令<input ref={passwordField} aria-label="备份口令" type="password" disabled={saving || restoring} autoComplete="new-password" minLength={12} maxLength={256}
          placeholder="12 至 256 个字符" value={password} onChange={e => setPassword(e.target.value)} /></label>
        <label>确认口令（仅导出）<input ref={repeatField} type="password" disabled={saving || restoring} autoComplete="new-password" minLength={12} maxLength={256}
          value={repeat} onChange={e => setRepeat(e.target.value)} /></label>
      </div>}
      <div className="pc-actions">
        <button className="run-button" disabled={!canDownload || saving || restoring} onClick={e => void save(e.currentTarget)}><Download size={15} />{savingTo === 'file' ? '正在保存…' : protectedMode ? '另存加密备份' : '下载 configs ZIP'}</button>
        {!portal && !protectedMode && <button className="secondary-button" disabled={!canDownload || saving || restoring} onClick={e => void save(e.currentTarget, 'folder')}
          title="保存到配置目录以外的文件夹，同名文件自动编号"><FolderDown size={15} />{savingTo === 'folder' ? '正在保存…' : '保存到文件夹'}</button>}
        <code>{protectedMode ? 'DevKit-configs.dkcfg' : 'DevKit-configs.zip'}</code>
      </div>
      {!portal && !protectedMode && <small>普通 ZIP 未加密。保存到文件夹时请在配置目录外选择位置，同名文件自动编号。</small>}
      {portal && !canDownload && <p>下载需要主机授予“下载工作台配置备份”权限。</p>}
    </section>
    <section className="config-section config-restore">
      <div className="config-section-heading">
        <div>
          <h3>恢复配置</h3>
          <p>{portal ? '请在共享主机的 DevKit 桌面端恢复配置。独立服务可在主机使用恢复命令。' : storage?.pending ? '继续前请核对备份，确认后将自动重启。' :
            '可选择 ZIP 或 .dkcfg 加密备份。核对后再确认替换配置并自动重启。'}</p>
        </div>
        {!portal && <button ref={restoreButton} className="secondary-button" disabled={!storage || !!storage.pending || saving || restoring} onClick={() => void restore()}><Upload size={15} />{restoring && !restartRequested && !storage?.pending ? '正在检查备份…' : '选择备份文件'}</button>}
      </div>
      {lockedFile && <form className="config-secrets restore-secret" onSubmit={event => { event.preventDefault(); void restore('unlock'); }}>
        <p><code>{lockedFile.filename}</code> · 请输入导出时使用的口令，5 分钟内可以重试。</p>
        <label>恢复口令<input ref={restoreSecret} type="password" disabled={saving || restoring} autoComplete="off" maxLength={256}
          value={restorePassword} onChange={e => setRestorePassword(e.target.value)} /></label>
        <div className="pc-actions">
          <button type="submit" className="secondary-button" disabled={saving || restoring}>核对加密备份</button>
          <button type="button" className="text-button" disabled={saving || restoring} onClick={() => {
            setLockedFile(undefined); setRestorePassword(''); setFeedback(''); restoreButton.current?.focus();
          }}>取消选择</button>
        </div>
      </form>}
    {storage?.pending && <div className="pc-path">
      <p role="status">等待恢复 {storage.pending.filename}（{storage.pending.files} 个文件）。</p>
      <p>原配置将保留在 <code>{storage.pending.backup}</code>。</p>
      <div className="pc-actions">
        <button ref={pendingButton} className="secondary-button" disabled={saving || restoring} onClick={() => void restore('retry')}>继续恢复</button>
        <button className="text-button" disabled={saving || restoring} onClick={() => void restore('cancel')}>取消待恢复备份</button>
      </div>
      <ConfigPluginReview snapshot={storage.pending} />
    </div>}
    {storage?.restoredConfig && <p role="status">已恢复 {storage.restoredConfig.filename}。{storage.restoredConfig.backup && <>原配置位于 <code>{storage.restoredConfig.backup}</code>。</>}</p>}
    {storage?.restoredConfig?.backup && <div className="pc-actions">
      <button type="button" className="text-button" onClick={() => void openDirectory(true)}>打开恢复前备份</button>
      {window.devkitPlugins && !!storage.restoredConfig.offlineLibraries?.length &&
        <button type="button" className="text-button" onClick={() => reviewPlugin('', 'offline')}>查看并重新扫描离线库</button>}
    </div>}
    {lastRestore && !storage?.pending && <ConfigPluginReview snapshot={lastRestore} onOpen={window.devkitPlugins ? reviewPlugin : undefined} />}
    </section>
    <details className="config-guide" onToggle={event => {
      if (event.target !== event.currentTarget || !event.currentTarget.open) return;
      revealGuide(event.currentTarget);
      if (!portal && (!ready || plugins.some(item => item.verificationPending))) void refreshOfficialPlugins();
    }}><summary>目录与文件说明</summary>
      <DirectoryGroup label="工作台文件" entries={entries.filter(entry => !entry.provider)}>
        <code>configs/</code> 下的项目、服务与工作台设置
      </DirectoryGroup>
      {!!pluginFiles.length && <DirectoryGroup label="插件文件" entries={pluginFiles}>
        按插件和相对路径查找
      </DirectoryGroup>}
      <p>插件清单仅记录版本与启停状态，不含安装包。恢复时不会安装插件或改变本机插件状态，已保存的数据仍会保留。</p>
      <p>服务程序、服务目录中的配置原件和外部私钥等文件需要另行备份。部分配置会在使用时生成。</p>
    </details>
  </Modal>;
}

function revealGuide(section: HTMLDetailsElement) {
  // Show the first newly disclosed paths even when the summary was at the
  // bottom of a short dialog. Keep keyboard focus on the summary itself.
  const body = section.closest('.pc-modal-body');
  if (section.open && body) section.scrollIntoView({
    block: section.offsetHeight > body.clientHeight - 24 ? 'start' : 'nearest',
    behavior: 'instant',
  });
}

function DirectoryGroup({ label, entries, children }: {
  label: string;
  entries: ReturnType<typeof configGuide>;
  children: React.ReactNode;
}) {
  return <details className="config-guide-group" onToggle={event => {
    if (event.target instanceof HTMLDetailsElement) revealGuide(event.target);
  }}>
    <summary>{label}<small>{children} · {entries.length} 个目录</small></summary>
    <div className="config-directory-list">{entries.map(group => <details key={JSON.stringify([group.provider,group.path])}>
      <summary>{group.provider && <span>{group.provider}</span>}<code>{group.path}</code><span>{group.title}</span></summary>
      <dl>{Object.entries(group.files).map(([name, detail]) => <div key={name}><dt><code>{name}</code></dt><dd>{detail}</dd></div>)}</dl>
    </details>)}</div>
  </details>;
}
