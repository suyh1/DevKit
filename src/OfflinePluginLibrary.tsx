import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { OverflowName } from './FileMeta';
import { refreshOfficialPlugins, type OfflineScan, type OfficialPlugin } from './official-plugins';

type FolderAction = 'scan' | 'choose' | 'clear';
const empty: OfflineScan = { folder: '', packages: [] };

// Only the package metadata comes from the folder. Installation state stays live
// when the CLI or another window enables, updates or removes a plugin.
export function useOfflineLibrary(active: boolean, registered: OfficialPlugin[]) {
  const [scan, setScan] = useState<OfflineScan>(empty);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);

  async function load(action: FolderAction) {
    const bridge = window.devkitPlugins!;
    const token = ++generation.current;
    let folder = scan.folder;
    setLoading(true);
    try {
      const path = action === 'choose' ? await bridge.request('offline-choose')
        : await bridge.request(action === 'clear' ? 'offline-clear' : 'offline-folder');
      if (path === null || token !== generation.current) return false;
      folder = path;
      const next = folder ? await bridge.request('offline-scan') : empty;
      if (token !== generation.current) return false;
      setScan(next);
      setError('');
      void refreshOfficialPlugins();
      return true;
    } catch (failure) {
      if (token !== generation.current) return false;
      setScan({ folder, packages: [] });
      setError((failure as Error).message);
      return false;
    } finally {
      if (token === generation.current) setLoading(false);
    }
  }

  useEffect(() => {
    if (active) void load('scan');
    return () => { generation.current++; };
  }, [active]);

  const { plugins, problems } = useMemo(() => {
    const installed = new Map(registered.map(p => [p.id, p]));
    const plugins: OfficialPlugin[] = [];
    const problems: { filename: string; problem: string }[] = [];
    for (const { plugin, filename, problem } of scan.packages) {
      if (!plugin || problem) {
        problems.push({ filename, problem: problem || '无法识别此插件包。' });
        continue;
      }
      const { status = 'available', installedVersion, installedSha256 } = installed.get(plugin.id) || {};
      const different = installedSha256 && installedSha256 !== plugin.sha256;
      if (different && installedVersion && installedVersion.localeCompare(plugin.version, 'en', { numeric: true }) >= 0) {
        problems.push({ filename, problem: '本机已有相同或更高版本，请重新扫描。' });
        continue;
      }
      plugins.push({ ...plugin, filename, status, installedVersion, installedSha256, updateAvailable: !!different });
    }
    return { plugins, problems };
  }, [scan, registered]);

  return { plugins, problems, folder: scan.folder, warning: scan.warning, loading, error, load };
}

export function OfflineFolder({ folder, locked, onChange }: {
  folder: string; locked: boolean; onChange: (action: FolderAction) => void;
}) {
  return <section className="offline-source" aria-label="离线插件文件夹">
    <FolderOpen size={18} aria-hidden="true" />
    {folder ? <details key={folder}>
      <summary title={folder}><OverflowName name={folder} /></summary>
      <code>{folder}</code>
    </details> : <strong>离线插件文件夹</strong>}
    <div className="official-plugin-actions">
      {folder && <button className="text-button" data-offline="clear" disabled={locked} onClick={() => onChange('clear')}>忘记文件夹</button>}
      <button className={folder ? 'secondary-button' : 'run-button'} data-offline="choose" disabled={locked} onClick={() => onChange('choose')}>{folder ? '更换文件夹' : '选择文件夹'}</button>
    </div>
  </section>;
}

export function OfflineNotices({ library, retry, missing }: {
  library: ReturnType<typeof useOfflineLibrary>; retry: () => void; missing?: string;
}) {
  const { folder, error, problems, warning, plugins } = library;
  return <>
    {error && <p role="alert">{error} <button className="text-button" onClick={retry}>重试</button></p>}
    {warning && <p role="alert">{warning}</p>}
    {missing && folder && !error && <p role="status">文件夹中没有可用的「{missing}」。请添加对应包后重新扫描，或切换到在线安装。</p>}
    {!!problems.length && <details className="offline-problems">
      <summary>有 {problems.length} 个文件不可用，查看原因</summary>
      <ul>{problems.map(({ filename, problem }) => <li key={filename}><strong>{filename}</strong> · {problem}</li>)}</ul>
    </details>}
    {!plugins.length && !error && <div className="offline-help">
      <h2>{folder ? '当前文件夹没有可用的插件包' : '从本地文件夹安装官方插件'}</h2>
      <p>把下载的 <code>.devkit-plugin</code> 文件直接放进同一文件夹。安装新版插件时，请一并放入配套的 <code>official-plugins.json</code> 签名清单。</p>
      <p>DevKit 会记住这个位置，只检查当前层。选好插件后再安装，原文件会保留。添加文件后可重新扫描。</p>
    </div>}
  </>;
}
