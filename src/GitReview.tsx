import { TextArea } from './TextControl';
import { useEffect, useState } from 'react';
import { Check, GitMerge, Layers, Minus, Plus } from 'lucide-react';
import { useGitRead, type Change, type GitMutation } from './git-api';
import Skeleton from './Skeleton';
import FileMeta from './FileMeta';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { remoteAccess } from './workspace-remote';

export function DiffText({
  text,
  onHunk,
  actionLabel,
  onDiscardHunk,
  busy = false,
}: {
  text: string;
  onHunk?: (index: number) => void;
  actionLabel?: string;
  onDiscardHunk?: (index: number) => void;
  busy?: boolean;
}) {
  const [limit, setLimit] = useState(400);
  const lines = text.split('\n');
  let hunk = -1;
  return (
    <>
      <pre className="git-diff" tabIndex={0} aria-label="代码差异">
        {lines.slice(0, limit).map((line, i) => {
          const isHunk = line.startsWith('@@ ');
          if (isHunk) hunk++;
          const index = hunk;
          const tone = isHunk
            ? 'hunk'
            : /^(diff --git|index |--- |\+\+\+ )/.test(line)
              ? 'meta'
              : line.startsWith('+')
                ? 'added'
                : line.startsWith('-')
                  ? 'removed'
                  : '';
          return (
            <span key={i} className={tone}>
              {isHunk && onHunk && (
                <button type="button" className="git-hunk-button" disabled={busy} onClick={() => onHunk(index)}>
                  {actionLabel}此块
                </button>
              )}
              {isHunk && onDiscardHunk && (
                <button type="button" className="git-hunk-button" disabled={busy} onClick={() => onDiscardHunk(index)}>
                  放弃此块
                </button>
              )}
              {line || ' '}
              {'\n'}
            </span>
          );
        })}
      </pre>
      {lines.length > limit && (
        <button className="text-button" onClick={() => setLimit(limit + 400)}>
          继续显示（余 {lines.length - limit} 行）
        </button>
      )}
    </>
  );
}

type Props = {
  portal: boolean;
  id: string;
  file: Change;
  staged: boolean;
  generation: number;
  edit: boolean;
  busy: boolean;
  mutate: GitMutation;
};
type Review = { text: string; token: string; hunks: { index: number; header: string }[]; truncated: boolean };
export function FileReview({
  portal,
  id,
  file,
  staged,
  generation,
  edit,
  busy,
  mutate,
  onReviewed,
  onChanged,
}: Props & {
  onChanged: (path: string, staged: boolean) => void;
  onReviewed: (path: string, staged: boolean, token: string) => void;
}) {
  const { data, error, loading } = useGitRead<Review>(
    portal,
    'review',
    { id, path: file.path, staged },
    true,
    generation,
  );
  const confirm = useConfirmation();
  const label = staged ? '取消暂存' : '暂存';
  useEffect(() => {
    if (data && !loading) onReviewed(file.path, staged, data.token);
  }, [data, loading, file.path, staged, onReviewed]);
  const apply = async (hunk?: number) => {
    if (
      await mutate(
        staged ? 'unstage' : 'stage',
        { path: file.path, token: data?.token, hunk },
        hunk === undefined ? '已更新文件暂存状态' : '已更新所选差异块',
      )
    )
      onChanged(file.path, hunk === undefined ? !staged : staged);
  };
  const discard = async (hunk?: number) => {
    if (
      !data ||
      !(await confirm({
        title:
          hunk !== undefined ? '放弃这个差异块？' : file.work === '?' ? '删除未跟踪文件？' : '放弃文件的未暂存更改？',
        context: file.path,
        detail:
          file.work === '?'
            ? '文件将从工作目录删除，Git 中没有可恢复的版本。'
            : '所选未暂存改动将从工作目录移除。已经暂存的内容会保留。',
        confirm: file.work === '?' ? '删除文件' : '放弃更改',
        cancel: '保留更改',
      }))
    )
      return;
    if (await mutate('discard', { path: file.path, token: data.token, hunk }, '已放弃所选改动'))
      onChanged(file.path, false);
  };
  return (
    <article className="git-inspector">
      <header>
        <Layers size={17} />
        <FileMeta name={file.path} encoding={staged ? '暂存区' : '工作区'} />
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <Skeleton kind="editor" label="正在读取差异" />
      ) : (
        <>
          {edit && (
            <div className="git-review-tools">
              <button
                className="secondary-button"
                disabled={busy || loading || !data.text}
                aria-label={label + ' ' + file.path}
                onClick={() => apply()}
              >
                {staged ? <Minus size={14} /> : <Plus size={14} />} {label}整个文件
              </button>
              {!staged && (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy || loading || !data.text}
                  onClick={() => void discard()}
                >
                  {file.work === '?' ? '删除未跟踪文件…' : '放弃文件更改…'}
                </button>
              )}
              {data.hunks.length > 0 && <small>{data.hunks.length} 个差异块</small>}
            </div>
          )}
          {data.truncated && <p className="git-quiet">预览已截断，整文件操作包含未显示的内容。</p>}
          <DiffText
            key={data.token}
            text={data.text || '无文本差异。'}
            onHunk={edit && data.hunks.length ? apply : undefined}
            onDiscardHunk={edit && !staged && data.hunks.length ? discard : undefined}
            actionLabel={label}
            busy={busy || loading}
          />
        </>
      )}
    </article>
  );
}

type Side = { exists: boolean; text: string | null };
type Conflict = { token: string; ours: Side; theirs: Side; merged: string | null };
export function ConflictReview(props: Props) {
  const { portal, id, file, generation } = props;
  const { data, error, loading } = useGitRead<Conflict>(portal, 'conflict', { id, path: file.path }, true, generation);
  return (
    <article className="git-inspector">
      <header>
        <GitMerge size={18} />
        <FileMeta name={file.path} encoding="待解决冲突" />
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <Skeleton kind="editor" label="正在读取冲突版本" />
      ) : (
        <ConflictEditor key={data.token} {...props} busy={props.busy || loading} data={data} />
      )}
    </article>
  );
}
function ConflictEditor({ data, file, busy, edit, mutate, id, portal }: Props & { data: Conflict }) {
  const draftKey = 'devkit.git.conflict:' + JSON.stringify([portal ? remoteAccess()?.visitor || '共享口令' : '本机', id, file.path, data.token]);
  const [draft, setDraft] = useState(() => {
    try { return sessionStorage.getItem(draftKey) ?? data.merged ?? ''; }
    catch { return data.merged ?? ''; }
  });
  const [draftError, setDraftError] = useState('');
  const confirm = useConfirmation();
  useBeforeUnload(!!draftError && draft !== data.merged);
  function updateDraft(value: string) {
    setDraft(value);
    try {
      if (value === data.merged) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey, value);
      setDraftError('');
    } catch { setDraftError('浏览器无法保存草稿。离开前请先保存冲突处理结果。'); }
  }
  const resolve = async (side: 'ours' | 'theirs' | 'manual') => {
    const label = side === 'manual' ? '保存编辑结果' : side === 'ours' ? '采用当前版本' : '采用合入版本';
    if (
      !(await confirm({
        title: label + '？',
        detail: file.path + ' 将按所选结果解决冲突并更新暂存区。',
        confirm: label,
      }))
    )
      return;
    const saved = await mutate(
      'resolve',
      { path: file.path, token: data.token, side, ...(side === 'manual' ? { text: draft } : {}) },
      '已解决文件冲突',
    );
    if (saved) try { sessionStorage.removeItem(draftKey); } catch { /* Storage unavailable. */ }
  };
  return (
    <div className="git-conflict-editor">
      <div className="git-sides">
        {(['ours', 'theirs'] as const).map((side) => (
          <section key={side}>
            <h4>{side === 'ours' ? '当前版本' : '合入版本'}</h4>
            <pre>{data[side].exists ? (data[side].text ?? '二进制或大型文件') : '此侧已删除文件'}</pre>
            {edit && (
              <button className="secondary-button" disabled={busy} onClick={() => void resolve(side)}>
                采用{side === 'ours' ? '当前' : '合入'}版本
              </button>
            )}
          </section>
        ))}
      </div>
      {edit && data.merged !== null && (
        <label>
          编辑合并结果
          <TextArea value={draft} onChange={(e) => updateDraft(e.target.value)} spellCheck={false} />
          {draftError && <p role="alert">{draftError}</p>}
          <button className="run-button" disabled={busy} onClick={() => void resolve('manual')}>
            <Check size={15} />
            保存并标记已解决
          </button>
        </label>
      )}
    </div>
  );
}
