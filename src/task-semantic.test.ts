import { hasSearch } from './search-fixture.test-helper';
import { afterEach, expect, it, vi } from 'vitest';
import { taskActions } from './task-discovery';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.runIf(hasSearch)('coalesces identical requests and releases stalled requests for retry', async () => {
  vi.useFakeTimers();
  const instances: WorkerStub[] = [];
  class WorkerStub {
    postMessage = vi.fn();
    terminate = vi.fn();
    onmessage?: (event: { data: { id: number; scores?: number[]; selected?: number } }) => void;
    constructor() { instances.push(this); }
  }
  vi.stubGlobal('Worker', WorkerStub);
  vi.stubGlobal('document', { baseURI: 'https://test.invalid/' });
  const { getTaskSemanticScores, setSearchWorker } = await import('./task-semantic');
  expect(await getTaskSemanticScores('{"port":9020}')).toBeUndefined();
  expect(await getTaskSemanticScores('图片体积太大')).toBeUndefined();
  expect(instances).toHaveLength(0);
  setSearchWorker('https://test.invalid/official-plugins/assets/task-search/worker.js?v=1');
  const first = getTaskSemanticScores('图片体积太大');
  expect(getTaskSemanticScores('图片体积太大')).toBe(first);
  vi.advanceTimersByTime(45_000);
  expect(await first).toBeUndefined();
  expect(instances[0].terminate).toHaveBeenCalledOnce();
  expect(await getTaskSemanticScores('图片体积太大')).toBeUndefined();
  const retry = getTaskSemanticScores('图片体积太大', true);
  const next = instances[1];
  const scores = taskActions.map(() => 0.5);
  next.onmessage?.({ data: { id: next.postMessage.mock.calls.at(-1)![0].id, scores } });
  expect(await retry).toEqual(scores);
  expect(await getTaskSemanticScores('图片体积太大')).toEqual(scores);
  expect(next.postMessage).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(90_000);
  expect(next.terminate).toHaveBeenCalledOnce();
  const pending = getTaskSemanticScores('查下哪个程序占用了端口');
  setSearchWorker('');
  expect(await pending).toBeUndefined();
  expect(await getTaskSemanticScores('图片体积太大')).toBeUndefined();
  expect(instances[2].terminate).toHaveBeenCalledOnce();
  setSearchWorker('https://test.invalid/official-plugins/assets/task-search/worker.js?v=2');
  const refreshed = getTaskSemanticScores('图片体积太大');
  expect(instances).toHaveLength(4);
  const latest = instances[3];
  expect(latest.postMessage.mock.calls[0][0].actions.length).toBe(taskActions.length);
  latest.onmessage?.({ data: { id: latest.postMessage.mock.calls[1][0].id, selected: 2 } });
  expect(await refreshed).toEqual({ selected: 2 });
  const invalid = getTaskSemanticScores('想知道哪个程序占用了网络端口');
  latest.onmessage?.({ data: { id: latest.postMessage.mock.calls.at(-1)![0].id, selected: taskActions.length } });
  expect(await invalid).toBeUndefined();
  setSearchWorker('');
});
