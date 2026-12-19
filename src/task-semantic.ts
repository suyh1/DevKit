/// <reference types="vite/client" />
import { semanticActions, taskActions, type SemanticResult } from './task-discovery';
import { isTaskQuery } from './task-language';
let workerUrl = '';

export type SemanticRequest =
  | { type: 'catalog'; actions: ReturnType<typeof semanticActions>; phrases: string[][]; assets: string }
  | { type: 'query'; id: number; query: string };
export type SemanticResponse = { id: number; scores?: number[]; selected?: number };

let worker: Worker | undefined;
let nextId = 0;
let idleTimer: ReturnType<typeof setTimeout>;
let progressTimer: ReturnType<typeof setTimeout>;
let retryAt = 0;
const cache = new Map<string, SemanticResult>();
type Lookup = {
  id: number;
  query: string;
  promise: Promise<SemanticResult | undefined>;
  resolve: (scores?: SemanticResult) => void;
};
let running: Lookup | undefined;
let queued: Lookup | undefined;

function discardQueued() {
  queued?.resolve();
  queued = undefined;
}

function stopWorker() {
  clearTimeout(idleTimer);
  clearTimeout(progressTimer);
  worker?.terminate();
  worker = undefined;
  running?.resolve();
  running = undefined;
  discardQueued();
}

function dispatch(request: Lookup) {
  running = request;
  progressTimer = setTimeout(failed, 45_000);
  try {
    worker!.postMessage({ type: 'query', id: request.id, query: request.query } satisfies SemanticRequest);
  } catch {
    failed();
  }
}

export function invalidateSemanticCatalog() {
  stopWorker();
  cache.clear();
}

export function setSearchWorker(url: string) {
  if (url === workerUrl) return;
  stopWorker();
  workerUrl = url;
  retryAt = 0;
  cache.clear();
}

function failed() {
  retryAt = Date.now() + 5000;
  stopWorker();
}

function startWorker() {
  const next = new Worker(workerUrl, { type: 'module', name: 'devkit-task-search' });
  next.onerror = next.onmessageerror = () => { if (next === worker) failed(); };
  next.onmessage = ({ data }: MessageEvent<SemanticResponse>) => {
    if (worker !== next) return;
    const request = running;
    if (!request || request.id !== data.id) return;
    running = undefined;
    const scores = data.scores;
    const choice = data.selected;
    const result = choice === undefined ? scores : { selected: choice };
    if (result && (choice === undefined ? Array.isArray(scores) && scores.length === taskActions.length
      : Number.isInteger(choice) && choice >= -1 && choice < taskActions.length)) {
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(request.query, result);
      request.resolve(result);
    } else {
      request.resolve();
      failed();
      return;
    }
    clearTimeout(progressTimer);
    if (queued) {
      const request = queued;
      queued = undefined;
      dispatch(request);
    } else idleTimer = setTimeout(stopWorker, 90_000);
  };
  next.postMessage({ type: 'catalog', actions: semanticActions(), phrases: taskActions.map(action => [action.title, ...action.examples]),
    assets: new URL('./', workerUrl).href } satisfies SemanticRequest);
  return next;
}

export function getTaskSemanticScores(query: string, retry = false): Promise<SemanticResult | undefined> {
  const text = query.normalize('NFKC').trim().toLowerCase();
  if (!workerUrl || typeof Worker === 'undefined' || typeof document === 'undefined' || !isTaskQuery(text)) return Promise.resolve(undefined);
  // Leave the model's current inference alone. Only the newest suggestion
  // needs to run afterwards, including when the user backspaces to a cache hit.
  if (queued?.query === text) return queued.promise;
  discardQueued();
  const cached = cache.get(text);
  if (cached) return Promise.resolve(cached);
  if (running?.query === text) return running.promise;
  if (!retry && Date.now() < retryAt) return Promise.resolve(undefined);
  clearTimeout(idleTimer);
  try {
    worker ??= startWorker();
    let resolve!: Lookup['resolve'];
    const promise = new Promise<SemanticResult | undefined>(complete => { resolve = complete; });
    const request = { id: nextId++, query: text, promise, resolve };
    if (running) queued = request;
    else dispatch(request);
    return promise;
  } catch {
    failed();
    return Promise.resolve(undefined);
  }
}
