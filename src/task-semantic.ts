/// <reference types="vite/client" />
import { taskActions } from './task-discovery';
import { isTaskQuery } from './task-language';
import { taskWorkerPath } from '../shared/web-assets.mjs';

export type SemanticRequest =
  | { type: 'catalog'; phrases: string[][]; assets: string }
  | { type: 'query'; id: number; query: string };
export type SemanticResponse = { id: number; scores?: number[] };

let worker: Worker | undefined;
let nextId = 0;
let idleTimer: ReturnType<typeof setTimeout>;
let progressTimer: ReturnType<typeof setTimeout>;
let retryAt = 0;
const cache = new Map<string, readonly number[]>();
const pending = new Map<number, { query: string; resolve: (scores?: readonly number[]) => void }>();
const inFlight = new Map<string, Promise<readonly number[] | undefined>>();

function stopWorker() {
  clearTimeout(idleTimer);
  clearTimeout(progressTimer);
  worker?.terminate();
  worker = undefined;
  for (const request of pending.values()) request.resolve();
  pending.clear();
  inFlight.clear();
}

function failed() {
  retryAt = Date.now() + 5000;
  stopWorker();
}

function startWorker() {
  const workerPath = import.meta.env.DEV ? 'src/task-semantic.worker.ts' : taskWorkerPath;
  const next = new Worker(new URL(workerPath, document.baseURI), { type: 'module', name: 'devkit-task-search' });
  next.onerror = next.onmessageerror = () => { if (next === worker) failed(); };
  next.onmessage = ({ data }: MessageEvent<SemanticResponse>) => {
    if (worker !== next) return;
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    inFlight.delete(request.query);
    const scores = data.scores;
    if (scores && scores.length === taskActions.length) {
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(request.query, scores);
      request.resolve(scores);
    } else {
      request.resolve();
      failed();
      return;
    }
    clearTimeout(progressTimer);
    if (pending.size) progressTimer = setTimeout(failed, 45_000);
    else idleTimer = setTimeout(stopWorker, 90_000);
  };
  next.postMessage({ type: 'catalog', phrases: taskActions.map(action => [action.title, ...action.examples]),
    assets: new URL('task-search/', document.baseURI).href } satisfies SemanticRequest);
  return next;
}

export function getTaskSemanticScores(query: string, retry = false): Promise<readonly number[] | undefined> {
  const text = query.normalize('NFKC').trim().toLowerCase();
  if (typeof Worker === 'undefined' || typeof document === 'undefined' || !isTaskQuery(text)) return Promise.resolve(undefined);
  const cached = cache.get(text);
  if (cached) return Promise.resolve(cached);
  const existing = inFlight.get(text);
  if (existing) return existing;
  if (!retry && Date.now() < retryAt) return Promise.resolve(undefined);
  clearTimeout(idleTimer);
  try {
    worker ??= startWorker();
    const id = nextId++;
    const result = new Promise<readonly number[] | undefined>(resolve => pending.set(id, { query: text, resolve }));
    inFlight.set(text, result);
    if (pending.size === 1) progressTimer = setTimeout(failed, 45_000);
    worker.postMessage({ type: 'query', id, query: text } satisfies SemanticRequest);
    return result;
  } catch {
    failed();
    return Promise.resolve(undefined);
  }
}
