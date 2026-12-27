import { Modal } from '../project-components';
import { TextArea } from '../TextControl';
import { useEffect, useRef, useState } from 'react';
import type { Options } from '../tools';
export type RegressionCase = { input: string; expected: string; step?: number };
export function validCases(v: unknown): v is RegressionCase[] {
  return (
    Array.isArray(v) &&
    v.length <= 30 &&
    v.every(
      (c) =>
        c &&
        typeof c.input === 'string' &&
        typeof c.expected === 'string' &&
        (c.step === undefined || (Number.isInteger(c.step) && c.step >= 1)),
    )
  );
}
type Check = { pass: boolean; actual?: string; clipped?: boolean; error?: string };
const key = 'devkit:regex-cases:v1';
function stored() {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? '[]');
    return validCases(data) ? data : [];
  } catch {
    return [];
  }
}

export function useRegexCases() {
  const [cases, setCases] = useState<RegressionCase[]>(stored);
  const [open, toggle] = useState(false);
  const [focus, point] = useState<number>();
  const [message, notice] = useState('');
  const [generation, retest] = useState(0);
  function change(next: RegressionCase[]) {
    setCases(next);
    notice('');
  }
  function add(item: RegressionCase = { input: '', expected: '' }) {
    if (cases.length >= 30) return;
    change([...cases, item]);
    point(cases.length);
    toggle(true);
  }
  function save() {
    try {
      localStorage.setItem(key, JSON.stringify(cases));
      notice('样例已保存到本机');
    } catch {
      notice('本机存储不可用');
    }
  }
  return {
    cases,
    open,
    focus,
    message,
    generation,
    add,
    save,
    change,
    run: () => {
      notice('');
      retest((n) => n + 1);
      toggle(true);
    },
    show: () => {
      notice('');
      toggle(true);
    },
    close: () => {
      toggle(false);
      point(undefined);
    },
  };
}

export default function RegexCases({
  options,
  model,
}: {
  options: Options;
  model: ReturnType<typeof useRegexCases>;
}) {
  const { cases, open, focus, generation, change } = model;
  const [rows, setRows] = useState<Check[]>([]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && focus != null)
      list.current?.querySelectorAll('fieldset')[focus]?.querySelector('textarea')?.focus();
  }, [focus, open]);
  useEffect(() => {
    if (!open) {
      setRows([]);
      return;
    }
    let live = true,
      w: Worker | undefined,
      timeout: ReturnType<typeof setTimeout> | undefined;
    async function test() {
      const results: Check[] = [];
      for (const c of cases) {
        if (!live) break;
        try {
          w ??= new Worker(new URL('../tool.worker.ts', import.meta.url), { type: 'module' });
          const worker = w;
          const raw = await new Promise<string>((ok, no) => {
            timeout = setTimeout(() => no(Error('正则执行超时')), 3000);
            worker.onmessage = (e) => (e.data.error ? no(Error(e.data.error)) : ok(e.data.output));
            worker.onerror = () => no(Error('执行失败'));
            worker.postMessage({ id: 'regex', input: c.input, options });
          });
          const actual =
            options.mode === 'replace'
              ? raw
              : JSON.parse(raw)
                  .matches.map((m: { match: string }) => m.match)
                  .join('\n');
          results.push(
            actual === c.expected
              ? { pass: true }
              : { pass: false, actual: actual.slice(0, 2000), clipped: actual.length > 2000 },
          );
        } catch (e) {
          w?.terminate();
          w = undefined;
          results.push({ pass: false, error: e instanceof Error ? e.message : String(e) });
        } finally {
          clearTimeout(timeout);
          if (live) setRows([...results]);
        }
      }
      w?.terminate();
      if (live) setRows(results);
    }
    setRows([]);
    const timer = setTimeout(() => void test(), 300);
    return () => {
      live = false;
      clearTimeout(timer);
      clearTimeout(timeout);
      w?.terminate();
    };
  }, [cases, options, open, generation]);
  if (!open) return null;
  const mode = options.mode === 'replace' ? '替换后的全文' : '期望匹配，每行一项';
  const fail = rows.findIndex((r) => !r.pass);
  const locate = (at: number) => {
    const row = list.current?.querySelectorAll('fieldset')[at];
    row?.querySelectorAll('textarea')[1]?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  };
  return (
    <Modal
      className="report-detail doc-patch rx-cases"
      title="正则回归样例"
      description="修改后自动复测，只有手动保存才会写入本机。"
      closeLabel="关闭正则回归样例"
      close={model.close}
      footer={
        <footer>
          <span className="rp-warn" role="status">
            {model.message}
          </span>
          <button type="button" className="secondary-button" disabled={!cases.length} onClick={model.run}>
            重新运行
          </button>
          <button type="button" className="run-button" onClick={model.save}>
            保存样例
          </button>
        </footer>
      }
    >
      <div className="rp-line rx-controls">
        <code>
          /{options.pattern}/{options.flags}
        </code>
        <span>
          {options.mode === 'replace' ? '替换' : '匹配'} · {cases.length} / 30
        </span>
        <span aria-live="polite">
          {rows.length}/{cases.length} 已复测
        </span>
        {fail >= 0 && (
          <button type="button" className="text-button" onClick={() => locate(fail)}>
            定位首个失败
          </button>
        )}
        <button
          type="button"
          className="secondary-button rp-end"
          disabled={cases.length >= 30}
          onClick={() => model.add()}
        >
          新增样例
        </button>
      </div>
      <div className="rx-tests" data-upgrade="regex" ref={list}>
        {!cases.length && <p>添加输入与{mode}，检查表达式修改前后的结果。</p>}
        {cases.map((item, i) => {
          const result = rows[i];
          return (
            <fieldset key={i} data-pass={result?.pass}>
              <legend>
                样例 {i + 1} · {result ? (result.pass ? '通过' : '失败') : '复测中'}
              </legend>
              {(['input', 'expected'] as const).map((k) => (
                <label key={k}>
                  {k === 'input' ? '输入' : mode}
                  <TextArea
                    value={item[k]}
                    rows={3}
                    onChange={(e) => change(cases.map((c, j) => (i === j ? { ...c, [k]: e.target.value } : c)))}
                  />
                </label>
              ))}
              {result && !result.pass && (
                <div className="rx-failure">
                  {result.error ? (
                    <span role="alert">{result.error}</span>
                  ) : (
                    <>
                      <strong>实际输出{result.clipped ? ' · 仅显示前 2000 字符' : ''}</strong>
                      <pre>{result.actual || '（空）'}</pre>
                    </>
                  )}
                </div>
              )}
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  change(cases.filter((_, j) => j !== i));
                  requestAnimationFrame(() => {
                    if (cases.length > 1) locate(Math.min(cases.length - 2, i));
                    else
                      list.current?.previousElementSibling
                        ?.querySelector<HTMLButtonElement>('.rp-end')
                        ?.focus();
                  });
                }}
              >
                移除样例
              </button>
            </fieldset>
          );
        })}
      </div>
    </Modal>
  );
}
