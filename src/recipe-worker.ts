import type { Step } from './recipe-exchange';

// One serial executor per run. A failed worker must never receive another file.
export function createRecipeExecutor(
  createWorker = () => new Worker(new URL('./tool.worker.ts', import.meta.url), { type: 'module' }),
) {
  let worker: Worker | undefined;
  let cancel: (() => void) | undefined;
  let closed = false;

  function discard() {
    worker?.terminate();
    worker = undefined;
  }

  async function execute(step: Step, input: string) {
    if (closed) throw new Error('已取消。');
    if (cancel) throw new Error('上一步骤尚未完成。');
    if (input.length > 2_000_000) throw new Error('步骤输入超过 2,000,000 字符。');
    const current = worker ??= createWorker();
    return new Promise<string>((resolve, reject) => {
      const finish = (error?: string, output = '') => {
        if (cancel !== abort) return;
        clearTimeout(timer);
        current.onmessage = current.onerror = current.onmessageerror = null;
        cancel = undefined;
        if (error) {
          discard();
          reject(new Error(error));
        } else resolve(output);
      };
      const timer = setTimeout(() => finish('步骤处理超时。'), 10_000);
      const abort = () => finish('已取消。');
      cancel = abort;
      current.onmessage = ({ data }) => {
        if (data?.error) finish(data.error);
        else if (typeof data?.output !== 'string') finish('无法读取步骤结果。');
        else if (data.output.length > 2_000_000) finish('步骤输出超过 2,000,000 字符，请缩小输入或单独运行该工具。');
        else finish(undefined, data.output);
      };
      current.onerror = current.onmessageerror = () => finish('步骤执行失败。');
      try { current.postMessage({ id: step.tool, input, options: step.options }); }
      catch { finish('步骤执行失败。'); }
    });
  }

  function close() {
    closed = true;
    cancel?.();
    discard();
  }
  return { execute, close };
}
