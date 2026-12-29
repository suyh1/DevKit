import { useEffect, useRef, useState } from 'react';
import { fileBase64 } from './file-base64';
import { jarRequest, serviceLocation, type JarHealth, type JarInstance, type JarStatus } from './jar-api';
import { useBeforeUnload } from './Confirmation';
import { Field, Modal } from './project-components';
import { MotionButton } from './Motion';
import SegmentedControl from './SegmentedControl';

function backupTime(filename: string) {
  const stamp = filename.match(/\.(\d{14}|\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)\.[a-f0-9]{8}\.bak$/)?.[1];
  if (!stamp) return '';
  return stamp.endsWith('Z')
    ? stamp.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d\d\d)Z$/, ' $1:$2:$3.$4 UTC')
    : stamp.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3 $4:$5:$6');
}

type Prepared = { running: boolean; size: number; missing: boolean };
type Result = {
  installed: boolean; backup: string; started: boolean; startError?: string; failure?: string;
  state: JarStatus['state']; canStart: boolean; unchanged: boolean;
};
type Props = {
  item: JarInstance; host: string; status?: JarStatus; canRestore: boolean; supported: boolean;
  close: () => void; logs?: () => void;
};

export default function JarReplaceDialog({ item, host, status, supported, canRestore, close, logs }: Props) {
  const [prepared, setPrepared] = useState<Prepared>(), [file, setFile] = useState<File>();
  const [mode, setMode] = useState<'upload' | 'restore'>('upload');
  const [backups, setBackups] = useState<string[]>(), [selected, setSelected] = useState('');
  const [start, setStart] = useState(status?.state === 'running');
  const [progress, setProgress] = useState(''), [error, setError] = useState('');
  const [result, setResult] = useState<Result>(), [health, setHealth] = useState<JarHealth>();
  const [uncertain, setUncertain] = useState(false);
  const token = useRef(''), receipt = useRef(''), mounted = useRef(false), pending = useRef(false);
  const id = item.id, target = serviceLocation(item);
  const directory = target.slice(0, Math.max(target.lastIndexOf('/'), target.lastIndexOf('\\')) + 1);
  const isJar = !item.kind || item.kind === 'jar';
  const restoring = mode === 'restore';
  const checking = !!progress;
  const committing = checking && !!receipt.current;
  useBeforeUnload(checking || uncertain);
  useEffect(() => {
    if (!restoring) return;
    let current = true;
    setBackups(undefined);
    jarRequest<string[]>('replace-backups', { id }).then(names => {
      if (current) setBackups(names);
    }, failure => { if (current) { setBackups([]); setError(failure.message); } });
    return () => { current = false; };
  }, [id, restoring, result]);

  async function cancelUpload() {
    const current = token.current;
    token.current = '';
    if (current) await jarRequest('replace-cancel', { id, token: current }).catch(() => {});
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; void cancelUpload(); };
  }, [id]);

  async function run(job: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setError('');
    try { await job(); }
    catch (failure) {
      await cancelUpload();
      setPrepared(undefined);
      setError((failure as Error).message);
    } finally { pending.current = false; setProgress(''); }
  }
  async function prepare() {
    if (!supported || (restoring && !selected)) return;
    if (!restoring && (!file?.size || (isJar && !/\.jar$/i.test(file.name))))
      throw new Error(isJar ? '请选择非空的 .jar 文件。' : '请选择非空的服务文件。');
    setProgress(restoring ? '正在核对备份文件…' : '正在检查文件与目标主机…');
    if (!restoring) await file!.slice(0, 1).arrayBuffer();
    if (!mounted.current) return;
    const response = await jarRequest<{ token: string }>('replace-stage', {
      id, expectedPath: target, ...(restoring ? { name: selected } : { filename: file!.name, size: file!.size }),
    });
    token.current = response.token;
    if (!mounted.current) return cancelUpload();
    const session = { id, token: response.token };
    if (!restoring && file) {
      const chunkSize = 2 * 1024 * 1024;
      for (let offset = 0; offset < file.size; offset += chunkSize) {
        setProgress('正在上传至目标主机 · ' + Math.floor(offset / file.size * 100) + '% · 服务状态保持不变');
        const data = await fileBase64(file.slice(offset, offset + chunkSize));
        if (!mounted.current) return;
        await jarRequest('replace-chunk', { ...session, offset, data });
        if (!mounted.current) return;
      }
    }
    setProgress('正在核对文件格式、原文件和进程身份…');
    const checked = await jarRequest<Prepared>('replace-verify', session);
    if (!mounted.current) return;
    setPrepared(checked);
    setStart(checked.running);
  }
  async function checkHealth() {
    setProgress('服务已启动，正在检查业务健康…');
    setHealth(undefined);
    setHealth(await jarRequest<JarHealth>('health-check', { id }));
  }
  async function reconcile(action: 'replace-finish' | 'replace-result' | 'replace-start') {
    const apply = action === 'replace-finish';
    if (apply) {
      if (!prepared || !token.current) return;
      receipt.current = token.current;
      token.current = '';
    }
    setHealth(undefined);
    setProgress(apply ? '正在备份、核对并' + (prepared?.running ? '停止服务，' : '') + (restoring ? '恢复文件' : '替换文件') +
      (start ? '，随后启动服务…' : '…') : action === 'replace-start' ? '正在启动已核对的版本…' : '正在核对主机回执和运行状态…');
    let completed: Result;
    try {
      completed = await jarRequest<Result>(action, {
        id, token: receipt.current,
        ...(apply && { size: prepared!.size, backup: true, start, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
    } catch (failure) {
      setUncertain(true);
      throw failure;
    }
    setUncertain(false);
    setPrepared(undefined);
    setResult(completed);
    if (completed.state === 'running' && completed.unchanged && item.health.type !== 'none') await checkHealth();
  }
  function reset(backupName = '') {
    receipt.current = '';
    setPrepared(undefined); setResult(undefined); setHealth(undefined); setError('');
    setMode(backupName ? 'restore' : 'upload'); setSelected(backupName);
  }
  const primary = prepared
    ? prepared.running ? (restoring ? '停止并恢复' : '停止并替换') : (restoring ? '恢复备份' : '替换文件')
    : restoring ? '核对恢复方案' : '上传并核对';
  const originalState = status?.state === 'running' ? '运行中' : status?.state === 'unknown' || !status ? '状态待核对' : '已停止';
  const healthText = item.health.type === 'none' ? '未配置业务检查。'
    : result && ['stopped', 'exited'].includes(result.state) ? '服务未运行，尚未执行业务检查。'
    : health ? (health.state === 'healthy' ? '业务检查通过' : health.state === 'starting' ? '业务启动中' :
        ['degraded', 'unhealthy'].includes(health.state) ? '业务检查未通过' : '业务状态待核对') + ' · ' + health.detail
    : '尚未确认业务健康状态。';
  return <Modal title="替换服务文件" className="jar-replacement" description={host + ' · ' + item.name}
    close={close} busy={committing} closeLabel="关闭替换服务文件窗口"
    footer={<footer className="pc-actions">
      <button className="secondary-button" onClick={close}>{result || uncertain || !supported ? '关闭' : '取消准备'}</button>
      {uncertain ? <button className="run-button" onClick={() => void run(() => reconcile('replace-result'))}>核对状态</button>
        : !result && supported && <MotionButton className="run-button" busy={checking}
          disabled={checking || (!prepared && (restoring ? !selected || !backups?.includes(selected) : !file))}
          onClick={() => void run(prepared ? () => reconcile('replace-finish') : prepare)}>{primary}</MotionButton>}
    </footer>}>
    <section className="jar-replacement-target">
      <span>目标主机上的原文件{!result && !uncertain && ' · ' + (prepared ? prepared.running ? '运行中' : '已停止' : originalState)}</span>
      <code className="jar-replace-path">{target}</code>
      {!result && !uncertain && !prepared?.missing && <small>备份将保存在原文件所在目录，文件名包含操作时间。</small>}
    </section>
    {!supported ? <p className="jar-error">目标主机不支持停机前核对文件。请更新目标主机上的 DevKit 服务后再替换。</p>
      : uncertain ? <p role="status">未能确认本次操作结果。请核对主机回执，勿重复上传或替换。</p>
      : result ? <div role="status">
        <p>{result.installed ? (restoring ? '备份已恢复' : '文件已替换') : '未替换文件'}，{result.startError && result.state !== 'running' ? '启动失败。' :
          result.state === 'running' ? '服务已启动。' : result.state === 'unknown' ? '运行状态待核对。' : '服务已停止。'}</p>
        {result.failure && <p className="jar-error">{result.failure}</p>}
        {result.startError && <p className="jar-error">{result.startError}</p>}
        {!result.unchanged && <p className="jar-error">目标文件与本次回执不一致，请重新核对主机文件。</p>}
        {result.backup && <p className="jar-replace-path">原文件备份 · {result.backup}</p>}
        <p>{healthText}</p>
        <div className="pc-actions">
          {logs && <button className="text-button" onClick={logs}>查看日志或控制台</button>}
          <button className="text-button" onClick={() => void run(() => reconcile('replace-result'))}>核对状态</button>
          {result.canStart && <button className="secondary-button" onClick={() => void run(() => reconcile('replace-start'))}>
            {result.installed ? '启动已替换的版本' : '启动原版本'}</button>}
          {result.installed && result.backup && canRestore && <button className="secondary-button"
            onClick={() => reset(result.backup.split(/[\\/]/).at(-1))}>核对恢复方案</button>}
          {!result.installed && <button className="secondary-button" onClick={() => reset()}>重新准备</button>}
        </div>
      </div> : <>
      {!prepared && canRestore && <SegmentedControl disabled={checking} label="文件来源" value={mode}
        onChange={value => { setError(''); setMode(value); setSelected(''); setFile(undefined); }}
        options={[{ value: 'upload', label: '上传新文件' }, { value: 'restore', label: '恢复历史备份' }]} />}
      {!prepared && (restoring ? <>
        <p>先核对备份和当前文件，确认前不停止服务。</p>
        {backups?.length ? <Field label="历史备份（最新在前）"><select disabled={checking} value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">请选择要恢复的备份</option>{backups.map(name => <option key={name} value={name}>{backupTime(name)}　{name}</option>)}
        </select></Field> : !error && <p role="status">{backups ? '此服务尚无备份。' : '正在读取备份…'}</p>}
      </> : <>
        <p>先上传到目标主机并核对，确认前不停止服务。取消会清理暂存文件。</p>
        <Field label={isJar ? '新的 JAR 文件' : '新的服务文件'}><input type="file" disabled={checking} accept={isJar ? '.jar' : undefined}
          onChange={event => { setError(''); setFile(event.target.files?.[0]); }} /></Field>
      </>)}
      {restoring && selected && <p className="jar-replace-path">待恢复 · {directory + selected}</p>}
      {file && !restoring && <p className="jar-file-choice">当前设备 · <strong>{file.name}</strong> · {file.size.toLocaleString()} 字节</p>}
      {prepared && <>
        <p>{restoring ? '已核对备份 · ' + prepared.size.toLocaleString() + ' 字节。' : '文件已核对。'}
          {prepared.missing ? '原文件缺失，将在原路径恢复。' : '先备份原文件，备份失败将取消操作。'}
          {prepared.running && '确认后将停止服务，现有连接可能中断。'}</p>
        <label className="jar-replace-option"><input type="checkbox" checked={start} onChange={event => setStart(event.target.checked)} />
          {restoring ? '恢复后启动服务' : '替换后启动服务'}{item.health.type !== 'none' && '并检查业务健康'}</label>
        <small>准备结果保留 15 分钟。执行前将再次核对原文件和进程身份。</small>
      </>}
    </>}
    {progress && <p role="status" className="jar-replace-progress">{progress}</p>}
    {error && <p className="jar-error" role="alert">{error}</p>}
  </Modal>;
}
