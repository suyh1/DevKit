import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export async function digestChunks(file: Blob, progress?: (bytes: number) => void, cancelled?: () => boolean) {
  const hash = sha256.create();
  const chunkSize = 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    if (cancelled?.()) throw new Error('已暂停读取文件。');
    const chunk = await file.slice(offset, offset + chunkSize).arrayBuffer();
    hash.update(new Uint8Array(chunk));
    progress?.(offset + chunk.byteLength);
  }
  return bytesToHex(hash.digest());
}
