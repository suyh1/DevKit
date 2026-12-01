import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAnalysis } from './run';
import { inspectSqlite, inspectFont } from './sqlite-font';
import { convertCoord } from './geo-security-extra';
import { formatMotionCss, formatShadowCss } from '../MotionShadowWorkbench';

import { buildMinimalTtf } from './minimal-ttf.fixture';

describe('13 new local offline tools', () => {
  it('sqlite-inspect reads real SQLite 3 schema and table rows offline', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'devkit-sqlite-'));
    try {
      const dbPath = path.join(dir, 'sample.sqlite');
      const db = new DatabaseSync(dbPath);
      db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, score REAL);');
      db.exec("INSERT INTO users (name, score) VALUES ('张三', 98.5), ('Alice', 87.2);");
      db.close();
      const buf = readFileSync(dbPath);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const report = await inspectSqlite(ab, { sheet: 'users', query: '张三' });
      expect(report.summary).toContain('SQLite');
      expect(report.choices).toContain('users');
      expect(report.rows).toContain('CREATE TABLE users');
      expect(report.data).toContain('张三');
      expect(report.data).not.toContain('Alice');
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
  });

  it('template-render renders CSV rows with helpers and conditionals', async () => {
    const out = await runAnalysis('template-render', 'name,active\nuser_a,true\nuser_b,false', {
      separator: 'newline',
      target: '{{camel name}}:{{#if active}}ON{{else}}OFF{{/if}}',
    });
    expect(out).toBe('userA:ON\nuserB:OFF');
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
