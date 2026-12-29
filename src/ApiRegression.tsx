import FloatingDetails from './FloatingDetails';
import { TextInput } from './TextControl';
import { usePageSlice } from './usePageSlice';
import { focusVisible } from './surface-layout';
import ResultPager from './ResultPager';
import { useMemo, useEffect, useRef, useState } from 'react';
import type { ApiEnvironment, ApiProject } from '../shared/api-workspace.mjs';
import { buildApiRequest, validateRequestSchemas, responseContract, validateResponseSchema } from './api-request';
import { sendHttp, cancelHttp } from './http-api';
import { newProjectId } from './project-api';
import { canSendHttp, remoteAccess } from './workspace-remote';
import { jsonTree } from './result-model';
import { saveText, readText } from './files';
import { localFileTimestamp } from '../shared/file-timestamp.mjs';
import { useConfirmation } from './Confirmation';
import { compareRuns, fileLimit, fingerprint, inspectReport, junit, outcome, parseCases, regressionReceipt, runLimit, singleCase, summary,
  type CaseRow, type ReportPreview, type ResultRow, type Summary } from './regression-model';

import { regressionPlan, type RegressionStep as Step } from './regression-plan';
export type RegressionSession = { cases: number; report: boolean; comparison: boolean; reading: boolean };
const first = (id: string): Step => ({ id, stepId: newProjectId(), status: '', pointer: '', variable: '' });
// The modal remains in the top layer during its exit animation.
function afterConfirmation(restore: () => void) {
  const closing = document.querySelector<HTMLDialogElement>('.confirm-dialog[open]');
  const ready = () => requestAnimationFrame(() => {
    if (!document.querySelector('dialog[open]')) restore();
  });
  if (closing) closing.addEventListener('close', ready, { once: true });
  else ready();
}
export function responseVariable(body: string, pointer: string) {
  if (pointer && !pointer.startsWith('/')) throw new Error('提取路径需为 JSON Pointer，如 /data/id。');
  let node = jsonTree(body, { length: 2_000_000, nodes: 100_000 });
  for (const segment of pointer.split('/').slice(1)) {
    if (/~(?![01])/.test(segment)) throw new Error('JSON Pointer 的 ~ 需要写为 ~0 或 ~1。');
    const key = segment.replace(/~1/g, '/').replace(/~0/g, '~');
    const matches = node.children.filter((child) => child.key === key);
    if (matches.length !== 1) throw new Error('响应字段缺失或重复：' + pointer);
    node = matches[0].node;
  }
  if (node.kind !== 'value' || node.raw === 'null') throw new Error('请选择字符串、数字或布尔值。');
  return node.raw.startsWith('"') ? (JSON.parse(node.raw) as string) : node.raw;
}
function RegressionFile({ label, accept = '.json', onRead }: {
  label: string;
  accept?: string;
  onRead: (file: File) => Promise<void>;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button type="button" className="file-pick-button" ref={trigger} onClick={() => picker.current?.click()}>
      选择{label}
    </button>
    <input ref={picker} type="file" hidden accept={accept} aria-label={label} onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      // The busy fieldset disables its buttons while the local file is read.
      const origin = trigger.current;
      const restore = document.activeElement === origin;
      void onRead(file).finally(() => {
        if (restore) requestAnimationFrame(() => {
          if (document.activeElement === document.body && origin?.getClientRects().length) focusVisible(origin);
        });
      });
    }} />
  </>;
}

function ReportSource({ label, report, name }: { label: '基准' | '待查'; report: ReportPreview; name: string }) {
  return <>
    <strong>{label} · v{report.version} · {report.total} 条记录</strong>
    <small>{name}</small>
    <small>{report.at ? new Date(report.at).toLocaleString() : '时间未知'}</small>
  </>;
}

export default function ApiRegression({
  project,
  environment,
  sending,
  onBusy,
  draftId, onDraft, onSession,
}: {
  project: ApiProject;
  environment?: ApiEnvironment;
  sending: boolean;
  onBusy: (v: boolean) => void;
  draftId?: string;
  onDraft?: () => void;
  onSession: (value: RegressionSession) => void;
}) {
  const storageKey = 'devkit:regression:' + project.id;
  const [steps, setSteps] = useState<Step[]>(() => {
    try {
      const rows = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (
        Array.isArray(rows) &&
        rows.length &&
        rows.length <= 50 &&
        rows.every((row) => row && ['id', 'status', 'pointer', 'variable'].every((k) => typeof row[k] === 'string'))
      )
        return rows.map((row, i) => ({
          ...row, stepId: typeof row.stepId === 'string' && /^[0-9a-f]{32}$/.test(row.stepId) &&
            rows.findIndex(other => other.stepId === row.stepId) === i ? row.stepId : newProjectId(),
        }));
    } catch {
      /* start with the first endpoint */
    }
    return project.endpoints[0] ? [first(project.endpoints[0].id)] : [];
  });
  const [report, setReport] = useState<{ text: string; index: number; fail?: boolean }[]>([]),
    [notice, setNotice] = useState('');
  const stepList = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  function change(next: Step[]) {
    setSteps(next);
    resetReport();
  }
  function patch(i: number, value: Partial<Step>) {
    change(steps.map((s, j) => (j === i ? { ...s, ...value } : s)));
  }
  const confirm = useConfirmation();
  const [batch, setBatch] = useState<CaseRow[]>([]);
  const [chosen, setChosen] = useState<number[]>([]);
  const [filter, setFilter] = useState('');
  const readGeneration = useRef(0);
  const [dataset, setDataset] = useState('');
  const casePicker = useRef<HTMLDetailsElement>(null);
  const [invalidBatch, setInvalidBatch] = useState(false);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<number[]>([]);
  const [retryRows, setRetryRows] = useState<number[]>([]);
  const [snapshot, setSnapshot] = useState<Summary>();
  const [previous, setPrevious] = useState<Summary>();
  const [archived, setArchived] = useState<{ name: string; report: Summary }>();
  const lastSession = useRef<{ name: string; report: Summary } | undefined>(undefined);
  const [receipt, setReceipt] = useState('');
  const [baselineLabel, setBaselineLabel] = useState('');
  const [candidateLabel, setCandidateLabel] = useState('');
  const [baseline, setBaseline] = useState<ReportPreview>();
  const [candidate, setCandidate] = useState<ReportPreview>();
  const [comparison, setComparison] = useState<string[]>([]);
  const comparisonPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (candidate) comparisonPanel.current?.scrollIntoView({ block: 'start' });
  }, [candidate]);
  const [paused, setPaused] = useState(false);
  const resume = useRef<(() => void) | null>(null);
  const userPaused = useRef(false);
  const actions = useRef<HTMLDivElement>(null);
  const endpointIndex = useMemo(() => new Map(project.endpoints.map(endpoint => [endpoint.id, endpoint])), [project.endpoints]);
  const selection = useMemo(() => new Set(chosen), [chosen]);
  const retries = useMemo(() => new Set(retryRows), [retryRows]);
  const cases = useMemo(() => batch.length ? batch.filter(row => selection.has(row.index)) : [singleCase], [batch, selection]);
  const log = usePageSlice(report, dataset, 25);
  const total = cases.length * steps.length;
  const environmentName = environment?.name || '项目默认';
  const plan = useMemo(() => regressionPlan(project, environment, steps, cases, draftId),
    [project, environment, steps, cases, draftId]);
  const hosts = [...new Set(plan.flatMap(step => step.hosts))];
  const writes = plan.filter(step => step.write).map(step => '步骤 ' + step.number + ' · ' + step.title);
  const live = useRef(plan);
  live.current = plan;
  useEffect(() => {
    onSession({ cases: batch.length, report: !!snapshot, comparison: !!baseline, reading });
  }, [batch.length, snapshot, baseline, reading, onSession]);
  function resetReport() {
    setReport([]); setFailed([]); setRetryRows([]); setSnapshot(undefined); setCandidate(undefined); setComparison([]); setNotice(''); setReceipt('');
  }
  function unpause() {
    userPaused.current = false; setPaused(false); resume.current?.(); resume.current = null;
  }
  useEffect(() => {
    if (lastSession.current) setArchived(lastSession.current);
    lastSession.current = undefined;
    resetReport(); setPrevious(undefined); setBaselineLabel(''); setCandidateLabel(''); setBaseline(undefined); setBatch([]); setDataset(''); setInvalidBatch(false);
    setReading(false);
    return () => { readGeneration.current++; active.current?.abort(); resume.current?.(); };
  }, [project.id, environment?.id]);
  async function readCases(file: File) {
    const revision = ++readGeneration.current;
    setReading(true); resetReport(); setBatch([]); setDataset(''); setInvalidBatch(true);
    try {
      const { text } = await readText(file, { maxBytes: fileLimit });
      if (revision !== readGeneration.current) return;
      const rows = parseCases(text, /\.json$/i.test(file.name) ? 'json' : 'csv');
      setChosen(rows.map(r=>r.index)); setBatch(rows); setDataset(file.name); setInvalidBatch(false);
    } catch (error) { if (revision === readGeneration.current) setNotice((error as Error).message); }
    finally { if (revision === readGeneration.current) setReading(false); }
  }
  function compare(source: ReportPreview, target: ReportPreview) {
    setFilter('');
    setCandidate(target);
    if (!source.run || !target.run) {
      setComparison(['摘要版本不兼容。仅并列显示版本、时间和记录数，不判断运行结果。']);
      return;
    }
    const { changes, crossEnvironment, unmatched, duplicates, comparable } = compareRuns(source.run, target.run);
    setComparison(['可对照 ' + comparable + ' 步。', ...(crossEnvironment ? ['两份报告来自不同环境，请核对后再判断。'] : []),
      ...(unmatched.some(Boolean) ? ['缺少 _caseId，基准有 ' + unmatched[0] + ' 步、待查有 ' + unmatched[1] + ' 步未配对。'] : []),
      ...duplicates,
      ...changes.length ? changes : comparable ? ['已对照的步骤状态与规则一致。'] : []]);
  }
  async function readReport(file: File, asBaseline: boolean) {
    const revision = ++readGeneration.current;
    setReading(true); setNotice('');
    try {
      const run = inspectReport((await readText(file, { maxBytes: fileLimit })).text);
      if (revision !== readGeneration.current) return;
      if (asBaseline) {
        setBaseline(run);
        setBaselineLabel(file.name);
        if (candidate) compare(run,candidate);
      } else if (baseline) {
        setCandidateLabel(file.name);
        compare(baseline, run);
      }
    } catch { if (revision !== readGeneration.current) return; setNotice('报告无效或不属于同一项目和集合，请重新选择。'); }
    finally { if (revision === readGeneration.current) setReading(false); }
  }
  const asPreview = (run: Summary): ReportPreview => ({ version:1, at:run.at, total:run.rows.length, run });
  function compareRecent() {
    if (!previous || !snapshot) return;
    const source = asPreview(previous);
    setBaseline(source);
    setBaselineLabel('上次运行');
    setCandidateLabel('本次运行');
    compare(source, asPreview(snapshot));
  }
  async function run(retry = false) {
    if (invalidBatch || sending || active.current || reading || !canSendHttp() || !steps.length) return;
    const selected = retry ? cases.filter(row => retries.has(row.index)) : cases;
    const limit = selected.length * steps.length;
    if (!limit || limit > runLimit) { setNotice('每次最多发送 ' + runLimit + ' 个请求。请减少步骤或用例。'); return; }
    const panel = actions.current?.closest<HTMLDetailsElement>('.api-regression');
    const prior = snapshot ?? lastSession.current?.report;
    const outgoing = regressionPlan(project, environment, steps, selected, draftId, prior);
    const hasDraft = outgoing.some(step => step.dirty);
    const writes = outgoing.filter(step => step.write);
    if (batch.length || writes.length || hasDraft || retry) {
      const body = panel?.querySelector('.floating-details-body');
      const before = body?.scrollTop ?? 0;
      const focus = document.activeElement;
      let inspectDraft = false;
      const approved = await confirm({
      title: retry ? '重新发送所选失败用例？' : '按已保存的接口运行？',
      detail: <>
        {retry && <strong>所选用例将从第一步开始重新发送。</strong>}
        <p>{environmentName} · {selected.length} 个用例 · 最多 {limit} 个请求</p>
        {hasDraft && <p>本次不包含未保存的接口修改或调试值。</p>}
        {!!writes.length && <strong>{writes.length} 步可能改变远端数据。{retry || prior ? '重新运行会重发写入请求。' : ''}</strong>}
        <ol className="disclosure-scroll" tabIndex={0}>{outgoing.map(step => <li key={step.number}>
          {step.title} · {step.hosts.join('、')} · {step.write ? '可能写入' : '只读'}
          {step.dirty && ' · 有未保存草稿，本次使用已保存版本'}
          {!!step.repeated && ' · 已通过的 ' + step.repeated + ' 次写入将再次执行'}
        </li>)}</ol>
      </>,
      confirm: retry ? '重新发送' : hasDraft ? '按已保存版本运行' : '确认发送',
      alternative: hasDraft && onDraft ? { label: '检查接口草稿', choose: () => { inspectDraft = true; } } : undefined,
      });
      if (inspectDraft) { if (panel) panel.open = false; afterConfirmation(() => onDraft?.()); return; }
      // A native modal automatically dismisses popover=auto. Restore the workspace before updating it.
      if (panel?.isConnected) panel.open = true;
      if (!approved) {
        afterConfirmation(() => {
          if (body) body.scrollTop = before;
          if (focus instanceof HTMLElement && focus.isConnected) focus.focus({preventScroll:true});
        });
        return;
      }
    }
    if (sending || active.current || !canSendHttp() || !actions.current?.isConnected) return;
    if (live.current !== plan) { setNotice('接口、用例或环境已更新，请重新核对后运行。'); return; }
    const controller = new AbortController();
    active.current = controller;
    if (snapshot) setPrevious(snapshot);
    onBusy(true); resetReport(); unpause();
    const failures: number[] = [];
    let sent = 0;
    const rules = steps.map(s => fingerprint(JSON.stringify([s.id, s.status, s.pointer, s.variable, endpointIndex.get(s.id)?.responses])));
    const results: ResultRow[] = selected.flatMap(c => steps.map((s, i) => ({
      caseKey: c.key, step: s.stepId, rule: rules[i], status: 'pending' as const, ms: 0,
    })));
    try {
      outer: for (const [r, row] of selected.entries()) {
        const env: ApiEnvironment = structuredClone(environment || { id: 'run', name: '本次运行', baseUrl: project.baseUrl, variables: [] });
        env.variables.push(...row.fields.map(([key, value]) => ({ key, value, enabled: true })));
        for (const [i, step] of steps.entries()) {
          const at = r * steps.length + i;
          const record = results[at];
          const endpoint = endpointIndex.get(step.id);
          const title = (row.index ? '用例 ' + row.index + ' · ' : '') + '步骤 ' + (i + 1) + ' · ' + outgoing[i].title;
          if (userPaused.current) await new Promise<void>(resolve => { resume.current = resolve; });
          const start = performance.now();
          let reason = '未能构建请求';
          try {
            if (!canSendHttp()) controller.abort();
            controller.signal.throwIfAborted();
            if (!endpoint || (step.status && !/^[1-5]\d\d$/.test(step.status)) ||
              (step.variable && !/^[A-Za-z_]\w*$/.test(step.variable)) || (step.pointer && !step.variable)) {
              reason = '请检查接口、状态码、提取路径和变量名'; throw Error(reason);
            }
            const request = buildApiRequest(project, endpoint, env, endpoint.timeout);
            const origin = new URL(request.url).origin;
            if (origin !== outgoing[i].destinations.get(row.index)) {
              const send = await confirm({ title: '请核对刚解析出的目标主机',
                detail: title + ' · ' + origin + (outgoing[i].write ? ' · 可能写入' : ''),
                confirm: '确认发送', cancel: '停止回归' });
              if (panel?.isConnected) panel.open = true;
              if (!send) controller.abort();
              controller.signal.throwIfAborted();
            }
            reason = '请求结构检查失败';
            const check = await validateRequestSchemas(project, endpoint, env, request.body);
            if (check.state !== 'pass') throw Error(reason);
            if (!canSendHttp()) controller.abort();
            controller.signal.throwIfAborted();
            const id = newProjectId();
            const cancel = () => { void cancelHttp(id).catch(() => {}); };
            controller.signal.addEventListener('abort', cancel, { once: true });
            reason = '请求失败或超时';
            sent++;
            const result = await sendHttp(id, request).finally(() => controller.signal.removeEventListener('abort', cancel));
            record.http = result.status;
            controller.signal.throwIfAborted();
            reason = '响应检查失败';
            const contract = responseContract(endpoint, result);
            const checks = [...contract.checks];
            if (contract.schema !== null) checks.push(result.binary
              ? { name: 'JSON Schema', state: 'skip', detail: '二进制响应' }
              : await validateResponseSchema(contract.schema, contract.body));
            if (step.status || !endpoint.responses.length) {
              const ok = step.status ? Number(step.status) === result.status : result.status >= 200 && result.status < 300;
              checks.push({ name: '预期状态', state: ok ? 'pass' : 'fail', detail: String(result.status) });
            }
            controller.signal.throwIfAborted();
            const summaryText = checks.map(c => c.name + ' ' + { pass: '通过', fail: '失败', skip: '未验证' }[c.state]).join(' · ');
            if (checks.some(c => c.state === 'fail' || (c.name === 'JSON Schema' && c.state === 'skip'))) {
              reason = summaryText; throw Error(reason);
            }
            reason = '无法提取响应变量';
            if (step.variable) env.variables.push({ key: step.variable, value: responseVariable(result.body, step.pointer), enabled: true });
            record.status = 'pass';
            setReport(rows => [...rows, { index: i, text: title + ' · HTTP ' + result.status + ' · ' + summaryText }]);
          } catch {
            if (controller.signal.aborted) {
              record.status = 'cancelled';
              setReport(rows => [...rows, { index: i, text: title + ' · 已停止' +
                (reason === '请求失败或超时' ? '等待。目标服务可能已处理请求，请先核实。' : '') }]);
              break outer;
            }
            record.status = 'fail'; failures.push(row.index);
            for (let j = i + 1; j < steps.length; j++) results[at + j - i].status = 'skip';
            const text = title + ' · 失败 · ' + (record.http ? 'HTTP ' + record.http + ' · ' : '') + reason;
            const skipped = outgoing.slice(i + 1).map(step => ({ index: step.number - 1,
              text: (row.index ? '用例 ' + row.index + ' · ' : '') + '步骤 ' + step.number + ' · ' + step.title + ' · 跳过，前序步骤失败' }));
            setReport(rows => [...rows, { index: i, text, fail: true }, ...skipped]);
            break;
          } finally { record.ms = Math.round(performance.now() - start); }
        }
      }
    } finally {
      active.current = null;
      unpause(); onBusy(false);
      setFailed(failures); setRetryRows(failures);
      const result = summary(project.id, environment?.id ?? 'default', results);
      lastSession.current = { name: environmentName, report: result };
      setSnapshot(result);
      setReceipt(environmentName + ' · ' + regressionReceipt(results, sent, controller.signal.aborted));
    }
  }

  return (
    <FloatingDetails className="devkit-panel api-regression">
      <summary>接口集合回归</summary>
      <div className="regression-control" ref={actions}>
        <div>
          <strong>{environmentName} · {steps.length} 步 · 已保存的接口</strong>
          <small>{cases.length} 个用例 · 最多 {total} 个请求</small>
          {hosts.length > 0 && <small className="regression-host">{hosts[0]}{hosts.length > 1 && ' 等 ' + hosts.length + ' 个目标'}</small>}
        </div>
        {!active.current && <button className="run-button"
          disabled={sending || reading || invalidBatch || !total || !steps.length || total > runLimit || !canSendHttp() || (!window.devkitHttp && !remoteAccess())}
          onClick={() => void run()}>运行 {steps.length} 步</button>}
      {active.current && <div className="regression-actions">
        <span>已记录 {report.length} 步</span>
        <button className="secondary-button" onClick={() => {
          if (paused) unpause();
          else { userPaused.current = true; setPaused(true); }
        }}>{paused ? '继续回归' : '当前步骤后暂停'}</button>
        <button className="secondary-button" onClick={() => { active.current?.abort(); unpause(); }}>停止回归</button>
      </div>}
      </div>
      {archived && <details>
        <summary>上次环境「{archived.name}」的只读报告 · {archived.report.rows.length} 步</summary>
        <span>{new Date(archived.report.at).toLocaleString()}</span>
        <button type="button" className="text-button" onClick={() => void saveText(JSON.stringify(archived.report, null, 2),
          'api-regression-' + localFileTimestamp(new Date(archived.report.at)) + '.json').then(setNotice).catch(error => setNotice(String(error)))}>
          导出上次环境 JSON 摘要
        </button>
      </details>}
      <fieldset disabled={sending || reading}>
        <details ref={casePicker} className="regression-import">
          <summary>{dataset ? `用例文件 · ${cases.length} / ${batch.length} 个用例 · ${dataset}` : '用例文件 · CSV 或 JSON · 1 MiB / 200 行'}</summary>
          <p>选择 CSV 或 JSON 对象数组。列名作为变量。可用 _caseId 对齐用例，缺少编号时仅显示当次结果。最多 1 MiB、200 行、500 个请求。数据仅用于本次会话。</p>
          <RegressionFile label="用例文件" accept=".csv,.json" onRead={readCases} />
          {invalidBatch && !reading && <button className="text-button" onClick={() => {
            setInvalidBatch(false); resetReport();
            focusVisible(casePicker.current?.querySelector('.file-pick-button'));
          }}>取消导入，恢复单次运行</button>}
          {!!batch.length && <>
            <details>
              <summary>本次选择 {cases.length} / {batch.length} 个用例</summary>
              <button className="text-button" onClick={() => { resetReport(); setChosen(cases.length === batch.length ? [] : batch.map(r=>r.index)); }}>
                {cases.length === batch.length ? '清空选择' : '选择全部用例'}
              </button>
              <div className="regression-results">{batch.map(row => <label key={row.index}>
                <input type="checkbox" checked={selection.has(row.index)} onChange={event => {
                  resetReport(); setChosen(event.target.checked ? [...chosen, row.index] : chosen.filter(n => n !== row.index));
                }} /> 用例 {row.index} {row.key.startsWith('row-') ? '' : ' · ' + row.key.slice(0,8)}
              </label>)}</div>
            </details>
            <p>变量名　{batch[0].fields.map(([key]) => key).join('、') || '无'}</p>
            <button className="text-button" onClick={() => {
              setBatch([]); setDataset(''); resetReport();
              focusVisible(casePicker.current?.querySelector('.file-pick-button'));
            }}>清除用例</button>
          </>}
        </details>
        {!!batch.length && <p className="regression-budget" role="status">
          {cases.length} 个用例 × {steps.length} 步，最多 {total} 个请求。{writes.length ? '可能写入的步骤有 ' + writes.join('、') : ''}
          {total > runLimit && `已超过 500 个请求上限 ${total - runLimit} 个，请减少步骤或用例。`}
        </p>}
        <div className="regression-actions">
          <strong>请求步骤 · {steps.length}/50</strong>

          <button
            className="secondary-button"
            disabled={!project.endpoints.length || steps.length >= 50}
            onClick={() => {
              change([...steps, first(project.endpoints[0].id)]);
              requestAnimationFrame(() => stepList.current?.lastElementChild?.querySelector('select')?.focus());
            }}
          >
            追加接口
          </button>
          <button
            className="secondary-button"
            disabled={!steps.length}
            onClick={() => {
              try {
                localStorage.setItem(storageKey, JSON.stringify(steps));
                setNotice('回归步骤已保存到此设备');
              } catch (e) {
                setNotice(String(e));
              }
            }}
          >
            保存回归步骤
          </button>
        </div>
        <div className="regression-steps" ref={stepList}>
          {steps.map((s, i) => (
            <div className="devkit-fields regression-step" key={s.stepId}>
              <label>
                步骤 {i + 1}
                <select value={s.id} onChange={(e) => patch(i, { id: e.target.value })}>
                  {!project.endpoints.some((e) => e.id === s.id) && <option value={s.id}>接口已移除</option>}
                  {project.endpoints.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.method} · {e.name}
                    </option>
                  ))}
                </select>
                {plan[i].dirty && <small className="regression-draft">有未保存草稿 · 本次使用已保存版本</small>}
              </label>
              <label>
                预期状态码
                <TextInput
                  placeholder="按接口定义"
                  value={s.status}
                  maxLength={3}
                  onChange={(e) => patch(i, { status: e.target.value })}
                />
              </label>
              <label>
                提取响应字段
                <TextInput
                  placeholder="/data/id"
                  value={s.pointer}
                  onChange={(e) => patch(i, { pointer: e.target.value })}
                />
              </label>
              <label>
                存为变量
                <TextInput
                  placeholder="projectId"
                  value={s.variable}
                  onChange={(e) => patch(i, { variable: e.target.value })}
                />
              </label>
              <button className="text-button" onClick={() => change(steps.filter((_, j) => j !== i))}>
                移除步骤
              </button>
            </div>
          ))}
        </div>
      </fieldset>
      {notice && <p role="status">{notice}</p>}
      {receipt && <p role="status">{receipt}</p>}
      {!!report.length && <strong>本次运行 · 已记录 {report.length} 步</strong>}
      <ResultPager page={log.page} pages={log.pages} onPage={log.onPage} label="回归记录分页" jumpLabel="跳转到运行记录页" />
      {!!report.length && <ol start={log.start + 1} aria-label="回归运行记录" aria-live="polite" className="regression-results">
        {log.items.map((r, i) => <li key={log.start + i}>{r.text}
          {r.fail && <button type="button" className="text-button" disabled={sending} onClick={() => {
            const step = stepList.current?.children[r.index];
            step?.scrollIntoView({ block: 'center' });
            step?.querySelector('select')?.focus({ preventScroll: true });
          }}>核对步骤 {r.index + 1}</button>}
        </li>)}
      </ol>}
      {!batch.length && !!failed.length && !active.current && <button className="secondary-button"
        disabled={sending || reading || !canSendHttp()} onClick={() => void run(true)}>从第一步重跑</button>}
      {batch.length > 0 && failed.length > 0 && !active.current && <fieldset disabled={sending || reading}>
        <legend>失败用例 · 已选 {retryRows.length} / {failed.length}</legend>
        <div className="regression-actions">
          <button className="text-button" onClick={() => setRetryRows(retryRows.length === failed.length ? [] : failed)}>
            {retryRows.length === failed.length ? '清空选择' : '选择全部失败用例'}
          </button>
          <button className="secondary-button" disabled={!retryRows.length || !canSendHttp()} onClick={() => void run(true)}>重跑所选</button>
        </div>
        <div className="regression-retry">{failed.map(i => <label key={i}>
          <input type="checkbox" checked={retries.has(i)} onChange={e => setRetryRows(e.target.checked ? [...retryRows, i] : retryRows.filter(n => n !== i))} />
          用例 {i}
        </label>)}</div>
      </fieldset>}
      {snapshot && <>
        <small>导出仅含脱敏标识、状态和耗时。桌面可选保存位置，网页使用浏览器下载目录。</small>
        <div className="regression-actions">
          {(['json', 'xml', 'txt'] as const).map(type => <button key={type} className="secondary-button"
            onClick={() => {
              const content = type === 'json' ? JSON.stringify(snapshot, null, 2) : type === 'xml' ? junit(snapshot) :
                snapshot.rows.map(r => [r.caseKey, r.step, outcome[r.status], r.http, r.ms + ' ms'].join(' · ')).join('\n');
              void saveText(content, 'api-regression-' + localFileTimestamp(new Date(snapshot.at)) + '.' + type)
                .then(setNotice).catch(e => setNotice(String(e)));
            }}>{type === 'json' ? '导出 JSON 摘要' : type === 'xml' ? '导出 JUnit' : '导出运行报告'}</button>)}
        </div>
      </>}
      <details className="regression-import regression-reports">
        <summary>载入回归摘要{baseline && (candidate || snapshot) ? ' · 比较两次回归' : ''}</summary>
        <fieldset disabled={reading || sending}>
          {previous && snapshot && <button className="secondary-button" onClick={compareRecent}>比较最近两次运行</button>}
          <div className="regression-pair" ref={comparisonPanel} aria-label="摘要预览">
            <section>
              {baseline && <ReportSource label="基准" report={baseline} name={baselineLabel} />}
              <RegressionFile label="基准 JSON 摘要" onRead={file => readReport(file, true)} />
            </section>
            {baseline && <section>
              {candidate && <ReportSource label="待查" report={candidate} name={candidateLabel} />}
              <div className="regression-compare">
                <RegressionFile label="待比较 JSON 摘要" onRead={file => readReport(file, false)} />
                {snapshot && <button className="secondary-button" onClick={() => {
                  try {
                    setNotice('');
                    setCandidateLabel('本次运行');
                    compare(baseline, asPreview(snapshot));
                  } catch (error) { setComparison([]); setNotice((error as Error).message); }
                }}>与本次运行比较</button>}
              </div>
            </section>}
          </div>
        </fieldset>
        {comparison.some(line => line.includes(' · ')) && <label>显示差异
          <select value={filter} onChange={e=>setFilter(e.target.value)}>
            <option value="">全部</option>
            {Array.from(new Set(comparison.filter(line=>line.includes(' · ')).map(line=>line.split(' · ')[0]))).map(kind =>
              <option key={kind}>{kind}</option>)}
          </select>
        </label>}
        {!!comparison.length && <ul aria-live="polite" className="regression-results">
          {comparison.filter(text=>!filter || !text.includes(' · ') || text.startsWith(filter + ' · ')).map((text, i) => <li key={i}>{text}</li>)}
        </ul>}
      </details>

    </FloatingDetails>
  );
}
