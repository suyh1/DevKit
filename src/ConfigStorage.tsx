import { createPortal } from 'react-dom';
import { useEffect, useState } from 'react';
import { Copy, Download, FolderOpen, FolderCog } from 'lucide-react';
import { configDirectory } from '../shared/config-directory.mjs';
import { Modal, ModalCancel } from './project-components';
import { copyText } from './motion-primitives';
import { isProjectDesktop, projectRequest, type ProjectStorage } from './project-api';

export default function ConfigStorage({ portal = false, canDownload = true } = {}) {
  const [open, setOpen] = useState(false);
  if (!portal && !isProjectDesktop()) return null;
  return <><button type="button" className="text-button config-storage-trigger" aria-haspopup="dialog" title="配置文件" aria-label="配置文件" onClick={() => setOpen(true)}>
    <FolderCog size={16} /><span>配置文件</span>
  </button>{open && createPortal(<StoragePanel portal={portal} canDownload={canDownload} close={() => setOpen(false)} />, document.body)}</>;
}

function StoragePanel({ portal, canDownload, close }: { portal: boolean; canDownload: boolean; close: () => void }) {
  const [storage, setStorage] = useState<ProjectStorage>();
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);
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
    try { setFeedback(await projectRequest<string>('download-configs')); }
    catch (error) { setFeedback((error as Error).message); }
    finally { setSaving(false); }
  }
  return <Modal title="工作台配置目录" icon={<FolderCog size={19} />} close={close} className="config-storage-dialog" feedback={feedback}
    footer={<footer><ModalCancel>知道了</ModalCancel></footer>}>
    {storage?.error && <p className="pc-error" role="alert">{storage.error}</p>}
    <div className="pc-path">
      <code>{portal ? '共享主机 / configs/' : storage?.directory}</code>
      <div className="pc-actions">
        {portal && canDownload
          ? <a className="run-button" href="/api/sharing/configs.zip" download="DevKit-configs.zip"><Download size={15} />下载 configs ZIP</a>
          : <button className="run-button" disabled={!canDownload || saving} onClick={() => void save()}><Download size={15} />{saving ? '正在保存…' : '下载 configs ZIP'}</button>}
        {!portal && <>
          <button className="secondary-button" onClick={() => void projectRequest('open-configs').catch(e => setFeedback(e.message))}><FolderOpen size={15} />打开目录</button>
          <button className="secondary-button" disabled={!storage} onClick={() => void copyText(storage!.directory).then(() => setFeedback('路径已复制'), e => setFeedback(e.message))}><Copy size={15} />复制路径</button>
        </>}
      </div>
      {portal && !canDownload && <p>下载需要主机授予“下载工作台配置备份”权限。</p>}
    </div>
    <h3>备份与迁移</h3>
    <p>备份前请保存修改。ZIP 包含整个 configs 下的数据和凭据，请妥善保管。恢复时先关闭目标端的 DevKit 或独立服务，备份原目录，再用解压出的 configs 替换。</p>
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
