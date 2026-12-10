import { useId, useState } from 'react';
import { FolderPlus, FolderOpen } from 'lucide-react';
import HostPathPicker from './HostPathPicker';
import type { RemoteDirectory } from './lan-api';
import { Modal, ModalCancel } from './project-components';
import type { ArchiveState } from './ProjectArchive';

function DirectoryField({
  title,
  value,
  change,
  browse,
}: {
  title: string;
  value: string;
  change: (path: string) => void;
  browse: () => void;
}) {
  const id = useId();
  return (
    <div className="ar-field">
      <label htmlFor={id}>{title}</label>
      <div className="ar-path-controls">
        <input
          id={id}
          spellCheck={false}
          value={value}
          placeholder="选择目录或输入绝对路径"
          onChange={(e) => change(e.target.value)}
        />
        <button type="button" aria-label={'浏览' + title} onClick={browse}>
          <FolderOpen />
          浏览
        </button>
      </div>
    </div>
  );
}

export default function ArchiveFolderAuthorization({
  state,
  active,
  initialPath,
  request,
  added,
  close,
}: {
  state: ArchiveState;
  active: boolean;
  initialPath: string;
  request: <T>(action: string, value?: unknown) => Promise<T>;
  added: (root: ArchiveState['roots'][number]) => void;
  close: () => void;
}) {
  const [hostId, setHostId] = useState(''),
    [path, setPath] = useState(initialPath);
  const [output, setOutput] = useState(''),
    [fixed, setFixed] = useState('');
  const [peerRoots, setPeerRoots] = useState<ArchiveState['roots']>([]);
  const [picker, setPicker] = useState<'source' | 'output'>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const host = state.hosts.find((h) => h.id === hostId);
  const peer = host?.mode === 'share';
  const formId = useId();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function changeHost(id: string) {
    setHostId(id);
    setPath('');
    setOutput('');
    setFixed('');
    setPeerRoots([]);
    if (state.hosts.find((h) => h.id === id)?.mode === 'share')
      void run(async () => setPeerRoots(await request('peer-roots', { hostId: id })));
  }
  function browse(target: 'source' | 'output') {
    if (hostId) {
      setPicker(target);
      return;
    }
    void run(async () => {
      const selected = await request<string>('choose-directory');
      if (selected) (target === 'source' ? setPath : setOutput)(selected);
    });
  }
  const ready = !!path.trim();
  return (
    <>
      <Modal
        title="授权文件夹"
        active={active}
        busy={busy}
        close={close}
        closeLabel="关闭授权文件夹"
        className="ar-modal"
        icon={<FolderPlus />}
        draft={{ hostId, path, output, fixed }}
        footer={
          <footer>
            <ModalCancel />
            <button type="submit" form={formId} className="ar-primary" disabled={!ready || busy}>
              确认授权
            </button>
          </footer>
        }
      >
        <form
          id={formId}
          className="ar-create-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy)
              void run(async () => {
                const root = await request<ArchiveState['roots'][number]>('add-root', {
                  hostId,
                  path: path.trim(),
                  output: output.trim(),
                  excludes: fixed
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean),
                });
                added(root);
              });
          }}
        >
          {error && (
            <p className="ar-alert" role="alert">
              {error}
            </p>
          )}
          <label className="ar-field">
            来源主机
            <select value={hostId} onChange={(e) => changeHost(e.target.value)}>
              <option value="">本机</option>
              {state.hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
          {peer ? (
            <label className="ar-field">
              远端已授权的来源目录
              <select
                value={path}
                onChange={(e) => {
                  setPath(e.target.value);
                }}
              >
                <option value="">选择目录</option>
                {peerRoots.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
              <small>保存目录和来源固定排除项由目标 DevKit 设置。</small>
            </label>
          ) : (
            <>
              <DirectoryField title="授权路径" value={path} change={setPath} browse={() => browse('source')} />
              <DirectoryField
                title="成品保存目录（可选）"
                value={output}
                change={setOutput}
                browse={() => browse('output')}
              />
              <small>设置后，使用此文件夹的规则可选择另存成品。留空时可在执行结果中下载。</small>
              <details>
                <summary>来源固定排除项（可选）</summary>
                <label className="ar-field">
                  始终跳过的文件或目录名，每行一个
                  <textarea rows={3} value={fixed} onChange={(e) => setFixed(e.target.value)} />
                  <small>此来源的所有规则都会在任意层级跳过这些名称。单条规则的排除项在规则配置中设置。</small>
                </label>
              </details>
            </>
          )}
          <small>授权后，有打包权限的访客也可在规则中选择此文件夹。</small>
        </form>
      </Modal>
      {picker && active && (
        <HostPathPicker
          name={host?.name || ''}
          kind="directory"
          request={(directory) => request<RemoteDirectory>('browse-host-directory', { hostId, directory })}
          close={() => setPicker(undefined)}
          select={(selected) => {
            (picker === 'source' ? setPath : setOutput)(selected);
            setPicker(undefined);
          }}
        />
      )}
    </>
  );
}
