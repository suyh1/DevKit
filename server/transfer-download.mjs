import { fail } from './collab-record.mjs';
import { pipeline } from 'node:stream/promises';

export async function downloadTransfer(manager, input, access, response, signal) {
  const { file, name, size } = await manager.openTransfer(input, access);
  try {
    access.authorize();
    const encoded = encodeURIComponent(name.toWellFormed()).replace(
      /[!'()*]/g,
      (char) => '%' + char.charCodeAt(0).toString(16),
    );
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encoded}`,
    });
    await pipeline(file.createReadStream(), response, { signal });
  } finally {
    await file.close();
  }
}

// This route runs after the same origin, session and edit checks as a JSON part.
export async function transferBody(request, action, readJson) {
  if (action !== 'part' || request.headers['content-type'] !== 'application/octet-stream') return readJson();
  const id = request.headers['x-devkit-upload'], value = request.headers['x-devkit-offset'];
  if (!/^[a-f0-9-]{36}$/.test(id) || !/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value)))
    fail(400, '上传信息无效。');
  const limit = 1024 * 1024;
  if (Number(request.headers['content-length']) > limit) fail(413, '文件分块过大。');
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) fail(413, '文件分块过大。');
    chunks.push(chunk);
  }
  return { id, offset: Number(value), data: Buffer.concat(chunks, size) };
}
