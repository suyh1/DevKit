import net from 'node:net';
import tls from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { atomicJsonUpdates } from './atomic-file.mjs';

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
  if (/\/\*(?:!|M!)/i.test(String(sql || ''))) return false;
  const cleaned = stripSqlLiteralsAndComments(String(sql || '')).trim();
  if (!cleaned) return false;
  if (cleaned.replace(/;\s*$/, '').includes(';')) return false;
  if (/^PRAGMA\b/i.test(cleaned)) {
    return !cleaned.includes('=');
  }
  if (!/^(?:SELECT|EXPLAIN|SHOW|DESCRIBE|DESC|WITH)\b/i.test(cleaned)) return false;
  // Strip function calls like REPLACE(...) so SQL string functions don't trigger write keyword detection.
  const withoutFuncCalls = cleaned.replace(/\bREPLACE\s*\(/gi, 'FUNC(');
  return !/\bINTO\s+(?:OUTFILE|DUMPFILE)\b/i.test(withoutFuncCalls) &&
    !/\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|GRANT|REVOKE|ATTACH|DETACH|VACUUM|MERGE|CALL|DO|COPY)\b/i.test(withoutFuncCalls);
}

function sqlCli(profile, args, timeout = 8000) {
  const env = { ...process.env };
  if (profile.engine === 'postgresql') {
    env.PGPASSWORD = profile.password || '';
    return execFileAsync('psql', ['-X', '-w', '-q', '--csv', '-v', 'ON_ERROR_STOP=1',
      '-h', profile.host, '-p', String(profile.port), '-U', profile.username || 'postgres',
      '-d', profile.database || 'postgres', ...args], { env, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
  }
  env.MYSQL_PWD = profile.password || '';
  return execFileAsync('mysql', ['--no-defaults', '--protocol=TCP', '--binary-mode', '--default-character-set=utf8mb4',
    '-h', profile.host, '-P', String(profile.port), '-u', profile.username || 'root',
    ...(profile.database ? ['--database=' + profile.database] : []), '-B', ...args],
  { env, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
}

function cliError(error, engine, action) {
  const name = engine === 'postgresql' ? 'PostgreSQL' : 'MySQL';
  if (error.code === 'ENOENT') return fail('当前主机未安装 ' + (engine === 'postgresql' ? 'psql' : 'mysql') + ' 客户端。');
  if (error.killed) return fail(name + action + '超时。', 504);
  return fail(name + action + '失败：' + (error.stderr?.trim() || '请检查连接、凭据和数据库权限。'));
}

function parsePgCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { cell += '"'; index++; }
      else quoted = !quoted;
    } else if (!quoted && char === ',') {
      row.push(cell); cell = '';
    } else if (!quoted && (char === '\n' || char === '\r' && text[index + 1] === '\n')) {
      rows.push([...row, cell]); row = []; cell = '';
      if (char === '\r') index++;
    } else cell += char;
  }
  if (row.length || cell) rows.push([...row, cell]);
  return rows;
}

function parseMysqlRows(text) {
  const escaped = { n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\' };
  return text.replace(/\r?\n$/, '').split(/\r?\n/).map(line => line.split('\t').map(value =>
    value.replace(/\\([ntr0\\])/g, (_, char) => escaped[char])));
}

const redisReadCommands = new Set(['PING', 'INFO', 'DBSIZE', 'SCAN', 'TYPE', 'TTL', 'PTTL', 'GET', 'MGET', 'STRLEN', 'HGETALL', 'HGET', 'HLEN', 'LRANGE', 'LLEN', 'SMEMBERS', 'SCARD', 'ZRANGE', 'ZCARD', 'EXISTS']);

export async function createDbWorkbench(directory) {
  const folder = path.join(directory, 'db-workbench');
  const file = path.join(folder, 'state.json');
  await mkdir(folder, { recursive: true });
  const state = { connections: [], savedQueries: [] };
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    if (Array.isArray(parsed.connections)) state.connections = parsed.connections;
    if (Array.isArray(parsed.savedQueries)) state.savedQueries = parsed.savedQueries;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const updates = atomicJsonUpdates(file, state);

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
        await updates.update(draft => {
          if (!access.edit) throw fail('未授予数据库连接编辑权限。', 403);
          const engine = payload.engine;
          if (!['redis', 'sqlite', 'mysql', 'postgresql'].includes(engine)) throw fail('仅支持 Redis、SQLite、MySQL 或 PostgreSQL。');
          const name = String(payload.name || '').trim().slice(0, 80);
          if (!name) throw fail('请填写连接名称。');
          const existing = payload.id ? draft.connections.find((c) => c.id === payload.id) : null;
          const record = {
            id: existing?.id || randomUUID(),
            name,
            engine,
            host: String(payload.host || (engine === 'sqlite' ? '' : '127.0.0.1')).trim().slice(0, 200),
            port: Number(payload.port) || (engine === 'redis' ? 6379 : engine === 'mysql' ? 3306 : engine === 'postgresql' ? 5432 : 0),
            username: String(payload.username || '').trim().slice(0, 120),
            password: payload.clearPassword === true ? '' : payload.password !== undefined && payload.password !== '' ? String(payload.password) : (existing?.password || ''),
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
          else draft.connections.unshift(record);
        });
        return { connections: state.connections.map(publicConnection), savedQueries: state.savedQueries };
      }
      if (action === 'remove-connection') {
        await updates.update(draft => {
          if (!access.edit) throw fail('未授予数据库连接编辑权限。', 403);
          draft.connections = draft.connections.filter((c) => c.id !== payload.id);
        });
        return { connections: state.connections.map(publicConnection), savedQueries: state.savedQueries };
      }
      if (action === 'save-query') {
        await updates.update(draft => {
          if (!access.edit) throw fail('未授予保存查询权限。', 403);
          const title = String(payload.title || '').trim().slice(0, 80);
          const sql = String(payload.sql || '').slice(0, 50_000);
          if (!title || !sql.trim()) throw fail('请填写查询标题与内容。');
          const existing = payload.id ? draft.savedQueries.find((q) => q.id === payload.id) : null;
          const item = { id: existing?.id || randomUUID(), title, connectionId: payload.connectionId || '', sql, updatedAt: new Date().toISOString() };
          if (existing) Object.assign(existing, item);
          else draft.savedQueries.unshift(item);
        });
        return { savedQueries: state.savedQueries };
      }
      if (action === 'remove-query') {
        await updates.update(draft => {
          if (!access.edit) throw fail('未授予删除查询权限。', 403);
          draft.savedQueries = draft.savedQueries.filter((q) => q.id !== payload.id);
        });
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
        try {
          await sqlCli(conn, [conn.engine === 'postgresql' ? '-c' : '-e', 'SELECT 1']);
          return { ok: true, latencyMs: Date.now() - start, detail: '数据库身份验证和查询通过' };
        } catch (error) { throw cliError(error, conn.engine, '连接测试'); }
      }
      if (action === 'schema') {
        if (!access.query) throw fail('未授予数据库浏览权限。', 403);
        const conn = findConnection(payload.id);
        if (conn.engine === 'redis') {
          const pattern = String(payload.pattern || '*').trim() || '*';
          let cursor = /^\d{1,20}$/.test(String(payload.cursor || '')) ? String(payload.cursor) : '0';
          const found = new Set(), deadline = Date.now() + 4000;
          const [dbsize] = await redisExec(conn, [['DBSIZE']]);
          for (let iteration = 0; iteration < 12 && found.size < 150 && Date.now() < deadline; iteration++) {
            const [scan] = await redisExec(conn, [['SCAN', cursor, 'MATCH', pattern, 'COUNT', '150']]);
            cursor = String(scan?.[0] || '0');
            for (const key of scan?.[1] || []) found.add(key);
            if (cursor === '0') break;
          }
          const keys = [...found];
          let typed = [];
          if (keys.length) {
            const cmds = keys.flatMap((k) => [['TYPE', k], ['TTL', k]]);
            const meta = await redisExec(conn, cmds);
            typed = keys.map((k, i) => ({ key: k, type: String(meta[i * 2] || 'unknown'), ttl: Number(meta[i * 2 + 1]) }));
          }
          return { engine: 'redis', dbsize, cursor, keys: typed };
        }
        if (conn.engine === 'sqlite') {
          const db = new DatabaseSync(conn.filePath, { readOnly: true });
          try {
            const tables = db.prepare("SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view') ORDER BY type, name").all();
            return { engine: 'sqlite', tables };
          } finally { db.close(); }
        }
        try {
          if (conn.engine === 'postgresql') {
            const { stdout } = await sqlCli(conn, ['-t', '-c', "SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY 1,2 LIMIT 200"]);
            const tables = parsePgCsv(stdout).map(([schema, table, type]) => ({ schema, table, name: schema + '.' + table, type }));
            return { engine: conn.engine, tables };
          }
          const { stdout } = await sqlCli(conn, ['-N', '-e', 'SHOW FULL TABLES']);
          const tables = stdout ? parseMysqlRows(stdout).map(([name, type]) => ({ name, type: type || 'BASE TABLE' })) : [];
          return { engine: conn.engine, tables };
        } catch (error) { throw cliError(error, conn.engine, '结构读取'); }
      }
      if (action === 'table-details') {
        if (!access.query) throw fail('未授予数据库浏览权限。', 403);
        const conn = findConnection(payload.id);
        const table = String(payload.table ?? '');
        const schema = String(payload.schema ?? '');
        if (!table || table.length > 256 || schema.length > 256 || /[\0\r\n]/.test(table + schema)) throw fail('表或模式名称无效。');
        if (conn.engine === 'sqlite') {
          const db = new DatabaseSync(conn.filePath, { readOnly: true });
          try {
            const columns = db.prepare('SELECT name, type, "notnull" AS required, dflt_value FROM pragma_table_xinfo(?)').all(table)
              .map(row => [row.name, row.type, row.required ? '是' : '否', row.dflt_value ?? '']);
            if (!columns.length) throw fail('表已移除或当前不可见。', 404);
            const indexes = db.prepare('SELECT name, "unique" AS is_unique FROM pragma_index_list(?)').all(table)
              .map(row => [row.name, row.is_unique ? '是' : '否',
                db.prepare('SELECT name FROM pragma_index_info(?)').all(row.name).map(item => item.name ?? '表达式').join(', ')]);
            return { columns, indexes };
          } finally { db.close(); }
        }
        try {
          if (conn.engine === 'postgresql') {
            const literal = value => "E'" + value.replaceAll('\\', '\\\\').replaceAll("'", "''") + "'";
            const metadata = 'table_schema=' + literal(schema || 'public') + ' AND table_name=' + literal(table);
            const columns = await sqlCli(conn, ['-t', '-c', "SELECT column_name, data_type, CASE is_nullable WHEN 'YES' THEN '否' ELSE '是' END, column_default FROM information_schema.columns WHERE " + metadata + ' ORDER BY ordinal_position LIMIT 500']);
            const indexes = await sqlCli(conn, ['-t', '-c', "SELECT indexname, CASE WHEN indexdef LIKE 'CREATE UNIQUE%' THEN '是' ELSE '否' END, indexdef FROM pg_indexes WHERE schemaname=" + literal(schema || 'public') + ' AND tablename=' + literal(table) + ' ORDER BY indexname LIMIT 200']);
            return { columns: parsePgCsv(columns.stdout), indexes: parsePgCsv(indexes.stdout) };
          }
          if (conn.engine === 'mysql') {
            const literal = "CONVERT(0x" + Buffer.from(table).toString('hex') + " USING utf8mb4)";
            const columns = await sqlCli(conn, ['-N', '-e', "SELECT COLUMN_NAME, COLUMN_TYPE, IF(IS_NULLABLE='YES','否','是'), COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=" + literal + ' ORDER BY ORDINAL_POSITION LIMIT 500']);
            const indexes = await sqlCli(conn, ['-N', '-e', "SELECT INDEX_NAME, IF(MIN(NON_UNIQUE)=0,'是','否'), GROUP_CONCAT(COALESCE(COLUMN_NAME,'表达式') ORDER BY SEQ_IN_INDEX) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=" + literal + ' GROUP BY INDEX_NAME ORDER BY INDEX_NAME LIMIT 200']);
            return { columns: parseMysqlRows(columns.stdout), indexes: parseMysqlRows(indexes.stdout) };
          }
        } catch (error) { throw cliError(error, conn.engine, '表结构读取'); }
        throw fail('当前连接类型没有表结构。');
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

        try {
          const postgres = conn.engine === 'postgresql';
          const args = postgres
            ? (canWrite ? ['-c', sql] : ['-c', 'BEGIN READ ONLY', '-c', sql, '-c', 'COMMIT'])
            : ['-e', canWrite ? sql : 'SET SESSION TRANSACTION READ ONLY; ' + sql];
          const { stdout } = await sqlCli(conn, args, 15000);
          const [columns = [], ...records] = stdout ? (postgres ? parsePgCsv(stdout) : parseMysqlRows(stdout)) : [];
          return { elapsedMs: Date.now() - start, columns, rows: records.slice(0, 500), total: records.length, truncated: records.length > 500 };
        } catch (error) { throw cliError(error, conn.engine, '查询'); }
      }
      throw fail('未知的数据库工作台操作。', 404);
    },
    close: updates.flush,
  };
}
