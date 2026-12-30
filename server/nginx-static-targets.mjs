import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseNginx } from '../shared/nginx.mjs';
import { inspectNginx } from './nginx-inspection.mjs';

const named = (nodes, name) => nodes.filter((node) => node.name === name);
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// A file included in different parent blocks must inherit the parent at that use site.
export async function staticTargets(instance, readDocument) {
  const includes = new Map();
  const scan = await inspectNginx(instance, readDocument, undefined, includes);
  const incomplete = scan.incomplete;
  const revision = digest([instance, scan.configFiles.map((doc) => [doc.path, doc.hash]), [...includes]]);
  const warnings = [...scan.warnings],
    targets = [],
    roots = new Set(),
    protectedFiles = new Set();
  if (incomplete || !scan.configFiles.length) return { targets, warnings, revision, incomplete: true };
  const files = new Map(scan.configFiles.map((doc) => [doc.path, parseNginx(doc.content)]));
  const warn = (node, text) => {
    if (warnings.length < 100) warnings.push(node.file + ':' + node.line + ' · ' + text);
  };
  let count = 0;
  function expand(nodes, file, depth = 0) {
    if (depth > 96) throw Error('配置作用域过深，无法安全识别站点。');
    const result = [];
    for (const node of nodes) {
      if (++count > 100_000) throw Error('引用展开后超过 100,000 条指令。');
      if (node.name === 'include') {
        for (const target of includes.get(file + ':' + node.id) ?? []) {
          for (const child of expand(files.get(target), target, depth + 1)) result.push(child);
        }
      } else {
        if (
          ['ssl_certificate', 'ssl_certificate_key', 'access_log', 'error_log', 'pid', 'auth_basic_user_file'].includes(
            node.name,
          ) &&
          node.values[0]
        )
          protectedFiles.add(path.resolve(instance.prefix, node.values[0]));
        if (['root', 'alias'].includes(node.name) && node.values[0] && !node.values[0].includes('$'))
          roots.add(path.resolve(instance.prefix, node.values[0]));
        result.push({ ...node, file, children: expand(node.children, file, depth + 1) });
      }
    }
    return result;
  }
  const main = scan.configFiles[0].path;
  const top = expand(files.get(main), main);
  for (const http of named(top, 'http'))
    for (const server of named(http.children, 'server')) {
      const names = named(server.children, 'server_name').flatMap((node) => node.values);
      const listens = named(server.children, 'listen');
      function visit(scope, uri, inherited) {
        const direct = scope.children.filter((n) => n.name === 'root' || n.name === 'alias');
        if (direct.length > 1) return warn(scope, '多个静态目录指令冲突。');
        const mapping = direct[0] || inherited,
          locations = named(scope.children, 'location');
        const blocked = scope.children.some(
          (n) =>
            /^(?:.*_pass|return|rewrite|if|internal)$/.test(n.name) ||
            (n.name === 'try_files' &&
              n.values.some((v) => !/^(?:\$uri\/?|=[0-9]{3}|\/[a-zA-Z0-9_./-]*index\.html)$/.test(v))),
        );
        if (blocked) warn(scope, '动态处理、内部路径或代理，不推断静态目录。');
        if (mapping && !blocked && !(scope === server && locations.some((n) => n.values.at(-1) === '/'))) {
          const [value] = mapping.values;
          if (
            !value ||
            mapping.values.length !== 1 ||
            /[$\x00-\x1f]/.test(value) ||
            (mapping.name === 'alias' && (!value.endsWith('/') || !direct.length))
          ) {
            warn(mapping, '变量或别名边界不明确，请手工确认。');
          } else {
            const directory = path.resolve(instance.prefix, value, mapping.name === 'root' ? uri.slice(1) : '');
            const hosts = names.length ? names : ['默认站点'];
            for (const listen of listens.length ? listens : [null]) {
              const bind = listen?.values[0] || '80',
                port = /(?:^|:)(\d+)$/.exec(bind)?.[1];
              if (!port || Number(port) < 1 || Number(port) > 65535) {
                warn(scope, '无法确认监听端口。');
                continue;
              }
              for (const domain of hosts) {
                if (targets.length >= 1000) throw Error('站点组合超过 1,000 个，请缩小配置范围。');
                const https = listen?.values.includes('ssl');
                const address =
                  /^[a-z\d][a-z\d.-]*$/i.test(domain) && !domain.includes('..')
                    ? (https ? 'https://' : 'http://') +
                      domain +
                      (port === (https ? '443' : '80') ? '' : ':' + port) +
                      uri
                    : '';
                targets.push({
                  domain,
                  port,
                  uri,
                  directory,
                  address,
                  directive: mapping.name,
                  source: mapping.file,
                  line: mapping.line,
                  bind,
                });
              }
            }
          }
        }
        for (const location of locations) {
          const parts = location.values,
            route = parts.at(-1);
          if (
            !route ||
            !/^\/(?:[^?#$%\\\x00-\x20]*\/)?$/.test(route) ||
            route.includes('//') ||
            route.split('/').some((s) => s === '.' || s === '..') ||
            !(parts.length === 1 || (parts.length === 2 && parts[0] === '^~'))
          ) {
            warn(location, '正则、变量或非目录 location，已排除。');
            continue;
          }
          visit(location, route, mapping);
        }
      }
      visit(server, '/', named(http.children, 'root')[0]);
    }
  return {
    targets,
    warnings,
    revision,
    incomplete,
    roots: [...roots],
    protectedFiles: [...protectedFiles, ...scan.configFiles.map((doc) => doc.path)],
  };
}
