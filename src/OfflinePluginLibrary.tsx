import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Download, FolderOpen, RefreshCw, X } from 'lucide-react';
import { OverflowName } from './FileMeta';
import { refreshOfficialPlugins, type OfflinePackage, type OfflineScan, type OfficialPlugin, type PluginDownloadProgress, type PluginDownloadResult } from './official-plugins';

type FolderAction = 'scan' | 'choose' | 'clear';
const empty: OfflineScan = { folder: '', packages: [] };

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

  return { ...useLibraryPackages(scan.packages, registered), folder: scan.folder, warning: scan.warning, loading, error, load };
}

// Both sources supply verified package metadata. Always derive installation
// state from this machine, including changes made by the CLI or another window.
export function useLibraryPackages(packages: OfflinePackage[], registered: OfficialPlugin[]) {
  return useMemo(() => {
    const installed = new Map(registered.map(p => [p.id, p]));
    const plugins: OfficialPlugin[] = [];
    const problems: { filename: string; problem: string }[] = [];
    for (const { plugin, filename, problem } of packages) {
      if (!plugin || problem) {
        problems.push({ filename, problem: problem || '无法识别此插件包。' });
        continue;
      }
      const { status = 'available', installedVersion, installedSha256, preference, recordedSha256, recordedVersion } = installed.get(plugin.id) || {};
      const different = installedSha256 && installedSha256 !== plugin.sha256;
      if (different && installedVersion && installedVersion.localeCompare(plugin.version, 'en', { numeric: true }) >= 0) {
        problems.push({ filename, problem: '本机已有相同或更高版本，请重新扫描。' });
        continue;
      }
      plugins.push({ ...plugin, filename, status, installedVersion, installedSha256, preference, recordedSha256, recordedVersion, updateAvailable: !!different });
    }
    return { plugins, problems };
  }, [packages, registered]);
}

export function OfflineFolder({ folder, locked, onChange, children }: {
  folder: string; locked: boolean; onChange: (action: FolderAction) => void; children?: ReactNode;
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
    {children}
  </section>;
}

function DownloadIssues({ label, issues }: { label: string; issues: PluginDownloadResult['errors'] }) {
  if (!issues.length) return null;
  return <details>
    <summary>{label}（{issues.length}）</summary>
    <ul tabIndex={0} aria-label={label}>
      {issues.map(({ name, message }, index) => <li key={index}><strong>{name}</strong> · {message}</li>)}
    </ul>
  </details>;
}

export function PluginDownloadSummary({ result }: { result: PluginDownloadResult }) {
  const { total, downloaded, skipped, removed, errors, cleanupErrors, folder } = result;
  return <div className="plugin-download-result">
    <p role="status">共 {total} 个插件包，已下载 {downloaded} 个，已校验并复用 {skipped} 个{errors.length ? `，下载失败 ${errors.length} 个` : ''}。
      已删除旧包 {removed} 个{cleanupErrors.length ? `，清理失败 ${cleanupErrors.length} 项` : ''}。</p>
    <p>保存位置 <code title={folder}>{folder}</code></p>
    <DownloadIssues label="查看下载失败原因" issues={errors} />
    <DownloadIssues label="查看旧包清理失败原因" issues={cleanupErrors} />
  </div>;
}

export function PluginDownloads({ offline, locked, sharing, onUse }: {
  offline: boolean; locked: boolean; sharing: boolean; onUse: () => Promise<void>;
}) {
  const [downloading, setDownloading] = useState(false);
  const [using, setUsing] = useState(false);
  const [progress, setProgress] = useState<PluginDownloadProgress>();
  const [result, setResult] = useState<PluginDownloadResult>();
  const [error, setError] = useState('');
  const disabled = locked || downloading || using;

  async function download() {
    const bridge = window.devkitPlugins;
    if (!bridge || disabled) return;
    setDownloading(true);
    setProgress(undefined);
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = bridge.onDownloadProgress?.(setProgress);
      const next = await bridge.request('download-all');
      if (!next) return;
      setResult(next);
      setError('');
      void refreshOfficialPlugins();
    } catch (failure) {
      setResult(undefined);
      setError((failure as Error).message);
    } finally {
      unsubscribe?.();
      setDownloading(false);
    }
  }
  async function useFolder() {
    if (disabled) return;
    setUsing(true);
    try {
      await onUse();
      setResult(undefined);
      setError('');
    } catch (failure) { setError((failure as Error).message); }
    finally { setUsing(false); }
  }
  if (offline && !downloading && !result && !error) return null;
  const retry = !!result?.errors.length || !!result?.cleanupErrors.length || (!result && !!error);
  const cleanupOnly = !!result?.cleanupErrors.length && !result.errors.length;
  return <section className="plugin-download-box" aria-label="下载离线插件库">
    {downloading ? <div className="plugin-download-progress" role="status">
      <span>{progress?.total ? `已处理 ${progress.completed} / ${progress.total} 个插件包` : '选择保存位置后将获取最新签名清单…'}</span>
      {progress?.name && <OverflowName name={progress.name} />}
      <progress aria-label="下载全部插件" max={progress?.total || 1} value={progress?.total ? progress.completed : undefined} />
    </div> : <>
      <div className="plugin-download-summary">
        {result ? <PluginDownloadSummary result={result} /> : <p id="plugin-download-scope">全平台插件包和签名清单按分类存入 <code>DevKit-Plugins</code>。更新时选回原父文件夹，只下载缺失或校验不符的包。新版校验通过后自动删除同一插件的旧包，失败时保留旧包，不影响本机安装。</p>}
        {error && <p role="alert">{error}</p>}
        {retry && <p id="plugin-download-retry">重试时选择 <code>DevKit-Plugins</code> 的原父文件夹，已通过校验的最新包会自动复用。</p>}
      </div>
      <div className="official-plugin-actions">
        {retry && <button className="secondary-button" data-plugin-download="retry" aria-describedby="plugin-download-retry" disabled={disabled} onClick={() => void download()}><RefreshCw size={15}/>{cleanupOnly ? '重试清理' : '重试下载'}</button>}
        {!retry && !offline && <button className="secondary-button" data-plugin-download="all" disabled={disabled}
          aria-describedby={!result ? 'plugin-download-scope' : undefined} onClick={() => void download()}><Download size={15}/>下载全部插件</button>}
        {result && result.downloaded + result.skipped > 0 && <button className="run-button" data-plugin-download="use" disabled={disabled || sharing}
          title={sharing ? '请先停止共享再切换离线库' : undefined}
          onClick={() => void useFolder()}><FolderOpen size={15}/>{using ? '正在切换…' : '使用此离线库'}</button>}
        {(result || error) && <button className="icon-button" aria-label="关闭下载结果" title="关闭下载结果" disabled={disabled}
          onClick={() => { setResult(undefined); setError(''); }}><X size={16}/></button>}
      </div>
    </>}
  </section>;
}

export function LibraryProblems({ problems }: { problems: ReturnType<typeof useLibraryPackages>['problems'] }) {
  if (!problems.length) return null;
  return <details className="offline-problems">
    <summary>有 {problems.length} 个文件不可用，查看原因</summary>
    <ul tabIndex={0}>{problems.map(({ filename, problem }, i) => <li key={i}><strong>{filename}</strong> · {problem}</li>)}</ul>
  </details>;
}

export function OfflineNotices({ library, retry, missing, openCatalog }: {
  library: ReturnType<typeof useOfflineLibrary>; retry: () => void; missing?: string; openCatalog: () => void;
}) {
  const { folder, error, problems, warning, plugins } = library;
  return <>
    {error && <p role="alert">{error} <button className="text-button" onClick={retry}>重试</button></p>}
    {warning && <p role="alert">{warning}</p>}
    {missing && folder && !error && <p role="status">文件夹中没有可用的「{missing}」。请添加对应包后重新扫描，或切换到在线安装。</p>}
    <LibraryProblems problems={problems} />
    {!plugins.length && !error && <div className="offline-help">
      <h2>{folder ? '当前文件夹没有可用的插件包' : '从本地文件夹安装官方插件'}</h2>
      <p>选择 <code>DevKit-Plugins</code> 或其他存放 <code>.devkit-plugin</code> 的文件夹。插件包可以混放在任意层级的子文件夹中，分类以官方签名清单为准。</p>
      <p>配套的 <code>official-plugins.json</code> 可以放在所选文件夹或其子文件夹中。DevKit 会记住这个位置并保留原文件，添加插件包后可重新扫描。</p>
      <button className="text-button" onClick={openCatalog}>前往在线安装，下载全部插件</button>
    </div>}
  </>;
}
