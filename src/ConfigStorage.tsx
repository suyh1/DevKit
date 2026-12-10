import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import { Copy, Download, FolderOpen, FolderCog, Upload } from 'lucide-react';
import { configDirectory } from '../shared/config-directory.mjs';
import { Modal, ModalCancel } from './project-components';
import { useConfirmation } from './Confirmation';
import { copyText } from './motion-primitives';
import { downloadBlob } from './files';
import { isProjectDesktop, projectRequest, type ConfigRestorePreview, type ProjectStorage } from './project-api';

export default function ConfigStorage({ portal = false, canDownload = true } = {}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (portal || !isProjectDesktop()) return;
    let active = true;
    void projectRequest<ProjectStorage>('storage').then(storage => {
      if (active && (storage.restoredConfig || (storage.pending && storage.error))) setOpen(true);
    }, () => {});
    return () => { active = false; };
  }, [portal]);
  if (!portal && !isProjectDesktop()) return null;
  return <><button type="button" className="text-button config-storage-trigger" aria-haspopup="dialog" title="配置文件" aria-label="配置文件" onClick={() => setOpen(true)}>
    <FolderCog size={16} /><span>配置文件</span>
  </button>{open && createPortal(<StoragePanel portal={portal} canDownload={canDownload} close={() => setOpen(false)} />, document.body)}</>;
}

function StoragePanel({ portal, canDownload, close }: { portal: boolean; canDownload: boolean; close: () => void }) {
  const [storage, setStorage] = useState<ProjectStorage>();
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restartRequested, setRestartRequested] = useState(false);
  const restoreInProgress = useRef(false);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const pendingButton = useRef<HTMLButtonElement>(null);
  const confirm = useConfirmation();
  useEffect(() => {
    if (portal) return;
    let active = true;
    void projectRequest<ProjectStorage>('storage').then(
      data => { if (active) setStorage(data); },
      error => { if (active) setFeedback(error.message); },
    );
    return () => { active = false; };
  }, [portal]);
  async function save() {
    setSaving(true);
    setFeedback('');
    try {
      if (!portal) setFeedback(await projectRequest<string>('download-configs'));
      else {
        const response = await fetch('/api/sharing/configs.zip', { cache: 'no-store' });
        if (response.status === 401) throw new Error('请重新登录后下载配置备份。');
        if (response.status === 403) throw new Error('主机未授予下载配置备份的权限。');
        if (!response.ok || !response.headers.get('content-type')?.startsWith('application/zip'))
          throw new Error('配置备份下载失败，请重试。');
        const filename = /filename="([^"]+)"/i.exec(response.headers.get('content-disposition') || '')?.[1] || 'DevKit-configs.zip';
        setFeedback(downloadBlob(await response.blob(), filename));
      }
    }
    catch (error) { setFeedback((error as Error).message); }
    finally { setSaving(false); }
  }
  async function restore(action: 'select' | 'retry' | 'cancel' = 'select') {
    if (restoreInProgress.current) return;
    restoreInProgress.current = true;
    setRestoring(true);
    setFeedback('');
    try {
      let message: string;
      if (action === 'cancel') message = await projectRequest('cancel-restore-configs');
      else {
        const preview = action === 'retry'
          ? storage?.pending && { ...storage.pending, destination: storage.directory }
          : await projectRequest<ConfigRestorePreview | null>('preview-config-restore');
        if (!preview) return;
        const approved = await confirm({
          context: '恢复工作台配置',
          title: '恢复配置并重启 DevKit？',
          detail: <>
            <strong>{preview.filename}</strong> · {preview.files} 个文件
            <span className="confirm-path">将替换 <code>{preview.destination}</code></span>
            <span className="confirm-path">原配置将保留在 <code>{preview.backup}</code></span>
            DevKit 会自动重启并完成恢复，当前的共享连接会断开。备份可能包含共享设置、任务定义和凭据，请确认来源可信。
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
      restoreInProgress.current = false;
      setRestoring(false);
      setRestartRequested(false);
      requestAnimationFrame(async () => {
        const closing = document.querySelector('.confirm-dialog[inert][open]');
        if (closing) await Promise.allSettled(closing.getAnimations().map(animation => animation.finished));
        requestAnimationFrame(() => {
          (restoreButton.current?.disabled ? pendingButton.current : restoreButton.current)?.focus({ preventScroll: true });
        });
      });
    }
  }
  return <Modal title="工作台配置目录" closeLabel="关闭工作台配置目录" icon={<FolderCog size={19} />} close={close} busy={restoring} className="config-storage-dialog" feedback={restartRequested ? '正在准备重启 DevKit…' : feedback}
    footer={<footer><ModalCancel>知道了</ModalCancel></footer>}>
    {storage?.error && <p className="pc-error" role="alert">{storage.error}</p>}
    <div className="pc-path">
      <code>{portal ? '共享主机 / configs/' : storage?.directory}</code>
      <div className="pc-actions">
        <button className="run-button" disabled={!canDownload || saving || restoring} onClick={() => void save()}><Download size={15} />{saving ? '正在保存…' : '下载 configs ZIP'}</button>
        {!portal && <>
          <button ref={restoreButton} className="secondary-button" disabled={!storage || !!storage.pending || saving || restoring} onClick={() => void restore()}><Upload size={15} />{restoring && !restartRequested && !storage?.pending ? '正在检查备份…' : '恢复 configs ZIP'}</button>
          <button className="secondary-button" onClick={() => void projectRequest('open-configs').catch(e => setFeedback(e.message))}><FolderOpen size={15} />打开目录</button>
          <button className="secondary-button" disabled={!storage} onClick={() => void copyText(storage!.directory).then(() => setFeedback('路径已复制'), e => setFeedback(e.message))}><Copy size={15} />复制路径</button>
        </>}
      </div>
      {portal && !canDownload && <p>下载需要主机授予“下载工作台配置备份”权限。</p>}
    </div>
    <h3>备份与迁移</h3>
    <p>备份前请保存修改。ZIP 包含工作台数据和凭据，请妥善保管。</p>
    <p>{portal ? '请在共享主机的 DevKit 桌面端恢复配置。独立服务可在主机使用恢复命令。' : '选择 DevKit 导出的 ZIP，核对恢复位置后，DevKit 会自动重启并完成恢复。'}</p>
    {storage?.pending && <div className="pc-path">
      <p role="status">等待恢复 {storage.pending.filename}（{storage.pending.files} 个文件）。</p>
      <p>原配置将保留在 <code>{storage.pending.backup}</code>。</p>
      <div className="pc-actions">
        <button ref={pendingButton} className="secondary-button" disabled={saving || restoring} onClick={() => void restore('retry')}>继续恢复</button>
        <button className="text-button" disabled={saving || restoring} onClick={() => void restore('cancel')}>取消待恢复备份</button>
      </div>
    </div>}
    {storage?.restoredConfig && <p role="status">已恢复 {storage.restoredConfig.filename}。{storage.restoredConfig.backup && <>原配置位于 <code>{storage.restoredConfig.backup}</code>。</>}</p>}
    <p>服务程序、服务目录中的配置原件、外部私钥等位于 configs 之外的文件需另行备份。</p>
    {storage?.migratedFrom && <p>已从 {storage.migratedFrom} 迁入旧版项目。</p>}
    <h3>目录与文件说明</h3>
    <p>展开目录可查看文件用途。部分文件会在使用对应功能时生成。</p>
    <div className="config-directory-list">{configDirectory.map(group => <details key={group.path}>
      <summary><code>{group.path}</code><span>{group.title}</span></summary>
      <dl>{Object.entries(group.files).map(([name, detail]) => <div key={name}><dt><code>{name}</code></dt><dd>{detail}</dd></div>)}</dl>
    </details>)}</div>
  </Modal>;
}
