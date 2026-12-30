import { useEffect, useState } from 'react';
import { ArrowUp, FileCode, FolderOpen, History, RefreshCw, Save } from 'lucide-react';
import ChangePreview from './ChangePreview';
import CodeEditor from './CodeEditor';
import type { EditorLanguage } from './CodeEditor';
import { useConfirmation } from './Confirmation';
import { hasRemoteAdmin } from './project-api';
import { jarRequest } from './jar-api';
import type { JarConfigDocument, JarConfigList, JarStatus } from './jar-api';
import { serviceStates, serviceTime } from './jar-presentation';
import { Field, Modal } from './project-components';

const languages: Record<string, EditorLanguage> = { yml: 'yaml', yaml: 'yaml', json: 'json', xml: 'xml' };
const editorText = (content: string) => content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

function withOriginalFormat(text: string, original: string) {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  const newline = original.match(/\r\n|\n|\r/)?.[0] ?? '\n';
  return bom + text.replaceAll('\n', newline);
}

export type ConfigRequest = <T>(action: 'config-list' | 'config-read' | 'config-save' | 'config-backup', payload: { id: string; subdirectory?: string; name?: string; hash?: string; content?: string }) => Promise<T>;

export default function ConfigFilesDialog({ item, editable, close, request = jarRequest, kind = 'jar', runtime }: {
  item: { id: string; name: string; path: string };
  editable: boolean;
  close: () => void;
  request?: ConfigRequest;
  kind?: 'jar' | 'nginx';
  runtime?: JarStatus;
}) {
  const [listing, setListing] = useState<JarConfigList | null>(null);
  const [file, setFile] = useState<JarConfigDocument | null>(null);
  const [draft, setDraft] = useState('');
  const [backup, setBackup] = useState<JarConfigDocument | null>(null);
  const [mode, setMode] = useState<'edit' | 'changes' | 'backup'>('edit');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [savedName, setSavedName] = useState('');
  const confirm = useConfirmation();
  const dirty = file !== null && draft !== file.content;
  const identity = { id: item.id };

  useEffect(() => {
    let disposed = false;
    void request<JarConfigList>('config-list', { id: item.id })
      .then(result => { if (!disposed) setListing(result); })
      .catch((failure: Error) => { if (!disposed) setError(failure.message); })
      .finally(() => { if (!disposed) setBusy(false); });
    return () => { disposed = true; };
  }, [item.id, request]);

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try { await operation(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  async function read(name: string) {
    if (dirty && !await confirm({
      title: '放弃未保存的配置修改？',
      detail: <><p>当前文件 · <code>{file?.name}</code></p>
        <p>即将读取 · <code>{name}</code></p><p>读取后将丢失当前未保存的编辑。</p></>,
      confirm: '放弃修改并读取',
    })) return;
    await run(async () => {
      const document = await request<JarConfigDocument>('config-read', { ...identity, name });
      setFile(document);
      setDraft(document.content);
      setBackup(null);
      setMode('edit');
    });
  }

  async function loadBackup(name: string) {
    await run(async () => {
      const previous = await request<JarConfigDocument | null>('config-backup', { ...identity, name });
      setBackup(previous);
      if (previous) setMode('backup');
      else setNotice('此文件尚无备份。');
    });
  }

  async function fillBackup() {
    if (!backup || (dirty && !await confirm({
      title: '用上一版覆盖当前草稿？',
      detail: <><strong>{file?.name}</strong><p>填入上一版会覆盖当前草稿。</p><p>选择「保存配置」后才写入文件。</p></>,
      confirm: '填入上一版',
    }))) return;
    setDraft(backup.content);
    setMode('edit');
  }

  async function save(document: JarConfigDocument) {
    await run(async () => {
      const saved = await request<JarConfigDocument>('config-save', { ...identity, name: document.name, hash: document.hash, content: draft });
      setFile(saved);
      setSavedName(document.name);
      setDraft(saved.content);
      setBackup(null);
      setMode('edit');
      setNotice(kind === 'jar' ? '配置已保存，上一版已备份。应用何时读取新配置由应用自身决定。' : '配置已保存，上一版已备份。请检查配置后再重载。');
    });
  }

  const jar = kind === 'jar';
  const subdirectory = listing?.subdirectory || '';
  const folders = jar && typeof window !== 'undefined' && (window.devkitJar || hasRemoteAdmin()) ? listing?.folders || [] : [];
  const qualified = (name: string) => subdirectory ? subdirectory + '/' + name : name;
  const files = (listing?.files ?? []).map(qualified);
  const fileChoices = files.map((name, index) => <option key={name} value={name}>{listing?.files[index]}</option>);
  async function navigate(next: string) {
    const switching = next !== subdirectory;
    if (switching && dirty && !await confirm({
      title: '放弃未保存的配置修改？',
      detail: <><p>当前文件 · <code>{file?.name}</code></p>
        <p>切换到「{next || '工作目录'}」将丢失尚未保存的修改。</p></>,
      confirm: '放弃修改并切换',
    })) return;
    await run(async () => {
      const result = await request<JarConfigList>('config-list', { ...identity, ...(next && { subdirectory: next }) });
      if ((result.subdirectory || '') !== next) throw Error('目标主机未开放配置子目录，请刷新服务列表。');
      setListing(result);
      if (switching) {
        setFile(null);
        setBackup(null);
        setDraft('');
        setSavedName('');
        setMode('edit');
      }
    });
  }
  const actions = file && (
    <footer className="jar-config-actions">
      <div className="pc-actions">
        <button type="button" className="text-button" disabled={!editable} onClick={() => void read(file.name)}><RefreshCw size={13} />重新读取</button>
        <button type="button" className="text-button" disabled={!editable} onClick={() => void loadBackup(file.name)}><History size={14} />查看上一版</button>
      </div>
      <div className="pc-actions">
        {mode === 'edit' && <button type="button" className="secondary-button" disabled={!dirty} onClick={() => setMode('changes')}>预览修改</button>}
        {mode !== 'edit' && <button type="button" className="secondary-button" onClick={() => setMode('edit')}>返回编辑</button>}
        {mode === 'backup'
          ? <button type="button" className="run-button" disabled={!editable} onClick={() => void fillBackup()}>用上一版填入编辑器</button>
          : <button type="button" className="run-button" disabled={!editable || !dirty} onClick={() => void save(file)}><Save size={14} />保存配置</button>}
      </div>
    </footer>
  );
  return <Modal footer={actions} title="配置文件" description={file ? item.name + ' · ' + file.name : item.name} icon={<FileCode size={19} />} className="jar-config-dialog" close={close} closeLabel={jar ? '关闭服务配置文件' : '关闭 Nginx 配置文件'} draft={dirty ? draft : undefined} busy={busy} wide feedback={notice}>
    <div className="jar-configs">
      <div className="jar-config-source">
        <div className="jar-config-directory">
          <FolderOpen size={16} aria-hidden="true" />
          <div><span>{listing?.directory ? '配置目录' : '应用路径'}</span><code>{listing?.directory || item.path}</code></div>
          {subdirectory && <button type="button" className="text-button" disabled={!editable || busy}
            onClick={() => void navigate(subdirectory.split('/').slice(0, -1).join('/'))}><ArrowUp size={14} />上一级</button>}
        </div>
        <div className="pc-field-action">
          <Field label={!jar ? '已登记配置文件' : folders.length ? '配置文件与子目录' : subdirectory ? '当前目录配置文件' : '同目录配置文件'}>
            <select value={file?.name || ''} disabled={!editable || busy || !(files.length || folders.length)} onChange={event => {
              const name = event.target.value;
              if (jar && name.startsWith('./')) void navigate(qualified(name.slice(2)));
              else void read(name);
            }}>
              <option value="" disabled>{busy && !listing ? '正在读取配置列表…' : folders.length ? '选择文件或进入子目录' : '选择配置文件'}</option>
              {folders.length > 0 && <optgroup label="进入子目录">
                {folders.map(name => <option key={name} value={'./' + name}>{name}/</option>)}
              </optgroup>}
              {file && !files.includes(file.name) && <option value={file.name} disabled>{file.name}（已移出列表）</option>}
              {folders.length && files.length ? <optgroup label="当前目录配置文件">{fileChoices}</optgroup> : fileChoices}
            </select>
          </Field>
          <button type="button" className="secondary-button" disabled={!editable || busy} onClick={() => void navigate(subdirectory)}><RefreshCw size={14} />刷新列表</button>
        </div>
        {listing && !files.length && <p className="jar-help">此目录暂无支持的配置文件。可读取 512 KiB 以内的 UTF-8 YAML、Properties、JSON、XML、TOML、INI、CONF 和 CFG 文件。</p>}
      </div>
      {error && <p className="jar-error" role="alert">{error}</p>}
      {jar && file && file.name === savedName && runtime && <details className="jar-help">
        <summary>查看运行状态</summary>
        {serviceTime(runtime.checkedAt)} · {serviceStates[runtime.state]} · {runtime.detail}
        {runtime.health && ' · ' + runtime.health.detail}
        <p>如需重启，请关闭配置窗口，在该服务的更多操作中选择「重启」。</p>
      </details>}
      {file && <>
        <div className="jar-config-editor" hidden={mode !== 'edit'}>
          <CodeEditor key={file.name} label={`${jar ? '服务' : 'Nginx'} 配置 ${file.name}`} value={editorText(draft)} language={jar ? languages[file.name.split('.').pop()!.toLowerCase()] || 'text' : 'nginx'} readOnly={busy || !editable} onChange={value => setDraft(current => value === editorText(file.content) ? file.content : withOriginalFormat(value, current))} />
        </div>
        {mode === 'changes' && <ChangePreview before={file.content} after={draft} />}
        {mode === 'backup' && backup && <>
          <p className="jar-help">左侧为已保存的版本，右侧为上一次保存前的备份。</p>
          <ChangePreview before={file.content} after={backup.content} />
        </>}
      </>}
    </div>
  </Modal>;
}
