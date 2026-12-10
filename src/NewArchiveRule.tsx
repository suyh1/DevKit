import { useId, useState } from 'react';
import { BookmarkPlus, FolderOpen } from 'lucide-react';
import HostPathPicker from './HostPathPicker';
import type { RemoteDirectory } from './lan-api';
import { Modal, ModalCancel } from './project-components';
import type { ArchiveState } from './ProjectArchive';

export type NewRuleInput = {
  name: string;
  rootId: string;
  saveOutput: boolean;
  source?: { hostId: string; path: string; output: string; excludes: string[] };
};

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

export default function NewArchiveRule({
  state,
  admin,
  active,
  initialRoot,
  initialPath,
  request,
  create,
  close,
}: {
  state: ArchiveState;
  admin: boolean;
  active: boolean;
  initialRoot: string;
  initialPath: string;
  request: <T>(action: string, value?: unknown) => Promise<T>;
  create: (input: NewRuleInput) => Promise<void>;
  close: () => void;
}) {
  const [name, setName] = useState(''),
    [rootId, setRootId] = useState(initialRoot);
  const [hostId, setHostId] = useState(''),
    [path, setPath] = useState(initialPath);
  const [output, setOutput] = useState(''),
    [fixed, setFixed] = useState('');
  const [saveCopy, setSaveCopy] = useState(false);
  const [peerRoots, setPeerRoots] = useState<ArchiveState['roots']>([]);
  const [picker, setPicker] = useState<'source' | 'output'>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const host = state.hosts.find((h) => h.id === hostId);
  const adding = admin && !rootId;
  const peer = host?.mode === 'share';
  const selectedSource = adding ? peerRoots.find((r) => r.id === path) : state.roots.find((r) => r.id === rootId);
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
    setSaveCopy(false);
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
  const ready = name.trim() && (adding ? path.trim() : state.roots.some((r) => r.id === rootId));
  return (
    <>
      <Modal
        title="新建打包规则"
        active={active}
        busy={busy}
        close={close}
        closeLabel="关闭新建打包规则"
        className="ar-modal"
        icon={<BookmarkPlus />}
        draft={{ name, rootId, hostId, path, output, fixed, saveCopy }}
        footer={
          <footer>
            <ModalCancel />
            <button type="submit" form={formId} className="ar-primary" disabled={!ready || busy}>
              创建规则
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
              void run(() =>
                create({
                  name: name.trim(),
                  rootId,
                  saveOutput: adding && !peer ? !!output.trim() : !!selectedSource?.output && saveCopy,
                  ...(adding && {
                    source: {
                      hostId,
                      path: path.trim(),
                      output: output.trim(),
                      excludes: fixed
                        .split('\n')
                        .map((line) => line.trim())
                        .filter(Boolean),
                    },
                  }),
                }),
              );
          }}
        >
          {error && (
            <p className="ar-alert" role="alert">
              {error}
            </p>
          )}
          <label className="ar-field">
            规则名称
            <input
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：前端源码备份"
            />
          </label>
          {!!state.roots.length && (
            <label className="ar-field">
              项目来源
              <select
                value={rootId}
                onChange={(e) => {
                  setRootId(e.target.value);
                  setSaveCopy(false);
                  setError('');
                }}
              >
                {state.roots.map((r) => (
                  <option value={r.id} key={r.id}>
                    {r.host} · {r.label}
                  </option>
                ))}
                {admin && <option value="">添加新的来源目录…</option>}
              </select>
              {!adding && admin && selectedSource?.mode !== 'share' && (
                <small className="ar-source-path">{selectedSource?.path}</small>
              )}
            </label>
          )}
          {adding && (
            <>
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
                      setSaveCopy(false);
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
                  <DirectoryField
                    title="项目来源目录"
                    value={path}
                    change={setPath}
                    browse={() => browse('source')}
                  />
                  <DirectoryField
                    title="成品保存目录（可选）"
                    value={output}
                    change={setOutput}
                    browse={() => browse('output')}
                  />
                  <small>留空时在任务中下载。选择目录后，本规则会在来源主机上另存一份成品。</small>
                  <details>
                    <summary>来源固定排除项（可选）</summary>
                    <label className="ar-field">
                      始终跳过的文件或目录名，每行一个
                      <textarea rows={3} value={fixed} onChange={(e) => setFixed(e.target.value)} />
                      <small>
                        此来源的所有规则都会在任意层级跳过这些名称。仅对本规则生效的排除项，可在创建后编辑。
                      </small>
                    </label>
                  </details>
                </>
              )}
              <small>创建后，有打包权限的访客也可使用此来源。</small>
            </>
          )}
          {selectedSource?.output && (
            <label className="ar-save-copy">
              <input type="checkbox" checked={saveCopy} onChange={(e) => setSaveCopy(e.target.checked)} />
              另存一份到{selectedSource.outputPath || '来源主机授权的保存目录'}
            </label>
          )}
          <p className="ar-create-hint">新规则默认打包当前目录，创建后可选择子项目、格式和排除项。</p>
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
