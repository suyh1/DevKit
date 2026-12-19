import FloatingDetails from './FloatingDetails';
import { useConfirmation } from './Confirmation';
import { TextInput } from './TextControl';
import { useEffect, useRef, useState } from 'react';
import { defaultOptions, tools, type ToolId } from './tools';
import { CaseList, validCases, type RegressionCase } from './analysis/Cases';
import ToolOptions from './ToolOptions';
import { MotionDetails, MotionButton } from './Motion';
import { copyText } from './motion-primitives';

import { allowed, decodeRecipe, encodeRecipe, outputName, runFileBatch, type Step, type BatchItem } from './recipe-exchange';
import { readText, saveBlob, saveText } from './files';
import { localFileTimestamp } from '../shared/file-timestamp.mjs';

const previewLimit = 8192;
const previewLength = (text: string) =>
  text.length > previewLimit
    ? `（预览前 ${previewLimit.toLocaleString()} / 共 ${text.length.toLocaleString()} 字符）`
    : '';
const prefix = 'devkit:recipe:';
const makeStep = (tool: ToolId): Step => ({ tool, options: { ...defaultOptions[tool] } });
const label = (id: ToolId) => tools.find((t) => t.id === id)!.name;

function ApplyRecipe({ onApply }: { onApply: () => void }) {
  const confirm = useConfirmation();
  return <button className="secondary-button" onClick={async event => {
    const panel = event.currentTarget.closest<HTMLDetailsElement>('.recipe-panel');
    const approved = await confirm({ title: '替换当前编辑的流程？', detail: '未保存步骤及回归样例会清空。已存流程保留。', confirm: '替换流程' });
    if (panel?.isConnected) panel.open = true;
    if (approved) onApply();
  }}>使用这份流程</button>;
}

function DeleteRecipe({ name, onDelete }: { name: string; onDelete: (name: string) => void }) {
  const confirm = useConfirmation();
  return <button className="text-button" onClick={async () => {
    if (await confirm({
      title: `删除流程「${name}」？`, detail: '删除本机保存的流程，当前编辑内容仍会保留。', confirm: '删除流程', cancel: '取消',
    })) onDelete(name);
  }}>删除已存流程</button>;
}

export default function ToolRecipes({ input }: { input: string }) {
  const [open, setOpen] = useState(false);
  const [failedCases, setFailedCases] = useState<Set<number>>(new Set());
  const [cases, setCases] = useState<RegressionCase[]>([]);
  const [steps, setSteps] = useState<Step[]>([makeStep('json')]);
  const [name, setName] = useState(''),
    [names, setNames] = useState<string[]>([]);
  const [report, setReport] = useState<{ name: string; input: string; output: string; error?: string }[]>([]);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const stepList = useRef<HTMLDivElement>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const pause = useRef(false);
  const resume = useRef<(() => void) | undefined>(undefined);
  function togglePause(value: boolean) {
    pause.current = value;
    setPaused(value);
    if (!value) { resume.current?.(); resume.current = undefined; }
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
  function change(next: Step[]) {
    setSteps(next); setBatch([]); setFailedCases(new Set());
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
      setCases(checks);
      change(data);
      setName(key);
      setMessage('');
    } catch (error) {
      setMessage(String(error));
    }
  }
  async function execute(step: Step, value: string) {
    if (value.length > 2_000_000) throw new Error('步骤输入超过 2,000,000 字符。');
    return new Promise<string>((resolve, reject) => {
      const worker = new Worker(new URL('./tool.worker.ts', import.meta.url), { type: 'module' });
      const stop = (error?: string, result = '') => {
        clearTimeout(timer);
        worker.terminate();
        cancel.current = undefined;
        error ? reject(new Error(error)) : resolve(result);
      };
      const timer = setTimeout(() => stop('步骤处理超时。'), 10000);
      cancel.current = () => stop('已取消。');
      worker.onmessage = (event) => {
        if (event.data.output?.length > 2_000_000) stop('步骤输出超过 2,000,000 字符，请缩小输入或单独运行该工具。');
        else stop(event.data.error, event.data.output);
      };
      worker.onerror = () => stop('步骤执行失败。');
      worker.postMessage({ id: step.tool, input: value, options: step.options });
    });
  }
  const [batch, setBatch] = useState<BatchItem[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [pending, setPending] = useState<Step[]>();
  async function importRecipe(file: File) {
    setBusy(true); setPending(undefined);
    try {
      setPending(decodeRecipe((await readText(file, { maxBytes: 65536 })).text));
      setMessage('核对步骤后再替换当前流程。不会导入输入、样例或已存流程。');
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  async function runBatch(retryIndex?: number) {
    if (busy) return;
    interrupted.current = false; setBusy(true); setBatchRunning(true); setReport([]); setMessage('');
    if (retryIndex === undefined) setBatch([]);
    try {
      const items = await runFileBatch(selectedFiles, steps, async file => (await readText(file, { maxBytes: 2_000_000 })).text,
        execute, () => interrupted.current, setBatch, {
          previous: retryIndex === undefined ? undefined : batch, retryIndex,
          beforeFile: async () => { if (pause.current) await new Promise<void>(resolve => { resume.current = resolve; }); },
        });
      setMessage((interrupted.current ? '已取消。' : '') + '已处理 ' + items.length + ' 份，失败 ' + items.filter(item => item.error).length + ' 份。');
    } catch (error) { setMessage((error as Error).message); }
    finally { togglePause(false); setBatchRunning(false); setBusy(false); }
  }
  async function saveCollection() {
    if (busy) return;
    setBusy(true);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      for (const item of batch) if (item.output !== undefined) zip.file(outputName(item.index, item.filename), item.output);
      zip.file('处理清单.json', JSON.stringify(batch.map(({index, filename, stage, error}) =>
        ({ filename, stage, error, result: error ? undefined : outputName(index, filename) })), null, 2));
      setMessage(await saveBlob(await zip.generateAsync({ type: 'blob' }), '工具流程结果-' + localFileTimestamp() + '.zip'));
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  async function run(regression = false, retryOnly = false) {
    if (busy) return;
    const failures = new Set<number>();
    const results = [];
    interrupted.current = false;
    const notices: string[] = [];
    setBusy(true);
    setReport([]);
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
              notices.push(
                '样例 ' +
                  (index + 1) +
                  ' · 步骤 ' +
                  (si + 1) +
                  ' ' +
                  label(step.tool) +
                  (output === test.expected ? ' · 通过' : ' · 第 ' + (mismatch + 1) + ' 位起不一致，预期 ' + JSON.stringify(test.expected.slice(mismatch, mismatch + 80)) + '，实际 ' + JSON.stringify(output.slice(mismatch, mismatch + 80))),
              );
              break;
            }
          } catch (error) {
            results.push({ name: label(step.tool), input: value, output: '', error: String(error) });
            if (regression) failures.add(index);
            if (regression)
              notices.push(
                '样例 ' + (index + 1) + ' · 步骤 ' + (si + 1) + ' ' + label(step.tool) + ' · ' + String(error),
              );
            break;
          }
        }
        if (regression && test.step && test.step > steps.length) {
          failures.add(index);
          notices.push('样例 ' + (index + 1) + ' 指定的步骤不存在');
        }
      }
      if (regression && !interrupted.current) setFailedCases(failures);
      setReport(results);
      setMessage(notices.join('\n'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <FloatingDetails
      className="devkit-panel recipe-panel"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (e.currentTarget.open) refresh();
      }}
    >
      <summary>工具处理流程</summary>
      {batchRunning && <div className="recipe-actions">
        <span role="status">已处理 {batch.length} / {selectedFiles.length} 份</span>
        <button className="secondary-button" onClick={() => togglePause(!paused)}>{paused ? '继续队列' : '当前文件结束后暂停'}</button>
      </div>}
      {busy && (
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
      {open && (
        <fieldset disabled={busy}>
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
                <TextInput value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              </label>
              <button
                className="secondary-button"
                disabled={!name.trim()}
                onClick={() => {
                  try {
                    localStorage.setItem(prefix + name.trim(), JSON.stringify({ version: 2, steps, cases }));
                    refresh();
                    setMessage('已保存步骤和参数');
                  } catch (e) {
                    setMessage(String(e));
                  }
                }}
              >
                保存流程
              </button>
              {names.includes(name.trim()) && <DeleteRecipe name={name.trim()} onDelete={key => {
                try { localStorage.removeItem(prefix + key); refresh(); setMessage('已删除保存的流程。'); }
                catch { setMessage('无法删除，浏览器会话未授权访问本机存储。'); }
              }} />}
            </div>
          </div>
          <div className="recipe-actions">
            <button
              className="secondary-button"
              disabled={steps.length >= 12}
              onClick={() => {
                change([...steps, makeStep('json-path')]);
                requestAnimationFrame(() => stepList.current?.lastElementChild?.querySelector('select')?.focus());
              }}
            >
              追加步骤
            </button>
            <button className="run-button" onClick={() => void run()}>
              用当前原文运行
            </button>
          </div>
          <div className="recipe-steps" ref={stepList}>
            {steps.map((step, i) => (
              <section className="recipe-step" key={i} aria-label={`步骤 ${i + 1}`}>
                <header>
                  <label>
                    步骤 {i + 1}
                    <select
                      value={step.tool}
                      onChange={(e) => change(steps.map((s, j) => (i === j ? makeStep(e.target.value as ToolId) : s)))}
                    >
                      {allowed.map((id) => (
                        <option value={id} key={id}>
                          {label(id)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="text-button"
                    aria-label={`移除步骤 ${i + 1}`}
                    disabled={steps.length === 1}
                    onClick={() => change(steps.filter((_, j) => i !== j))}
                  >
                    移除此步
                  </button>
                </header>
                <ToolOptions
                  toolId={step.tool}
                  options={step.options}
                  busy={busy}
                  onChange={(key, value) =>
                    change(steps.map((s, j) => (i === j ? { ...s, options: { ...s.options, [key]: value } } : s)))
                  }
                />
              </section>
            ))}
          </div>
          <details className="recipe-exchange">
            <summary>共享流程与批量运行</summary>
            <p>流程 JSON 只包含步骤和允许的参数。请先检查路径等参数，不包含当前输入和样例。桌面选择保存位置，网页使用浏览器下载目录。</p>
            <button className="secondary-button" onClick={async () => {
              try { setMessage(await saveText(encodeRecipe(steps), '工具流程-' + localFileTimestamp() + '.json')); }
              catch (error) { setMessage((error as Error).message); }
            }}>导出流程 JSON</button>
            <label>预览流程文件<input type="file" accept=".json" onChange={event => {
              const file = event.target.files?.[0]; event.target.value = ''; if (file) void importRecipe(file);
            }} /></label>
            {pending && <div>
              <ol>{pending.map((step, i) => <li key={i}>第 {i + 1} 步 · {steps[i] ? (steps[i].tool !== step.tool ? label(steps[i].tool) + ' → ' : JSON.stringify(steps[i].options) === JSON.stringify(step.options) ? '未变 · ' : '参数变化 · ') : '新增 · '}{label(step.tool)}　{JSON.stringify(step.options)}</li>)}</ol>
              <ApplyRecipe onApply={() => {
                change(pending); setCases([]); setName(''); setPending(undefined); setMessage('已导入，请核对后运行。');
              }} />
              <button className="text-button" onClick={() => setPending(undefined)}>取消导入</button>
            </div>}
            <label>选择文本文件（每份最多 2 MB，总计 16 MiB，最多 50 份）
              <input type="file" multiple onChange={event => {
                setSelectedFiles(Array.from(event.target.files || [])); setBatch([]); setMessage('');
              }} />
            </label>
            {!!selectedFiles.length && <details>
              <summary>预览 {selectedFiles.length} 份输出 · 输入共 {selectedFiles.reduce((sum, file) => sum + file.size, 0).toLocaleString()} 字节 · 同名文件按序号区分</summary>
              <p>结果与处理清单另存为 ZIP，原文件不变。保存时在桌面选择位置并确认重名，网页由浏览器管理下载。</p>
              <ol>{selectedFiles.slice(0,50).map((file,i) => <li key={i}>{file.name} → {outputName(i, file.name)}</li>)}</ol>
            </details>}
            <div className="recipe-actions">
              <button className="run-button" disabled={!selectedFiles.length || !steps.length} onClick={() => void runBatch()}>运行所选 {selectedFiles.length} 份</button>
              {!!batch.length && <button className="secondary-button" onClick={() => void saveCollection()}>另存结果与清单 ZIP</button>}
            </div>
            {!!batch.length && <ol>{batch.map(item => <li key={item.index}>{item.filename} · {item.error ?
              (item.stage ? '第 ' + item.stage + ' 步 · ' : '') + item.error : '完成 · ' + outputName(item.index, item.filename)}
              {item.error && <button className="text-button" onClick={() => void runBatch(item.index)}>仅重试此文件</button>}</li>)}</ol>}
          </details>
          <FloatingDetails>
            <summary>流程回归样例</summary>
            <button className="secondary-button" disabled={!cases.length} onClick={() => void run(true)}>
              运行全部样例
            </button>
            {!!failedCases.size && <button className="text-button" onClick={() => void run(true, true)}>重试失败样例（{failedCases.size}）</button>}
            <CaseList cases={cases} change={values => { setFailedCases(new Set()); setCases(values); }} steps={steps.length} />
          </FloatingDetails>
        </fieldset>
      )}
      <pre role="status">{message}</pre>
      {report.map((row, i) => (
        <MotionDetails key={i} className="workbench-disclosure recipe-result">
          <summary>
            {i + 1}. {row.name} · {row.error ? '失败' : '完成'}
          </summary>
          <div className="recipe-result-values disclosure-scroll">
            <figure>
              <figcaption>输入{previewLength(row.input)}</figcaption>
              <pre>{row.input.slice(0, previewLimit)}</pre>
            </figure>
            <figure>
              <figcaption>
                {row.error ? '错误' : '输出'}
                {previewLength(row.output)}
              </figcaption>
              {row.error && <p className="task-error">{row.error}</p>}
              <pre>{row.output.slice(0, previewLimit)}</pre>
            </figure>
          </div>
          {!row.error && (
            <MotionButton
              variant="copy"
              className="secondary-button"
              aria-label="复制完整输出"
              onClick={() =>
                void copyText(row.output)
                  .then(() => setMessage('已复制完整结果'))
                  .catch((e) => setMessage(String(e)))
              }
            >
              复制完整输出
            </MotionButton>
          )}
        </MotionDetails>
      ))}
    </FloatingDetails>
  );
}
