import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Copy, Download, FolderOpen, RefreshCw, X } from 'lucide-react';
import { copyText } from './motion-primitives';
import { OverflowName } from './FileMeta';
import ResultPager from './ResultPager';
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
      const { status = 'available', installedVersion, installedSha256, preference, recordedSha256, recordedVersion,
        skipVersion, recordOnly, listing, installedConsent } = installed.get(plugin.id) || {};
      const different = installedSha256 && installedSha256 !== plugin.sha256;
      if (different && installedVersion && installedVersion.localeCompare(plugin.version, 'en', { numeric: true }) >= 0) {
        problems.push({ filename, problem: '本机已有相同或更高版本，请重新扫描。' });
        continue;
      }
      plugins.push({ ...plugin, filename, status, installedVersion, installedSha256, preference, recordedSha256, recordedVersion,
        // A verified mounted library can be newer than the host's online cache.
        listing: plugin.listing ?? listing,
        skipVersion, recordOnly, installedConsent, updateAvailable: !!different, linkedUpdates: different ? plugin.linkedUpdates : undefined });
    }
    return { plugins, problems };
  }, [packages, registered]);
}

function LibraryPath({ folder }: { folder: string }) {
  const [feedback, setFeedback] = useState('');
  async function show(copy: boolean) {
    try {
      if (copy) await copyText(folder);
      else await window.devkitPlugins!.request('offline-reveal');
      setFeedback(copy ? '已复制路径' : '');
    } catch (error) {
      setFeedback(copy ? '请选中路径手动复制' : (error as Error).message);
    }
  }
  return <details>
    <summary title={folder}><OverflowName name={folder} /></summary>
    <code tabIndex={0}>{folder}</code>
    <div className="official-plugin-actions">
      <button type="button" className="text-button" onClick={() => void show(true)}><Copy size={14}/>复制路径</button>
      <button type="button" className="text-button" onClick={() => void show(false)}><FolderOpen size={14}/>在文件管理器中显示</button>
      {feedback && <small role="status">{feedback}</small>}
    </div>
  </details>;
}

export function OfflineFolder({ folder, locked, onChange, children }: {
  folder: string; locked: boolean; onChange: (action: FolderAction) => void; children?: ReactNode;
}) {
  return <section className="offline-source" aria-label="离线插件文件夹">
    <FolderOpen size={18} aria-hidden="true" />
    {folder ? <LibraryPath key={'path:' + folder} folder={folder} /> : <strong>离线插件文件夹</strong>}
    <div className="official-plugin-actions">
      {folder && <button className="text-button" data-offline="clear" disabled={locked} onClick={() => onChange('clear')}>忘记文件夹</button>}
      <button className={folder ? 'secondary-button' : 'run-button'} data-offline="choose" title="选择已有离线插件库所在的文件夹" disabled={locked} onClick={() => onChange('choose')}>{folder ? '更换文件夹' : '选择文件夹'}</button>
    </div>
    {children}
  </section>;
}

function DownloadIssues({ label, issues }: { label: string; issues: PluginDownloadResult['errors'] }) {
  const [page, setPage] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo(() => {
    const groups = new Map<string, typeof issues>();
    issues.forEach((item,index) => {
      const key = item.group ?? String(index);
      const members = groups.get(key) ?? [];
      members.push(item);
      groups.set(key,members);
    });
    return [...groups.values()].flatMap((members,index) => members.map(issue => ({issue,number:index+1})));
  }, [issues]);
  if (!issues.length) return null;
  const size = 20, pages = Math.ceil(rows.length / size), current = Math.min(page, pages - 1);
  return <details>
    <summary>{label}（{issues.length}）</summary>
    <ResultPager page={current} pages={pages} label={label + '分页'} jumpLabel={'跳转到' + label + '页'}
      onPage={next => { setPage(next); if (list.current) list.current.scrollTop = 0; }} />
    <ul tabIndex={0} aria-label={label} ref={list}>
      {rows.slice(current * size, (current + 1) * size).map(({issue,number}, index) => <li key={index}>
        {issue.group != null && <small>第 {number} 组 · </small>}<strong>{issue.name}</strong> · {issue.message}
      </li>)}
    </ul>
  </details>;
}

export function availablePackages(result: PluginDownloadResult) {
  return result.total - result.errors.length + (result.retained ?? 0);
}

export function PluginDownloadSummary({ result }: { result: PluginDownloadResult }) {
  const { total, downloaded, skipped, removed, errors, cleanupErrors, folder, groups, deferred } = result;
  return <div className="plugin-download-result">
    <p role="status"><strong>{groups.updated ? `已更新 ${groups.updated} 组` : groups.failed ? '未更新' : '离线库已是最新'}
      {groups.retained > 0 && `，${groups.retained} 组保留旧版`}
      {groups.failed > groups.retained && `，${groups.failed - groups.retained} 组暂不可用`}。</strong>当前可用 {availablePackages(result)} 个包。</p>
    <p>共 {total} 个插件包，已下载 {downloaded} 个，已校验并复用 {skipped} 个{errors.length ? `，更新失败 ${errors.length} 个` : ''}。
      已删除旧包 {removed} 个{cleanupErrors.length ? `，清理失败 ${cleanupErrors.length} 项` : ''}。</p>
    {!!deferred && <p>本次更新因共享暂缓清理 {deferred} 个旧包。</p>}
    <DownloadIssues label="查看失败原因" issues={errors} />
    <DownloadIssues label="查看旧包清理失败原因" issues={cleanupErrors} />
    <p>保存位置 <code tabIndex={0} title={folder}>{folder}</code></p>
  </div>;
}

export function PluginDownloads({ offline, locked, sharing, onUse, onDownloaded, summary }: {
  summary?: import('./official-plugins').CatalogSummary;
  onDownloaded?: () => void;
  offline: boolean; locked: boolean; sharing: boolean; onUse: () => Promise<void>;
}) {
  const [downloading, setDownloading] = useState<'download-all' | 'download-retry'>();
  const [using, setUsing] = useState(false);
  const [progress, setProgress] = useState<PluginDownloadProgress>();
  const [result, setResult] = useState<PluginDownloadResult>();
  const [error, setError] = useState('');
  const disabled = locked || !!downloading || using;
  const downloadButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    // Wait for the trigger to replace the progress indicator. Respect focus
    // handed to another control while the download was running.
    if (downloading || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (document.activeElement === document.body) downloadButton.current?.focus();
  }, [downloading, result, error]);

  async function download(action: 'download-all' | 'download-retry') {
    const bridge = window.devkitPlugins;
    if (!bridge || disabled) return;
    setDownloading(action);
    setProgress(undefined);
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = bridge.onDownloadProgress?.(setProgress);
      const next = await bridge.request(action);
      if (!next) return;
      setResult(next);
      setError('');
      onDownloaded?.();
      void refreshOfficialPlugins();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      unsubscribe?.();
      restoreFocus.current = true;
      setDownloading(undefined);
    }
  }
  async function reveal() {
    try {
      await window.devkitPlugins!.request('download-reveal');
      setError('');
    } catch (failure) { setError((failure as Error).message); }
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
  const retry = !!result?.errors.length || !!result?.cleanupErrors.length;
  const cleanupOnly = !!result?.cleanupErrors.length && !result.errors.length;
  return <section className="plugin-download-box" aria-label="下载离线插件库">
    {downloading ? <div className="plugin-download-progress" role="status">
      <span>{progress?.total ? `已处理 ${progress.completed} / ${progress.total} 个插件包` : downloading === 'download-retry'
        ? '正在校验原目录，复用已通过校验的文件…' : '选择保存位置后将获取最新签名清单…'}</span>
      {progress?.name && <OverflowName name={progress.name} />}
      <progress aria-label="下载全部插件" max={progress?.total || 1} value={progress?.total ? progress.completed : undefined} />
      <small>更新期间原有插件库仍可使用。{sharing && '其他设备继续读取当前共享版本。'}</small>
    </div> : <>
      <div className="plugin-download-summary">
        {error && <p role="alert">{error}</p>}
        {result ? <PluginDownloadSummary result={result} /> : <p id="plugin-download-scope">将全平台{summary ? ` ${summary.count} 个包（约 ${(summary.bytes / 1048576).toFixed(1)} MiB）` : '插件包'}和签名凭证保存到所选位置下的 <code>DevKit-Plugins</code>。更新时选同一父文件夹，自动复用已校验的包。整组校验通过后才删除旧包，失败时保留原版。不影响本机安装。</p>}
        {retry && <p id="plugin-download-retry">重试会校验原目录，只下载缺失或损坏的包。</p>}
        {result && sharing && <p>要切换离线库，请先停止共享。</p>}
      </div>
      <div className="official-plugin-actions">
        {retry && <button ref={downloadButton} className="secondary-button" data-plugin-download="retry" aria-describedby="plugin-download-retry" disabled={disabled} onClick={() => void download('download-retry')}><RefreshCw size={15}/>{cleanupOnly ? '重试清理' : '仅重试失败组'}</button>}
        {(!retry || error) && !offline && <button ref={retry ? undefined : downloadButton} className="secondary-button" data-plugin-download="all" disabled={disabled}
          aria-describedby={!result ? 'plugin-download-scope' : undefined} onClick={() => void download('download-all')}><Download size={15}/>{error ? '重选保存位置' : '下载全部插件'}</button>}
        {result && <button className="text-button" data-plugin-download="reveal" disabled={disabled} onClick={() => void reveal()}><FolderOpen size={15}/>打开所在文件夹</button>}
        {result && availablePackages(result) > 0 && <button className="run-button" data-plugin-download="use" disabled={disabled || sharing}
          title={sharing ? '请先停止共享再切换离线库' : undefined}
          onClick={() => void useFolder()}><FolderOpen size={15}/>{using ? '正在切换…' : '使用此离线库'}</button>}
        {(result || error) && <button className="icon-button" aria-label="关闭下载结果" title="关闭下载结果" disabled={disabled}
          onClick={() => { restoreFocus.current = true; setResult(undefined); setError(''); }}><X size={16}/></button>}
      </div>
    </>}
  </section>;
}

export function LibraryProblems({ problems }: { problems: ReturnType<typeof useLibraryPackages>['problems'] }) {
  if (!problems.length) return null;
  const files = new Map<string, Set<string>>();
  for (const { filename, problem } of problems) {
    const reasons = files.get(filename) || new Set<string>();
    reasons.add(problem);
    files.set(filename, reasons);
  }
  return <details className="offline-problems">
    <summary>有 {files.size} 个文件不可用，查看原因</summary>
    <ul tabIndex={0}>{[...files].map(([filename, reasons]) => <li key={filename}><strong>{filename}</strong> · {[...reasons].join("、")}</li>)}</ul>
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
      <p>可选择已有的离线库，或导入一个 .devkit-plugin 文件。核对版本后再安装。</p>
    </div>}
    {!error && <details className={plugins.length ? 'offline-rules' : 'offline-help'}>
      <summary>离线库目录与校验规则</summary>
      <p>选择 <code>DevKit-Plugins</code> 或其他存放 <code>.devkit-plugin</code> 的文件夹。插件包可以混放在任意层级的子文件夹中，分类以官方签名清单为准。</p>
      <p>请一同复制签名凭证 <code>plugin-catalog-v3.json</code>，放在所选文件夹或其子文件夹中。DevKit 会记住这个位置，添加插件包后可重新扫描。</p>
      <ol><li>将新版签名清单和对应的插件包存入原目录。</li><li>重新扫描并核对版本。</li><li>选择需要更新的插件并安装。</li></ol>
      <button className="text-button" onClick={openCatalog}>前往在线安装，下载全部插件</button>
    </details>}
  </>;
}
