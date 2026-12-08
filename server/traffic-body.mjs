import { createGunzip, createInflate, createBrotliDecompress, createZstdDecompress } from 'node:zlib';

export const captureLimit = 64 * 1024;
const decompressors = new Map([
  ['gzip', createGunzip], ['x-gzip', createGunzip], ['deflate', createInflate],
  ['br', createBrotliDecompress], ['zstd', createZstdDecompress],
]);

// Keep only a decoded prefix, even when a small compressed payload expands to many MB.
async function decompressPrefix(bytes, createStream) {
  const stream = createStream();
  stream.end(bytes);
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    chunks.push(chunk.subarray(0, captureLimit + 1 - length));
    length += chunks.at(-1).length;
    if (length > captureLimit) break;
  }
  return Buffer.concat(chunks, length);
}

export async function captureBody(bytes, headers, totalBytes = bytes.length) {
  if (!totalBytes) return { text: '' };
  const contentType = String(headers['content-type'] || '');
  const mime = contentType.split(';')[0].trim().toLowerCase();
  if (mime && !mime.startsWith('text/') && !/(?:json|xml|javascript|x-www-form-urlencoded)$/.test(mime)) {
    return { text: '', note: '二进制正文（' + mime + '）' };
  }

  const encoding = String(headers['content-encoding'] || 'identity').trim().toLowerCase();
  let truncated = bytes.length < totalBytes;
  if (encoding !== 'identity') {
    const decompress = decompressors.get(encoding);
    if (!decompress) return { text: '', note: '暂不支持此内容编码（' + encoding + '）' };
    try { bytes = await decompressPrefix(bytes, decompress); }
    catch { return { text: '', note: truncated ? '压缩正文超出采集范围' : '压缩正文解码失败' }; }
  }

  truncated ||= bytes.length > captureLimit;
  const prefix = bytes.subarray(0, captureLimit);
  const declared = /charset\s*=\s*["']?([^;\s"']+)/i.exec(contentType)?.[1];
  const bom = prefix[0] === 0xff && prefix[1] === 0xfe ? 'utf-16le'
    : prefix[0] === 0xfe && prefix[1] === 0xff ? 'utf-16be'
    : prefix.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 'utf-8' : '';
  const charsets = bom || declared ? [bom || declared] : ['utf-8', 'gb18030'];
  for (const charset of charsets) {
    try {
      // Streaming mode drops an incomplete character at the capture boundary.
      const text = new TextDecoder(charset, { fatal: true }).decode(prefix, { stream: truncated });
      if (/[\u0000-\u0008\u000e-\u001f]/u.test(text)) break;
      return { text, note: truncated ? '仅展示前 64 KiB' : undefined };
    } catch { /* try the next charset if none was declared */ }
  }
  return { text: '', note: declared ? '无法按声明的字符集解码（' + declared + '）' : '无法识别正文的文本编码' };
}
