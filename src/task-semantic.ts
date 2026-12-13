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
const pending = new Map<number, { query: string; resolve: (scores?: SemanticResult) => void }>();
const inFlight = new Map<string, Promise<SemanticResult | undefined>>();

function stopWorker() {
  clearTimeout(idleTimer);
  clearTimeout(progressTimer);
  worker?.terminate();
  worker = undefined;
  for (const request of pending.values()) request.resolve();
  pending.clear();
  inFlight.clear();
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
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    inFlight.delete(request.query);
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
    if (pending.size) progressTimer = setTimeout(failed, 45_000);
    else idleTimer = setTimeout(stopWorker, 90_000);
  };
  next.postMessage({ type: 'catalog', actions: semanticActions(), phrases: taskActions.map(action => [action.title, ...action.examples]),
    assets: new URL('./', workerUrl).href } satisfies SemanticRequest);
  return next;
}

export function getTaskSemanticScores(query: string, retry = false): Promise<SemanticResult | undefined> {
  const text = query.normalize('NFKC').trim().toLowerCase();
  if (!workerUrl || typeof Worker === 'undefined' || typeof document === 'undefined' || !isTaskQuery(text)) return Promise.resolve(undefined);
  const cached = cache.get(text);
  if (cached) return Promise.resolve(cached);
  const existing = inFlight.get(text);
  if (existing) return existing;
  if (!retry && Date.now() < retryAt) return Promise.resolve(undefined);
  clearTimeout(idleTimer);
  try {
    worker ??= startWorker();
    const id = nextId++;
    const result = new Promise<SemanticResult | undefined>(resolve => pending.set(id, { query: text, resolve }));
    inFlight.set(text, result);
    if (pending.size === 1) progressTimer = setTimeout(failed, 45_000);
    worker.postMessage({ type: 'query', id, query: text } satisfies SemanticRequest);
    return result;
  } catch {
    failed();
    return Promise.resolve(undefined);
  }
}
