/// <reference lib="webworker" />
import { createLogFilter } from './log-filter';
import type { LogFilterRequest } from './log-filter';

const worker = self as unknown as DedicatedWorkerGlobalScope;
const filter = createLogFilter();
worker.onmessage = ({ data }: MessageEvent<LogFilterRequest>) => {
  try { worker.postMessage(filter(data)); }
  catch (error) { worker.postMessage({ error: (error as Error).message }); }
};
