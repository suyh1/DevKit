import { Modal } from './project-components';
import { ArrowLeft, ChevronRight, FileJson, Files, ListChecks, Plus } from 'lucide-react';
import './recipes.css';
import { TaskBeam } from './SurfaceEffects';
import { useBeforeUnload, useConfirmation } from './Confirmation';
import { TextInput, TextArea } from './TextControl';
import { useEffect, useRef, useState } from 'react';
import { defaultOptions, tools, type ToolId } from './tools';
import { encodeLocalRecipe, identifyStep, readLocalRecipe, recipeConflict, recipeCopyName, recipePrefix as prefix,
  reviseSteps, targetIndex, type RecipeCase, type RecipeStep, type SavedRecipe } from './recipe-library';
import ToolOptions from './ToolOptions';
import { MotionDetails, MotionButton } from './Motion';
import { copyText } from './motion-primitives';

import { allowed, decodeRecipe, encodeRecipe, outputName, runFileBatch, type Step, type BatchItem } from './recipe-exchange';
import { createRecipeExecutor } from './recipe-worker';
import { readText, saveBlob, saveText } from './files';
import { localFileTimestamp } from '../shared/file-timestamp.mjs';

const previewLimit = 8192;
const previewLength = (text: string) =>
  text.length > previewLimit ? `（预览前 ${previewLimit.toLocaleString()} / 共 ${text.length.toLocaleString()} 字符）` : '';
const makeStep = (tool: ToolId) => identifyStep({ tool, options: { ...defaultOptions[tool] } });
const label = (id: ToolId) => tools.find((t) => t.id === id)!.name;

type Scene = 'editor' | 'files' | 'batch' | 'samples';
const titles = { editor: '工具处理流程', files: '流程文件', batch: '批量处理', samples: '流程回归样例' };

export default function ToolRecipes({ input }: { input: string }) {
  const [open, setOpen] = useState<boolean>();
  return (
    <>
      <button className="text-button recipe-trigger" onClick={() => setOpen(true)}>
        工具处理流程
      </button>
      {open !== undefined && <RecipePanel input={input} open={open} close={() => setOpen(false)} />}
    </>
  );
}

function RecipePanel({ input, open, close }: { input: string; open: boolean; close: () => void }) {
  const [failedCases, setFailedCases] = useState<Set<number>>(new Set());
  const [cases, setCases] = useState<RecipeCase[]>([]);
  const [steps, setSteps] = useState(() => [makeStep('json')]);
  const [baseline, setBaseline] = useState<SavedRecipe>({ name: '', raw: null, steps, cases });
  const [affected, setAffected] = useState<Set<number>>(new Set());
  const [name, setName] = useState(''),
    [names, setNames] = useState<string[]>([]);
  const [report, setReport] = useState<{ name: string; input: string; output: string; error?: string }[]>([]);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const [stepIndex, selectStep] = useState(0);
  const [caseIndex, selectCase] = useState(0);
  const [scene, switchScene] = useState<Scene>('editor');
  const [caseResults, setCaseResults] = useState<string[]>([]);
  const [filename, setFilename] = useState('');
  const stepType = useRef<HTMLSelectElement>(null);
  const caseInput = useRef<HTMLTextAreaElement>(null);
  const binding = useRef<HTMLSelectElement>(null);
  const addSample = useRef<HTMLButtonElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const queue = useRef<HTMLInputElement>(null),
    recipeFile = useRef<HTMLInputElement>(null);
  const confirm = useConfirmation();
  const back = () => {
    switchScene('editor');
    setMessage('');
    requestAnimationFrame(() => actions.current?.querySelector<HTMLButtonElement>('[data-scene="' + scene + '"]')?.focus());
  };
  function visit(next: Scene) {
    switchScene(next);
    setMessage('');
    requestAnimationFrame(() =>
      (next === 'samples'
        ? caseInput.current || addSample.current
        : actions.current?.querySelector<HTMLButtonElement>('[data-start]')
      )?.focus(),
    );
  }
  const [batchRunning, setBatchRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const pause = useRef(false);
  const resume = useRef<(() => void) | undefined>(undefined);
  function togglePause(value: boolean) {
    pause.current = value;
    setPaused(value);
    if (!value) {
      resume.current?.();
      resume.current = undefined;
    }
  }
  const interrupted = useRef(false);
  const cancel = useRef<(() => void) | undefined>(undefined);
  useEffect(
    () => () => {
      interrupted.current = true;
      resume.current?.();
      cancel.current?.();
    },
    [],
  );
  function refresh() {
    try {
      setNames(
        Object.keys(localStorage)
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length))
          .sort(),
      );
    } catch {
      setMessage('本地存储不可用。');
    }
  }
  useEffect(() => {
    if (!open) return;
    refresh();
    function changed(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(prefix)) refresh();
    }
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [open]);
  const [batch, setBatch] = useState<BatchItem[]>([]);
  const [batchSaved, setBatchSaved] = useState(false);
  const [batchStale, setBatchStale] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [pending, setPending] = useState<Step[]>();
  const successes = batch.filter((item) => item.output !== undefined).length;
  const unsavedBatch = !batchSaved && successes > 0;
  const dirty = steps !== baseline.steps || name.trim() !== baseline.name || cases !== baseline.cases;
  const unbound = cases.filter(item => targetIndex(steps, item) < 0).length;
  useBeforeUnload(dirty || unsavedBatch);
  function change(next: RecipeStep[]) {
    const revision = reviseSteps(steps, next, cases);
    setSteps(next);
    setCases(revision.updated);
    setAffected(new Set([...affected, ...revision.affected]));
    if (batch.length) setBatchStale(true);
    setFailedCases(new Set());
    setCaseResults([]);
    setMessage('');
    setReport([]);
  }
  function install(next: RecipeStep[], checks: RecipeCase[], key: string, raw: string | null) {
    setSteps(next);
    setCases(checks);
    setName(key);
    setBaseline({ name: key, raw, steps: raw === null ? [] : next, cases: checks });
    setPending(undefined);
    selectCase(0);
    selectStep(0);
    setBatch([]);
    setBatchSaved(false);
    setBatchStale(false);
    setFailedCases(new Set());
    setAffected(new Set());
    setCaseResults([]);
    setReport([]);
    switchScene('editor');
    requestAnimationFrame(() => stepType.current?.focus());
  }
  async function save(loading?: string) {
    try {
      const read = (key: string) => localStorage.getItem(prefix + key);
      let key = name.trim();
      const copyName = recipeCopyName(key, value => read(value) !== null);
      if (!key || key === loading) key = copyName;
      let previous = read(key);
      const conflict = recipeConflict(key, previous, baseline);
      if (conflict) {
        let copy = false;
        if (!(await confirm({
          title: conflict === 'changed' ? '已存流程已在别处更改' : '已有同名流程',
          detail: <><strong>{key}</strong><p>本次保存包含 {steps.length} 步和 {cases.length} 条样例。
            {previous === null ? '原流程已被删除。' : '覆盖将替换已保存的步骤、参数与回归样例。'}</p></>,
          confirm: previous === null ? '重新保存' : '覆盖已存流程', cancel: '取消',
          alternative: previous !== null ? { label: '另存副本', choose: () => { copy = true; } } : undefined,
        }))) return false;
        if (copy) { key = copyName; previous = null; }
      }
      const raw = encodeLocalRecipe(steps, cases);
      if (read(key) !== previous) throw new Error('流程再次更改，请核对后重试。');
      localStorage.setItem(prefix + key, raw);
      setBaseline({ name: key, raw, steps, cases });
      setName(key);
      refresh();
      setMessage('已保存「' + key + '」· ' + cases.length + ' 条样例');
      return true;
    } catch {
      setMessage('未能保存流程，编辑稿已保留。请检查同名流程或本机存储空间后重试。');
      return false;
    }
  }
  async function canReplace(count: number, key?: string) {
    if (key && !dirty && !unsavedBatch) return true;
    let keep = false;
    const verb = key ? '载入' : '导入';
    if (!(await confirm({
      title: key ? '载入「' + key + '」？' : '替换当前编辑的流程？',
      detail: <>
        <strong>{name.trim() || '未命名流程'}{dirty ? ' · 未保存' : ''}</strong>
        <p>当前 {steps.length} 步将替换为 {count} 步，清空 {cases.length} 条回归样例和 {successes} 份批量结果。</p>
        {dirty && (!name.trim() || name.trim() === key) && <p>保存时将为当前草稿创建独立副本。</p>}
        {unsavedBatch && <p>保存时将先另存结果与清单 ZIP。取消另存会保留当前内容。</p>}
      </>,
      confirm: dirty || unsavedBatch ? '放弃并' + verb : '替换流程', cancel: '取消',
      alternative: dirty || unsavedBatch ? { label: '保存当前并' + verb, choose: () => { keep = true; } } : undefined,
    }))) return false;
    if (keep && unsavedBatch && !(await saveCollection())) return false;
    return !keep || !dirty || await save(key);
  }
  async function load(key: string) {
    if (!key) return;
    try {
      const raw = localStorage.getItem(prefix + key);
      if (!raw) throw Error('未找到流程，请重新选择。');
      const saved = readLocalRecipe(raw);
      if (!(await canReplace(saved.steps.length, key))) return;
      if (localStorage.getItem(prefix + key) !== raw) throw Error('要载入的流程已更改，请重新选择。');
      install(saved.steps, saved.cases, key, raw);
      setMessage('已载入「' + key + '」');
    } catch (error) {
      setMessage('未能载入，当前编辑稿已保留。' + String(error));
    }
  }
  async function importRecipe(file: File) {
    setBusy(true);
    setPending(undefined);
    try {
      setFilename(file.name);
      setPending(decodeRecipe((await readText(file, { maxBytes: 65536 })).text));
      setMessage('核对步骤后再替换当前流程。不会导入输入、样例或已存流程。');
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function runBatch(retryIndex?: number) {
    if (busy || (batchStale && retryIndex !== undefined)) return;
    if (retryIndex === undefined && !(await clearCollection())) return;
    const { execute, close } = createRecipeExecutor();
    cancel.current = close;
    interrupted.current = false;
    setBusy(true);
    setBatchRunning(true);
    setReport([]);
    setMessage('');
    setBatchSaved(false);
    setBatchStale(false);
    if (retryIndex === undefined) setBatch([]);
    try {
      const items = await runFileBatch(
        selectedFiles,
        steps,
        async (file) => (await readText(file, { maxBytes: 2_000_000 })).text,
        execute,
        () => interrupted.current,
        setBatch,
        {
          previous: retryIndex === undefined ? undefined : batch,
          retryIndex,
          beforeFile: async () => {
            if (pause.current)
              await new Promise<void>((resolve) => {
                resume.current = resolve;
              });
          },
        },
      );
      setMessage(
        (interrupted.current ? '已取消。' : '') +
          '已处理 ' +
          items.length +
          ' 份，失败 ' +
          items.filter((item) => item.error).length +
          ' 份。',
      );
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      close();
      cancel.current = undefined;
      togglePause(false);
      setBatchRunning(false);
      setBusy(false);
    }
  }
  async function saveCollection() {
    if (busy) return false;
    setBusy(true);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      for (const item of batch) if (item.output !== undefined) zip.file(outputName(item.index, item.filename), item.output);
      zip.file(
        '处理清单.json',
        JSON.stringify(
          batch.map(({ index, filename, stage, error }) => ({
            filename,
            stage,
            error,
            result: error ? undefined : outputName(index, filename),
          })),
          null,
          2,
        ),
      );
      const message = await saveBlob(await zip.generateAsync({ type: 'blob' }), '工具流程结果-' + localFileTimestamp() + '.zip');
      setMessage(message);
      if (message === '已取消保存') return false;
      setBatchSaved(true);
      return true;
    } catch (error) {
      setMessage((error as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function clearCollection() {
    if (!unsavedBatch) return true;
    let keep = false;
    if (!(await confirm({
      title: '替换上次批量结果？', detail: '还有 ' + successes + ' 份结果没有另存，继续将清空结果和处理清单。',
      confirm: '放弃并继续', cancel: '取消', alternative: { label: '另存 ZIP 并继续', choose: () => { keep = true; } },
    }))) return false;
    return !keep || await saveCollection();
  }
  async function run(regression = false, subset?: Set<number>) {
    if (busy || (regression && unbound)) return;
    const { execute, close } = createRecipeExecutor();
    cancel.current = close;
    const failures = new Set<number>(subset ? failedCases : []);
    const results = [];
    interrupted.current = false;
    const notices: string[] = subset ? [...caseResults] : [];
    setBusy(true);
    if (!regression) setReport([]);
    setMessage('');
    try {
      let retained = 0;
      for (const [index, test] of (regression ? cases : [{ input, expected: '' }]).entries()) {
        if (interrupted.current) break;
        if (subset && !subset.has(index)) continue;
        failures.delete(index);
        let value = test.input;
        const destination = targetIndex(steps, test);
        for (const [si, step] of steps.entries()) {
          try {
            const output = await execute(step, value);
            if (!regression) {
              if ((retained += output.length) > 8_000_000) throw new Error('中间结果合计超过 8,000,000 字符，请分段运行流程。');
              results.push({ name: label(step.tool), input: value, output });
            }
            value = output;
            if (regression && si === destination) {
              let mismatch = 0;
              if (output !== test.expected) {
                failures.add(index);
                while (mismatch < output.length && output[mismatch] === test.expected[mismatch]) mismatch++;
              }
              notices[index] =
                '样例 ' +
                (index + 1) +
                ' · 步骤 ' +
                (si + 1) +
                ' ' +
                label(step.tool) +
                (output === test.expected
                  ? ' · 通过'
                  : ' · 第 ' +
                    (mismatch + 1) +
                    ' 位起不一致，预期 ' +
                    JSON.stringify(test.expected.slice(mismatch, mismatch + 80)) +
                    '，实际 ' +
                    JSON.stringify(output.slice(mismatch, mismatch + 80)));
              break;
            }
          } catch (error) {
            results.push({ name: label(step.tool), input: value, output: '', error: String(error) });
            if (regression) failures.add(index);
            if (regression)
              notices[index] = '样例 ' + (index + 1) + ' · 步骤 ' + (si + 1) + ' ' + label(step.tool) + ' · ' + String(error);
            break;
          }
        }
      }
      if (regression && !interrupted.current) {
        setFailedCases(failures);
        setCaseResults(notices);
        setAffected(new Set());
        if (failures.size) selectCase([...failures][0]);
        const count = notices.filter(Boolean).length;
        setMessage(`${count - failures.size} 项通过 · ${failures.size} 项失败` +
          (count < cases.length ? ' · ' + (cases.length - count) + ' 项未运行' : ''));
      } else if (interrupted.current) {
        setMessage('已取消流程。');
      } else {
        const index = results.length - 1;
        if (index >= 0) selectStep(index);
        setMessage(results[index]?.error ? '步骤 ' + (index + 1) + ' 执行失败' : '已完成 ' + results.length + ' 步');
      }
      if (!regression) setReport(results);
    } finally {
      close();
      cancel.current = undefined;
      setBusy(false);
    }
  }
  const step = steps[stepIndex],
    test = cases[caseIndex],
    result = report[stepIndex];
  function editCases(next: RecipeCase[], current = caseIndex) {
    setCases(next);
    setAffected(next.length === cases.length ? new Set([...affected, current]) : new Set());
    selectCase(current);
    setFailedCases(new Set());
    setCaseResults([]);
    setMessage('');
  }
  function patchCase(value: Partial<RecipeCase>) {
    editCases(cases.map((c, i) => (i === caseIndex ? { ...c, ...value } : c)));
  }
  async function chooseFiles(files: File[]) {
    if (!files.length) return;
    if (files.length > 50 || files.reduce((n, file) => n + file.size, 0) > 16 * 1024 * 1024) {
      setMessage('请选择 1 至 50 个文本文件，总计最多 16 MiB。原队列已保留。');
      return;
    }
    if (!(await clearCollection())) return;
    setSelectedFiles(files);
    setBatch([]);
    setBatchStale(false);
    setBatchSaved(false);
    setMessage('');
  }
  async function replace() {
    if (!pending || !(await canReplace(pending.length))) return;
    install(pending.map(identifyStep), [], '', null);
    setMessage('已导入编辑稿，请核对步骤后再运行。');
  }
  function reviewSample(index: number) {
    switchScene('samples');
    selectCase(index);
    requestAnimationFrame(() => binding.current?.focus());
  }
  async function reviseStep(replacement?: ToolId) {
    if (replacement === step.tool) return;
    const next = replacement
      ? steps.map((item, i) => i === stepIndex ? makeStep(replacement) : item)
      : steps.filter((_, i) => i !== stepIndex);
    const revision = reviseSteps(steps, next, cases);
    const verb = replacement ? '替换' : '移除';
    if (revision.affected.length && !(await confirm({
      title: verb + '第 ' + (stepIndex + 1) + ' 步后如何检查？',
      detail: <>
        <strong>{label(step.tool)}{replacement && ' → ' + label(replacement)}</strong>
        <p>共 {cases.length} 条样例，其中 {revision.affected.length} 条受影响。请核对预期值，再重新运行。</p>
        <div className="confirm-affected">
          <ul>
            {revision.affected.map(i => {
              const item = cases[i], before = targetIndex(steps, item), after = targetIndex(next, item);
              return <li key={i}>样例 {i + 1} · {item.stepId === undefined ? '仍验证最终输出'
                : after < 0 ? '待绑定，请重新指定验证位置'
                : label(next[after].tool) + ' · 第 ' + (before + 1) + ' 步' +
                  (before === after ? '，序号不变' : ' → 第 ' + (after + 1) + ' 步')}</li>;
            })}
          </ul>
        </div>
        {!!revision.unbound.length && <p>重新指定 {revision.unbound.length} 条样例的验证位置后，才能运行回归。</p>}
      </>,
      confirm: verb + '并检查样例', cancel: '取消',
    }))) return;
    change(next);
    selectStep(Math.min(next.length - 1, stepIndex));
    if (revision.affected.length) reviewSample(revision.unbound[0] ?? revision.affected[0]);
    else requestAnimationFrame(() => stepType.current?.focus());
  }
  async function remove() {
    const key = name.trim();
    let previous: string | null;
    try { previous = localStorage.getItem(prefix + key); }
    catch { setMessage('无法读取已存流程。'); return; }
    if (
      !(await confirm({
        title: '删除流程',
        detail: (
          <>
            <strong>{key}</strong>
            <p>只删除本机保存的流程，当前编辑内容会保留。</p>
          </>
        ),
        confirm: '删除流程',
        cancel: '取消',
      }))
    )
      return;
    try {
      if (localStorage.getItem(prefix + key) !== previous) {
        setMessage('已存流程刚刚被更改，请核对后重试。');
        return;
      }
      localStorage.removeItem(prefix + key);
      if (baseline.name === key) setBaseline({ name: '', raw: null, steps: [], cases: [] });
      refresh();
      setMessage('已删除保存的流程。');
      requestAnimationFrame(() => stepType.current?.focus());
    } catch {
      setMessage('无法删除，浏览器会话未授权访问本机存储。');
    }
  }
  if (!open) return null;
  const editor = (
    <>
      <div className="recipe-library">
        <label>
          已存流程
          <select value="" onChange={(e) => void load(e.target.value)}>
            <option value="">载入流程…</option>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <div className="recipe-save">
          <label>
            流程名称{dirty && ' · 未保存'}
            <TextInput maxLength={80} value={name} placeholder="未命名流程" onChange={(e) => setName(e.target.value)} />
          </label>
          <button
            className="secondary-button"
            disabled={!name.trim()}
            onClick={() => void save()}
          >
            保存流程
          </button>
          {names.includes(name.trim()) && (
            <button className="text-button" onClick={() => void remove()}>
              删除已存流程
            </button>
          )}
        </div>
      </div>
      <div className="recipe-split">
        <div className="recipe-index">
          <div className="recipe-row">
            <strong>步骤 · {steps.length} / 12</strong>
            <button
              className="text-button"
              disabled={steps.length >= 12}
              onClick={() => {
                change([...steps, makeStep('json-path')]);
                selectStep(steps.length);
                requestAnimationFrame(() => stepType.current?.focus());
              }}
            >
              <Plus size={14} />
              追加步骤
            </button>
          </div>
          <StepList
            className="recipe-steps"
            items={steps.map((s, i) => label(s.tool) + (report[i] ? (report[i].error ? ' · 失败' : ' · 完成') : ''))}
            name="选择步骤"
            selected={stepIndex}
            select={selectStep}
          />
        </div>
        <section className="recipe-step" aria-label={`步骤 ${stepIndex + 1}`}>
          <header>
            <label>
              <span className="recipe-step-label">步骤 {stepIndex + 1}</span>
              <select
                value={step.tool}
                ref={stepType}
                data-modal-focus
                onChange={(e) => void reviseStep(e.target.value)}
              >
                {allowed.map((id) => (
                  <option key={id} value={id}>
                    {label(id)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="text-button"
              aria-label={`移除步骤 ${stepIndex + 1}`}
              disabled={steps.length === 1}
              onClick={() => void reviseStep()}
            >
              移除此步
            </button>
          </header>
          <ToolOptions
            key={step.id}
            toolId={step.tool}
            options={step.options}
            busy={busy}
            onChange={(key, value) =>
              change(steps.map((s, i) => (stepIndex === i ? { ...s, options: { ...s.options, [key]: value } } : s)))
            }
          />
          {result && (
            <MotionDetails key={stepIndex + '-result'} className="workbench-disclosure recipe-result">
              <summary>
                {stepIndex + 1}. {result.name} · {result.error ? '失败' : '完成'}
              </summary>
              <div className="recipe-result-values disclosure-scroll">
                <figure>
                  <figcaption>输入{previewLength(result.input)}</figcaption>
                  <pre>{result.input.slice(0, previewLimit)}</pre>
                </figure>
                <figure>
                  <figcaption>
                    {result.error ? '错误' : '输出'}
                    {previewLength(result.output)}
                  </figcaption>
                  {result.error && <p className="task-error">{result.error}</p>}
                  <pre>{result.output.slice(0, previewLimit)}</pre>
                </figure>
              </div>
              {!result.error && (
                <MotionButton
                  variant="copy"
                  className="secondary-button"
                  aria-label="复制完整输出"
                  onClick={() =>
                    void copyText(result.output)
                      .then(() => setMessage('已复制完整结果'))
                      .catch((e) => setMessage(String(e)))
                  }
                >
                  复制完整输出
                </MotionButton>
              )}
            </MotionDetails>
          )}
        </section>
      </div>
      <div className="recipe-doors">
        {(
          [
            ['files', FileJson, '导入或导出 JSON'],
            ['batch', Files, unsavedBatch ? successes + ' 份结果未另存' : selectedFiles.length + ' 份待处理文件'],
            ['samples', ListChecks, cases.length + ' 条样例' + (unbound ? ' · ' + unbound + ' 条待绑定' : '')],
          ] as const
        ).map(([id, Icon, detail]) => (
          <button key={id} aria-label={titles[id]} data-scene={id} onClick={() =>
            id === 'samples' && unbound ? reviewSample(cases.findIndex(item => targetIndex(steps, item) < 0)) : visit(id)}>
            <Icon size={17} />
            <span>
              {titles[id]}
              <small>{detail}</small>
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
    </>
  );
  const samples = (
    <div className="recipe-split recipe-samples">
      <div className="recipe-index">
        <div className="recipe-row">
          <strong>样例 · {cases.length} / 30</strong>
          <button
            className="text-button"
            ref={addSample}
            disabled={cases.length >= 30}
            onClick={() => {
              editCases([...cases, { input: '', expected: '' }], cases.length);
              requestAnimationFrame(() => caseInput.current?.focus());
            }}
          >
            <Plus size={14} />
            新增样例
          </button>
        </div>
        {!!cases.length && (
          <StepList
            className="sample-index"
            name="选择样例"
            selected={caseIndex}
            select={selectCase}
            items={cases.map(
              (c, i) =>
                (c.stepId === null ? '待绑定' : c.stepId === undefined ? '最终输出' : '步骤 ' + (targetIndex(steps, c) + 1)) +
                (caseResults[i] ? (failedCases.has(i) ? ' · 失败' : ' · 通过') : c.stepId !== null ? ' · 待运行' : ''),
            )}
          />
        )}
      </div>
      {test ? (
        <section className="recipe-step" aria-label={'样例 ' + (caseIndex + 1)}>
          <header>
            <strong>样例 {caseIndex + 1}</strong>
            <label>
              验证位置
              <select ref={binding} value={test.stepId === undefined ? 0 : targetIndex(steps, test) < 0 ? -1 : targetIndex(steps, test) + 1}
                onChange={(e) => patchCase({ stepId: +e.target.value ? steps[+e.target.value - 1].id : undefined })}>
                {test.stepId === null && <option value="-1" disabled>待绑定 · 请重新指定</option>}
                <option value="0">最终输出</option>
                {steps.map((s, i) => (
                  <option key={i} value={i + 1}>
                    步骤 {i + 1} · {label(s.tool)}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="text-button"
              onClick={() => {
                editCases(
                  cases.filter((_, i) => caseIndex !== i),
                  Math.max(0, Math.min(cases.length - 2, caseIndex)),
                );
                requestAnimationFrame(() => (caseInput.current || addSample.current)?.focus());
              }}
            >
              移除样例
            </button>
          </header>
          {unbound > 0 && <div className="recipe-row task-error" role="alert">
            还有 {unbound} 条样例待绑定。请指定验证位置并核对预期值。
            {test.stepId !== null && <button className="text-button" type="button"
              onClick={() => reviewSample(cases.findIndex(item => item.stepId === null))}>前往待绑定样例</button>}
          </div>}
          {caseResults[caseIndex] && (
            <div role="status" className={failedCases.has(caseIndex) ? 'task-error' : 'recipe-ok'}>
              {caseResults[caseIndex]}
            </div>
          )}
          <div className="recipe-pair" key={caseIndex}>
            <label>
              输入
              <TextArea ref={caseInput} value={test.input} onChange={(e) => patchCase({ input: e.target.value })} />
            </label>
            <label>
              期望输出
              <TextArea value={test.expected} onChange={(e) => patchCase({ expected: e.target.value })} />
            </label>
          </div>
        </section>
      ) : (
        <p>新增样例，验证步骤输出或整条流程的最终输出。</p>
      )}
    </div>
  );
  const files = (
    <div className="recipe-files">
      <div className="recipe-row">
        <button className="secondary-button" data-start onClick={() => recipeFile.current?.click()}>
          预览流程文件
        </button>
        <input
          ref={recipeFile}
          type="file"
          hidden
          accept=".json"
          aria-label="导入流程 JSON"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importRecipe(file);
          }}
        />
        <span>流程 JSON · 最大 64 KiB</span>
        <button
          className="secondary-button"
          onClick={async () => {
            try {
              setMessage(await saveText(encodeRecipe(steps), '工具流程-' + localFileTimestamp() + '.json'));
            } catch (error) {
              setMessage((error as Error).message);
            }
          }}
        >
          导出流程 JSON
        </button>
      </div>
      <p>仅导出当前 {steps.length} 步及允许的参数，不含原文和样例。分享前请检查路径等参数。</p>
      {pending && (
        <>
          <strong>
            {filename} · {pending.length} 步
          </strong>
          <ol>
            {Array.from({ length: Math.max(pending.length, steps.length) }, (_, i) => {
              const next = pending[i],
                previous = steps[i];
              const change = !next
                ? '移除'
                : !previous
                  ? '新增'
                  : previous.tool !== next.tool
                    ? label(previous.tool) + ' → '
                    : JSON.stringify(previous.options) === JSON.stringify(next.options)
                      ? '未变'
                      : '参数变化';
              return (
                <li key={i}>
                  <span>
                    第 {i + 1} 步 · {change} · {label((next || previous).tool)}
                  </span>
                  {next && <code>{JSON.stringify(next.options)}</code>}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
  const batchView = (
    <div className="recipe-exchange">
      <div className="recipe-row">
        <button className="secondary-button" data-start onClick={() => queue.current?.click()}>
          选择待处理文件
        </button>
        <input
          type="file"
          hidden
          multiple
          ref={queue}
          aria-label="选择批量处理文本文件"
          onChange={(e) => {
            void chooseFiles(Array.from(e.target.files || []));
            e.target.value = '';
          }}
        />
        <span>每份最多 2 MB · 合计 16 MiB · 最多 50 份</span>
      </div>
      <p>
        按序号区分同名文件，原文件不变。
        {selectedFiles.length > 0 && `共 ${selectedFiles.reduce((sum, file) => sum + file.size, 0).toLocaleString()} 字节`}
      </p>
      {batchStale && <p role="status">流程已更改。这里保留上次运行的结果，仍可另存。请重新运行全部文件以更新结果。</p>}
      {!!selectedFiles.length && (
        <ol>
          {selectedFiles.map((file, i) => {
            const item = batch[i];
            return (
              <li key={i}>
                <span>
                  {String(i + 1).padStart(2, '0')} · {file.name}
                </span>
                <code>{outputName(i, file.name)}</code>
                {item?.error ? (
                  <span className="task-error">
                    {item.stage ? '第 ' + item.stage + ' 步 · ' : ''}
                    {item.error}
                    <button className="text-button" disabled={batchStale} onClick={() => void runBatch(i)}>
                      仅重试此文件
                    </button>
                  </span>
                ) : (
                  <small>{item ? '完成' : file.size > 2_000_000 ? '超过单份限制' : '待处理'}</small>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
  return (
    <Modal
      title={titles[scene]}
      className="recipe-panel"
      wide
      closeLabel={scene === 'editor' ? '关闭工具处理流程' : '返回处理流程'}
      close={() => {
        if (!busy) {
          if (scene === 'editor') close();
          else back();
        }
      }}
      description={scene === 'editor' ? undefined : (name.trim() || '未命名流程') + ' · ' + steps.length + ' 步'}
      footer={
        <footer className="recipe-actions">
          {scene !== 'editor' && (
            <button className="text-button" disabled={busy} onClick={back}>
              <ArrowLeft size={14} />
              返回流程
            </button>
          )}
          <span role="status">{message}</span>
          {busy ? (
            <>
              {batchRunning && (
                <div className="recipe-progress">
                  <TaskBeam active={!paused} />
                  <span>
                    已处理 {batch.length} / {selectedFiles.length} 份
                  </span>
                  <button className="secondary-button" onClick={() => togglePause(!paused)}>
                    {paused ? '继续队列' : '当前文件结束后暂停'}
                  </button>
                </div>
              )}
              {cancel.current && (
                <button
                  className="secondary-button"
                  onClick={() => {
                    interrupted.current = true;
                    togglePause(false);
                    cancel.current?.();
                  }}
                >
                  取消流程
                </button>
              )}
            </>
          ) : scene === 'editor' ? (
            <button className="run-button" onClick={() => void run()}>
              用当前原文运行
            </button>
          ) : scene === 'samples' ? (
            <>
              {!!failedCases.size && (
                <button className="secondary-button" disabled={!!unbound} onClick={() => void run(true, failedCases)}>
                  重试失败样例（{failedCases.size}）
                </button>
              )}
              {affected.size > 0 && affected.size < cases.length && (
                <button className="secondary-button" disabled={!!unbound} onClick={() => void run(true, affected)}>
                  只运行受影响的 {affected.size} 条
                </button>
              )}
              <button className="run-button" disabled={!cases.length || !!unbound} onClick={() => void run(true)}>
                运行全部样例
              </button>
            </>
          ) : scene === 'files' ? (
            pending && (
              <>
                <button
                  className="text-button"
                  onClick={() => {
                    setPending(undefined);
                    setMessage('');
                    actions.current?.querySelector<HTMLButtonElement>('[data-start]')?.focus();
                  }}
                >
                  取消导入
                </button>
                <button className="run-button" onClick={() => void replace()}>
                  使用这份流程
                </button>
              </>
            )
          ) : (
            <>
              <small>
                ZIP · {window.devkitDesktop?.saveFile ? '另选位置' : '浏览器下载'}
                {batch.length ? ` · ${successes} 份结果 / ${batch.length} 条清单` : ''}
              </small>
              {!!batch.length && (
                <button className="secondary-button" onClick={() => void saveCollection()}>
                  另存结果与清单 ZIP
                </button>
              )}
              <button className="run-button" disabled={!selectedFiles.length} onClick={() => void runBatch()}>
                运行所选 {selectedFiles.length} 份
              </button>
            </>
          )}
        </footer>
      }
    >
      <div ref={actions}>
        <fieldset disabled={busy} className="recipe-body">
          {scene === 'editor' ? editor : scene === 'samples' ? samples : scene === 'files' ? files : batchView}
        </fieldset>
      </div>
    </Modal>
  );
}

function StepList({
  className,
  items,
  name,
  selected,
  select,
}: {
  className: string;
  items: string[];
  name: string;
  selected: number;
  select: (index: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = list.current?.children[selected] as HTMLElement | undefined;
    if (node?.offsetWidth) node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  return (
    <>
      <div className={className + ' recipe-list'} ref={list}>
        {items.map((s, i) => (
          <button key={i} aria-current={selected === i ? 'step' : undefined} onClick={() => select(i)}>
            <b>{i + 1}</b>
            <span>{s}</span>
          </button>
        ))}
      </div>
      <select className="recipe-switch" aria-label={name} value={selected} onChange={(e) => select(+e.target.value)}>
        {items.map((s, i) => (
          <option key={i} value={i}>
            {i + 1}. {s}
          </option>
        ))}
      </select>
    </>
  );
}
