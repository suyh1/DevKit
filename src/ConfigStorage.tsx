import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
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

function StoragePanel({ portal, canDownload, close }: { portal: boolean; canDownload: boolean; close: () => void }) {
  const { plugins, ready } = useOfficialPlugins();
  const [storage, setStorage] = useState<ProjectStorage>();
  const [feedback, setFeedback] = useState('');
  const [savingTo, setSavingTo] = useState<'file' | 'folder'>();
  const saving = !!savingTo;
  const [protectedArchive, setProtectedArchive] = useState(false);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  function clearSecret() { setPassword(''); setRepeat(''); }
  const protectedMode = !portal && protectedArchive;
  const invalidPassword = !password.trim() || password.length < 12 || password.length > 256;
  const [restoring, setRestoring] = useState(false);
  const [restartRequested, setRestartRequested] = useState(false);
  const restoreInProgress = useRef(false);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const pendingButton = useRef<HTMLButtonElement>(null);
  const returnToRestore = useRef(false);
  useEffect(() => {
    if (restoring) { returnToRestore.current = true; return; }
    if (!returnToRestore.current) return;
    returnToRestore.current = false;
    // The form must be enabled and the confirmation must have left the native
    // modal layer. Finishing an animation doesn't guarantee either condition.
    const modal = document.querySelector<HTMLDialogElement>('.confirm-dialog[open]');
    const focus = () => {
      if (restoreInProgress.current) return;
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
  async function save(target: 'file' | 'folder' = 'file') {
    if (!canDownload || saving || restoring) return;
    if (protectedMode && (invalidPassword || repeat !== password)) {
      setFeedback(invalidPassword ? '请填写 12 至 256 个字符的口令。' : '两次口令不同，请重新核对。'); return;
    }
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
        if (!controller.signal.aborted) setFeedback(downloadBlob(blob, filename));
      }
    }
    catch (error) { setFeedback((error as Error).message); }
    finally { download.current = null; clearSecret(); setSavingTo(undefined); }
  }
  async function restore(action: 'select' | 'retry' | 'cancel' = 'select') {
    if (restoreInProgress.current) return;
    if (action === 'select' && protectedMode && invalidPassword) {
      setFeedback('请先填写此备份的口令，恢复时无需重复输入。'); return;
    }
    restoreInProgress.current = true;
    setRestoring(true);
    setFeedback('');
    try {
      let message: string;
      if (action === 'cancel') message = await projectRequest('cancel-restore-configs');
      else {
        const preview = action === 'retry'
          ? storage?.pending && { ...storage.pending, destination: storage.directory }
          : await projectRequest<ConfigRestorePreview | null>('preview-config-restore', protectedMode ? { password } : undefined);
        clearSecret();
        if (!preview) return;
        const approved = await confirm({
          context: '恢复工作台配置',
          title: '恢复配置并重启 DevKit？',
          detail: <>
            <strong>{preview.filename}</strong> · {preview.files} 个文件
            {action !== 'retry' && <span>{protectedMode ? '加密备份 v1 · 完整性校验通过' : 'ZIP 备份'}</span>}
            <span className="confirm-path">将替换 <code>{preview.destination}</code></span>
            <span className="confirm-path">原配置将保留在 <code>{preview.backup}</code></span>
            DevKit 会自动重启，当前共享连接会断开。本机已启用的服务和插件可能按恢复后的配置运行。备份可能包含凭据，请确认来源可信。
            <span className="config-restore-impact">配置备份不含插件安装包。若缺少插件，已保存的业务数据仍会恢复。备份中的启停状态仅供参考，不会自动安装插件或改变本机插件状态。</span>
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
      clearSecret();
      restoreInProgress.current = false;
      setRestoring(false);
      setRestartRequested(false);
    }
  }
  return <Modal title="工作台配置目录" closeLabel="关闭工作台配置目录" icon={<FolderCog size={19} />} close={close} busy={restoring || (!portal && saving)} className="config-storage-dialog" feedback={restartRequested ? '正在准备重启 DevKit…' : feedback}
    footer={<footer><ModalCancel>知道了</ModalCancel></footer>}>
    {storage?.error && <p className="pc-error" role="alert">{storage.error}</p>}
    {!portal && <fieldset className="backup-protection" disabled={saving || restoring}>
      <label><input type="checkbox" checked={protectedArchive} onChange={e => {
        setProtectedArchive(e.target.checked); clearSecret(); setFeedback('');
      }} /> 使用口令保护的备份</label>
      {protectedMode && <>
        <p>另存为 .dkcfg 加密文件，压缩数据上限 64 MiB。口令无法找回。恢复前只需填写第一栏，原 ZIP 备份请关闭此选项。</p>
        <label>备份口令<input aria-label="备份口令" type="password" autoComplete="new-password" maxLength={256}
          placeholder="12 至 256 个字符" value={password} onChange={e => setPassword(e.target.value)} /></label>
        <label>确认口令（仅导出）<input type="password" autoComplete="new-password" maxLength={256}
          value={repeat} onChange={e => setRepeat(e.target.value)} /></label>
      </>}
    </fieldset>}
    <div className="pc-path config-backup">
      <code>{portal ? '共享主机 / configs/' : storage?.directory}</code>
      <div className="pc-actions">
        <button className="run-button" disabled={!canDownload || saving || restoring} onClick={() => void save()}><Download size={15} />{savingTo === 'file' ? '正在保存…' : protectedMode ? '另存加密备份' : '下载 configs ZIP'}</button>
        {!portal && !protectedMode && <button className="secondary-button" disabled={!canDownload || saving || restoring} onClick={() => void save('folder')}><FolderDown size={15} />{savingTo === 'folder' ? '正在保存…' : '保存到文件夹'}</button>}
        {!portal && <>
          <button ref={restoreButton} className="secondary-button" disabled={!storage || !!storage.pending || saving || restoring} onClick={() => void restore()}><Upload size={15} />{restoring && !restartRequested && !storage?.pending ? '正在检查备份…' : protectedMode ? '恢复加密备份' : '恢复 configs ZIP'}</button>
          <div className="config-path-actions">
            <button className="text-button" onClick={() => void projectRequest('open-configs').catch(e => setFeedback(e.message))}><FolderOpen size={15} />打开目录</button>
            <button className="text-button" disabled={!storage} onClick={() => void copyText(storage!.directory).then(() => setFeedback('路径已复制'), e => setFeedback(e.message))}><Copy size={15} />复制路径</button>
          </div>
        </>}
      </div>
      {!portal && !protectedMode && <p>选择「保存到文件夹」可在 configs 目录外生成 DevKit-configs.zip，遇到同名文件自动编号。</p>}
      {portal && !canDownload && <p>下载需要主机授予“下载工作台配置备份”权限。</p>}
    </div>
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
    {lastRestore && !storage?.pending && <ConfigPluginReview snapshot={lastRestore} onOpen={window.devkitPlugins ? reviewPlugin : undefined} />}
    <h3>备份与迁移</h3>
    <p>备份前请保存修改。ZIP 包含已保存的工作台数据和凭据，请妥善保管。插件清单只记录版本和启停状态，不含插件安装包。</p>
    <p>恢复配置时，备份中的启停状态仅供参考。本机插件状态保持不变，缺少的插件不会自动安装，已保存的业务数据仍会保留。</p>
    <p>{portal ? '请在共享主机的 DevKit 桌面端恢复配置。独立服务可在主机使用恢复命令。' : '选择 DevKit 导出的 ZIP 或加密备份，核对恢复位置后，DevKit 会自动重启并完成恢复。'}</p>
    <p>服务程序、服务目录中的配置原件、外部私钥等位于 configs 之外的文件需另行备份。</p>
    {storage?.migratedFrom && <p>已从 {storage.migratedFrom} 迁入旧版项目。</p>}
    <details onToggle={event => {
      if (event.currentTarget.open && !portal && (!ready || plugins.some(item => item.verificationPending)))
        void refreshOfficialPlugins();
    }}><summary>目录与文件说明</summary>
    <p>展开目录可查看文件用途。部分文件会在使用对应功能时生成。</p>
    <div className="config-directory-list">{configGuide(plugins).map(group => <details key={JSON.stringify([group.provider,group.path])}>
      <summary><code>{group.path}</code><span>{group.title}</span></summary>
      <dl>{Object.entries(group.files).map(([name, detail]) => <div key={name}><dt><code>{name}</code></dt><dd>{detail}</dd></div>)}</dl>
    </details>)}</div></details>
  </Modal>;
}
