import { Modal } from './project-components';
import { ArrowLeft, ChevronRight, FileJson, Files, ListChecks, Plus } from 'lucide-react';
import './recipes.css';
import { TaskBeam } from './SurfaceEffects';
import { useConfirmation } from './Confirmation';
import { TextInput, TextArea } from './TextControl';
import { useEffect, useRef, useState } from 'react';
import { defaultOptions, tools, type ToolId } from './tools';
import { validCases, type RegressionCase } from './analysis/Cases';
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
const prefix = 'devkit:recipe:';
const makeStep = (tool: ToolId): Step => ({ tool, options: { ...defaultOptions[tool] } });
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
  const [cases, setCases] = useState<RegressionCase[]>([]);
  const [steps, setSteps] = useState<Step[]>([makeStep('json')]);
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
    if (open) refresh();
  }, [open]);
  function change(next: Step[]) {
    setSteps(next);
    setBatch([]);
    setFailedCases(new Set());
    setCaseResults([]);
    setMessage('');
    setReport([]);
  }
  function load(key: string) {
    if (!key) return;
    try {
      const saved = JSON.parse(localStorage.getItem(prefix + key) || 'null');
      const data: Step[] = Array.isArray(saved) ? saved : saved?.steps;
      const checks = Array.isArray(saved) ? [] : saved?.cases;
      if (!validCases(checks)) throw Error('流程样例无效');
      if (
        !Array.isArray(data) ||
        !data.length ||
        data.length > 12 ||
        data.some(
          (step) =>
            !allowed.includes(step?.tool) ||
            !step.options ||
            typeof step.options !== 'object' ||
            Object.values(step.options).some((v) => typeof v !== 'string'),
        )
      )
        throw new Error('流程文件无效');
      setPending(undefined);
      selectCase(0);
      selectStep(0);
      setCases(checks);
      change(data);
      setName(key);
      setMessage('');
    } catch (error) {
      setMessage(String(error));
    }
  }
  const [batch, setBatch] = useState<BatchItem[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [pending, setPending] = useState<Step[]>();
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
    if (busy) return;
    const { execute, close } = createRecipeExecutor();
    cancel.current = close;
    interrupted.current = false;
    setBusy(true);
    setBatchRunning(true);
    setReport([]);
    setMessage('');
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
    if (busy) return;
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
      setMessage(await saveBlob(await zip.generateAsync({ type: 'blob' }), '工具流程结果-' + localFileTimestamp() + '.zip'));
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function run(regression = false, retryOnly = false) {
    if (busy) return;
    const { execute, close } = createRecipeExecutor();
    cancel.current = close;
    const failures = new Set<number>();
    const results = [];
    interrupted.current = false;
    const notices: string[] = retryOnly ? [...caseResults] : [];
    setBusy(true);
    if (!regression) setReport([]);
    setMessage('');
    try {
      let retained = 0;
      for (const [index, test] of (regression ? cases : [{ input, expected: '', step: undefined }]).entries()) {
        if (interrupted.current) break;
        if (retryOnly && !failedCases.has(index)) continue;
        let value = test.input;
        for (const [si, step] of steps.entries()) {
          try {
            const output = await execute(step, value);
            if (!regression) {
              if ((retained += output.length) > 8_000_000) throw new Error('中间结果合计超过 8,000,000 字符，请分段运行流程。');
              results.push({ name: label(step.tool), input: value, output });
            }
            value = output;
            if (regression && si + 1 === (test.step ?? steps.length)) {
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
        if (regression && test.step && test.step > steps.length) {
          failures.add(index);
          notices[index] = '样例 ' + (index + 1) + ' 指定的步骤不存在';
        }
      }
      if (regression && !interrupted.current) {
        setFailedCases(failures);
        setCaseResults(notices);
        if (failures.size) selectCase([...failures][0]);
        setMessage(`${cases.length - failures.size} 项通过 · ${failures.size} 项失败`);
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
  const successes = batch.filter((item) => item.output !== undefined).length;
  function editCases(next: RegressionCase[], current = caseIndex) {
    setCases(next);
    selectCase(current);
    setFailedCases(new Set());
    setCaseResults([]);
    setMessage('');
  }
  function patchCase(value: Partial<RegressionCase>) {
    editCases(cases.map((c, i) => (i === caseIndex ? { ...c, ...value } : c)));
  }
  function chooseFiles(files: File[]) {
    if (!files.length) return;
    if (files.length > 50 || files.reduce((n, file) => n + file.size, 0) > 16 * 1024 * 1024) {
      setMessage('请选择 1 至 50 个文本文件，总计最多 16 MiB。原队列已保留。');
      return;
    }
    setSelectedFiles(files);
    setBatch([]);
    setMessage('');
  }
  async function replace() {
    if (
      !pending ||
      !(await confirm({
        title: '替换当前编辑的流程？',
        detail: (
          <>
            <strong>{name.trim() || '未命名流程'}</strong>
            <p>
              当前 {steps.length} 步将替换为 {pending.length} 步，清空 {cases.length} 条回归样例。
            </p>
            已存流程会保留。
          </>
        ),
        confirm: '替换流程',
        cancel: '取消',
        primary: true,
      }))
    )
      return;
    change(pending);
    selectStep(0);
    editCases([], 0);
    setName('');
    setPending(undefined);
    switchScene('editor');
    setMessage('已导入编辑稿，请核对步骤后再运行。');
    requestAnimationFrame(() => stepType.current?.focus());
  }
  async function remove() {
    const key = name.trim();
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
      localStorage.removeItem(prefix + key);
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
          <select value="" onChange={(e) => load(e.target.value)}>
            <option value="">载入流程…</option>
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <div className="recipe-save">
          <label>
            流程名称
            <TextInput maxLength={80} value={name} placeholder="未命名流程" onChange={(e) => setName(e.target.value)} />
          </label>
          <button
            className="secondary-button"
            disabled={!name.trim()}
            onClick={() => {
              try {
                localStorage.setItem(prefix + name.trim(), JSON.stringify({ version: 2, steps, cases }));
                refresh();
                setMessage('已保存步骤和参数 · ' + cases.length + ' 条样例');
              } catch (error) {
                setMessage(String(error));
              }
            }}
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
                onChange={(e) => change(steps.map((s, i) => (i === stepIndex ? makeStep(e.target.value as ToolId) : s)))}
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
              onClick={() => {
                change(steps.filter((_, i) => stepIndex !== i));
                selectStep(Math.min(steps.length - 2, stepIndex));
                requestAnimationFrame(() => stepType.current?.focus());
              }}
            >
              移除此步
            </button>
          </header>
          <ToolOptions
            key={stepIndex}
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
            ['batch', Files, selectedFiles.length + ' 份待处理文件'],
            ['samples', ListChecks, cases.length + ' 条样例'],
          ] as const
        ).map(([id, Icon, detail]) => (
          <button key={id} aria-label={titles[id]} data-scene={id} onClick={() => visit(id)}>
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
                (c.step ? '步骤 ' + c.step : '最终输出') + (caseResults[i] ? (failedCases.has(i) ? ' · 失败' : ' · 通过') : ''),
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
              <select value={test.step ?? 0} onChange={(e) => patchCase({ step: +e.target.value || undefined })}>
                <option value="0">最终输出</option>
                {steps.map((s, i) => (
                  <option key={i} value={i + 1}>
                    步骤 {i + 1} · {label(s.tool)}
                  </option>
                ))}
                {test.step && test.step > steps.length && <option value={test.step}>步骤 {test.step} · 已移除</option>}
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
            chooseFiles(Array.from(e.target.files || []));
            e.target.value = '';
          }}
        />
        <span>每份最多 2 MB · 合计 16 MiB · 最多 50 份</span>
      </div>
      <p>
        按序号区分同名文件，原文件不变。
        {selectedFiles.length > 0 && `共 ${selectedFiles.reduce((sum, file) => sum + file.size, 0).toLocaleString()} 字节`}
      </p>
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
                    <button className="text-button" onClick={() => void runBatch(i)}>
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
                <button className="secondary-button" onClick={() => void run(true, true)}>
                  重试失败样例（{failedCases.size}）
                </button>
              )}
              <button className="run-button" disabled={!cases.length} onClick={() => void run(true)}>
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
