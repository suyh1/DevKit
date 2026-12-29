import { createHash } from 'node:crypto';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { isPluginLibraryIPv4, normalizePluginLibraryAddress } from '../shared/plugin-library-address.mjs';
import { closeListener, listen } from './http-listener.mjs';
import { archiveLimit, catalogLimit } from './plugin-catalog.mjs';

const loopback = '127.0.0.1';
const indexPath = '/v1/index.json';
const packagePrefix = '/v1/packages/';
const indexLimit = 8 * 1024 * 1024;
const concurrency = 4;
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const unavailable = '插件包已变化或不可用，请刷新共享插件库后重试。';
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

// Signatures are verified by the store. Only send the original signed fields,
// never the caller's source paths, local status or an arbitrary download URL.
function publicIndex(index) {
  if (index?.schema !== 1 || !Array.isArray(index.catalogs) || !Array.isArray(index.hashes) ||
      !index.hashes.every(isHash)) throw new Error(invalidIndex);
  const available = new Set(index.hashes), known = new Set(), catalogs = [];
  for (const proof of index.catalogs) {
    if (proof?.schema!==3 || proof.type!=='receipt' || !Array.isArray(proof.plugins) || typeof proof.signature !== 'string' ||
        !proof.signature || Buffer.byteLength(JSON.stringify(proof)) > catalogLimit) throw new Error(invalidIndex);
    let relevant = false;
    for (const item of proof.plugins) {
      if (available.has(item?.sha256)) {
        known.add(item.sha256);
        relevant = true;
      }
    }
    // Node's base64 decoder accepts trailing text after padding. Re-encode only
    // the 64-byte Ed25519 signature so unsigned text cannot travel with it.
    const signature = Buffer.from(proof.signature, 'base64');
    if (signature.length !== 64) throw new Error(invalidIndex);
    if (relevant) catalogs.push({ schema: proof.schema, type:'receipt', plugins: proof.plugins, signature: signature.toString('base64') });
  }
  if (known.size !== available.size) throw new Error(invalidIndex);
  return { schema: 1, catalogs, hashes: [...available] };
}

function snapshot({ folder, packages, catalogs }) {
  if (!folder || !packages.length) throw new Error('未找到可共享的插件包，请检查离线文件夹和官方签名清单。');
  const files = new Map();
  for (const { sha256, filename } of packages) {
    if (!files.has(sha256)) files.set(sha256, Object.freeze({ sha256, filename }));
  }
  const index = Buffer.from(JSON.stringify(publicIndex({ schema: 1, catalogs, hashes: [...files.keys()] })));
  if (index.length > indexLimit) throw new Error('共享插件库的清单过大，请减少文件夹内的重复清单后重试。');
  return { folder, files, index };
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

export function createPluginLibraryServer({ getIndex, readPackage }) {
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
    };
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
    if (request.url === indexPath) return send(200, current.index);
    // Match the raw request target. Do not resolve paths, query strings or percent escapes.
    const item = request.url.startsWith(packagePrefix) && current.files.get(request.url.slice(packagePrefix.length));
    if (!item) return fail(404, '此插件包未共享。');
    if (sending >= concurrency) return fail(503, busy);
    sending++;
    try {
      const bytes = await readPackage(current.folder, item);
      if (response.destroyed) return;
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
    const next = snapshot(await getIndex(folder));
    if (active && host === nextHost && port === nextPort) {
      active.snapshot = next;
      return status();
    }
    const context = { host: nextHost, port: nextPort, snapshot: next };
    const server = http.createServer({
      headersTimeout: 5000, requestTimeout: 10000, keepAliveTimeout: 1000, connectionsCheckingInterval: 1000,
    }, (request, response) => serve(context, request, response).catch(() => response.destroy()));
    server.maxConnections = 24;
    server.setTimeout(30_000, socket => socket.destroy());
    context.server = server;
    await listen(server, nextPort, nextHost);
    const previous = active;
    active = context;
    host = nextHost;
    port = nextPort;
    if (previous) await closeListener(previous.server);
    return status();
  }
  async function stop() {
    const previous = active;
    active = undefined;
    if (previous) await closeListener(previous.server);
    return status();
  }
  async function refresh() {
    if (!active) throw new Error('插件库共享尚未开启。');
    active.snapshot = snapshot(await getIndex(active.snapshot.folder));
    return status();
  }
  return { status, start: options => serialize(() => start(options)), refresh: () => serialize(refresh), stop: () => serialize(stop) };
}

class LibraryError extends Error {}
let receiving = 0;
async function receive(address, path, limit, type, timeout, cancellation) {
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
        headers: { Accept: type, 'Accept-Encoding': 'identity' } }, resolve);
      request.on('error', reject);
      request.on('upgrade', (_response, socket) => {
        socket.destroy();
        reject(new LibraryError('共享插件库不支持切换协议。'));
      });
    });
    const { headers, statusCode } = response;
    if (statusCode >= 300 && statusCode < 400) throw new LibraryError('共享插件库不允许重定向，请核对地址。');
    if (statusCode === 503) throw new LibraryError(busy);
    if (statusCode !== 200 || headers['content-type']?.split(';')[0].trim().toLowerCase() !== type ||
        headers['content-encoding'] && headers['content-encoding'] !== 'identity') {
      throw new LibraryError(path === indexPath ? invalidIndex : unavailable);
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

export async function fetchLibraryIndex(address, signal) {
  const result = await receive(address, indexPath, indexLimit, 'application/json', 15_000, signal);
  try {
    const { catalogs, hashes } = publicIndex(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(result.bytes)));
    return { address: result.address, catalogs, hashes };
  } catch { throw new LibraryError(invalidIndex); }
}

export async function fetchLibraryPackage(address, sha256, size) {
  if (!isHash(sha256) || !Number.isSafeInteger(size) || size <= 0 || size > archiveLimit)
    throw new LibraryError('插件包的校验信息无效，请重新读取共享插件库。');
  const { bytes } = await receive(address, packagePrefix + sha256, size, 'application/octet-stream', 180_000);
  if (bytes.length !== size || digest(bytes) !== sha256) throw new LibraryError('插件包校验失败，请刷新共享插件库后重试。');
  return bytes;
}
