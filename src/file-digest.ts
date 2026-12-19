import { bytesToHex } from '@noble/hashes/utils.js';
import { digestChunks } from './digest-chunks';

export async function fileDigest(file: Blob, progress?: (bytes: number) => void, cancelled?: () => boolean) {
  const fallback = () => digestChunks(file, progress, cancelled);
  if (file.size < 1024 * 1024 || typeof Worker === 'undefined') return fallback();
  if (cancelled?.()) throw new Error('已暂停读取文件。');
  let worker: Worker;
  try { worker = new Worker(new URL('./file-digest.worker.ts', import.meta.url), { type: 'module' }); }
  catch { return fallback(); }
  return new Promise<string>((resolve, reject) => {
    const stop = () => { worker.terminate(); worker.onmessage = null; worker.onerror = null; };
    worker.onmessage = ({ data }) => {
      if (cancelled?.()) { stop(); reject(new Error('已暂停读取文件。')); }
      else if (data.error) { stop(); reject(new Error(data.error)); }
      else if (data.digest) { stop(); resolve(data.digest); }
      else progress?.(data.bytes);
    };
    worker.onerror = event => { event.preventDefault(); stop(); resolve(fallback()); };
    try { worker.postMessage(file); }
    catch { stop(); resolve(fallback()); }
  });
}

const memory = new Map<string, string>();
export function uploadIdentity(file: File, digest: string, hours: number) {
  const key = 'devkit:resume:' + JSON.stringify([location.pathname, file.name, digest, hours]);
  let token = memory.get(key);
  try {
    token ||= sessionStorage.getItem(key) || undefined;
  } catch {
    /* memory fallback */
  }
  if (!token) token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  memory.set(key, token);
  try {
    sessionStorage.setItem(key, token);
  } catch {
    /* memory fallback */
  }
  return {
    token,
    clear() {
      memory.delete(key);
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* memory fallback */
      }
    },
  };
}
