import { describe, expect, it } from 'vitest';
import { editNginxArgs, parseNginx } from '../shared/nginx.mjs';
import { editArguments } from './nginx-arguments';
import { indexPathSuffixes, pathSuffix } from './PathSummary';
import { progressReporter } from './transfer-progress';

describe('Nginx fields during background parsing', () => {
  it.each([32767, 32768, 50000])('keeps edits relative to the same %i-character snapshot', length => {
    const source = ('worker_processes auto;\nhttp {\nserver {\nlisten 80;\nlisten 8080;\n}\n}\n#').padEnd(length, 'x');
    const [worker, http] = parseNginx(source);
    const server = http.children[0], [first, last] = server.children;
    const a = editArguments(source, undefined, worker, '1');
    const b = editArguments(source, a.changes, last, '127.0.0.1:80');
    const c = editArguments(source, b.changes, first, '  12345 ');
    expect(() => editArguments(source, c.changes, worker, 'auto;')).toThrow();
    expect(c.changes.get(worker.id)?.value).toBe('1');
    const d = editArguments(source, c.changes, worker, 'auto');
    expect(d.changes.has(worker.id)).toBe(false);
    const e = editArguments(source, d.changes, first, '444');
    expect(e.source).toBe(source.replace('listen 80;', 'listen 444;').replace('listen 8080;', 'listen 127.0.0.1:80;'));
    expect(editArguments(source, undefined, first, '  110  ').source).toBe(editNginxArgs(source, first, '  110  '));
  });
  it('edits nested blocks and repeated directives without reusing shifted positions', () => {
    const source = 'http { server { location / { return 200; } } }';
    const location = parseNginx(source)[0].children[0].children[0];
    const a = editArguments(source, undefined, location, '/api/v1');
    const b = editArguments(source, a.changes, location.children[0], '204');
    expect(b.source).toBe('http { server { location /api/v1 { return 204; } } }');
    expect(() => editArguments(source, a.changes, location.children[0], '204; include extra')).toThrow();
  });
});

describe('Nginx instance and document labels', () => {
  it('matches per-path labels across each host, including 100 long shared suffixes', () => {
    const paths = Array.from({ length: 100 }, (_, i) => '/opt/services/api-' + i + '/config/nginx/conf/nginx.conf');
    const labels = indexPathSuffixes(paths);
    for (const path of paths) expect(labels.get(path)).toBe(pathSuffix(path, paths));
    expect(labels.get(paths[99])).toBe('…/api-99/config/nginx/conf/nginx.conf');
    expect(indexPathSuffixes([paths[99]]).get(paths[99])).toBe('…/conf/nginx.conf');
    expect(indexPathSuffixes([paths[1], paths[1]]).get(paths[1])).toBe('…/conf/nginx.conf');
  });
  it('shortens names again after renaming or removing a conflicting document', () => {
    const a = 'C:\\service\\one\\conf\\common.conf', b = 'C:\\service\\two\\conf\\common.conf';
    expect(indexPathSuffixes([a, b], true).get(a)).toBe('…\\one\\conf\\common.conf');
    expect(indexPathSuffixes([a, b + '.new'], true).get(a)).toBe('common.conf');
    expect(indexPathSuffixes([a], true).get(a)).toBe('common.conf');
    expect(indexPathSuffixes(['/etc/nginx.conf', '/opt/etc/nginx.conf']).get('/etc/nginx.conf')).toBe('/etc/nginx.conf');
  });
});

it('throttles 2,048 chunk callbacks while sending phase transitions and completion immediately', () => {
  const messages: string[] = [];
  let clock = 0;
  const report = progressReporter(text => messages.push(text), () => clock);
  for (; clock < 1024; clock++) report('check ' + clock);
  report('upload', true);
  for (; clock < 2048; clock++) report('upload ' + clock);
  expect(messages).toHaveLength(22);
  expect(messages[0]).toBe('check 0');
  expect(messages[11]).toBe('upload');
  report('paused', true);
  report('');
  report('resume');
  report('complete', true);
  expect(messages.slice(-4)).toEqual(['paused', '', 'resume', 'complete']);
});
