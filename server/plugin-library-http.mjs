import { createHash } from 'node:crypto';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { isPluginLibraryIPv4, normalizePluginLibraryAddress } from '../shared/plugin-library-address.mjs';
import { closeListener, listen } from './http-listener.mjs';
import { archiveLimit, catalogInventory } from './plugin-catalog.mjs';
import { limits } from '../shared/plugin-catalog-v3.mjs';
import { entryKey, validateVariants } from '../shared/plugin-contract-v2.mjs';

const loopback = '127.0.0.1';
const indexPath = '/v3/index.json';
const pagePath = (id, page) => '/v3/pages/' + id + '/' + page + '.json';
const packagePrefix = '/v3/packages/';
// Each advertised file adds a quoted SHA-256 and a separator. The remaining
// allowance covers the envelope of each wire page, not more signed metadata.
const wireLimit = limits.total + 67 * limits.count + 256 * limits.objects;
const concurrency = 4;
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const unavailable = '插件包已变化或不可用，请刷新共享插件库后重试。';
const withdrawn = '共享范围已变化，插件已下架或暂不可用。请联系共享方刷新插件库后重试。';
const busy = '共享插件库正在处理其他下载，请稍后重试。';
const invalidIndex = '共享插件库的清单无效，请联系共享方刷新后重试。';

function localHosts() {
  const hosts = new Map([[loopback, '仅本机']]);
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const { family, address, internal } of entries ?? []) {
      if (family === 'IPv4' && !internal && isPluginLibraryIPv4(address)) hosts.set(address, name);
    }
  }
  return Array.from(hosts, ([address, name]) => ({ address, name }));
}

const encode = data => Buffer.from(JSON.stringify(data));
const pageDigest = ({ receipts, hashes }) => digest(encode([receipts, hashes]));
const pageId = pages => digest(encode(pages.map(pageDigest)));
const boundedCount = value => Number.isSafeInteger(value) && value > 0 && value <= limits.count;

// Only the available hashes and their original signed groups cross the wire.
// A receiver must authenticate every group even if it already knows a hash.
function verifyPages(pages, count, publicKey) {
  const receipts = [], plugins = [], proofs = new Map(), ids = new Set(), claims = new Set();
  let bytes = 0, rows = 0;
  for (const page of pages) {
    const selected = new Set(page.hashes);
    if (selected.size !== page.hashes.length) throw new Error(invalidIndex);
    for (const receipt of page.receipts) {
      if (receipt?.type !== 'receipt' || !Array.isArray(receipt.plugins)) throw new Error(invalidIndex);
      bytes += encode(receipt).length;
      rows += receipt.plugins.length;
      if (bytes > limits.total || rows > limits.count) throw new Error(invalidIndex);
      const signed = catalogInventory(receipt, publicKey);
      let relevant = false;
      for (const row of signed.plugins) {
        if (!selected.delete(row.sha256)) continue;
        if (ids.has(row.id) || proofs.has(row.sha256)) throw new Error(invalidIndex);
        for (const group of ['tools', 'workspaces']) for (const slot of row.contributes?.[group] ?? []) {
          const key = entryKey(row, group, slot);
          if (claims.has(key)) throw new Error(invalidIndex);
          claims.add(key);
        }
        ids.add(row.id);
        plugins.push(row);
        proofs.set(row.sha256, receipt);
        relevant = true;
      }
      if (!relevant) throw new Error(invalidIndex);
      receipts.push(receipt);
    }
    if (selected.size) throw new Error(invalidIndex);
  }
  if (proofs.size !== count) throw new Error(invalidIndex);
  // A retry can leave two different, valid receipt groups for different
  // platforms. Validate the actual inventory together, never splice proofs.
  validateVariants(plugins);
  return { inventory: { plugins, receipts, proofs }, hashes: [...proofs.keys()] };
}

function snapshot({ folder, packages, receipts }, publicKey) {
  if (!folder || !packages.length) throw new Error('未找到可共享的插件包，请检查离线文件夹和官方签名清单。');
  const files = new Map();
  for (const { sha256, filename } of packages) {
    if (!isHash(sha256) || files.has(sha256)) throw new Error(invalidIndex);
    files.set(sha256, Object.freeze({ sha256, filename }));
  }
  if (!boundedCount(files.size)) throw new Error(invalidIndex);
  const pages = [], pending = new Set(files.keys());
  let page, size;
  for (const proof of receipts) {
    if (proof?.type !== 'receipt' || !Array.isArray(proof.plugins)) throw new Error(invalidIndex);
    const hashes = proof.plugins.map(row => row.sha256).filter(hash => pending.delete(hash));
    if (!hashes.length) continue;
    // Never serialize the local scan result: filenames and settings stay local.
    const receipt = { schema: proof.schema, type: proof.type, plugins: proof.plugins, signature: proof.signature };
    const bytes = encode(receipt).length + 67 * hashes.length + 1;
    if (!page || size + bytes > limits.page) {
      page = { schema: 3, type: 'library-page', snapshot: '0'.repeat(64), page: pages.length, receipts: [], hashes: [] };
      pages.push(page);
      size = encode(page).length;
    }
    size += bytes;
    if (size > limits.page || pages.length > limits.objects) throw new Error(invalidIndex);
    page.receipts.push(receipt);
    page.hashes.push(...hashes);
  }
  verifyPages(pages, files.size, publicKey);
  const id = pageId(pages);
  const index = encode({ schema: 3, type: 'library-index', snapshot: id, count: files.size, pages: pages.length });
  const chunks = new Map(pages.map(data => [pagePath(id, data.page), encode({ ...data, snapshot: id })]));
  return { folder, files, index, id, chunks };
}

function allowedRequest(request, { host, port }) {
  const { headers, socket } = request;
  if (!isPluginLibraryIPv4(socket.remoteAddress) || socket.localAddress !== host) return false;
  const names = host === loopback ? [host, 'localhost'] : [host];
  if (!names.some(name => headers.host === name + ':' + port || port === 80 && headers.host === name)) return false;
  const origin = 'http://' + headers.host;
  return (!headers.origin || headers.origin === origin) &&
    (!headers.referer || headers.referer.startsWith(origin + '/')) &&
    (!headers['sec-fetch-site'] || ['none', 'same-origin'].includes(headers['sec-fetch-site'])) &&
    !headers.authorization && !headers['proxy-authorization'] && !headers.cookie && !headers['transfer-encoding'] &&
    (!headers['content-length'] || headers['content-length'] === '0');
}

export function createPluginLibraryServer({ getIndex, readPackage, publicKey }) {
  let active, host = loopback, port = 48731, sending = 0;
  let operations = Promise.resolve();
  function serialize(action) {
    const result = operations.then(action);
    operations = result.catch(() => {});
    return result;
  }
  function status() {
    const running = !!active?.server.listening;
    return {
      running, host, port, hosts: localHosts(), addresses: running ? ['http://' + host + ':' + port] : [],
      folder: active?.snapshot.folder ?? '', count: active?.snapshot.files.size ?? 0,
      ...(running && { refreshedAt: active.snapshot.refreshedAt, needsRefresh: !!active.snapshot.needsRefresh?.() }),
    };
  }
  async function openSnapshot(folder) {
    const index = await getIndex(folder);
    try {
      return { ...snapshot(index,publicKey), release: index.release, needsRefresh: index.needsRefresh,
        authorize: index.authorize, refreshedAt: Date.now() };
    } catch (error) { await index.release?.(); throw error; }
  }
  async function replaceSnapshot(next) {
    const previous = active.snapshot;
    active.snapshot = next;
    await previous.release?.();
    return status();
  }
  async function serve(context, request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
    const send = (status, bytes, type = 'application/json; charset=utf-8') => {
      if (response.destroyed) return;
      response.writeHead(status, { 'Content-Type': type, 'Content-Length': bytes.length });
      response.end(bytes);
    };
    const fail = (status, error) => send(status, Buffer.from(JSON.stringify({ error })));
    if (active !== context || !allowedRequest(request, context)) return fail(403, '请使用共享方提供的插件库地址。');
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      return fail(405, '共享插件库仅允许读取。');
    }
    const current = context.snapshot;
    const allowed = async hash => (!current.authorize || await current.authorize(hash)) &&
      active === context && current === context.snapshot;
    const chunk = request.url === indexPath ? current.index : current.chunks.get(request.url);
    if (chunk) return await allowed() ? send(200, chunk) : fail(409,withdrawn);
    // Match the raw request target. Do not resolve paths, query strings or percent escapes.
    const item = request.url.startsWith(packagePrefix) && current.files.get(request.url.slice(packagePrefix.length));
    if (!item) return fail(404, '此插件包未共享。');
    if (request.headers['if-match'] && request.headers['if-match'] !== '"' + current.id + '"')
      return fail(409, unavailable);
    if (sending >= concurrency) return fail(503, busy);
    sending++;
    try {
      if (!await allowed(item.sha256)) return fail(409,withdrawn);
      const bytes = await readPackage(current.folder, item);
      if (response.destroyed) return;
      if (!await allowed(item.sha256)) return fail(409,withdrawn);
      if (active !== context || current !== context.snapshot || !Buffer.isBuffer(bytes) ||
          !bytes.length || bytes.length > archiveLimit || digest(bytes) !== item.sha256) return fail(409, unavailable);
      const closed = new Promise(resolve => response.once('close', resolve));
      send(200, bytes, 'application/octet-stream');
      await closed;
    } catch {
      if (response.headersSent) response.destroy();
      else fail(409, unavailable);
    } finally { sending--; }
  }
  async function start({ host: nextHost = loopback, port: nextPort = 48731, folder } = {}) {
    if (!localHosts().some(item => item.address === nextHost)) throw new Error('请选择本机可用的局域网 IPv4 地址或仅本机。');
    if (!Number.isInteger(nextPort) || nextPort < 1 || nextPort > 65535) throw new Error('端口必须是 1 至 65535 的整数。');
    const next = await openSnapshot(folder);
    if (active && host === nextHost && port === nextPort) return replaceSnapshot(next);
    const context = { host: nextHost, port: nextPort, snapshot: next };
    const server = http.createServer({
      headersTimeout: 5000, requestTimeout: 10000, keepAliveTimeout: 1000, connectionsCheckingInterval: 1000,
    }, (request, response) => serve(context, request, response).catch(() => response.destroy()));
    server.maxConnections = 24;
    server.setTimeout(30_000, socket => socket.destroy());
    context.server = server;
    try { await listen(server, nextPort, nextHost); }
    catch (error) { await next.release?.(); throw error; }
    const previous = active;
    active = context;
    host = nextHost;
    port = nextPort;
    if (previous) {
      try { await closeListener(previous.server); }
      finally { await previous.snapshot.release?.(); }
    }
    return status();
  }
  async function stop() {
    const previous = active;
    active = undefined;
    if (previous) {
      try { await closeListener(previous.server); }
      finally { await previous.snapshot.release?.(); }
    }
    return status();
  }
  async function refresh() {
    if (!active) throw new Error('插件库共享尚未开启。');
    return replaceSnapshot(await openSnapshot(active.snapshot.folder));
  }
  return { status, start: options => serialize(() => start(options)), refresh: () => serialize(refresh), stop: () => serialize(stop) };
}

class LibraryError extends Error {}
let receiving = 0;
async function receive(address, path, limit, type, timeout, cancellation, snapshotId) {
  const base = normalizePluginLibraryAddress(address);
  if (!base) throw new LibraryError('请输入局域网 IPv4 地址或 localhost 和端口，例如 192.168.1.10:48731。');
  if (receiving >= concurrency) throw new LibraryError(busy);
  const [hostname, port] = base.slice('http://'.length).split(':');
  const deadline = AbortSignal.timeout(timeout);
  const signal = cancellation ? AbortSignal.any([deadline, cancellation]) : deadline;
  receiving++;
  let response;
  try {
    // A literal IPv4 destination and a fresh direct connection avoid DNS,
    // redirect handling, proxy settings and cookies from other workspaces.
    response = await new Promise((resolve, reject) => {
      const request = http.get({ hostname, port, path, family: 4, agent: false, signal, maxHeaderSize: 8192,
        headers: { Accept: type, 'Accept-Encoding': 'identity', ...(snapshotId && { 'If-Match': '"' + snapshotId + '"' }) } }, resolve);
      request.on('error', reject);
      request.on('upgrade', (_response, socket) => {
        socket.destroy();
        reject(new LibraryError('共享插件库不支持切换协议。'));
      });
    });
    const { headers, statusCode } = response;
    if (statusCode >= 300 && statusCode < 400) throw new LibraryError('共享插件库不允许重定向，请核对地址。');
    if (statusCode === 503) throw new LibraryError(busy);
    if (statusCode === 409) throw new LibraryError(withdrawn);
    if (statusCode !== 200 || headers['content-type']?.split(';')[0].trim().toLowerCase() !== type ||
        headers['content-encoding'] && headers['content-encoding'] !== 'identity') {
      throw new LibraryError(path.startsWith(packagePrefix) ? unavailable : invalidIndex);
    }
    if (Number(headers['content-length']) > limit) throw new LibraryError('下载内容超出大小限制。');
    let length = 0;
    const chunks = [];
    for await (const chunk of response) {
      length += chunk.length;
      if (length > limit) throw new LibraryError('下载内容超出大小限制。');
      chunks.push(chunk);
    }
    return { address: base, bytes: Buffer.concat(chunks, length) };
  } catch (error) {
    if (cancellation?.aborted) throw new LibraryError('已取消读取共享插件库。');
    if (error instanceof LibraryError) throw error;
    throw new LibraryError(signal.aborted ? '读取共享插件库超时，请稍后重试。' : '无法连接共享插件库，请检查地址、端口和网络连接。');
  } finally {
    response?.destroy();
    receiving--;
  }
}

function decode(bytes, type, fields) {
  let data;
  try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new LibraryError(invalidIndex); }
  if (data?.schema !== 3 || data.type !== type || !isHash(data.snapshot) ||
      Object.keys(data).length !== fields + 3) throw new LibraryError(invalidIndex);
  return data;
}

// Recheck an already verified snapshot during commit without downloading
// all receipt pages again while the installation locks are held.
export async function fetchLibraryHead(address, signal) {
  const result = await receive(address, indexPath, limits.head, 'application/json', 15_000, signal);
  const { snapshot, pages, count } = decode(result.bytes, 'library-index', 2);
  if (!boundedCount(count) || !boundedCount(pages) || pages > count || pages > limits.objects)
    throw new LibraryError(invalidIndex);
  return { address:result.address, snapshot, pages, count };
}

export async function fetchLibraryIndex(address, signal, publicKey) {
  const result = await fetchLibraryHead(address,signal);
  const { snapshot, pages, count } = result;
  const chunks = [];
  // A slow response must not multiply the per-request timeout by the page count.
  const deadline = performance.now() + 180_000;
  let total = 0, entries = 0;
  for (let i = 0; i < pages; i++) {
    const timeout = Math.min(15_000, Math.ceil(deadline - performance.now()));
    if (timeout <= 0) throw new LibraryError('读取共享插件库超时，请稍后重试。');
    const { bytes } = await receive(result.address, pagePath(snapshot, i), limits.page, 'application/json', timeout, signal);
    total += bytes.length;
    if (total > wireLimit) throw new LibraryError('下载内容超出大小限制。');
    const data = decode(bytes, 'library-page', 3);
    if (data.snapshot !== snapshot || data.page !== i || !Array.isArray(data.receipts) || !data.receipts.length ||
        !Array.isArray(data.hashes) || data.hashes.length < data.receipts.length) throw new LibraryError(invalidIndex);
    entries += data.hashes.length;
    if (entries > count) throw new LibraryError(invalidIndex);
    chunks.push(data);
  }
  if (entries !== count || pageId(chunks) !== snapshot) throw new LibraryError(invalidIndex);
  const { inventory, hashes } = verifyPages(chunks, count, publicKey);
  return { address: result.address, snapshot, inventory, hashes };
}

export async function fetchLibraryPackage(address, sha256, size, snapshotId, signal) {
  if (!isHash(sha256) || (snapshotId !== undefined && !isHash(snapshotId)) || !Number.isSafeInteger(size) || size <= 0 || size > archiveLimit)
    throw new LibraryError('插件包的校验信息无效，请重新读取共享插件库。');
  const { bytes } = await receive(address, packagePrefix + sha256, size, 'application/octet-stream', 180_000, signal, snapshotId);
  if (bytes.length !== size || digest(bytes) !== sha256) throw new LibraryError('插件包校验失败，请刷新共享插件库后重试。');
  return bytes;
}
