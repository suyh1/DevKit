// Execute an installed text worker with the same request and reply as the UI.
// The Web Worker globals here are an SDK adapter, not a security sandbox.
import { parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

globalThis.self = globalThis;
globalThis.postMessage = value => parentPort.postMessage(value);
await import(pathToFileURL(workerData.file));
if (typeof self.onmessage !== 'function') throw Error('未找到文本工具处理器。请用 --desktop 联调浏览器专用工具。');
await self.onmessage({ data: workerData.request });
