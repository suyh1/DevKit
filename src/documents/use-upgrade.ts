import { useEffect, useRef, useState } from 'react';

// Preview operations have independent input, worker and lifetime. Dismissing
// the dialog must leave the document being edited and its result untouched.
export function useUpgrade(id: string) {
  const [state, setState] = useState({ busy: false, output: '', error: '' });
  const current = useRef<{ worker: Worker; timer: number } | undefined>(undefined);
  function stop() {
    const job = current.current;
    if (job) {
      job.worker.terminate();
      window.clearTimeout(job.timer);
      current.current = undefined;
    }
  }
  useEffect(() => stop, []);
  function clear(error = '') {
    stop();
    setState({ busy: false, output: '', error });
  }
  function run(input: string, options: Record<string, string>) {
    stop();
    if (input.length > 2_000_000 || Object.values(options).some((text) => text.length > 2_000_000))
      return clear('单份文档最多 2,000,000 字符。');
    const worker = new Worker(new URL('../analysis/upgrade.worker.ts', import.meta.url), { type: 'module' });
    const timer = window.setTimeout(() => {
      if (worker === current.current?.worker) clear('预演超时，请缩小输入后重试。');
    }, 12_000);
    current.current = { worker, timer };
    setState({ busy: true, output: '', error: '' });
    worker.onmessage = (event) => {
      if (worker !== current.current?.worker) return;
      stop();
      setState({ busy: false, output: event.data.output ?? '', error: event.data.error ?? '' });
    };
    worker.onerror = () => {
      if (worker === current.current?.worker) clear('预演模块加载失败。');
    };
    worker.postMessage({ id, input, options });
  }
  return { ...state, run, clear };
}
