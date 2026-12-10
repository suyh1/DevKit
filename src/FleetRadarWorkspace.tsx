import { useCallback, useEffect, useState } from 'react';
import { Download, Plus, Radar, RefreshCw, ScanSearch, Trash2, Upload } from 'lucide-react';
import { useConfirmation } from './Confirmation';
import { useDirectoryDetail } from './useDirectoryDetail';
import { MotionButton } from './Motion';
import { Modal, ModalCancel } from './project-components';
import Skeleton from './Skeleton';
import { saveText } from './files';
import { csv } from './analysis/tabular';
import { opsRequest } from './ops-api';
import './ops-workspaces.css';

type AvailableHost = { id: string; name: string; address: string; kind: 'local' | 'ssh' };
type RadarProfile = { id: string; name: string; hostIds: string[]; referenceHostId: string; envKeys: string[]; watchDir: string; updatedAt: string };
type DriftRow = { key: string; label: string; category: string; status: 'match' | 'drift' | 'missing' | 'warn'; values: Record<string, string> };
type RadarScan = {
  id: string; profileId: string; profileName: string; scannedAt: string;
  hosts: { id: string; name: string; address: string; reachable: boolean; error: string }[];
  matrix: { referenceId: string; rows: DriftRow[]; driftCount: number };
};

const statusLabel: Record<DriftRow['status'], { text: string; tone?: string }> = {
  match: { text: '一致', tone: 'ok' },
  drift: { text: '漂移', tone: 'warn' },
  missing: { text: '缺失', tone: 'danger' },
  warn: { text: '告警', tone: 'danger' },
};

export default function FleetRadarWorkspace({ active, canEdit = true, canScan = true }: {
  active: boolean; canEdit?: boolean; canScan?: boolean;
}) {
  const [profiles, setProfiles] = useState<RadarProfile[]>([]);
  const [scans, setScans] = useState<RadarScan[]>([]);
  const [availableHosts, setAvailableHosts] = useState<AvailableHost[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [activeScanId, setActiveScanId] = useState('');
  const [onlyDrift, setOnlyDrift] = useState(false);
  const [editing, setEditing] = useState<{ id?: string; name: string; hostIds: string[]; referenceHostId: string; envKeysText: string; watchDir: string } | null>(null);
  const [importBaselineText, setImportBaselineText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const directory = useDirectoryDetail('巡检方案');
  const confirm = useConfirmation();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await opsRequest<{ profiles: RadarProfile[]; scans: RadarScan[]; availableHosts: AvailableHost[] }>('fleet-radar', 'get');
      setProfiles(data.profiles);
      setScans(data.scans);
      setAvailableHosts(data.availableHosts);
      setSelectedProfileId((prev) => (prev && data.profiles.some((p) => p.id === prev) ? prev : data.profiles[0]?.id || ''));
      setActiveScanId((prev) => (prev && data.scans.some((s) => s.id === prev) ? prev : data.scans[0]?.id || ''));
      setError('');
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { if (active) void load(); }, [active, load]);

  async function saveProfile() {
    if (!editing) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ profiles: RadarProfile[]; scans: RadarScan[]; availableHosts: AvailableHost[] }>('fleet-radar', 'save-profile', {
        id: editing.id,
        name: editing.name,
        hostIds: editing.hostIds.length ? editing.hostIds : ['local'],
        referenceHostId: editing.referenceHostId || editing.hostIds[0] || 'local',
        envKeys: editing.envKeysText,
        watchDir: editing.watchDir,
      });
      setProfiles(res.profiles);
      setAvailableHosts(res.availableHosts);
      setEditing(null);
      setNotice('巡检方案已保存。');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function removeProfile(profile: RadarProfile) {
    if (!await confirm({ title: `移除巡检方案「${profile.name}」？`, detail: '将移除该方案配置，已保存的历史扫描矩阵保留。', confirm: '移除方案', cancel: '取消' })) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ profiles: RadarProfile[] }>('fleet-radar', 'remove-profile', { id: profile.id });
      setProfiles(res.profiles);
      setSelectedProfileId(res.profiles[0]?.id || '');
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function runScan(externalBaseline?: unknown) {
    if (!selectedProfileId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await opsRequest<{ scan: RadarScan; scans: RadarScan[]; availableHosts: AvailableHost[] }>('fleet-radar', 'scan', {
        id: selectedProfileId,
        ...(externalBaseline ? { externalBaseline } : {}),
      });
      setScans(res.scans);
      setAvailableHosts(res.availableHosts);
      setActiveScanId(res.scan.id);
      setShowImport(false);
      setImportBaselineText('');
      setNotice(`采集完成：${res.scan.hosts.length} 台主机，发现 ${res.scan.matrix.driftCount} 项漂移/告警。`);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function exportBaseline() {
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ text: string; filename: string }>('fleet-radar', 'export-baseline', { id: selectedProfileId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setNotice(await saveText(res.text, res.filename));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function exportReport() {
    if (!activeScanId) return;
    setBusy(true); setError('');
    try {
      const res = await opsRequest<{ text: string; filename: string }>('fleet-radar', 'export-report', { id: activeScanId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setNotice(await saveText(res.text, res.filename));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function exportCsv(scan: RadarScan) {
    const safeCell = (value: unknown) => {
      const text = String(value ?? '');
      return /^\s*[=+\-@]/.test(text) && !/^[+-]?\d+(?:\.\d+)?(?:\s?ms)?$/.test(text) ? "'" + text : text;
    };
    const rows = [
      ['检查维度', '分类', '状态', ...scan.hosts.map(host => host.name)],
      ...scan.matrix.rows.map(row => [row.label, row.category, statusLabel[row.status]?.text ?? '需检查', ...scan.hosts.map(host => row.values[host.id] ?? '')]),
    ];
    try { setNotice(await saveText(csv(rows.map(row => row.map(safeCell))), `环境巡检-${new Date(scan.scannedAt).toLocaleDateString('sv-SE')}.csv`)); }
    catch (failure) { setError((failure as Error).message); }
  }

  const currentProfile = profiles.find((p) => p.id === selectedProfileId);
  const [listQuery, setListQuery] = useState('');
  const filtered = profiles.filter(p => (p.name).toLowerCase().includes(listQuery.trim().toLowerCase()));
  const currentScan = scans.find((s) => s.id === activeScanId) || scans[0];
  const visibleRows = currentScan ? currentScan.matrix.rows.filter((r) => !onlyDrift || r.status !== 'match') : [];

  return (
    <section className="ops-workspace">
      <header className="ops-header workspace-banner">
        <div className="ops-title-group">
          <span className="tool-icon"><Radar size={20} /></span>
          <div>
            <h1>多机环境基线比对</h1>
            <p>并发采集本机、SSH 主机或离线导入的环境基线指纹，横向矩阵标红 OS/glibc/运行时/时钟偏移/文件哈希漂移。</p>
          </div>
        </div>
        <div className="ops-header-actions">
          <button className="secondary-button" onClick={() => void load()} disabled={busy}><RefreshCw size={14} />刷新</button>
          <button className="secondary-button" onClick={() => void exportBaseline()} disabled={busy}><Download size={14} />导出本机基线</button>
          {canScan && <button className="secondary-button" onClick={() => setShowImport(true)} disabled={busy}><Upload size={14} />导入离线基线对比</button>}
          {canEdit && (
            <MotionButton className="run-button" onClick={() => setEditing({
              name: '', hostIds: ['local'], referenceHostId: 'local', envKeysText: 'NODE_ENV, JAVA_HOME', watchDir: '',
            })}><Plus size={14} />新建方案</MotionButton>
          )}
        </div>
      </header>

      {error && <div className="ops-banner-note" data-tone="error" role="alert">{error}</div>}
      {notice && <div className="ops-banner-note" role="status">{notice}</div>}

      <div className="ops-split" {...directory.split}>
        <aside className="ops-card">
          <label className="ops-field">筛选巡检方案<input value={listQuery} onChange={event => setListQuery(event.target.value)} /></label>
          {loading ? <Skeleton kind="list" label="读取巡检方案" /> : filtered.length ? (
            <div className="ops-list">
              {filtered.map((p) => (
                <button key={p.id} className="ops-list-item" aria-current={p.id === selectedProfileId} onClick={(e) => { directory.open(e.currentTarget); setSelectedProfileId(p.id); }}>
                  <div className="ops-list-item-head">
                    <strong>{p.name}</strong>
                    <span className="ops-badge">{p.hostIds.length} 台主机</span>
                  </div>
                  <small>关注环境变量：{p.envKeys.join(', ') || '无'}{p.watchDir ? ` · 目录 ${p.watchDir}` : ''}</small>
                </button>
              ))}
            </div>
          ) : <div className="ops-empty">暂无巡检方案。</div>}
        </aside>

        <div className="ops-card">
          {directory.back}
          {currentProfile && (
            <div className="ops-toolbar">
              <div>
                <strong>{currentProfile.name}</strong>{' '}
                <span className="ops-badge">{currentProfile.hostIds.length} 目标主机</span>
              </div>
              <div className="ops-row-actions">
                {canScan && <MotionButton className="run-button" busy={busy} onClick={() => void runScan()}><ScanSearch size={14} />一键采集对比</MotionButton>}
                {canEdit && (
                  <button className="secondary-button" onClick={() => setEditing({
                    id: currentProfile.id, name: currentProfile.name, hostIds: [...currentProfile.hostIds],
                    referenceHostId: currentProfile.referenceHostId, envKeysText: currentProfile.envKeys.join(', '), watchDir: currentProfile.watchDir,
                  })}>编辑方案</button>
                )}
                {canEdit && profiles.length > 1 && <button className="text-button" onClick={() => void removeProfile(currentProfile)}><Trash2 size={14} />移除</button>}
              </div>
            </div>
          )}

          {!currentScan ? <div className="ops-empty">点击「一键采集对比」或「导入离线基线对比」生成多机横向漂移矩阵。</div> : (
            <>
              <div className="ops-toolbar">
                <div className="ops-row-actions">
                  <select aria-label="选择历史扫描" value={currentScan.id} onChange={(e) => setActiveScanId(e.target.value)}>
                    {scans.map((s) => (
                      <option key={s.id} value={s.id}>{new Date(s.scannedAt).toLocaleString('zh-CN', { hour12: false })} · {s.profileName} ({s.matrix.driftCount} 项漂移)</option>
                    ))}
                  </select>
                  <label className="ops-check-row"><input type="checkbox" className="form-check" checked={onlyDrift} onChange={(e) => setOnlyDrift(e.target.checked)} /><span>仅显示漂移/告警项 ({currentScan.matrix.driftCount})</span></label>
                </div>
                <div className="ops-row-actions">
                  <button className="secondary-button" disabled={busy} onClick={() => void exportReport()}><Download size={13} />导出验收报告 MD</button>
                  <button className="secondary-button" disabled={busy} onClick={() => void exportCsv(currentScan)}><Download size={13} />导出完整矩阵 CSV</button>
                </div>
              </div>

              <div className="ops-table-wrap">
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>检查维度</th>
                      <th>状态</th>
                      {currentScan.hosts.map((h) => (
                        <th key={h.id}>
                          {h.name}{h.id === currentScan.matrix.referenceId ? ' (基准)' : ''}
                          <div><small style={{ color: 'var(--muted)' }}>{h.address}</small></div>
                          {!h.reachable && <details><summary>不可达</summary><small>{h.error || '目标主机未返回状态'}</small></details>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      const st = statusLabel[row.status];
                      return (
                        <tr key={row.key}>
                          <td><strong>{row.label}</strong><div><small style={{ color: 'var(--muted)' }}>{row.category}</small></div></td>
                          <td><span className="ops-badge" data-tone={st.tone}>{st.text}</span></td>
                          {currentScan.hosts.map((h) => (
                            <td key={h.id}><code>{row.values[h.id] ?? '-'}</code></td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {editing && (
        <Modal title={editing.id ? '编辑环境漂移巡检方案' : '新建巡检方案'} closeLabel="关闭" close={() => setEditing(null)} draft={editing} busy={busy} feedback={error} wide
          footer={<footer><ModalCancel>取消</ModalCancel><MotionButton className="run-button" busy={busy} onClick={() => void saveProfile()}>保存方案</MotionButton></footer>}>
          <div className="ops-form-grid">
            <label className="ops-field full">方案名称<input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="例如：测试机 vs 麒麟 ARM64 交付验收" /></label>
            <div className="ops-field full">
              <span>选择参与对比的主机（支持本机 + 已保存的 SSH 主机）</span>
              <div className="ops-list" style={{ maxHeight: 160 }}>
                {availableHosts.map((h) => (
                  <label key={h.id} className="ops-check-row">
                    <input type="checkbox" className="form-check" checked={editing.hostIds.includes(h.id)} onChange={(e) => {
                      const next = e.target.checked ? [...editing.hostIds, h.id] : editing.hostIds.filter((id) => id !== h.id);
                      setEditing({ ...editing, hostIds: next.length ? next : ['local'] });
                    }} />
                    <span>{h.name} <code>{h.address}</code></span>
                  </label>
                ))}
              </div>
            </div>
            <label className="ops-field full">基准主机<select value={editing.hostIds.includes(editing.referenceHostId) ? editing.referenceHostId : editing.hostIds[0]} onChange={event => setEditing({ ...editing, referenceHostId: event.target.value })}>
              {availableHosts.filter(host => editing.hostIds.includes(host.id)).map(host => <option key={host.id} value={host.id}>{host.name}</option>)}
            </select></label>
            <label className="ops-field full">关注环境变量键（逗号分隔，只计算哈希指纹，绝不保存明文）
              <input value={editing.envKeysText} onChange={(e) => setEditing({ ...editing, envKeysText: e.target.value })} placeholder="NODE_ENV, JAVA_HOME, SPRING_PROFILES_ACTIVE" />
            </label>
            <label className="ops-field full">关注目录（可选，计算目录内文件 SHA-256 指纹）
              <input value={editing.watchDir} onChange={(e) => setEditing({ ...editing, watchDir: e.target.value })} placeholder="例如：/srv/app/config 或 D:\app\conf" />
            </label>
          </div>
        </Modal>
      )}

      {showImport && (
        <Modal title="导入离线主机基线 JSON 横向对比" closeLabel="关闭" close={() => setShowImport(false)} draft={importBaselineText} busy={busy} feedback={error} wide
          footer={<footer><ModalCancel>取消</ModalCancel><MotionButton className="run-button" busy={busy} disabled={!importBaselineText.trim()} onClick={() => {
            try { void runScan(JSON.parse(importBaselineText)); }
            catch { setError('导入内容不是有效的基线 JSON 文件。'); }
          }}>开始离线对比</MotionButton></footer>}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>在目标离线机器上点击「导出本机基线」获得 JSON 后，粘贴到下方即可与本机直接生成漂移矩阵。</p>
          <label className="ops-field">选择基线 JSON 文件<input type="file" accept=".json,application/json" onChange={async event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (file.size > 2 * 1024 * 1024) { setError('基线文件不得超过 2 MiB。'); return; }
            try { setImportBaselineText(await file.text()); setError(''); }
            catch { setError('无法读取选择的基线文件。'); }
          }} /></label>
          <textarea rows={10} placeholder='也可粘贴基线 JSON 内容…' value={importBaselineText} onChange={(e) => setImportBaselineText(e.target.value)} />
        </Modal>
      )}
    </section>
  );
}
