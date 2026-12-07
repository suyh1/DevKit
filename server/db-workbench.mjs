import net from 'node:net';
import tls from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { atomicFile } from './atomic-file.mjs';

const execFileAsync = promisify(execFile);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

// ── Minimal Pure-Node Redis RESP2 Client ────────────────────────────────────

function encodeResp(args) {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const str = String(arg);
    out += `$${Buffer.byteLength(str)}\r\n${str}\r\n`;
  }
  return out;
}

function parseResp(buf, offset = 0) {
  if (offset >= buf.length) return null;
  const prefix = String.fromCharCode(buf[offset]);
  const crlf = buf.indexOf('\r\n', offset);
  if (crlf < 0) return null;
  if (prefix === '+' || prefix === '-' || prefix === ':') {
    const line = buf.toString('utf8', offset + 1, crlf);
    if (prefix === '-') return { value: { __redisError: line }, next: crlf + 2 };
    if (prefix === ':') return { value: Number(line), next: crlf + 2 };
    return { value: line, next: crlf + 2 };
  }
  if (prefix === '$') {
    const len = Number(buf.toString('utf8', offset + 1, crlf));
    if (len < 0) return { value: null, next: crlf + 2 };
    const start = crlf + 2;
    if (start + len + 2 > buf.length) return null;
    return { value: buf.toString('utf8', start, start + len), next: start + len + 2 };
  }
  if (prefix === '*') {
    const count = Number(buf.toString('utf8', offset + 1, crlf));
    if (count < 0) return { value: null, next: crlf + 2 };
    let pos = crlf + 2;
    const arr = [];
    for (let i = 0; i < count; i++) {
      const item = parseResp(buf, pos);
      if (!item) return null;
      arr.push(item.value);
      pos = item.next;
    }
    return { value: arr, next: pos };
  }
  throw fail(`无法解析 Redis 响应前缀：${prefix}`);
}

async function redisExec(profile, commands, timeoutMs = 6000) {
  const host = profile.host || '127.0.0.1';
  const port = Number(profile.port) || 6379;
  const socket = profile.tls
    ? tls.connect({ host, port, rejectUnauthorized: false })
    : net.createConnection({ host, port });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(fail('Redis 连接或执行超时。', 504));
    }, timeoutMs);
    let buffer = Buffer.alloc(0);
    const results = [];
    const queue = [];
    if (profile.password) {
      queue.push(profile.username ? ['AUTH', profile.username, profile.password] : ['AUTH', profile.password]);
    }
    if (Number.isInteger(profile.db) && profile.db > 0) queue.push(['SELECT', String(profile.db)]);
    const prefixCount = queue.length;
    queue.push(...commands);

    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(val);
    };

    socket.once('error', (err) => finish(fail(`Redis 连接失败：${err.message}`, 502)));
    socket.once('end', () => finish(fail('Redis 连接提前关闭，请检查端口、TLS 设置或服务端状态。', 502)));
    socket.once('close', () => finish(fail('Redis 连接已意外断开。', 502)));
    socket.once('connect', () => {
      for (const cmd of queue) socket.write(encodeResp(cmd));
    });
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        while (results.length < queue.length) {
          const parsed = parseResp(buffer, 0);
          if (!parsed) break;
          buffer = buffer.subarray(parsed.next);
          if (parsed.value && typeof parsed.value === 'object' && '__redisError' in parsed.value) {
            return finish(fail(`Redis 错误：${parsed.value.__redisError}`));
          }
          results.push(parsed.value);
        }
        if (results.length === queue.length) finish(null, results.slice(prefixCount));
      } catch (err) {
        finish(err);
      }
    });
  });
}

function stripSqlLiteralsAndComments(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < sql.length) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) { i += 2; continue; }
          i++;
          break;
        }
        if (sql[i] === '\\' && quote !== '"') { i += 2; continue; }
        i++;
      }
      out += ' ';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function isReadOnlySql(sql) {
  const cleaned = stripSqlLiteralsAndComments(String(sql || '')).trim();
  if (!cleaned) return false;
  if (cleaned.replace(/;\s*$/, '').includes(';')) return false;
  if (/^PRAGMA\b/i.test(cleaned)) {
    return !cleaned.includes('=');
  }
  if (!/^(?:SELECT|EXPLAIN|SHOW|DESCRIBE|DESC|WITH)\b/i.test(cleaned)) return false;
  // Strip function calls like REPLACE(...) so SQL string functions don't trigger write keyword detection.
  const withoutFuncCalls = cleaned.replace(/\bREPLACE\s*\(/gi, 'FUNC(');
  return !/\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|GRANT|REVOKE|ATTACH|DETACH|VACUUM|MERGE|CALL|DO|COPY)\b/i.test(withoutFuncCalls);
}

function tcpProbe(host, port, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const sock = net.createConnection({ host, port });
    const timer = setTimeout(() => { sock.destroy(); reject(fail(`连接 ${host}:${port} 超时`, 504)); }, timeoutMs);
    sock.once('connect', () => { clearTimeout(timer); sock.destroy(); resolve(Date.now() - start); });
    sock.once('error', (err) => { clearTimeout(timer); sock.destroy(); reject(fail(`无法连接 ${host}:${port}：${err.message}`, 502)); });
  });
}

const redisReadCommands = new Set(['PING', 'INFO', 'DBSIZE', 'SCAN', 'TYPE', 'TTL', 'PTTL', 'GET', 'MGET', 'STRLEN', 'HGETALL', 'HGET', 'HLEN', 'LRANGE', 'LLEN', 'SMEMBERS', 'SCARD', 'ZRANGE', 'ZCARD', 'EXISTS']);

export async function createDbWorkbench(directory) {
  const folder = path.join(directory, 'db-workbench');
  const file = path.join(folder, 'state.json');
  await mkdir(folder, { recursive: true });
  let state = { connections: [], savedQueries: [] };
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(parsed.connections)) state.connections = parsed.connections;
    if (Array.isArray(parsed.savedQueries)) state.savedQueries = parsed.savedQueries;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  async function persist() {
    await atomicFile(file, JSON.stringify(state, null, 2));
  }

  function publicConnection(c) {
    return {
      id: c.id,
      name: c.name,
      engine: c.engine,
      host: c.host || '',
      port: c.port || 0,
      username: c.username || '',
      database: c.database || '',
      filePath: c.filePath || '',
      db: c.db || 0,
      tls: !!c.tls,
      project: c.project || '',
      readOnly: c.readOnly !== false,
      hasPassword: !!c.password,
      updatedAt: c.updatedAt,
    };
  }

  function findConnection(id) {
    const conn = state.connections.find((c) => c.id === id);
    if (!conn) throw fail('未找到指定的数据库连接档案。', 404);
    return conn;
  }

  return {
    async request(action, payload = {}, access = { edit: true, query: true, write: true }) {
      if (action === 'get') {
        return {
          connections: state.connections.map(publicConnection),
          savedQueries: state.savedQueries,
        };
      }
      if (action === 'save-connection') {
        if (!access.edit) throw fail('未授予数据库连接编辑权限。', 403);
        const engine = payload.engine;
        if (!['redis', 'sqlite', 'mysql', 'postgresql'].includes(engine)) throw fail('仅支持 Redis、SQLite、MySQL 或 PostgreSQL。');
        const name = String(payload.name || '').trim().slice(0, 80);
        if (!name) throw fail('请填写连接名称。');
        const existing = payload.id ? state.connections.find((c) => c.id === payload.id) : null;
        const record = {
          id: existing?.id || randomUUID(),
          name,
          engine,
          host: String(payload.host || (engine === 'sqlite' ? '' : '127.0.0.1')).trim().slice(0, 200),
          port: Number(payload.port) || (engine === 'redis' ? 6379 : engine === 'mysql' ? 3306 : engine === 'postgresql' ? 5432 : 0),
          username: String(payload.username || '').trim().slice(0, 120),
          password: payload.password !== undefined && payload.password !== '' ? String(payload.password) : (existing?.password || ''),
          database: String(payload.database || '').trim().slice(0, 120),
          filePath: String(payload.filePath || '').trim().slice(0, 500),
          db: Math.max(0, Math.min(15, Number.parseInt(payload.db, 10) || 0)),
          tls: payload.tls === true,
          project: String(payload.project || '').trim().slice(0, 80),
          readOnly: payload.readOnly !== false,
          updatedAt: new Date().toISOString(),
        };
        if (engine === 'sqlite' && !record.filePath) throw fail('SQLite 连接请填写数据库文件路径。');
        if (existing) Object.assign(existing, record);
        else state.connections.unshift(record);
        await persist();
        return { connections: state.connections.map(publicConnection), savedQueries: state.savedQueries };
      }
      if (action === 'remove-connection') {
        if (!access.edit) throw fail('未授予数据库连接编辑权限。', 403);
        state.connections = state.connections.filter((c) => c.id !== payload.id);
        await persist();
        return { connections: state.connections.map(publicConnection), savedQueries: state.savedQueries };
      }
      if (action === 'save-query') {
        if (!access.edit) throw fail('未授予保存查询权限。', 403);
        const title = String(payload.title || '').trim().slice(0, 80);
        const sql = String(payload.sql || '').slice(0, 50_000);
        if (!title || !sql.trim()) throw fail('请填写查询标题与内容。');
        const existing = payload.id ? state.savedQueries.find((q) => q.id === payload.id) : null;
        const item = { id: existing?.id || randomUUID(), title, connectionId: payload.connectionId || '', sql, updatedAt: new Date().toISOString() };
        if (existing) Object.assign(existing, item);
        else state.savedQueries.unshift(item);
        await persist();
        return { savedQueries: state.savedQueries };
      }
      if (action === 'remove-query') {
        if (!access.edit) throw fail('未授予删除查询权限。', 403);
        state.savedQueries = state.savedQueries.filter((q) => q.id !== payload.id);
        await persist();
        return { savedQueries: state.savedQueries };
      }
      if (action === 'test') {
        if (!access.query) throw fail('未授予数据库查询与探测权限。', 403);
        const conn = findConnection(payload.id);
        const start = Date.now();
        if (conn.engine === 'redis') {
          const [pong, dbsize] = await redisExec(conn, [['PING'], ['DBSIZE']]);
          return { ok: true, latencyMs: Date.now() - start, detail: `Redis ${pong} · 当前库约 ${dbsize} 个 Key` };
        }
        if (conn.engine === 'sqlite') {
          const db = new DatabaseSync(conn.filePath, { readOnly: true });
          try {
            const count = db.prepare("SELECT count(*) AS c FROM sqlite_master WHERE type='table'").get();
            return { ok: true, latencyMs: Date.now() - start, detail: `SQLite 连接正常 · 共 ${count.c} 张表` };
          } finally { db.close(); }
        }
        const ms = await tcpProbe(conn.host, conn.port);
        return { ok: true, latencyMs: ms, detail: `${conn.engine.toUpperCase()} TCP ${conn.host}:${conn.port} 连通（${ms} ms）` };
      }
      if (action === 'schema') {
        if (!access.query) throw fail('未授予数据库浏览权限。', 403);
        const conn = findConnection(payload.id);
        if (conn.engine === 'redis') {
          const pattern = String(payload.pattern || '*').trim() || '*';
          const [scanRes, dbsize] = await redisExec(conn, [['SCAN', '0', 'MATCH', pattern, 'COUNT', '150'], ['DBSIZE']]);
          const keys = Array.isArray(scanRes?.[1]) ? scanRes[1].slice(0, 150) : [];
          let typed = [];
          if (keys.length) {
            const cmds = keys.flatMap((k) => [['TYPE', k], ['TTL', k]]);
            const meta = await redisExec(conn, cmds);
            typed = keys.map((k, i) => ({ key: k, type: String(meta[i * 2] || 'unknown'), ttl: Number(meta[i * 2 + 1]) }));
          }
          return { engine: 'redis', dbsize, keys: typed };
        }
        if (conn.engine === 'sqlite') {
          const db = new DatabaseSync(conn.filePath, { readOnly: true });
          try {
            const tables = db.prepare("SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view') ORDER BY type, name").all();
            return { engine: 'sqlite', tables };
          } finally { db.close(); }
        }
        if (conn.engine === 'postgresql') {
          const env = { ...process.env, ...(conn.password ? { PGPASSWORD: conn.password } : {}) };
          try {
            const { stdout } = await execFileAsync('psql', ['-h', conn.host, '-p', String(conn.port), '-U', conn.username || 'postgres', '-d', conn.database || 'postgres', '-At', '-F', '\t', '-c', "SELECT table_schema || '.' || table_name, table_type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY 1 LIMIT 200"], { env, timeout: 8000, maxBuffer: 2 * 1024 * 1024 });
            const tables = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => { const [name, type] = line.split('\t'); return { name, type }; });
            return { engine: 'postgresql', tables };
          } catch (err) {
            throw fail(err.code === 'ENOENT' ? '当前主机未安装 psql 客户端，仅支持 TCP 连通探测；安装 PostgreSQL CLI 后可直接浏览结构并执行查询。' : `PostgreSQL 结构读取失败：${err.stderr || err.message}`);
          }
        }
        if (conn.engine === 'mysql') {
          const args = ['-h', conn.host, '-P', String(conn.port), '-u', conn.username || 'root', ...(conn.database ? [conn.database] : []), '-N', '-B', '-e', 'SHOW FULL TABLES'];
          const env = { ...process.env, ...(conn.password ? { MYSQL_PWD: conn.password } : {}) };
          try {
            const { stdout } = await execFileAsync('mysql', args, { env, timeout: 8000, maxBuffer: 2 * 1024 * 1024 });
            const tables = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => { const [name, type] = line.split('\t'); return { name, type: type || 'BASE TABLE' }; });
            return { engine: 'mysql', tables };
          } catch (err) {
            throw fail(err.code === 'ENOENT' ? '当前主机未安装 mysql 客户端，仅支持 TCP 连通探测；安装 MySQL CLI 后可直接浏览结构并执行查询。' : `MySQL 结构读取失败：${err.stderr || err.message}`);
          }
        }
      }
      if (action === 'redis-get') {
        if (!access.query) throw fail('未授予读取权限。', 403);
        const conn = findConnection(payload.id);
        const key = String(payload.key || '');
        if (!key) throw fail('请指定 Key 名称。');
        const [type, ttl] = await redisExec(conn, [['TYPE', key], ['TTL', key]]);
        let value = null;
        if (type === 'string') [value] = await redisExec(conn, [['GET', key]]);
        else if (type === 'hash') {
          const [raw] = await redisExec(conn, [['HGETALL', key]]);
          const obj = {};
          for (let i = 0; i < (raw?.length || 0); i += 2) obj[raw[i]] = raw[i + 1];
          value = obj;
        } else if (type === 'list') [value] = await redisExec(conn, [['LRANGE', key, '0', '199']]);
        else if (type === 'set') [value] = await redisExec(conn, [['SMEMBERS', key]]);
        else if (type === 'zset') [value] = await redisExec(conn, [['ZRANGE', key, '0', '199', 'WITHSCORES']]);
        return { key, type, ttl, value };
      }
      if (action === 'query') {
        if (!access.query) throw fail('未授予数据库查询权限。', 403);
        const conn = findConnection(payload.id);
        const canWrite = access.write === true && conn.readOnly === false;
        const start = Date.now();

        if (conn.engine === 'redis') {
          const text = String(payload.sql || '').trim();
          const tokens = text.match(/"[^"]*"|'[^']*'|\S+/g)?.map((t) => t.replace(/^(["'])(.*)\1$/, '$2')) || [];
          if (!tokens.length) throw fail('请输入 Redis 命令（如 GET key 或 INFO server）。');
          const cmd = tokens[0].toUpperCase();
          if (!canWrite && !redisReadCommands.has(cmd)) throw fail(`当前连接或权限为只读模式，不允许执行 ${cmd}。`, 403);
          const [res] = await redisExec(conn, [tokens]);
          return { elapsedMs: Date.now() - start, columns: ['结果'], rows: [[typeof res === 'object' ? JSON.stringify(res, null, 2) : String(res ?? '(nil)')]], truncated: false };
        }

        const sql = String(payload.sql || '').trim();
        if (!sql) throw fail('请输入 SQL 查询语句。');
        if (!canWrite && !isReadOnlySql(sql)) throw fail('当前连接或访客权限仅允许单条只读 SQL（SELECT / PRAGMA / EXPLAIN / SHOW / WITH）。', 403);

        if (conn.engine === 'sqlite') {
          const db = new DatabaseSync(conn.filePath, { readOnly: !canWrite });
          try {
            if (isReadOnlySql(sql)) {
              const all = db.prepare(sql).all();
              const truncated = all.length > 500;
              const slice = all.slice(0, 500);
              const columns = slice.length ? Object.keys(slice[0]) : [];
              const rows = slice.map((r) => columns.map((c) => (r[c] === null || r[c] === undefined ? '' : typeof r[c] === 'object' ? JSON.stringify(r[c]) : String(r[c]))));
              return { elapsedMs: Date.now() - start, columns, rows, total: all.length, truncated };
            }
            const info = db.prepare(sql).run();
            return { elapsedMs: Date.now() - start, columns: ['影响行数', '最后插入 ID'], rows: [[String(info.changes), String(info.lastInsertRowid)]], total: 1, truncated: false };
          } finally { db.close(); }
        }

        if (conn.engine === 'postgresql') {
          const env = { ...process.env, ...(conn.password ? { PGPASSWORD: conn.password } : {}) };
          const psqlArgs = ['-h', conn.host, '-p', String(conn.port), '-U', conn.username || 'postgres', '-d', conn.database || 'postgres', '-A', '-F', '\t', '-P', 'footer=off', '-v', 'ON_ERROR_STOP=1'];
          if (!canWrite) {
            psqlArgs.push('-c', 'BEGIN TRANSACTION READ ONLY', '-c', sql, '-c', 'COMMIT');
          } else {
            psqlArgs.push('-c', sql);
          }
          try {
            const { stdout } = await execFileAsync('psql', psqlArgs, { env, timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
            const rawLines = stdout.trim().split(/\r?\n/).filter((l) => l !== '' && l !== 'BEGIN' && l !== 'COMMIT');
            const header = rawLines[0]?.split('\t') || ['结果'];
            const body = rawLines.slice(1, 501).map((l) => l.split('\t'));
            return { elapsedMs: Date.now() - start, columns: header, rows: body, total: Math.max(0, rawLines.length - 1), truncated: rawLines.length > 501 };
          } catch (err) {
            throw fail(err.code === 'ENOENT' ? '当前主机未安装 psql 客户端，安装 PostgreSQL CLI 后可直接执行查询。' : `PostgreSQL 查询失败：${(err.stderr || err.message || '').trim()}`);
          }
        }

        if (conn.engine === 'mysql') {
          const env = { ...process.env, ...(conn.password ? { MYSQL_PWD: conn.password } : {}) };
          const execSql = !canWrite ? `SET SESSION TRANSACTION READ ONLY; ${sql}` : sql;
          try {
            const { stdout } = await execFileAsync('mysql', ['-h', conn.host, '-P', String(conn.port), '-u', conn.username || 'root', ...(conn.database ? [conn.database] : []), '-B', '-e', execSql], { env, timeout: 15000, maxBuffer: 4 * 1024 * 1024 });
            const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
            const header = lines[0]?.split('\t') || ['结果'];
            const body = lines.slice(1, 501).map((l) => l.split('\t'));
            return { elapsedMs: Date.now() - start, columns: header, rows: body, total: Math.max(0, lines.length - 1), truncated: lines.length > 501 };
          } catch (err) {
            throw fail(err.code === 'ENOENT' ? '当前主机未安装 mysql 客户端，安装 MySQL CLI 后可直接执行查询。' : `MySQL 查询失败：${(err.stderr || err.message || '').trim()}`);
          }
        }
      }
      throw fail('未知的数据库工作台操作。', 404);
    },
    async close() {},
  };
}
