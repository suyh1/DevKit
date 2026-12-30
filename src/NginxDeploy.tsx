import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  FolderOpen,
  History,
  Lock,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { Modal } from './project-components';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { TextInput } from './TextControl';
import HostPathPicker from './HostPathPicker';
import LocalFilePicker from './LocalFilePicker';
import { MotionButton } from './Motion';
import Skeleton from './Skeleton';
import { nginxRequest, type NginxInstance, type DeployAction, type DeployPlan as Plan, type DeployRules } from './nginx-api';
import NginxDeployReview, { packageCount, readyToCommit, receiptSize as size } from './NginxDeployReview';
import ResultPager from './ResultPager';
import { openProjectUrl } from './project-api';
import {
  droppedSource,
  manifest,
  pickedSource,
  selectedFiles,
  uploadFiles,
  type DistSource,
  type DistFile,
} from './nginx-dist-source';
import './nginx-deploy.css';

type Site = {
  directory: string;
  domain: string;
  port: string;
  uri: string;
  source: string;
  line: number;
  directive: string;
  address: string;
};
type Scan = {
  owner: boolean;
  remoteAdmin?: boolean;
  grants: string[];
  revoked: string[];
  revision: string;
  warnings: string[];
  targets: Site[];
  directory: string;
  stale: boolean;
  incomplete: boolean;
  pending?: string;
  cleanup?: boolean;
};
type Receipt = {
  id: string;
  source: string;
  site: string;
  location?: string;
  operator?: string;
  size: number;
  createdAt: string;
  count: number;
  kept?: number;
  generated?: number;
  deleted?: boolean;
  protected?: boolean;
  failed?: boolean;
};
type Progress = { phase: string; count: number; done: number };
type Stage = 'target' | 'pick' | 'preview' | 'history' | 'result';
function receiptDetails(item: Receipt) {
  return [
    item.kept !== undefined ? '保留 ' + item.kept + ' 项' : '',
    item.generated ? '重建压缩副本 ' + item.generated + ' 项' : '',
  ].filter(Boolean).join(' · ');
}

function MissingFiles({ names }: { names: string[] }) {
  const [page, setPage] = useState(0);
  return <details className="ngd-missing">
    <summary>首页引用了 {names.length} 个未打包文件，使用线上现有版本</summary>
    <ResultPager label="已有依赖分页" jumpLabel="依赖页码" page={page} pages={Math.ceil(names.length / 50)} onPage={setPage} />
    {names.slice(page * 50, page * 50 + 50).map(name => <code key={name}>{name}</code>)}
  </details>;
}

export default function NginxDeploy({
  instance,
  title,
  active,
  close,
}: {
  instance: NginxInstance;
  title: string;
  active: boolean;
  close: () => void;
}) {
  const confirm = useConfirmation();
  const [scan, setScan] = useState<Scan>(),
    [target, setTarget] = useState<number>(),
    [manual, setManual] = useState('');
  const [remember, setRemember] = useState(true),
    [stage, setStage] = useState<Stage>('target'),
    [query, setQuery] = useState('');
  const [source, setSource] = useState<DistSource>(),
    [prefix, setPrefix] = useState<string>(),
    [drag, setDrag] = useState(false),
    [browse, setBrowse] = useState(false);
  const [plan, setPlan] = useState<Plan>(),
    [confirmed, setConfirmed] = useState(false),
    [restore, setRestore] = useState<Receipt>();
  const [records, setRecords] = useState<Receipt[]>([]),
    [receipt, setReceipt] = useState<Receipt>();
  const [progress, setProgress] = useState(''),
    [error, setError] = useState(''),
    [waiting, setWaiting] = useState(false);
  const [hidden, setHidden] = useState(false),
    [committing, setCommitting] = useState(false),
    [events, setEvents] = useState<string[]>([]);
  const [packageFiles, setPackageFiles] = useState<DistFile[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [rules, setRules] = useState<DeployRules>('unchanged');
  const [rulesFeedback, setRulesFeedback] = useState('');
  const [savingRules, setSavingRules] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [invalid, setInvalid] = useState('');
  const [accepted, setAccepted] = useState<Set<number>>(new Set());
  const pending = useRef<AbortController | null>(null),
    token = useRef(''),
    alive = useRef(true),
    top = useRef<HTMLDivElement>(null);
  const site = target === undefined ? undefined : scan?.targets[target];
  const directory = site?.directory ?? manual.trim();
  const host = instance.hostId;
  const address =
    site?.address && !((host || !window.devkitNginx) && /^(?:localhost(?:\.|$)|127\.|0\.)/i.test(site.domain))
      ? site.address
      : '';
  const id = instance.id;
  const access = !!scan && !scan.incomplete && !!directory && (scan.owner || scan.grants.includes(directory));
  const steps = ['部署目标', '选择包', '部署预览', '执行结果'];
  const preserving = !restore && plan?.selectionVersion === 1 && plan.preserve === true;
  const manageRules = preserving && !!plan.canManage;
  const canCommit = !!plan && readyToCommit(plan, accepted) && !reviewBusy && !invalid && confirmed;
  useBeforeUnload(!!progress || waiting || savingRules);
  const action = <T,>(name: DeployAction, data: object = {}) =>
    nginxRequest<T>(`dist-${name}`, { id, directory, revision: scan?.revision, ...data });
  function open(stage: Stage) {
    setStage(stage);
    if (stage !== 'preview') {
      // ZIP entries are unpacked Blobs. Drop the previous upload manifest
      // before reading a different package (the source itself is retained on Back).
      setPackageFiles([]);
      if (stage !== 'pick') {
        setSource(undefined);
        setPrefix(undefined);
      }
    }
    setConfirmed(false);
    setError('');
    requestAnimationFrame(() => {
      const body = top.current?.closest('.pc-modal-body');
      if (body) body.scrollTop = 0;
      top.current?.focus({ preventScroll: true });
    });
  }
  function log(text: string) {
    setEvents((items) => [...items, new Date().toLocaleTimeString() + '　' + text]);
  }
  async function cancel() {
    const current = token.current;
    token.current = '';
    if (current) await action('cancel', { token: current }).catch(() => {});
  }
  useEffect(() => {
    alive.current = true;
    let stopped = false;
    void action<Scan>('targets').then(
      (data) => {
        if (!stopped) install(data);
      },
      (reason) => {
        if (!stopped) setError(reason.message);
      },
    );
    return () => {
      stopped = true;
      alive.current = false;
      pending.current?.abort();
      void cancel();
    };
  }, [id]);
  async function run(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const ctrl = new AbortController();
    pending.current = ctrl;
    setError('');
    setProgress(label);
    try {
      await task(ctrl.signal);
    } catch (e) {
      if (!ctrl.signal.aborted) setError((e as Error).message);
      else setError('已取消，线上文件未更改。');
    } finally {
      pending.current = null;
      setProgress('');
      setCommitting(false);
    }
  }
  function install(next: Scan, preferred = next.directory) {
    setScan(next);
    setQuery('');
    const found = next.targets.findIndex((row) => row.directory === preferred);
    if (found >= 0) {
      setTarget(found);
      setManual('');
    } else if (preferred) {
      setTarget(undefined);
      setManual(preferred);
    } else {
      setTarget(next.targets.length === 1 && !next.stale ? 0 : undefined);
      setManual('');
    }
  }
  async function permission(revoke: boolean, path: string) {
    const yes = await confirm({
      title: revoke ? '撤销站点部署授权？' : '授权共享部署此站点？',
      context: title,
      cancel: '取消',
      detail:
        path +
        '\n' +
        (revoke
          ? '已保存的备份继续保留。'
          : '仅限独立静态站点。已获编辑、运行管理及部署权限的访客可以替换目录内的任意文件并回滚。请勿授权含私密数据或允许服务端执行脚本的站点。'),
      confirm: revoke ? '撤销授权' : '授权此目录',
    });
    if (yes)
      void run('正在更新授权…', async () =>
        install(await action<Scan>(revoke ? 'revoke' : 'grant', { directory: path }), directory),
      );
  }
  async function recover(path: string) {
    if (
      !(await confirm({
        title: scan?.cleanup ? '清理中断的部署锁？' : '恢复上次中断的部署？',
        context: title,
        cancel: '取消',
        confirm: scan?.cleanup ? '清理此锁' : '按备份恢复',
        detail:
          path +
          (scan?.cleanup
            ? '\n仅核对并释放本实例留下的部署锁，不修改网站资源。'
            : '\n仅恢复上次部署覆盖且内容未被再次修改的文件。保留新增资源与外部更改。'),
      }))
    )
      return;
    void run('正在恢复…', async () => {
      await action('recover', { directory: path });
      install(await action<Scan>('targets'));
    });
  }
  function pick(read: (signal: AbortSignal) => Promise<DistSource>) {
    void run('正在读取本地资源…', async (signal) => {
      setSource(undefined);
      setPrefix(undefined);
      const value = await read(signal);
      signal.throwIfAborted();
      setSource(value);
      setPrefix(value.entries.length === 1 ? value.entries[0] : undefined);
    });
  }
  function select(files: File[]) {
    pick((signal) => pickedSource(files, signal, setProgress));
  }
  function drop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    setDrag(false);
    if (progress) return;
    pick((signal) => droppedSource(event.dataTransfer, signal, setProgress));
  }
  function preview(backup?: Receipt) {
    void run('正在校验文件…', async (signal) => {
      await cancel();
      let body: object;
      const missing: string[] = [], references: string[] = [];
      let incoming: DistFile[] = [];
      if (backup) body = { backup: backup.id };
      else {
        if (!source || prefix === undefined) return;
        incoming = selectedFiles(source, prefix);
        const files = await manifest(incoming, site?.uri || '/', signal, setProgress, missing, references);
        body = { files, source: source.name + (prefix ? ' · ' + prefix : ''), missing, references, selectionVersion: 1 };
      }
      signal.throwIfAborted();
      setProgress('正在核对站点内容、权限和可用空间…');
      const data = await action<Plan>(backup ? 'rollback' : 'plan', body);
      token.current = data.token;
      if (!alive.current || signal.aborted) {
        await cancel();
        signal.throwIfAborted();
        return;
      }
      if (missing.length && data.selectionVersion !== 1) {
        await cancel();
        throw Error('目标端不能核对缺失的首页依赖。请升级目标端，或补齐部署包文件：' + missing[0]);
      }
      setPackageFiles(incoming);
      setMissing(missing);
      setInvalid('');
      setReviewBusy(false);
      updatePlan(data);
      setRestore(backup);
      setWaiting(false);
      open('preview');
    });
  }
  function resetApprovals() {
    setAccepted(new Set());
    setConfirmed(false);
    setRules('unchanged');
    setRulesFeedback('');
  }
  function updatePlan(next: Plan) {
    resetApprovals();
    setPlan(next);
  }
  async function saveRules() {
    if (!manageRules || !plan || plan.changed.length || !token.current || reviewBusy || savingRules ||
      rules === 'unchanged' || (rules === 'save' && plan.blocked) || invalid || waiting || progress) return;
    if (!(await confirm({
      title: rules === 'save' ? '保存此站点的保留规则？' : '清除此站点的保留规则？',
      context: title,
      detail: plan.directory + '\n' + (rules === 'save'
        ? '记住文件、目录与配置替换选择。下次勾选「配置文件保留」时应用，不影响默认的全部替换。不会部署文件或生成备份。'
        : '下次勾选「配置文件保留」时使用推荐选择。本次清单和线上文件保持不变。'),
      confirm: rules === 'save' ? '保存规则' : '清除规则',
      cancel: '取消',
    }))) return;
    setSavingRules(true);
    setRulesFeedback('');
    setError('');
    try {
      const next = await action<{ saved: boolean }>('rules', { token: plan.token, plan: plan.plan, rules });
      setPlan({ ...plan, saved: next.saved });
      setRules('unchanged');
      setRulesFeedback(next.saved ? '已保存本站规则，本次未部署文件。' : '已清除本站规则，当前选择不变。');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingRules(false);
    }
  }
  function result(record: Receipt) {
    setWaiting(false);
    setReceipt(record);
    token.current = '';
    if (!record.failed && manageRules && rules !== 'unchanged')
      log(rules === 'save' ? '已记住本站保留与替换选择。' : '已清除本站保留规则。');
    log(record.failed ? '主机已完成失败恢复。' : '目标主机复核完成，未重载 Nginx。');
    open('result');
  }
  function submit() {
    if (!plan || !canCommit || !token.current || waiting || savingRules) return;
    void run('准备传输…', async (signal) => {
      setEvents([]);
      const current = token.current;
      try {
        if (!restore && source && prefix !== undefined) {
          await uploadFiles(
            packageFiles,
            plan.changed,
            signal,
            (chunks) => action('chunk', { token: current, chunks }),
            setProgress,
          );
          log('目标机已接收并核验 ' + plan.changed.length + ' 个变更文件。');
        }
        signal.throwIfAborted();
      } catch (e) {
        await cancel();
        open(restore ? 'history' : 'pick');
        throw e;
      }
      setCommitting(true);
      setProgress('正在备份并提交…');
      setWaiting(true);
      token.current = '';
      log('提交已确认，正在核对目标与原文件。');
      let active = true,
        checking = false,
        last = '';
      const timer = setInterval(async () => {
        if (checking) return;
        checking = true;
        try {
          const report = await action<Progress | Receipt>('status', { token: current });
          if (active && 'phase' in report) {
            setProgress(report.phase + ' · ' + report.done + ' / ' + report.count);
            if (last !== report.phase) {
              last = report.phase;
              log(last);
            }
          }
        } catch {
          /* The commit receipt remains authoritative. */
        } finally {
          checking = false;
        }
      }, 600);
      try {
        result(
          await action<Receipt>('commit', {
            token: current,
            plan: plan.plan,
            confirm: true,
            takeover: [...accepted],
            ...(manageRules && { rules }),
            remember,
          }),
        );
      } catch (e) {
        if ((e as Error).message.includes('原覆盖项已恢复')) {
          setWaiting(false);
          open('target');
          log('原文件已恢复。');
        } else log('提交未确认，请查询结果。');
        throw e;
      } finally {
        active = false;
        clearInterval(timer);
      }
    });
  }
  function queryResult() {
    void run('正在核对主机回执…', async () => {
      const record = await action<Progress | Receipt>('status', { token: plan?.token });
      if ('phase' in record && record.phase === '等待提交') {
        await action('cancel', { token: plan?.token });
        setWaiting(false);
        open('target');
        throw Error('主机尚未提交，已取消本次预览。请重新识别站点后再试。');
      }
      if ('phase' in record) throw Error(record.phase + ' · ' + record.done + ' / ' + record.count);
      result(record);
    });
  }
  function history() {
    void run('正在读取部署历史…', async () => {
      setRecords(await action<Receipt[]>('history'));
      open('history');
    });
  }
  async function manage(item: Receipt, remove = false) {
    if (
      remove &&
      !(await confirm({
        title: '永久删除此备份？',
        context: title,
        cancel: '取消',
        confirm: '删除备份',
        detail:
          directory +
          '\n' +
          item.location +
          '\n删除 ' +
          (item.size === undefined ? '该版本' : size(item.size)) +
          ' 的原文件副本。该版本将无法恢复，保留线上文件与历史记录。',
      }))
    )
      return;
    void run('正在更新备份…', async () => {
      await action(remove ? 'delete' : 'protect', { backup: item.id, protect: !item.protected });
      setRecords(await action<Receipt[]>('history'));
    });
  }
  function leave() {
    if (savingRules) return;
    if (committing) {
      setHidden(true);
      return;
    }
    if (pending.current) {
      pending.current.abort();
      return;
    }
    void cancel();
    close();
  }
  function focusConfirmation() {
    const body = top.current?.closest('.pc-modal-body');
    const next = body?.querySelector<HTMLElement>('.ngd-files input:not(:checked)')
      ?? (accepted.size < (plan?.takeover.length ?? 0)
        ? body?.querySelector<HTMLElement>('.ngd-takeover')
        : body?.querySelector<HTMLElement>('.ngd-confirm input'));
    next?.scrollIntoView({ block: 'nearest' });
    next?.focus({ preventScroll: true });
  }
  const footer = (
    <footer>
      {progress ? (
        <>
          {!committing && (
            <button className="secondary-button" onClick={() => pending.current?.abort()}>
              取消操作
            </button>
          )}
          {committing && (
            <button className="secondary-button" onClick={() => setHidden(true)}>
              收起进度
            </button>
          )}
        </>
      ) : waiting ? (
        <>
          <button className="secondary-button" onClick={leave}>
            关闭并稍后核对
          </button>
          <button className="run-button" onClick={queryResult}>
            查询结果
          </button>
        </>
      ) : stage === 'target' ? (
        <>
          <button className="text-button" onClick={leave}>
            取消
          </button>
          <button
            className="run-button"
            disabled={!access || !!scan?.pending}
            onClick={() => {
              setSource(undefined);
              setPrefix(undefined);
              open('pick');
            }}
          >
            选择部署包
          </button>
        </>
      ) : stage === 'pick' ? (
        <>
          <button className="text-button" onClick={() => open('target')}>
            上一步
          </button>
          <button className="run-button" disabled={!source || prefix === undefined} onClick={() => preview()}>
            检查并预览
          </button>
        </>
      ) : stage === 'preview' ? (
        <>
          {plan && <span className="ngd-foot-summary" role="status">
            {savingRules ? '正在更新站点规则…' : reviewBusy ? '正在更新清单…'
              : invalid ? '需重新预览' : plan.blocked ? '请检查阻止部署的原因'
              : !plan.changed.length ? '没有文件需要写入'
              : accepted.size < plan.takeover.length ? <button type="button" className="text-button" onClick={focusConfirmation}>
                还需确认 {plan.takeover.length - accepted.size} 项接管</button>
              : !confirmed ? <button type="button" className="text-button" onClick={focusConfirmation}>核对最终范围</button>
              : '将写入 ' + (plan.changed.length + (plan.generated ?? 0)) + ' 项'}
          </span>}
          <button
            className="text-button" disabled={savingRules || reviewBusy}
            onClick={() =>
              void run('正在取消预览…', async () => {
                await cancel();
                open(restore ? 'history' : 'pick');
              })
            }
          >
            上一步
          </button>
          {invalid ? <button className="run-button" disabled={reviewBusy} onClick={() => preview(restore)}>重新预览</button>
            : plan && !plan.changed.length && !plan.blocked
              ? <button className="run-button" disabled={savingRules || reviewBusy || rules !== 'unchanged'} onClick={leave}>完成</button>
              : <MotionButton className="run-button" disabled={!canCommit} onClick={submit}>
                备份并{restore ? '回滚' : '部署'}
              </MotionButton>}
        </>
      ) : stage === 'history' ? (
        <button className="secondary-button" onClick={() => open('target')}>
          <ArrowLeft size={15} />
          返回目标
        </button>
      ) : (
        <>
          <button className="text-button" onClick={history}>
            部署历史
          </button>
          <button className="secondary-button" onClick={leave}>
            完成
          </button>
          {!receipt?.failed && address && (
            <button
              className="run-button"
              onClick={() => void openProjectUrl(address).catch((e) => setError(e.message))}
            >
              访问站点 <ExternalLink size={14} />
            </button>
          )}
        </>
      )}
    </footer>
  );
  const resolved = stage === 'preview' || stage === 'result' ? plan?.directory || directory : directory;
  const affected = scan?.targets.filter((row) => row.directory === resolved) || [];
  const targetLine = (
    <div className="ngd-box">
      <div>
        目标目录　<code>{resolved}</code>
      </div>
      <div>访问地址　{address || '未确认'}</div>
      {affected.length > 1 && (
        <details>
          <summary>此目录影响 {affected.length} 个访问入口，请一并核对</summary>
          {affected.map((row, i) => (
            <div key={i}>
              {row.domain}:{row.port} <code>{row.uri}</code>
            </div>
          ))}
        </details>
      )}
    </div>
  );
  const available = scan?.targets
    .map((value, index) => ({ value, index }))
    .filter(({ value }) =>
      [value.directory, value.domain, value.port, value.source, value.uri]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
    );
  const oldestBackup = records.filter((row) => !row.deleted).at(-1);
  const latestSuccess = records.find((row) => !row.failed);
  const noGrant = scan && !scan.owner && !scan.grants.length;
  return (
    <>
      {hidden && (
        <button className="secondary-button" onClick={() => setHidden(false)}>
          <CloudUpload size={15} />
          {progress || error || '查看前端部署结果'}
        </button>
      )}
      <Modal
        active={active && !hidden}
        className={stage === 'preview' ? 'ngd ngd-preview' : 'ngd'}
        icon={<CloudUpload size={20} />}
        description={title}
        title={
          stage === 'history'
            ? '部署历史与备份'
            : restore && ['preview', 'result'].includes(stage)
              ? '回滚前端'
              : '部署前端'
        }
        headerActions={
          stage === 'target' && access ? (
            <button className="text-button" disabled={!!progress} onClick={history}>
              <History size={15} />
              部署历史
            </button>
          ) : undefined
        }
        closeLabel="关闭前端部署"
        close={leave}
        footer={footer}
      >
        <div className="ngd-top" tabIndex={-1} ref={top}>
          {stage !== 'history' && (
            <div className="ngd-steps">
              {steps.map((name, i) => (
                <span
                  key={i}
                  aria-current={i === ['target', 'pick', 'preview', 'result'].indexOf(stage) ? 'step' : undefined}
                >
                  {i + 1} {name}
                </span>
              ))}
            </div>
          )}
        </div>
        {error && (
          <div className="ngd-alert" role="alert">
            {error}
          </div>
        )}
        {progress && (
          <div className="ngd-info" role="status">
            {progress}
          </div>
        )}
        <fieldset className="ngd-body" disabled={!!progress || savingRules || waiting}>
          {stage === 'target' && (
            <>
              {!scan && !error && <Skeleton label="正在识别站点…" kind="list" />}
              <div className="ngd-row">
                <strong>磁盘配置 · {scan?.targets.length ?? 0} 个候选目录</strong>
                <button
                  className="text-button"
                  onClick={() => void run('正在识别…', async () => install(await action<Scan>('targets')))}
                >
                  <RefreshCw size={14} />
                  重新识别
                </button>
              </div>
              {scan?.pending && (
                <div className="ngd-alert">
                  上次部署中断 · {scan.pending}
                  <button className="secondary-button" onClick={() => recover(scan.pending!)}>
                    核对并恢复
                  </button>
                </div>
              )}
              {scan?.stale && <div className="ngd-alert">配置或目录身份已变化，请重新选择站点。</div>}
              {noGrant && <div className="ngd-alert">当前实例没有已授权的部署目录，请目标机所有者先在桌面端授权。</div>}
              {scan?.incomplete && <div className="ngd-alert">配置引用不完整，暂不能部署。请修正提示中的问题。</div>}
              {!!scan?.warnings.length && (
                <details>
                  <summary>有 {scan.warnings.length} 项配置需要核对</summary>
                  {scan.warnings.map((text, k) => (
                    <div key={k}>{text}</div>
                  ))}
                </details>
              )}
              {scan && scan.targets.length > 8 && (
                <TextInput
                  aria-label="筛选站点"
                  placeholder="搜索域名、端口、路径或来源"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              {!!available?.length && (
                <div className="ngd-sites">
                  {available.map(({ value: r, index: i }) => (
                    <label key={i} className="ngd-site">
                      <input type="radio" name="dist-site" checked={target === i} onChange={() => setTarget(i)} />
                      <span>
                        <strong>
                          {r.domain}:{r.port}
                        </strong>
                        <code>{r.uri}</code>
                      </span>
                      <span>
                        <code>{r.directory}</code>
                        <small>
                          {r.directive} · {r.source}:{r.line}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {scan && !available?.length && !noGrant && (
                <span>未找到符合条件的静态目录。手动选择不会修改访问规则。</span>
              )}
              {scan && (
                <div className="ngd-row">
                  <label>
                    <input
                      type="radio"
                      name="dist-site"
                      checked={target === undefined}
                      onChange={() => {
                        setManual(directory);
                        setTarget(undefined);
                      }}
                    />
                    手动指定目录
                  </label>
                  {target !== undefined && (
                    <button
                      className="text-button"
                      onClick={() => {
                        setManual(directory);
                        setTarget(undefined);
                      }}
                    >
                      修改路径
                    </button>
                  )}
                </div>
              )}
              {scan && target === undefined && (
                <div className="ngd-row">
                  {scan.owner ? (
                    <>
                      <TextInput
                        value={manual}
                        onChange={(e) => setManual(e.target.value)}
                        placeholder="目标机上的绝对站点目录"
                        aria-label="部署目录"
                      />
                      <button className="secondary-button" onClick={() => setBrowse(true)}>
                        <FolderOpen size={15} />
                        浏览
                      </button>
                    </>
                  ) : (
                    <select aria-label="已授权目录" value={manual} onChange={(e) => setManual(e.target.value)}>
                      <option value="">选择已授权目录</option>
                      {scan.grants.map((g) => (
                        <option key={g}>{g}</option>
                      ))}
                    </select>
                  )}
                </div>
              )}
              {scan?.remoteAdmin && <p className="lan-note">完整远程管理 · 可直接部署到识别的站点，也可选择其他安全的静态目录。不会为普通访客开放此目录。</p>}
              {scan?.owner && !scan.remoteAdmin && (
                <details>
                  <summary>管理访客部署授权 · {scan.grants.length} 个目录</summary>
                  {directory && !scan.grants.includes(directory) && (
                    <button
                      disabled={!access}
                      className="secondary-button"
                      onClick={() => permission(false, directory)}
                    >
                      允许访客部署到此目录
                    </button>
                  )}
                  {scan.grants.concat(scan.revoked).map((g) => (
                    <div key={g} className="ngd-row">
                      <code>
                        {g}
                        {scan.revoked.includes(g) ? ' · 已失效' : ''}
                      </code>
                      <button className="text-button" onClick={() => permission(true, g)}>
                        撤销授权
                      </button>
                    </div>
                  ))}
                </details>
              )}
              <label>
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                部署成功后记住此实例与目录的关联
              </label>
              <small>
                仅限独立静态站点。请核对磁盘配置与生效路径，确认目标机使用受控的本地磁盘和目录权限，无其他写入者。
              </small>
            </>
          )}
          {stage === 'pick' && (
            <>
              {targetLine}
              <div
                className="ngd-drop"
                data-drag={drag}
                onDragOverCapture={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  e.dataTransfer.dropEffect = progress ? 'none' : 'copy';
                  setDrag(!progress);
                }}
                onDragLeave={() => setDrag(false)}
                onDropCapture={drop}
              >
                <CloudUpload size={28} />
                <strong>拖入 dist 文件夹或 ZIP 压缩包</strong>
                <div className="ngd-row">
                  <LocalFilePicker directory showSelection={false} label="选择文件夹" onFiles={select} />
                  <LocalFilePicker label="选择 ZIP" accept=".zip" onFiles={select} showSelection={false} />
                </div>
                <small>包内文件按原名部署，包括隐藏文件。请先移除不应公开的内容。</small>
                <small>最多 20,000 项 · ZIP 512 MiB · 展开 1 GiB · 单文件 128 MiB</small>
              </div>
              {source && (
                <>
                  <strong>{source.name}</strong>
                  {source.entries.length > 1 && (
                    <select
                      value={prefix ?? '!'}
                      aria-label="选择站点入口"
                      onChange={(e) => setPrefix(e.target.value === '!' ? undefined : e.target.value)}
                    >
                      <option value="!">多个入口，请指定要发布的目录</option>
                      {source.entries.map((e) => (
                        <option value={e} key={e}>
                          {e}index.html
                        </option>
                      ))}
                    </select>
                  )}
                  {prefix !== undefined && (
                    <div>
                      将直接发布 <code>{prefix || '根目录'}</code> 下的{' '}
                      {source.items.filter((item) => item.name.startsWith(prefix)).length} 个文件，不复制外层目录。
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {stage === 'preview' && plan && (
            <>
              <div className="ngd-overview">
                {targetLine}
                <div className="ngd-box">
                  <div>来源　<code>{restore ? '备份 ' + restore.id : source?.name + (prefix ? ' / ' + prefix : '')}</code> · {packageCount(plan)} 项 · {size(plan.total)}</div>
                  <div>备份 {size(plan.backupSize)} · 预留 {size(plan.required)} · 可用 {size(plan.free)}</div>
                </div>
              </div>
              <div className="ngd-counts" role="status">
                <strong>新增 {plan.added}</strong><strong>覆盖 {plan.replaced}</strong><span>相同 {plan.same}</span>
                {preserving && <strong>保留 {plan.kept ?? 0}{!!plan.skipped && '（含跳过 ' + plan.skipped + '）'}</strong>}
                {!!plan.generated && <strong>另重建 {plan.generated} 个压缩副本</strong>}
                <span>删除 0</span>
              </div>
              {!!missing.length && <MissingFiles names={missing} />}
              {plan.initial && (
                <div className="ngd-caution">
                  初始化站点将新增首页，原目录没有 index.html 可恢复。失败或回滚时保留新增项（含首页），请确认目标为空白站点。
                </div>
              )}
              {plan.blocked && <div className="ngd-alert" role="alert">{plan.blocked}</div>}
              {invalid && <div className="ngd-alert" role="alert">{invalid} 无法确认最新选择，请重新预览。</div>}
              <fieldset disabled={!!invalid} className="ngd-selection">
                <NginxDeployReview key={plan.token} plan={plan} files={packageFiles} rollback={!!restore}
                  active={active && !hidden} request={action} onUpdate={updatePlan}
                  onBusy={(busy, changing) => { if (changing) resetApprovals(); setReviewBusy(busy); }}
                  onInvalid={reason => { setInvalid(reason); setAccepted(new Set()); setConfirmed(false); }}
                  accepted={accepted} onAccept={next => { setAccepted(next); setConfirmed(false); }} />
                {preserving && (
                  <div className="ngd-rules">
                    <small>{plan.saved ? '本站有已记规则，每次预览首次开启时应用。' : '推荐保留线上已有配置。'}
                      {manageRules ? '可记住目录、文件及取消保留的配置。' : '本次调整不会修改站点规则。'}</small>
                    {manageRules && <div className="ngd-rule-controls">
                      <label><input type="checkbox" checked={rules === 'save'} disabled={reviewBusy || !!plan.blocked}
                        onChange={e => { setRules(e.target.checked ? 'save' : 'unchanged'); setConfirmed(false); setRulesFeedback(''); }} />
                        {plan.changed.length ? '部署成功后记住本站选择' : '记住本站选择'}
                      </label>
                      {plan.saved && <button className="text-button" disabled={reviewBusy}
                        onClick={() => { setRules(rules === 'clear' ? 'unchanged' : 'clear'); setConfirmed(false); setRulesFeedback(''); }}>
                        {rules === 'clear' ? '撤销清除' : '清除本站规则'}
                      </button>}
                      {rules === 'clear' && <small>{plan.changed.length ? '部署成功后清除，本次选择不变。' : '确认清除后，下次开启时使用推荐选择。'}</small>}
                      {!plan.changed.length && rules !== 'unchanged' && <button className="secondary-button"
                        disabled={reviewBusy} onClick={() => void saveRules()}>{rules === 'clear' ? '确认清除' : '仅保存规则'}</button>}
                    </div>}
                    {rulesFeedback && <small role="status">{rulesFeedback}</small>}
                  </div>
                )}
              </fieldset>
              {!!plan.changed.length && !plan.blocked && !invalid && (
                <small><ShieldCheck size={14} /> 权限与空间检查通过。先备份再替换，首页最后更新。未列出的文件保留，不重载 Nginx。</small>
              )}
              {waiting && !committing && (
                <div className="ngd-alert">尚未取得结果。请先查询主机记录，避免重复提交。</div>
              )}
              {!waiting && !invalid && !plan.blocked && (plan.changed.length ? (
                <label className="ngd-confirm">
                  <input type="checkbox" checked={confirmed} disabled={reviewBusy || !readyToCommit(plan, accepted)}
                    onChange={e => setConfirmed(e.target.checked)} />
                  我已核对目标主机、部署目录和清单，确认允许覆盖所列文件
                </label>
              ) : <strong>{plan.kept ? '其余文件均相同，本次无需写入文件或备份。' : '所有文件均相同，无需部署。'}</strong>)}
            </>
          )}
          {stage === 'history' && (
            <>
              {targetLine}
              <small>备份存放于目标机的站点目录之外。回滚前将再次备份，不清理新增资源。</small>
              {!records.length && <p>此目录尚无部署记录。</p>}
              {records.map((item) => (
                <div className="ngd-record" key={item.id}>
                  <strong>
                    {new Date(item.createdAt).toLocaleString()} · {item.failed ? '失败后已恢复' : item.source}
                  </strong>
                  <small>
                    {item.operator && item.operator + ' · '}
                    {item.location || item.id}
                    {item.size !== undefined ? ' · ' + size(item.size) : ''}
                  </small>
                  {receiptDetails(item) && <small>{receiptDetails(item)}</small>}
                  {item.deleted ? (
                    '备份已删除'
                  ) : (
                    <div className="ngd-row">
                      {scan?.owner && (
                        <>
                          <button className="text-button" onClick={() => manage(item)}>
                            <Lock size={14} />
                            {item.protected ? '取消保护' : '保护'}
                          </button>
                          {!item.protected && item === oldestBackup && item !== latestSuccess && (
                            <button className="text-button" onClick={() => manage(item, true)}>
                              删除备份
                            </button>
                          )}
                        </>
                      )}
                      {!item.failed && (
                        <button className="secondary-button" onClick={() => preview(item)}>
                          回滚
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
          {stage === 'result' && receipt && (
            <>
              <strong className="ngd-result" role={receipt.failed ? 'alert' : 'status'}>
                {receipt.failed ? <TriangleAlert size={22} /> : <CheckCircle2 size={22} />}
                {receipt.failed ? '发布失败，原文件已恢复' : restore ? '回滚成功' : '部署成功'}
              </strong>
              {targetLine}
              <div className="ngd-box">
                {receipt.failed ? '已恢复原文件' : '已更新 ' + receipt.count + ' 个文件'} · 备份编号{' '}
                <code>{receipt.id}</code>
                {receiptDetails(receipt) && <div>{receiptDetails(receipt)}</div>}
              </div>
            </>
          )}
        </fieldset>
        {(stage === 'result' || waiting) && !!events.length && (
          <div className="ngd-log">
            {events.map((e, i) => (
              <div key={i}>{e}</div>
            ))}
          </div>
        )}
      </Modal>
      {browse && (
        <HostPathPicker
          name={title}
          kind="directory"
          purpose="部署目录"
          request={(directory) => nginxRequest('browse', { hostId: host, directory, kind: 'directory' })}
          close={() => setBrowse(false)}
          select={(value) => {
            setManual(value);
            setBrowse(false);
          }}
        />
      )}
    </>
  );
}
