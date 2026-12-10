import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAnalysis } from './run';
import { inspectSqlite, inspectFont } from './sqlite-font';
import { convertCoord } from './geo-security-extra';
import { formatMotionCss, formatShadowCss } from '../MotionShadowWorkbench';

function buildMinimalTtf(): ArrayBuffer {
  // Minimal valid SFNT TTF containing head, hhea, maxp, OS/2, name, post, cmap (format 4)
  const makeHead = () => {
    const b = new Uint8Array(54);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x00010000);
    v.setUint16(18, 1000); // unitsPerEm
    return b;
  };
  const makeHhea = () => {
    const b = new Uint8Array(36);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x00010000);
    v.setInt16(4, 800);
    v.setInt16(6, -200);
    v.setInt16(8, 0);
    return b;
  };
  const makeMaxp = () => {
    const b = new Uint8Array(6);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x00005000);
    v.setUint16(4, 128); // numGlyphs
    return b;
  };
  const makeOs2 = () => {
    const b = new Uint8Array(78);
    const v = new DataView(b.buffer);
    v.setUint16(4, 500); // Medium
    v.setUint16(6, 5); // Normal width
    return b;
  };
  const makePost = () => {
    const b = new Uint8Array(32);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x00030000);
    v.setUint32(12, 1); // monospace
    return b;
  };
  const makeName = () => {
    const text = 'DevKitSans';
    const utf16 = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i++) utf16[i * 2 + 1] = text.charCodeAt(i);
    const b = new Uint8Array(6 + 12 + utf16.length);
    const v = new DataView(b.buffer);
    v.setUint16(2, 1); // count
    v.setUint16(4, 18); // stringOffset
    v.setUint16(6, 3); // platform Windows
    v.setUint16(8, 1); // Unicode BMP
    v.setUint16(10, 0x0409);
    v.setUint16(12, 1); // family name
    v.setUint16(14, utf16.length);
    v.setUint16(16, 0);
    b.set(utf16, 18);
    return b;
  };
  const makeCmap = () => {
    // cmap header (4) + 1 subtable record (8) + format 4 subtable covering 0x0041..0x005A and 0x4E00..0x4E09
    const b = new Uint8Array(12 + 14 + 6 + 2 + 6);
    const v = new DataView(b.buffer);
    v.setUint16(2, 1); // numTables
    v.setUint32(8, 12); // subtable offset
    v.setUint16(12, 4); // format 4
    v.setUint16(18, 6); // segCountX2 = 3 segments
    // endCodes: 0x005A, 0x4E09, 0xFFFF
    v.setUint16(26, 0x005a);
    v.setUint16(28, 0x4e09);
    v.setUint16(30, 0xffff);
    // startCodes: 0x0041, 0x4E00, 0xFFFF
    v.setUint16(34, 0x0041);
    v.setUint16(36, 0x4e00);
    v.setUint16(38, 0xffff);
    return b;
  };

  const tables: [string, Uint8Array][] = [
    ['OS/2', makeOs2()],
    ['cmap', makeCmap()],
    ['head', makeHead()],
    ['hhea', makeHhea()],
    ['maxp', makeMaxp()],
    ['name', makeName()],
    ['post', makePost()],
  ];
  const headerSize = 12 + tables.length * 16;
  let total = headerSize;
  const offsets: number[] = [];
  for (const [, data] of tables) {
    offsets.push(total);
    total += (data.length + 3) & ~3;
  }
  const buf = new ArrayBuffer(total);
  const out = new Uint8Array(buf);
  const view = new DataView(buf);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tables.length);
  tables.forEach(([tag, data], i) => {
    const rec = 12 + i * 16;
    for (let j = 0; j < 4; j++) out[rec + j] = tag.charCodeAt(j);
    view.setUint32(rec + 8, offsets[i]);
    view.setUint32(rec + 12, data.length);
    out.set(data, offsets[i]);
  });
  return buf;
}

describe('13 new local offline tools', () => {
  it('sqlite-inspect reads real SQLite 3 schema and table rows offline', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'devkit-sqlite-'));
    try {
      const dbPath = path.join(dir, 'sample.sqlite');
      const db = new DatabaseSync(dbPath);
      db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, score REAL);');
      db.exec("INSERT INTO users (name, score) VALUES ('张三', 98.5), ('Alice', 87.2);");
      db.close();
      const buf = readFileSync(dbPath);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const report = inspectSqlite(ab, { sheet: 'users', query: '张三' });
      expect(report.summary).toContain('SQLite');
      expect(report.choices).toContain('users');
      expect(report.rows).toContain('CREATE TABLE users');
      expect(report.data).toContain('张三');
      expect(report.data).not.toContain('Alice');

      // Regression: non-first INTEGER PRIMARY KEY and WITHOUT ROWID table
      const db2 = new DatabaseSync(dbPath);
      db2.exec('CREATE TABLE t_mid (tag TEXT, id INTEGER PRIMARY KEY); INSERT INTO t_mid (tag, id) VALUES (NULL, 42);');
      db2.exec('CREATE TABLE t_wor (k TEXT PRIMARY KEY, v INT) WITHOUT ROWID; INSERT INTO t_wor (k, v) VALUES (\'alpha\', 7);');
      db2.close();
      const buf2 = readFileSync(dbPath);
      const ab2 = buf2.buffer.slice(buf2.byteOffset, buf2.byteOffset + buf2.byteLength);
      const midReport = inspectSqlite(ab2, { sheet: 't_mid' });
      expect(midReport.data).toContain(',42');
      expect(midReport.data).not.toContain('42,42');
      const worReport = inspectSqlite(ab2, { sheet: 't_wor' });
      expect(worReport.data).toContain('alpha,7');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('font-inspect parses SFNT metadata and CJK/Latin coverage', async () => {
    const report = await inspectFont(buildMinimalTtf(), 'DevKitSans.ttf');
    expect(report.summary).toContain('DevKitSans');
    expect(report.rows).toContain('Medium (500)');
    expect(report.rows).toContain('是 (Monospace)');
    expect(report.rows).toContain('26 / 95');
    expect(report.rows).toContain('10 / 20,992');
  });

  it('sql-dialect converts MySQL DDL & LIMIT to DM8 and Oracle', async () => {
    const src = 'CREATE TABLE `orders` (`id` BIGINT AUTO_INCREMENT PRIMARY KEY, `ok` TINYINT(1)) ENGINE=InnoDB;\nSELECT IFNULL(id, 0) FROM orders LIMIT 10, 20;';
    const dm = await runAnalysis('sql-dialect', src, { source: 'mysql', targetDialect: 'dm8' });
    expect(dm).toContain('IDENTITY(1, 1)');
    expect(dm).toContain('NVL(id, 0)');
    expect(dm).not.toContain('ENGINE=InnoDB');
    const ora = await runAnalysis('sql-dialect', src, { source: 'mysql', targetDialect: 'oracle' });
    expect(ora).toContain('OFFSET 10 ROWS FETCH NEXT 20 ROWS ONLY');
    // Regression: preserve string literals, array subscripts [0], and complex GROUP_CONCAT
    const tricky = "SELECT arr[0], 'keep `raw` [1]', GROUP_CONCAT(DISTINCT tag ORDER BY id SEPARATOR '|') FROM t;";
    const pg = await runAnalysis('sql-dialect', tricky, { source: 'mysql', targetDialect: 'postgresql' });
    expect(pg).toContain('arr[0]');
    expect(pg).toContain("'keep `raw` [1]'");
    expect(pg).toContain("STRING_AGG(DISTINCT CAST(tag AS TEXT), '|' ORDER BY id)");
  });

  it('http-raw dissects raw HTTP, multipart, and SSE', async () => {
    const httpOut = JSON.parse(await runAnalysis('http-raw', 'POST /a?x=1 HTTP/1.1\nContent-Type: application/json\n\n{"ok":true}', { mode: 'auto' }));
    expect(httpOut.kind).toBe('http-request');
    expect(httpOut.body.ok).toBe(true);
    const sseOut = JSON.parse(await runAnalysis('http-raw', 'id: 7\nevent: tick\ndata: {"n":1}\n\n', { mode: 'auto' }));
    expect(sseOut.kind).toBe('sse');
    expect(sseOut.events[0].data.n).toBe(1);
    const mp = '--b123\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--b123--';
    const mpOut = JSON.parse(await runAnalysis('http-raw', mp, { mode: 'auto' }));
    expect(mpOut.kind).toBe('multipart');
    expect(mpOut.parts[0].filename).toBe('a.txt');
    // Regression: UTF-8 multi-byte chunked body decoded by byte length
    const chunkPayload = '你好世界';
    const chunkHex = new TextEncoder().encode(chunkPayload).length.toString(16);
    const chunkedRes = `HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n${chunkHex}\r\n${chunkPayload}\r\n0\r\n\r\n`;
    const chunkOut = JSON.parse(await runAnalysis('http-raw', chunkedRes, { mode: 'http' }));
    expect(chunkOut.body).toBe('你好世界');
  });

  it('template-render renders CSV rows with helpers and conditionals', async () => {
    const out = await runAnalysis('template-render', 'name,active\nuser_a,true\nuser_b,false', {
      separator: 'newline',
      target: '{{camel name}}:{{#if active}}ON{{else}}OFF{{/if}}',
    });
    expect(out).toBe('userA:ON\nuserB:OFF');
    // Regression: nested {{#each}} and {{#if}}
    const nested = await runAnalysis('template-render', '[{"group":"G1","items":[{"k":"a","ok":true},{"k":"b","ok":false}]}]', {
      separator: 'newline',
      target: '{{group}}:[{{#each items}}{{#if ok}}{{k}}{{/if}}{{/each}}]',
    });
    expect(nested).toBe('G1:[a]');
    const literal = await runAnalysis('template-render', '{"姓名":"{{secret}}","secret":"敏感值","user-name":"读者"}', {
      target: '{{#if user-name}}{{姓名}}：{{user-name}}{{/if}}',
    });
    expect(literal).toBe('{{secret}}：读者');
  });

  it('log-analyze summarizes Nginx access logs with latencies', async () => {
    const logs = [
      '10.0.0.1 - - [29/Nov/2026:10:00:00 +0800] "GET /api/items/12 HTTP/1.1" 200 100 rt=0.050',
      '10.0.0.2 - - [29/Nov/2026:10:00:01 +0800] "GET /api/items/99 HTTP/1.1" 500 20 rt=0.400',
    ].join('\n');
    const out = await runAnalysis('log-analyze', logs, { format: 'auto', view: 'paths' });
    expect(out).toContain('GET /api/items/:id');
    expect(out).toContain('50.0%');
  });

  it('route-match evaluates Nginx precedence and Express params', async () => {
    const ng = await runAnalysis('route-match', 'location = /a\nlocation ^~ /static/\nlocation ~* \\.png$\nlocation /', {
      mode: 'nginx',
      target: '/a\n/static/x.png\n/img/x.PNG',
    });
    expect(ng).toContain('精确匹配 (=)');
    expect(ng).toContain('跳过正则检查');
    expect(ng).toContain('正则按声明顺序优先命中');
    const exp = await runAnalysis('route-match', '/users/:id/orders/:oid', { mode: 'route', target: '/users/42/orders/99' });
    expect(exp).toContain('42');
    expect(exp).toContain('99');
  });

  it('secret-scan detects and redacts credentials and PII', async () => {
    const sample = 'AK=LTAI5tAbCdEfGhIjKlMn1234\nDB=postgres://u:Pass1234@10.0.0.1:5432/db\nTEL=13800138000';
    const report = await runAnalysis('secret-scan', sample, { mode: 'report', pii: 'on' });
    expect(report).toContain('阿里云 AccessKey ID');
    expect(report).toContain('含密码的连接串');
    const redacted = await runAnalysis('secret-scan', sample, { mode: 'redact', pii: 'on' });
    expect(redacted).not.toContain('LTAI5tAbCdEfGhIjKlMn1234');
    expect(redacted).toContain('[REDACTED:');
  });

  it('coord-convert round-trips WGS84 <-> GCJ02 <-> BD09 and WKT', async () => {
    const [gLng, gLat] = convertCoord(116.3912757, 39.906217, 'wgs84', 'gcj02');
    const [wLng, wLat] = convertCoord(gLng, gLat, 'gcj02', 'wgs84');
    expect(Math.abs(wLng - 116.3912757)).toBeLessThan(1e-6);
    expect(Math.abs(wLat - 39.906217)).toBeLessThan(1e-6);
    const wkt = JSON.parse(await runAnalysis('coord-convert', 'POINT (116.3912757 39.906217)', { from: 'wgs84', to: 'gcj02', format: 'wkt' }));
    expect(wkt.type).toBe('Point');
  });

  it('snowflake parses and generates 64-bit IDs', async () => {
    const gen = await runAnalysis('snowflake', '3', { mode: 'generate', preset: 'twitter', datacenter: '2', worker: '5' });
    const firstId = gen.split('\n')[1].split(',')[1];
    const parsed = await runAnalysis('snowflake', firstId, { mode: 'parse', preset: 'twitter' });
    expect(parsed).toContain(',2,5,0,');
    // Regression: Sonyflake puts 8-bit sequence above 16-bit machine ID
    const sonyId = ((100n << 24n) | (7n << 16n) | 513n).toString();
    const sonyParsed = await runAnalysis('snowflake', sonyId, { mode: 'parse', preset: 'sonyflake' });
    expect(sonyParsed).toContain(',-,513,7,');
  });

  it('cors-csp audits CSP risks and simulates CORS preflight', async () => {
    const cspOut = await runAnalysis('cors-csp', "default-src 'self'; script-src 'self' 'unsafe-inline'", {
      mode: 'csp', origin: 'https://app.example.com', resource: 'script-src', testUrl: 'https://evil.example/a.js',
    });
    expect(cspOut).toContain('无法防御内联 XSS');
    expect(cspOut).toContain('被 CSP 拦截');
    const corsOut = await runAnalysis('cors-csp', 'Access-Control-Allow-Origin: *\nAccess-Control-Allow-Credentials: true', {
      mode: 'cors', origin: 'https://web.example.com', method: 'POST', credentials: 'on',
    });
    expect(corsOut).toContain('浏览器拦截');
    expect(corsOut).toContain('禁止使用通配符 *');
    // Regression: Authorization is never matched by wildcard * and Content-Type (non-simple) triggers preflight
    const authWildcard = await runAnalysis('cors-csp', 'Access-Control-Allow-Origin: *\nAccess-Control-Allow-Methods: POST\nAccess-Control-Allow-Headers: *', {
      mode: 'cors', origin: 'https://web.example.com', method: 'POST', reqHeaders: 'Content-Type, Authorization', credentials: 'off',
    });
    expect(authWildcard).toContain('浏览器拦截');
    expect(authWildcard).toContain('Authorization');
  });

  it('otp-debug computes RFC 6238 TOTP & RFC 4226 HOTP test vectors', async () => {
    // RFC 4226 test vector secret: "12345678901234567890" -> Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
    const hotp = await runAnalysis('otp-debug', 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', {
      mode: 'hotp', algorithm: 'SHA1', digits: '6', counter: '0', verify: '755224',
    });
    expect(hotp).toContain('755224');
    expect(hotp).toContain('通过（匹配计数 0）');
    // RFC 6238 TOTP at timestamp 59 -> 287082 (6-digit SHA1)
    const totp = await runAnalysis('otp-debug', 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', {
      mode: 'totp', algorithm: 'SHA1', digits: '6', period: '30', timestamp: '59', verify: '287082',
    });
    expect(totp).toContain('287082');
    expect(totp).toContain('通过（偏移 当前窗口）');
  });

  it('css-motion-shadow formats valid CSS', () => {
    expect(formatMotionCss([0.22, 0.82, 0.23, 1], 320)).toContain('cubic-bezier(0.22, 0.82, 0.23, 1)');
    expect(formatShadowCss([{ id: '1', inset: false, x: 0, y: 4, blur: 12, spread: 0, color: '#000000', alpha: 0.2 }])).toContain('0px 4px 12px 0px rgba(0, 0, 0, 0.2)');
  });
});
