import { useLayoutEffect, useRef, useState } from 'react';
import { File, Files, Folder, FolderOpen, X } from 'lucide-react';
import { TextInput } from './TextControl';
import { useConfirmation } from './Confirmation';
import { Modal, ModalCancel, ModalForm } from './project-components';
import { fileShareRequest, managesHostShares, type FileShare } from './planning-share-api';
import HostPathPicker from './HostPathPicker';
import { extendRoots } from './share-presentation';

type Draft = Pick<FileShare, 'name' | 'lan' | 'published' | 'enabled' | 'roots'> & { port: string };
export type EditShare = { id?: string; revision: number; draft: Draft };

export default function FileShareEditor({
  editor,
  busy,
  close,
  save,
}: {
  editor: EditShare;
  busy: boolean;
  close: () => void;
  save: (value: unknown) => Promise<void>;
}) {
  const confirm = useConfirmation();
  const remote = managesHostShares();
  const [picker, setPicker] = useState<'directory' | 'file'>();
  const [reviewing, setReviewing] = useState(false);
  const [draft, setDraft] = useState(editor.draft);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const pendingPick = useRef<{ trigger: HTMLButtonElement; firstNew: number } | null>(null);
  const change = (values: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...values }));
    setError('');
  };
  const { roots, enabled, lan, published } = draft;
  const remaining = 32 - roots.length;
  const port = Number(draft.port);
  const invalidPort = !Number.isInteger(port) || port < 1 || port > 65535;
  const locked = !!picker || choosing || busy || reviewing;
  async function submit() {
    const { roots: selected, ...settings } = draft;
    const input = {
      id: editor.id,
      revision: editor.revision,
      value: { ...settings, port, paths: selected.map((root) => root.path) },
    };
    setError('');
    setReviewing(true);
    try {
      const impact = await fileShareRequest<{
        roots: Draft['roots'];
        added: Draft['roots'];
        removed: Draft['roots'];
        rotates: boolean;
        portChanged: boolean;
        running: boolean;
        publishedChanged: boolean;
      }>('preview', input);
      const changesEntry = impact.rotates || impact.portChanged;
      const changesAccess = changesEntry || impact.publishedChanged || enabled !== impact.running;
      if (
        (remote || (editor.id && changesAccess) || (!editor.id && enabled && (lan || published))) &&
        !(await confirm({
          title: '核对共享范围与访问入口',
          context: draft.name,
          detail: (
            <>
              <p>
                {impact.added.length || impact.removed.length
                  ? '新增 ' + impact.added.length + ' 项 · 移除 ' + impact.removed.length + ' 项'
                  : '共享项目未增删'}{' '}
                · 共 {impact.roots.length} 项
              </p>
              {(impact.added.length > 0 || impact.removed.length > 0) && (
                <details>
                  <summary>核对变更路径</summary>
                  <div className="disclosure-scroll" style={{ overflowWrap: 'anywhere' }}>
                    {impact.added.map((row) => (
                      <p key={'add' + row.path}>新增 {row.path}</p>
                    ))}
                    {impact.removed.map((row) => (
                      <p key={'drop' + row.path}>移除 {row.path}</p>
                    ))}
                  </div>
                </details>
              )}
              <p>
                {enabled
                  ? (lan ? '持有完整链接的局域网用户可直接下载' : remote ? '独立链接仅共享主机可用' : '独立链接仅此设备可用') + ' · 端口 ' + port
                  : '仅保存配置，停止直连及访客访问。'}
              </p>
              {editor.id && (
                <p>
                  {impact.rotates
                    ? '共享范围或直连权限已变化，旧直连链接将失效。'
                    : impact.portChanged
                      ? '端口改变，需重新分发直连地址。'
                      : enabled
                        ? '原直连地址不变。'
                        : '再次启动后原直连地址仍可使用。'}
                </p>
              )}
              <p>{published ? '启动并开放工作台栏目后，获准访客可以下载。' : '不发布到访客工作台。'}</p>
              {impact.running && changesAccess && <p>进行中的下载可能中断，请通知使用者从有效入口重试。</p>}
            </>
          ),
          confirm: enabled ? '保存并启用' : '仅保存配置',
        }))
      )
        return;
      await save({ ...input, reviewedRoots: impact.roots });
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setReviewing(false);
    }
  }

  // The native picker disables the fieldset, so the browser drops its focus.
  // Restore it after React has re-enabled the buttons and rendered any new roots.
  useLayoutEffect(() => {
    const pick = pendingPick.current;
    if (locked || !pick) return;
    pendingPick.current = null;
    const first = list.current?.children[pick.firstNew]?.querySelector('summary');
    const target = first ?? pick.trigger;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  }, [locked, roots, error]);

  async function choose(directory: boolean, trigger: HTMLButtonElement) {
    if (remote) {
      pendingPick.current = { trigger, firstNew: roots.length };
      setPicker(directory ? 'directory' : 'file');
      setError('');
      return;
    }
    setChoosing(true);
    setError('');
    try {
      const paths = await fileShareRequest<string[]>(directory ? 'choose-directory' : 'choose-files');
      if (!paths.length) return;
      const next = extendRoots(roots, paths, directory);
      change({ roots: next.roots });
      if (next.omitted) setError(`最多可选 32 项，有 ${next.omitted} 项未加入。请核对清单。`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      pendingPick.current = { trigger, firstNew: roots.length };
      setChoosing(false);
    }
  }
  function remove(index: number) {
    change({ roots: roots.filter((_, i) => i !== index) });
    requestAnimationFrame(() => {
      const rows = list.current?.children;
      const next = rows?.[index] ?? rows?.[rows.length - 1];
      (next?.querySelector('button') ?? add.current)?.focus();
    });
  }
  return (
    <>
    <Modal
      title={editor.id ? '编辑文件共享' : '新建文件共享'}
      description={editor.id ? editor.draft.name : undefined}
      closeLabel="关闭文件共享编辑"
      close={close}
      draft={draft}
      busy={locked}
      className="planning-editor-dialog"
    >
      <ModalForm
        footer={
          <footer className="pc-form-footer">
            <small className="pl-meta" aria-live="polite">
              {enabled ? '将开放' : '仅保存'} {roots.length} 项 · {lan ? '局域网直连' : '仅本机直连'} ·{' '}
              {published ? (enabled ? '发布到访客工作台' : '启动后发布') : '未发布'}
            </small>
            <ModalCancel />
            <button className="pl-button pl-primary" disabled={!roots.length || locked}>
              保存共享
            </button>
          </footer>
        }
        className="planning-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (locked || !roots.length) return;
          void submit();
        }}
      >
        <div className="planning-form-grid">
          <label>
            共享名称
            <TextInput
              required
              value={draft.name}
              maxLength={120}
              disabled={locked}
              onChange={(event) => change({ name: event.target.value })}
            />
          </label>
          {(enabled || invalidPort) && (
            <label>
              监听端口
              <input
                className="pl-mono"
                type="number"
                required
                min={1}
                max={65535}
                disabled={locked}
                value={draft.port}
                onChange={(event) => change({ port: event.target.value })}
              />
            </label>
          )}
        </div>
        <fieldset className="pl-field-group" disabled={locked}>
          <legend>{remote && '共享主机 · '}共享范围 · {roots.length} / 32</legend>
          <div className="planning-actions">
            <button
              ref={add}
              type="button"
              className="pl-button"
              disabled={!remaining}
              onClick={(event) => void choose(false, event.currentTarget)}
            >
              <Files size={16} />
              添加文件
            </button>
            <button
              type="button"
              className="pl-button"
              disabled={!remaining}
              onClick={(event) => void choose(true, event.currentTarget)}
            >
              <FolderOpen size={16} />
              添加文件夹
            </button>
            <small className="pl-meta">还可加 {remaining} 项</small>
          </div>
          <small className="pl-meta">文件夹包含可访问的下级内容。移除仅改变共享范围。</small>
          {roots.length > 0 && (
            <ul ref={list} className="pl-edit-rows">
              {roots.map(({ path, label, directory }, index) => (
                <li key={path}>
                  {directory ? <Folder size={16} aria-label="文件夹" /> : <File size={16} aria-label="文件" />}
                  <details>
                    <summary>
                      {label}
                      <small>{path.slice(0, -label.length) || (directory ? '根目录' : '文件')}</small>
                    </summary>
                    <code>{path}</code>
                  </details>
                  <button type="button" className="pl-icon" aria-label={`移除路径 ${path}`} onClick={() => remove(index)}>
                    <X size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <fieldset className="pl-field-group share-access-options" disabled={locked}>
          <legend>直连</legend>
          <label className="planning-check">
            <input
              role="switch"
              className="liquid-toggle"
              type="checkbox"
              checked={enabled}
              onChange={(event) => change({ enabled: event.target.checked, port: draft.port || editor.draft.port })}
            />
            启用共享并在下次启动时恢复
          </label>
          <label className="planning-check">
            <input
              role="switch"
              className="liquid-toggle"
              type="checkbox"
              checked={lan}
              onChange={(event) => change({ lan: event.target.checked })}
            />
            允许持有完整链接的局域网用户直接下载
          </label>
          {lan && <p className="pl-meta">持有完整 HTTP 链接的人可以直接下载。</p>}
        </fieldset>
        <fieldset className="pl-field-group share-access-options" disabled={locked}>
          <legend>访客</legend>
          <label className="planning-check">
            <input
              role="switch"
              className="liquid-toggle"
              type="checkbox"
              checked={published}
              onChange={(event) => change({ published: event.target.checked })}
            />
            同时开放工作台栏目后，允许获准访客下载
          </label>
        </fieldset>
        {error && (
          <p className="pc-error" role="alert" ref={(node) => node?.scrollIntoView({ block: 'nearest' })}>
            {error}
          </p>
        )}
      </ModalForm>
    </Modal>
    {picker && <HostPathPicker
      name="共享主机"
      hint="受保护内容和链接已隐藏"
      kind={picker}
      request={path => fileShareRequest('browse', { path, kind: picker })}
      close={() => setPicker(undefined)}
      select={path => {
        change({ roots: extendRoots(roots, [path], picker === 'directory').roots });
        setPicker(undefined);
      }}
    />}
    </>
  );
}
