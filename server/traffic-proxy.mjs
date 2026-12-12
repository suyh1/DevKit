import { captureBody, captureLimit } from './traffic-body.mjs';
import http from 'node:http';
import { once } from 'node:events';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicFile } from './atomic-file.mjs';
import { acquireWorkspaceLease } from './workspace-lease.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_CAPTURES = 200;
const MAX_MARKED_CAPTURES = 200;
const correlationHeaders = [
  'x-request-id', 'request-id', 'x-correlation-id', 'correlation-id',
  'traceparent', 'x-trace-id', 'trace-id', 'x-b3-traceid', 'b3',
];

function stripHopHeaders(headers) {
  const out = { ...headers };
  for (const key of [...String(headers.connection || '').split(',').map(name => name.trim().toLowerCase()),
    'connection', 'keep-alive', 'transfer-encoding', 'proxy-connection', 'upgrade', 'te', 'trailer']) delete out[key];
  return out;
}

function captureRow(capture, mark) {
  const { id, startedAt, method, path, status, durationMs, resBytes, fault, traceIds } = capture;
  return { id, startedAt, method, path, status, durationMs, resBytes, fault, traceIds, mark };
}

function lanAddresses(listenHost, port) {
  if (!port) return [];
  if (listenHost && listenHost !== '0.0.0.0' && listenHost !== '::') {
    return [`http://${listenHost}:${port}`];
  }
  const urls = [`http://127.0.0.1:${port}`];
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) urls.push(`http://${info.address}:${port}`);
    }
  }
  return [...new Set(urls)];
}

function matchFaultRule(rule, method, reqPath) {
  if (!rule.enabled) return false;
  if (Array.isArray(rule.methods) && rule.methods.length && !rule.methods.includes('*') && !rule.methods.includes(method.toUpperCase())) {
    return false;
  }
  const pattern = String(rule.pathPattern || '').trim();
  if (pattern && pattern !== '*') {
    try {
      if (!new RegExp(pattern, 'i').test(reqPath)) return false;
    } catch {
      if (!reqPath.includes(pattern)) return false;
    }
  }
  const rate = Math.max(0, Math.min(100, Number(rule.rate ?? 100)));
  if (rate <= 0) return false;
  if (rate < 100 && Math.random() * 100 >= rate) return false;
  return true;
}

function buildHar(entries) {
  return {
    log: {
      version: '1.2',
      creator: { name: 'DevKit Traffic Time-Machine', version: '3.1' },
      entries: entries.map((e) => ({
        startedDateTime: e.startedAt,
        time: e.durationMs,
        request: {
          method: e.method,
          url: e.targetUrl,
          httpVersion: 'HTTP/1.1',
          headers: Object.entries(e.reqHeaders || {}).map(([name, value]) => ({ name, value: String(value) })),
          queryString: [],
          headersSize: -1,
          bodySize: e.reqBytes || 0,
          ...(e.reqBodyNote ? { comment: e.reqBodyNote } : {}),
          ...(e.reqBody ? { postData: { mimeType: String(e.reqHeaders?.['content-type'] || 'text/plain'), text: e.reqBody } } : {}),
        },
        response: {
          status: e.status || 0,
          statusText: e.statusText || '',
          httpVersion: 'HTTP/1.1',
          headers: Object.entries(e.resHeaders || {}).map(([name, value]) => ({ name, value: String(value) })),
          content: {
            size: e.resBytes || 0,
            mimeType: String(e.resHeaders?.['content-type'] || 'application/octet-stream'),
            ...(e.resBody || !e.resBodyNote ? { text: e.resBody || '' } : {}),
            ...(e.resBodyNote ? { comment: e.resBodyNote } : {}),
          },
          headersSize: -1,
          bodySize: e.resBytes || 0,
        },
        cache: {},
        timings: { send: 0, wait: e.durationMs, receive: 0 },
      })),
    },
  };
}

const defaultConfig = {
  listenHost: '127.0.0.1', port: 18080, targetOrigin: 'http://127.0.0.1:8080', stripPrefix: '',
};

function proxyName(value) {
  const name = String(value ?? '').trim().slice(0, 80);
  if (!name) throw fail('请填写代理名称。');
  return name;
}

function proxyConfig(payload) {
  const targetOrigin = String(payload.targetOrigin || '').trim();
  let parsed;
  try { parsed = new URL(targetOrigin); } catch { throw fail('上游目标地址必须是有效的 HTTP(S) URL。'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw fail('仅支持 HTTP/HTTPS 上游目标。');
  const port = Number(payload.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw fail('监听端口无效（0–65535）。');
  return {
    listenHost: payload.listenHost === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1',
    port,
    targetOrigin: parsed.origin,
    stripPrefix: String(payload.stripPrefix || '').trim().slice(0, 120),
  };
}

export async function createTrafficProxy(directory, { collab, plugins } = {}) {
  const folder = path.join(directory, 'traffic-proxy');
  const file = path.join(folder, 'state.json');
  await mkdir(folder, { recursive: true });
  let saved = {};
  try {
    saved = JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  // Files from the single-listener version become the first named proxy.
  const initialProfiles = saved.proxies ?? [{
    id: 'default', name: '默认代理', config: { ...defaultConfig, ...saved.config }, rules: Array.isArray(saved.rules) ? saved.rules : [],
  }];
  const proxies = new Map();
  const profiles = () => Array.from(proxies.values(), proxy => proxy.profile);
  function persist(next) {
    return atomicFile(file, JSON.stringify({ proxies: next }, null, 2));
  }
  function register(profile) {
    const proxy = createListener(profile, collab, async changes => {
      const updated = { ...profile, ...changes };
      await persist(profiles().map(item => item === profile ? updated : item));
      Object.assign(profile, changes);
    }, plugins);
    proxies.set(profile.id, proxy);
    return proxy;
  }
  initialProfiles.forEach(register);

  function summary(proxy, view) {
    return {
      ...(proxy ? proxy.status(view) : { running: false, addresses: [], config: defaultConfig, rules: [], captures: [], markedCaptures: [], port: 0 }),
      proxyId: proxy?.profile.id ?? '',
      proxies: Array.from(proxies.values(), item => ({
        id: item.profile.id, name: item.profile.name, config: item.profile.config, ...item.endpoint(),
      })),
    };
  }

  async function request(action, payload, access, actor) {
    const first = proxies.values().next().value;
    const proxy = payload.proxyId === undefined ? first : proxies.get(payload.proxyId);
    if (action === 'get') return summary(proxy ?? first, payload.view);
    if (action === 'create-proxy') {
      if (!access.edit) throw fail('未授予代理配置编辑权限。', 403);
      const profile = { id: randomUUID(), name: proxyName(payload.name), config: proxyConfig(payload), rules: [] };
      await persist([...profiles(), profile]);
      return summary(register(profile), payload.view);
    }
    if (!proxy || (action === 'remove-proxy' && !payload.proxyId)) throw fail('代理不存在，请刷新代理列表。', 404);
    if (action === 'remove-proxy') {
      if (!access.edit) throw fail('未授予代理配置编辑权限。', 403);
      if (proxy.status().running && !access.control) throw fail('未授予代理启停控制权限。', 403);
      await persist(profiles().filter(item => item !== proxy.profile));
      await proxy.close();
      proxies.delete(proxy.profile.id);
      return summary(proxies.values().next().value, payload.view);
    }
    const result = await proxy.request(action, payload, access, actor);
    return result ?? summary(proxy, payload.view);
  }

  // Serialize management calls so concurrent edits share one durable configuration
  // and overlapping start/stop requests cannot orphan a listener.
  let pending = Promise.resolve();
  function enqueue(task) {
    const result = pending.then(task);
    pending = result.catch(() => {});
    return result;
  }
  return {
    request(action, payload = {}, access = { edit: true, control: true }, actor = '本机') {
      return enqueue(() => request(action, payload, access, actor));
    },
    close() {
      return enqueue(() => Promise.all(Array.from(proxies.values(), proxy => proxy.close())));
    },
  };
}

function createListener(state, collab, update, plugins) {
  let server = null;
  let release;
  let activePort = 0;
  let activeHost = '';
  const sockets = new Set();
  const captures = [];
  const marked = new Map();

  function recordCapture(entry) {
    const traceIds = correlationHeaders.flatMap(name => [entry.reqHeaders[name], entry.resHeaders[name]]);
    captures.unshift({ ...entry, traceIds: [...new Set(traceIds.flat().filter(Boolean))] });
    if (captures.length > MAX_CAPTURES) captures.length = MAX_CAPTURES;
  }

  function findCapture(id) {
    return marked.get(id)?.capture ?? captures.find(capture => capture.id === id);
  }

  function endpoint() {
    return {
      running: Boolean(server && activePort),
      listenHost: activeHost || state.config.listenHost,
      port: activePort || state.config.port,
      addresses: server && activePort ? lanAddresses(activeHost, activePort) : [],
    };
  }

  function statusSummary(view) {
    return {
      ...endpoint(),
      config: state.config,
      rules: state.rules,
      captures: view === 'list' ? captures.map(capture => captureRow(capture, marked.get(capture.id)?.mark)) : [...captures],
      markedCaptures: Array.from(marked.values(), ({ capture, mark }) => captureRow(capture, mark)).reverse(),
    };
  }

  async function handleProxyRequest(req, res) {
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const method = req.method || 'GET';
    const rawUrl = req.url || '/';
    let reqPath = rawUrl;
    const prefix = String(state.config.stripPrefix || '').trim();
    if (prefix && reqPath.startsWith(prefix)) reqPath = reqPath.slice(prefix.length) || '/';

    let targetUrl;
    try {
      targetUrl = new URL(reqPath, state.config.targetOrigin);
      if (!['http:', 'https:'].includes(targetUrl.protocol)) throw new Error('仅支持 HTTP(S) 上游');
    } catch {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '无效的上游目标地址' }));
      return;
    }

    const reqChunks = [];
    let reqBytes = 0;
    const reqHeaders = { ...req.headers };
    function captureChunk(chunk) {
      const remaining = captureLimit - reqBytes;
      if (remaining > 0) reqChunks.push(chunk.subarray(0, remaining));
      reqBytes += chunk.length;
    }

    async function requestFields() {
      const raw = Buffer.concat(reqChunks);
      const preview = await captureBody(raw, reqHeaders, reqBytes);
      return {
        reqBytes, reqHeaders, reqBody: preview.text, reqBodyNote: preview.note,
        reqBodyIncomplete: !req.complete || raw.length < reqBytes,
        reqBodyBase64: raw.length === reqBytes && !Buffer.from(preview.text).equals(raw) ? raw.toString('base64') : undefined,
      };
    }

    const matchedRule = state.rules.find((r) => matchFaultRule(r, method, rawUrl));
    const faultLabel = matchedRule ? `${matchedRule.name} (${matchedRule.kind})` : '';

    const controller = new AbortController();
    res.once('close', () => { if (!res.writableFinished) controller.abort(); });
    try {
      if (matchedRule && matchedRule.kind === 'delay') {
        const base = Math.max(0, Math.min(30_000, Number(matchedRule.delayMs) || 0));
        const jitter = Math.max(0, Math.min(15_000, Number(matchedRule.jitterMs) || 0));
        const waitMs = base + (jitter ? Math.floor(Math.random() * jitter) : 0);
        if (waitMs > 0) await delay(waitMs, undefined, { signal: controller.signal });
      }

      if (matchedRule?.kind === 'reset' || matchedRule?.kind === 'status') {
        for await (const chunk of req) captureChunk(chunk);
      }

      if (matchedRule && matchedRule.kind === 'reset') {
        recordCapture({
          id: randomUUID(), startedAt, method, path: rawUrl, targetUrl: targetUrl.href,
          status: 0, statusText: 'TCP_RESET', durationMs: Date.now() - t0,
          ...await requestFields(), resBytes: 0, resHeaders: {}, resBody: '',
          fault: faultLabel, error: '已注入 TCP Reset 断流故障',
        });
        req.socket?.destroy();
        res.socket?.destroy();
        return;
      }

      if (matchedRule && matchedRule.kind === 'status') {
        const code = Math.max(200, Math.min(599, Number(matchedRule.statusCode) || 503));
        const bodyText = String(matchedRule.responseBody || JSON.stringify({ error: 'DevKit Chaos Fault Injected', rule: matchedRule.name }));
        const outHeaders = { 'content-type': 'application/json; charset=utf-8', 'x-devkit-chaos': encodeURIComponent(matchedRule.name) };
        res.writeHead(code, outHeaders);
        res.end(bodyText);
        recordCapture({
          id: randomUUID(), startedAt, method, path: rawUrl, targetUrl: targetUrl.href,
          status: code, statusText: 'CHAOS_INJECTED', durationMs: Date.now() - t0,
          ...await requestFields(), resBytes: Buffer.byteLength(bodyText), resHeaders: outHeaders,
          resBody: bodyText, fault: faultLabel, error: '',
        });
        return;
      }

      const forwardHeaders = { ...stripHopHeaders(reqHeaders), host: targetUrl.host };
      delete forwardHeaders['accept-encoding']; // keep response readable for inspection/patching
      const transport = targetUrl.protocol === 'https:' ? https : http;

      const upstreamRes = await new Promise((resolve, reject) => {
        const proxyReq = transport.request(targetUrl, {
          method,
          headers: forwardHeaders,
          rejectUnauthorized: false,
          timeout: 20_000,
          signal: controller.signal,
        }, resolve);
        proxyReq.once('timeout', () => { proxyReq.destroy(new Error('上游请求超时')); });
        proxyReq.once('error', reject);
        req.once('error', error => proxyReq.destroy(error));
        req.on('data', captureChunk);
        req.pipe(proxyReq);
      });

      const headers = stripHopHeaders(upstreamRes.headers);
      if (/^text\/event-stream(?:\s*;|$)/i.test(String(headers['content-type'] || ''))) upstreamRes.socket.setTimeout(0);
      const status = upstreamRes.statusCode || 502;
      const responsePreview = [];
      let bytes = 0;
      let patchBytes = 0;
      let pending = [];
      let patchable = matchedRule?.kind === 'patch-json' && matchedRule.jsonPatch &&
        !headers['content-encoding'] && /[/+]json(?:\s*;|$)/i.test(String(headers['content-type'] || ''));
      const patchLimit = 1024 * 1024;
      const responseStarted = Date.now();
      const throttle = matchedRule?.kind === 'throttle' ? Math.max(1, Math.min(10_000, Number(matchedRule.throttleKbps) || 16)) * 1024 : 0;
      let sent = 0;
      async function forward(chunk) {
        if (!res.headersSent) res.writeHead(status, headers);
        const step = throttle ? Math.min(chunk.length, Math.max(1, Math.floor(throttle / 10))) : chunk.length;
        for (let offset = 0; offset < chunk.length; offset += step) {
          const part = chunk.subarray(offset, offset + step);
          if (throttle) {
            const wait = responseStarted + Math.floor(sent / throttle * 1000) - Date.now();
            if (wait > 0) await delay(wait, undefined, { signal: controller.signal });
          }
          controller.signal.throwIfAborted();
          if (!res.write(part)) await once(res, 'drain', { signal: controller.signal });
          sent += part.length;
        }
      }
      function captureResponse(chunk) {
        if (bytes < captureLimit) responsePreview.push(chunk.subarray(0, captureLimit - bytes));
        bytes += chunk.length;
      }
      if (!patchable) { res.writeHead(status, headers); res.flushHeaders(); }
      for await (const chunk of upstreamRes) {
        if (patchable && patchBytes + chunk.length <= patchLimit) {
          pending.push(chunk); patchBytes += chunk.length;
          continue;
        }
        if (patchable) {
          patchable = false;
          for (const buffered of pending) { captureResponse(buffered); await forward(buffered); }
          pending = [];
        }
        captureResponse(chunk);
        await forward(chunk);
      }
      if (patchable) {
        let body = Buffer.concat(pending);
        try {
          const charset = /charset\s*=\s*["']?([^;\s"']+)/i.exec(String(headers['content-type'] || ''))?.[1] || 'utf-8';
          const original = JSON.parse(new TextDecoder(charset, { fatal: true }).decode(body));
          const patch = JSON.parse(matchedRule.jsonPatch);
          if (original && typeof original === 'object' && !Array.isArray(original) && patch && typeof patch === 'object') {
            body = Buffer.from(JSON.stringify({ ...original, ...patch }));
            headers['content-type'] = 'application/json; charset=utf-8';
            headers['content-length'] = String(body.length);
            headers['x-devkit-chaos'] = encodeURIComponent(matchedRule.name);
          }
        } catch { /* Forward the original response if it cannot be patched. */ }
        captureResponse(body);
        await forward(body);
      }
      const preview = await captureBody(Buffer.concat(responsePreview), headers, bytes);
      recordCapture({
        id: randomUUID(), startedAt, method, path: rawUrl, targetUrl: targetUrl.href,
        status, statusText: upstreamRes.statusMessage || '', durationMs: Date.now() - t0,
        ...await requestFields(), resBytes: bytes, resHeaders: headers, resBody: preview.text, resBodyNote: preview.note,
        fault: faultLabel, error: '',
      });
      if (!res.headersSent) res.writeHead(status, headers);
      res.end();
    } catch (err) {
      if (controller.signal.aborted) return;
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: `上游转发失败：${err.message}` }));
      } else res.destroy();
      recordCapture({
        id: randomUUID(), startedAt, method, path: rawUrl, targetUrl: targetUrl.href,
        status: 502, statusText: 'BAD_GATEWAY', durationMs: Date.now() - t0,
        ...await requestFields(), resBytes: 0, resHeaders: {}, resBody: '',
        fault: faultLabel, error: err.message,
      });
    }
  }

  async function stopServer() {
    if (!server) return;
    const closing = server;
    server = null;
    activePort = 0;
    activeHost = '';
    for (const sock of sockets) sock.destroy();
    sockets.clear();
    await new Promise((resolve) => closing.close(() => resolve()));
    await release();
  }

  async function startServer() {
    await stopServer();
    let target;
    try {
      target = new URL(state.config.targetOrigin);
      if (!['http:', 'https:'].includes(target.protocol)) throw new Error();
    } catch {
      throw fail('请填写有效的 HTTP(S) 上游基础地址（如 http://127.0.0.1:8080）。');
    }
    const host = state.config.listenHost === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
    const port = Number(state.config.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw fail('代理端口需为 0–65535 的整数。');

    const srv = http.createServer((req, res) => { void handleProxyRequest(req, res); });
    srv.on('connection', (sock) => {
      sockets.add(sock);
      sock.once('close', () => sockets.delete(sock));
    });
    release = await acquireWorkspaceLease('traffic-proxy', plugins);
    try {
      await new Promise((resolve, reject) => {
        srv.once('error', (err) => reject(fail(`代理端口 ${port} 启动失败：${err.message}`, 409)));
        srv.listen(port, host, () => resolve());
      });
    } catch (error) {
      await release();
      throw error;
    }
    server = srv;
    activePort = srv.address().port;
    activeHost = host;
  }

  return {
    profile: state,
    status: statusSummary,
    endpoint,
    async request(action, payload, access, actor) {
      if (action === 'capture-detail') {
        const capture = findCapture(payload.id);
        if (!capture) throw fail('这条抓包记录已不可用，请选择其他请求。', 404);
        return capture;
      }

      if (action === 'mark-capture' || action === 'unmark-capture') {
        if (!access.edit) throw fail('未授予抓包标记编辑权限。', 403);
        const { id } = payload;
        if (action === 'unmark-capture') {
          marked.delete(id);
          return;
        }
        if (marked.has(id)) return;
        const capture = findCapture(id);
        if (!capture) throw fail('这条请求已移出实时流量，无法标记。', 404);
        if (marked.size >= MAX_MARKED_CAPTURES) throw fail(`每个代理最多标记 ${MAX_MARKED_CAPTURES} 条请求，请先取消部分标记。`, 409);
        marked.set(id, { capture, mark: { by: actor, at: new Date().toISOString() } });
        return;
      }

      if (action === 'save-config') {
        if (!access.edit) throw fail('未授予代理配置编辑权限。', 403);
        await update({ name: proxyName(payload.name ?? state.name), config: proxyConfig(payload) });
        return;
      }

      if (action === 'start') {
        if (!access.control) throw fail('未授予代理启停控制权限。', 403);
        await startServer();
        return;
      }

      if (action === 'stop') {
        if (!access.control) throw fail('未授予代理启停控制权限。', 403);
        await stopServer();
        return;
      }

      if (action === 'upsert-rule') {
        if (!access.edit) throw fail('未授予混沌规则编辑权限。', 403);
        const name = String(payload.name || '').trim().slice(0, 80);
        if (!name) throw fail('请填写规则名称。');
        const kind = ['delay', 'status', 'throttle', 'reset', 'patch-json'].includes(payload.kind) ? payload.kind : 'delay';
        if (kind === 'patch-json' && payload.jsonPatch) {
          try { JSON.parse(String(payload.jsonPatch)); } catch { throw fail('JSON 改写补丁不是合法 JSON。'); }
        }
        const existing = payload.id ? state.rules.find((r) => r.id === payload.id) : null;
        const rule = {
          id: existing?.id || randomUUID(),
          name,
          enabled: payload.enabled !== false,
          pathPattern: String(payload.pathPattern || '/api/').trim().slice(0, 200),
          methods: Array.isArray(payload.methods) ? payload.methods.map((m) => String(m).toUpperCase()) : ['*'],
          rate: Math.max(0, Math.min(100, Number(payload.rate ?? 100))),
          kind,
          delayMs: Math.max(0, Math.min(30_000, Number.isFinite(Number(payload.delayMs)) ? Number(payload.delayMs) : 800)),
          jitterMs: Math.max(0, Math.min(15_000, Number.isFinite(Number(payload.jitterMs)) ? Number(payload.jitterMs) : 200)),
          statusCode: Math.max(200, Math.min(599, Number(payload.statusCode) || 503)),
          responseBody: String(payload.responseBody || '').slice(0, 16_000),
          throttleKbps: Math.max(1, Math.min(10_000, Number(payload.throttleKbps) || 16)),
          jsonPatch: String(payload.jsonPatch || '').slice(0, 16_000),
          updatedAt: new Date().toISOString(),
        };
        await update({ rules: existing ? state.rules.map(item => item === existing ? rule : item) : [rule, ...state.rules] });
        return;
      }

      if (action === 'remove-rule') {
        if (!access.edit) throw fail('未授予混沌规则删除权限。', 403);
        await update({ rules: state.rules.filter(r => r.id !== payload.id) });
        return;
      }

      if (action === 'clear') {
        if (!access.control) throw fail('未授予清空流量记录权限。', 403);
        captures.length = 0;
        return;
      }

      if (action === 'export-har') {
        const capture = payload.id ? findCapture(payload.id) : undefined;
        const subset = payload.id ? (capture ? [capture] : []) : captures;
        return { text: JSON.stringify(buildHar(subset), null, 2), count: subset.length };
      }

      if (action === 'save-to-mock') {
        if (!access.edit) throw fail('未授予转存 Mock 权限。', 403);
        const cap = findCapture(payload.id);
        if (!cap) throw fail('未找到指定抓包记录。', 404);
        if (cap.resBodyNote) throw fail('仅完整的文本响应可转存为 Mock。');
        const pathOnly = cap.path.split('?')[0];
        const collabStore = collab?.();
        if (!collabStore) throw fail('接口模拟服务暂不可用。', 503);
        const body = cap.resBody ?? '';
        let format = 'text';
        if (/[/+]json\b/i.test(String(cap.resHeaders?.['content-type'] || ''))) {
          try { JSON.parse(body); format = 'json'; } catch { /* keep the captured text */ }
        }
        const rule = await collabStore.request('mock', 'create', {
          name: `抓包固化 ${cap.method} ${pathOnly}`.slice(0, 100),
          method: cap.method,
          path: pathOnly,
          active: 0,
          scenarios: [{ name: '来自 HTTP 代理', status: cap.status, format, body, delay: 0 }],
        }, { authorize: access.authorize });
        return { id: rule.id, name: rule.name };
      }

      throw fail('未知的流量代理操作。', 404);
    },
    async close() {
      await stopServer();
    },
  };
}
