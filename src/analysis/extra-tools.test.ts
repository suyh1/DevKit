import { describe, expect, it } from 'vitest';
import { runAnalysis } from './run';
import { formatMotionCss, formatShadowCss } from '../MotionShadowWorkbench';

describe('local offline tools', () => {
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
