import { constants, readFileSync } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const entriesPerPage = 100;
const scrollbars = readFileSync(new URL('../shared/scrollbars.css', import.meta.url), 'utf8');
const focusStyles = readFileSync(new URL('../shared/focus.css', import.meta.url), 'utf8');
const textControls = readFileSync(new URL('../shared/text-controls.css', import.meta.url), 'utf8');
const maxArchiveEntries = 25_000;
const listingBudget = 20 * 1024 * 1024;
const listingLifetime = 15_000;
const maxDepth = 64;
const collator = new Intl.Collator('zh-CN', { numeric: true });
const denied = () => Object.assign(new Error('文件或文件夹不可访问。'), { status: 404 });
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const isInside = (root, target) => {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const samePath = (a, b) => path.relative(a, b) === '';
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
const safeName = name => name && name !== '.' && name !== '..' && !/[\\/:*?"<>|\x00-\x1f]/.test(name)
  && !/[ .]$/.test(name) && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(name);
export const protectedNames = /^(?:configs|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.git|\.config|\.local|\.netrc|\.npmrc|\.env(?:\..*)?|\.devkit.*|\.bash.*|\.zsh.*|\.profile|\.npm|\.pki|\.password-store|appdata|ntuser\.dat|id_(?:rsa|ed25519|ecdsa)|authorized_keys|.*\.(?:key|pfx|p12|pem))$/i;
const attachment = name => `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16))}`;

async function inspect(target, protectedRoot) {
  const configs = protectedRoot.configs ?? protectedRoot;
  // Re-check every descendant, including files added after a remote publication.
  if (protectedRoot.guarded && target.split(path.sep).some(part => protectedNames.test(part))) throw denied();
  if (isInside(configs, target) || /^\.devkit-.*\.part$/i.test(path.basename(target))) throw denied();
  const info = await lstat(target, { bigint: true }).catch(() => { throw denied(); });
  // A hard link outside configs can otherwise expose the same protected inode.
  if (info.isFile() && info.nlink !== 1n) throw Object.assign(denied(), { hardLink: true });
  if (!info.isDirectory() && !info.isFile()) throw denied();
  const canonical = await realpath(target).catch(() => { throw denied(); });
  if (!samePath(target, canonical) || isInside(configs, canonical)) throw denied();
  return info;
}

async function list(target, protectedRoot) {
  const before = await inspect(target, protectedRoot);
  const entries = await readdir(target, { withFileTypes: true }).catch(() => { throw denied(); });
  if (!sameFile(before, await inspect(target, protectedRoot))) throw denied();
  const configs = protectedRoot.configs ?? protectedRoot;
  const containsProtected = isInside(target, configs);
  const rows = [];
  for (const entry of entries) {
    const directory = entry.isDirectory(), name = entry.name;
    if ((!directory && !entry.isFile()) || !safeName(name)) continue;
    if ((protectedRoot.guarded && protectedNames.test(name)) || /^\.devkit-.*\.part$/i.test(name)) continue;
    // A child with a single safe path component cannot enter an unrelated root.
    if (containsProtected && isInside(configs, path.join(target, name))) continue;
    rows.push({ name, directory });
  }
  return rows;
}

// Cache only names and types. Every request still resolves its root,
// verifies the current directory and checks live authorization before sending.
const listings = new Map(), scans = new Map();
function removeListing(key) {
  clearTimeout(listings.get(key)?.expiry);
  listings.delete(key);
}
const sortEntries = (a, b) => Number(b.directory) - Number(a.directory) || collator.compare(a.name, b.name);
function sameDirectory(before, after) {
  return sameFile(before, after) && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs;
}
async function scanDirectory(target, protectedRoot, info, key) {
  const contents = await list(target, protectedRoot);
  const current = await inspect(target, protectedRoot);
  if (!sameFile(current, info)) throw denied();
  // Estimate UTF-16 names, compact records and both result arrays. A directory
  // need not fit in a ZIP to qualify for reuse across page requests.
  const bytes = contents.reduce((sum, entry) => sum + 112 + 2 * entry.name.length, key.length * 2);
  const listing = { info: current, contents, bytes, sorted: false, until: Date.now() + listingLifetime };
  if (contents.length > entriesPerPage && bytes <= listingBudget &&
      sameDirectory(current, info) && scans.get(key)?.info === info) {
    let retained = bytes;
    for (const item of listings.values()) retained += item.bytes;
    while (listings.size >= 12 || retained > listingBudget) {
      const oldest = listings.keys().next().value;
      retained -= listings.get(oldest).bytes;
      removeListing(oldest);
    }
    listing.expiry = setTimeout(() => listings.delete(key), listingLifetime).unref();
    listings.set(key, listing);
  }
  return listing;
}
async function directoryPage(target, protectedRoot, info, query) {
  const key = JSON.stringify([protectedRoot, target]);
  let listing = listings.get(key);
  if (!listing || listing.until < Date.now() || !sameDirectory(info, listing.info)) {
    removeListing(key);
    let scan = scans.get(key);
    if (!scan || !sameDirectory(info, scan.info)) {
      const result = scanDirectory(target, protectedRoot, info, key).finally(() => {
        if (scans.get(key)?.info === info) scans.delete(key);
      });
      scan = { info, result };
      scans.set(key, scan);
    }
    listing = await scan.result;
  }
  const term = query.toLowerCase();
  if (!term) {
    if (!listing.sorted) {
      listing.contents.sort(sortEntries);
      listing.sorted = true;
    }
    return { entries: listing.contents, contents: listing.contents };
  }
  if (listing.term !== term) {
    listing.term = term;
    listing.filtered = listing.contents.filter(entry => entry.name.toLowerCase().includes(term));
    if (!listing.sorted) listing.filtered.sort(sortEntries);
  }
  return { entries: listing.filtered, contents: listing.contents };
}

export async function openSharedFile(target, protectedRoot) {
  const before = await inspect(target, protectedRoot);
  if (!before.isFile()) throw denied();
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    .catch(() => { throw denied(); });
  try {
    const info = await handle.stat({ bigint: true });
    if (!info.isFile() || !sameFile(before, info) || !sameFile(info, await inspect(target, protectedRoot))) throw denied();
    return { handle, info };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function streamArchive(response, target, label, protectedRoot, signal, authorize, method) {
  const { default: yazl } = await import('yazl');
  const archive = new yazl.ZipFile();
  const files = [];
  let entryCount = 0, currentStream;
  async function collect(directory, relative, depth) {
    signal.throwIfAborted();
    if (depth > maxDepth || ++entryCount > maxArchiveEntries)
      throw Object.assign(new Error('文件夹层级或条目过多，请分批下载子文件夹。'), { status: 413 });
    archive.addEmptyDirectory(relative);
    for (const entry of await list(directory, protectedRoot)) {
      const filename = path.join(directory, entry.name), archiveName = relative + '/' + entry.name;
      if (entry.directory) await collect(filename, archiveName, depth + 1);
      else {
        if (++entryCount > maxArchiveEntries)
          throw Object.assign(new Error('文件夹条目过多，请分批下载子文件夹。'), { status: 413 });
        files.push({ source: filename, archiveName });
      }
    }
  }
  await collect(target, label, 0);
  // Filter hard links before streaming ZIP headers. openSharedFile still
  // verifies each live inode immediately before its contents are read.
  const readable = await showSizes(files, protectedRoot, authorize);
  authorize();
  response.setHeader('Content-Type', 'application/zip');
  response.setHeader('Content-Disposition', attachment(label + '.zip'));
  if (method === 'HEAD') { response.end(); return; }
  archive.on('error', error => archive.outputStream.destroy(error));
  for (const { source: filename, archiveName } of readable) {
    archive.addReadStreamLazy(archiveName, { compressionLevel: 0 }, callback => {
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        authorize();
        return openSharedFile(filename, protectedRoot);
      }).then(({ handle }) => {
        if (signal.aborted || archive.outputStream.destroyed) {
          void handle.close().catch(() => {});
          return callback(new Error('下载已结束。'));
        }
        const source = handle.createReadStream();
        currentStream = source;
        source.once('error', error => archive.outputStream.destroy(error));
        callback(null, source);
      }, callback);
    });
  }
  try {
    const transfer = pipeline(archive.outputStream, response, { signal });
    archive.end();
    await transfer;
  } finally {
    currentStream?.destroy();
  }
}

const formatSize = bytes => {
  if (bytes == null) return '—';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let size = Number(bytes), unit = 0;
  while (size >= 1024 && unit < units.length - 1) { unit++; size /= 1024; }
  return `${Number(size.toFixed(1))} ${units[unit]}`;
};

// Inspect just the visible page (or the bounded ZIP manifest), outside the
// name cache. Files can acquire another link after the original enumeration.
async function showSizes(rows, protectedRoot, check) {
  for (let i = 0; i < rows.length; i += 16) {
    check();
    await Promise.all(rows.slice(i, i + 16).map(async row => {
      if (row.directory) return;
      const info = await inspect(row.source, protectedRoot).catch(error => {
        if (error.hardLink) row.hidden = true;
        return null;
      });
      if (info?.isFile()) row.size = info.size;
    }));
  }
  return rows.filter(row => !row.hidden);
}

export function missingShare(request, response, href) {
  if (request.method !== 'GET' || !request.headers.accept?.includes('text/html')) return false;
  response.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>共享内容不可用 · DevKit</title><style>:root{color-scheme:light dark}main{margin:8vh auto;max-width:34rem;padding:16px;font:15px/1.6 system-ui}h1{font-size:20px}a{display:inline-block;padding:10px 0}${focusStyles}</style>
  <main><h1>共享内容不可用</h1><p>文件可能已移除，或共享范围已更新。</p><a href="${escape(href)}">返回共享清单</a></main></html>`);
  return true;
}

// Preserve search and page without trusting return URLs from the client.
const folderAnchor = name => 'folder-' + Buffer.from(name).toString('base64url');
function page(share, base, relative, rows, { name, parent, archive, back, query = '', page = 1, pages = 1, portal, total = rows.length, hasEntries = total > 0 } = {}) {
  const pageLink = number => escape(base + relative + '?' + new URLSearchParams({ q: query, page: String(number), ...back }));
  const from = query || page > 1 ? '?' + new URLSearchParams({ parentQuery: query, parentPage: String(page) }) : '';
  // Root folders with the same display name can come from different paths.
  const rootLink = base + '#root-' + relative.split('/')[0];
  const listItems = rows.map((row, index) => `
    <li>
      <span class="item-icon" data-folder="${row.directory}" aria-hidden="true"></span>
      <div class="entry"><a class="item-name" ${row.directory ? `id="${relative ? folderAnchor(row.label) : 'root-' + index}"` : ''} href="${escape(row.href + (row.directory ? from : ''))}">${escape(row.label)}</a>
        ${row.label.length > 42 ? `<details><summary><span>展开完整名称</span><span>收起名称</span></summary></details>` : ''}</div>
      <span class="item-type">${row.directory ? '文件夹' : escape(path.extname(row.label).slice(1, 10).toUpperCase() || '文件')}</span>
      <span class="item-size">${formatSize(row.size)}</span>
      <a class="download" href="${escape(row.href + (row.directory ? (from ? from + '&zip=1' : '?zip=1') : ''))}" aria-label="${escape('下载 ' + row.label + (row.directory ? ' ZIP' : ''))}">${row.directory ? '下载 ZIP' : '下载'}</a>
    </li>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(name || share.name)} · DevKit 文件共享</title>
<style>
  :root {
    color-scheme: light dark;
    --surface: light-dark(#fff, #1e2733);
    --canvas: light-dark(#f3f5f7, #161c24);
    --line: light-dark(#dce0e7, #34373e);
    --ink: light-dark(#192536, #ecf1f6);
    --muted: light-dark(#495b70, #b9c6d6);
    --link: light-dark(#20599a, #9cc7ff);
    --accent: var(--link);
    --accent-ink: light-dark(#fff, #171d30);
    --wash: light-dark(#f0f2f5, #22252a);
    --text: var(--ink); --subtle: var(--muted); --soft: var(--wash);
  }
  ${scrollbars}
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--canvas); color: var(--ink); font: 13px/1.5 "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; }
  main { max-width: 1056px; margin: auto; padding: clamp(12px, 3vw, 32px); }
  a { color: var(--link); text-underline-offset: 3px; }
  ${focusStyles}
  .trail, .heading, .tools, .pages { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .trail { min-height: 28px; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--line); color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
  .trail a { min-width: 0; }
  .heading { min-height: 36px; justify-content: space-between; margin-bottom: 12px; }
  h1 { flex: 1 1 160px; min-width: 0; font-size: clamp(20px, 3vw, 24px); line-height: 1.3; font-weight: 600; margin: 0; overflow-wrap: anywhere; }
  .archive { display: grid; gap: 4px; justify-items: start; }
  .archive small { color: var(--muted); }
  .tools { justify-content: space-between; min-height: 44px; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  .tools h2 { margin: 0; font-size: 14px; font-weight: 600; }
  .tools small { margin-inline-start: 8px; color: var(--muted); font-weight: 450; font-variant-numeric: tabular-nums; }
  section { border: 1px solid var(--line); background: var(--surface); border-radius: 10px; }
  ul, p { padding: 0; margin: 0; list-style: none; }
  li { display: grid; grid-template-columns: 16px minmax(0, 1fr) 78px 84px 72px; gap: 8px; align-items: center; min-height: 44px; padding: 4px 12px; }
  li + li { border-top: 1px solid var(--line); }
  li:hover, li:focus-within { background: var(--wash); }
  .item-name { min-width: 0; overflow-wrap: anywhere; color: var(--ink); font-weight: 550; text-decoration: none; }
  .item-name:hover { color: var(--link); text-decoration: underline; }
  .entry { min-width: 0; overflow-wrap: anywhere; }
  .entry:has(details) a { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .entry:has(details[open]) a { display: block; }
  summary span:last-child, details[open] summary span:first-child { display: none; }
  details[open] summary span:last-child { display: inline; }
  .entry details { font-size: 12px; color: var(--muted); }
  summary { cursor: pointer; min-height: 26px; display: list-item; padding: 4px 0; }
  .item-type { overflow-wrap: anywhere; }
  .item-size { font-variant-numeric: tabular-nums; text-align: end; }
  .item-size, .item-type, .empty { color: var(--muted); font-size: 12px; }
  .empty { padding: 24px 16px; }
  .item-icon { width: 12px; height: 14px; border: 1.5px solid var(--muted); border-radius: 2px; }
  .item-icon[data-folder="true"] { width: 16px; height: 12px; border-top-width: 3px; border-color: var(--link); background: var(--wash); }
  .download { display: inline-flex; align-items: center; justify-self: end; min-height: 32px; font-size: 12px; white-space: nowrap; }
  form { display: flex; gap: 8px; min-width: 0; }
  input, button, .primary { min-height: 32px; font: inherit; font-size: 12px; padding: 4px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--ink); }
  input { min-width: 0; width: 176px; }
  ${textControls}
  .primary { display: inline-flex; align-items: center; background: var(--link); color: var(--accent-ink); border-color: var(--link); text-decoration: none; }
  button { white-space: nowrap; }
  button, .primary { cursor: pointer; }
  .pages { justify-content: space-between; margin-top: 16px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .pages a { display: inline-flex; align-items: center; min-height: 32px; padding-inline: 10px; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; text-decoration: none; }
  .pages a:hover, button:hover { border-color: var(--link); }
  @media (pointer: coarse) { a, .primary, .download, .pages a, button, input { min-height: 44px; } .item-name { display: grid; align-content: center; } }
  @media (max-width: 580px) {
    li { grid-template-columns: 16px minmax(0, 1fr) auto; }
    .entry { grid-column: 2; }
    .item-type { grid-column: 2; }
    .item-size { grid-column: 3; }
    .download { grid-row: 1; grid-column: 3; }
    li { row-gap: 2px; padding-block: 8px; }
    form { width: 100%; }
    input { flex: 1; }
  }
</style>
</head><body><main>
<nav class="trail" aria-label="共享位置"><span>只读下载</span>
  ${portal ? '<a href="/#file-shares">共享工作台</a>' : '<span>DevKit 文件共享</span>'}
  ${name ? `<span aria-hidden="true">/</span><a href="${escape(rootLink)}">${escape(share.name)}</a>` : ''}
  ${parent && parent !== base ? `<span aria-hidden="true">/</span><a href="${escape(parent)}">返回上一级</a>` : ''}
</nav>
<header class="heading"><h1>${escape(name || share.name)}</h1>
  ${archive ? `<div class="archive"><a class="primary" href="${escape(archive)}">下载当前文件夹 ZIP</a>
    ${query || pages > 1 ? '<small>包含整个文件夹，不限本页或筛选结果</small>' : ''}</div>` : ''}
</header>
<section>
  <header class="tools"><h2>${name ? '文件与文件夹' : '共享内容'} <small>${total} 项</small></h2>
    ${name ? `<form action="${escape(base + relative)}">${Object.entries(back || {}).map(([key,value])=>`<input type="hidden" name="${key}" value="${escape(value)}">`).join('')}<input class="text-control" name="q" type="search" maxlength="160" aria-label="筛选当前文件夹" placeholder="筛选文件名" value="${escape(query)}"><button>筛选</button></form>` : ''}
  </header>
  ${listItems ? `<ul>${listItems}</ul>` : query && hasEntries ? `<p class="empty">没有与“${escape(query)}”匹配的文件或文件夹。 <a href="${escape(base + relative + (back ? '?' + new URLSearchParams(back) : ''))}">清除筛选</a></p>` : '<p class="empty">没有可显示的文件。</p>'}
</section>
${pages > 1 ? `<nav class="pages" aria-label="分页">${page > 1 ? `<a href="${pageLink(page - 1)}">上一页</a>` : ''}<span>第 ${page} / ${pages} 页</span>${page < pages ? `<a href="${pageLink(page + 1)}">下一页</a>` : ''}</nav>` : ''}
</main></body></html>`;
}

async function resolveSharedEntry(root, names, protectedRoot) {
  if (!root || names.length > maxDepth || (!root.directory && names.length) || names.some(name => !safeName(name)))
    throw denied();
  const target = path.join(root.path, ...names);
  const rootInfo = await inspect(root.path, protectedRoot);
  if (rootInfo.isDirectory() !== root.directory) throw denied();
  for (let depth = 1; depth < names.length; depth++)
    if (!(await inspect(path.join(root.path, ...names.slice(0, depth)), protectedRoot)).isDirectory()) throw denied();
  const info = names.length ? await inspect(target, protectedRoot) : rootInfo;
  return { target, info };
}

// A portal path is always relative to one published root. An individually
// shared file lives in a virtual single-file folder, never its real parent.
export async function sharedSource(root, relative, protectedRoot, check, consume) {
  if (typeof relative !== 'string' || relative.length > 4096 || !relative.startsWith('/')) throw denied();
  const parts = relative === '/' ? [] : relative.slice(1).split('/');
  if (!root.directory && (!safeName(root.label) || relative !== (consume ? '/' + root.label : '/'))) throw denied();
  const { target, info } = await resolveSharedEntry(root, root.directory ? parts : [], protectedRoot);
  check();
  if (consume) {
    if (info.isDirectory()) throw denied();
    const file = await openSharedFile(target, protectedRoot);
    try {
      check();
      return await consume(file);
    } finally { await file.handle.close(); }
  }
  if (root.directory && !info.isDirectory()) throw denied();
  const entry = (name, meta) => ({
    name, kind: meta.isDirectory() ? 'directory' : 'file',
    size: Number(meta.size), modified: Number(meta.mtimeMs),
  });
  if (!root.directory) return [entry(root.label, info)];
  const children = await list(target, protectedRoot);
  if (children.length > maxArchiveEntries) throw Object.assign(new Error('目录内容过多，请共享较小的子目录。'), { status: 413 });
  const entries = [];
  for (let i = 0; i < children.length; i += 64) {
    check();
    const batch = await Promise.all(children.slice(i, i + 64).map(async ({ name }) => {
      const stat = await inspect(path.join(target, name), protectedRoot).catch(() => null);
      return stat && entry(name, stat);
    }));
    entries.push(...batch.filter(Boolean));
  }
  check();
  return entries;
}

export async function browseFileShare(share, { request, response, url, base, protectedRoot, portal, authorize, sessionSignal }) {
  if (share.guarded) protectedRoot = { configs: protectedRoot, guarded: true };
  if (request.method !== 'GET' && request.method !== 'HEAD')
    throw Object.assign(new Error('仅支持浏览和下载。'), { status: 405 });
  const cancel = new AbortController();
  response.once('close', () => cancel.abort());
  const signal = AbortSignal.any(sessionSignal ? [cancel.signal, share.signal, sessionSignal] : [cancel.signal, share.signal]);
  const check = () => { signal.throwIfAborted(); authorize?.(); };
  check();
  const sendPage = html => {
    check();
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(request.method === 'HEAD' ? undefined : html);
  };
  const parts = url.pathname.slice(base.length).split('/');
  if (parts.at(-1) === '') parts.pop();
  if (!parts.length) {
    const rows = share.roots.map((root, index) => ({
      label: root.label, directory: root.directory, href: base + index + (root.directory ? '/' : ''), source: root.path,
    }));
    return sendPage(page(share, base, '', await showSizes(rows, protectedRoot, check), { portal }));
  }
  const [index, ...encoded] = parts;
  const root = /^(0|[1-9]\d*)$/.test(index) && share.roots[Number(index)];
  if (encoded.length > maxDepth) throw denied();
  let names;
  try { names = encoded.map(value => decodeURIComponent(value)); } catch { throw denied(); }
  const { target, info } = await resolveSharedEntry(root, names, protectedRoot);
  const label = names.at(-1) || root.label;
  if (info.isDirectory()) {
    if (!safeName(label)) throw denied();
    const relative = [index, ...encoded].join('/') + '/';
    const query = (url.searchParams.get('q') ?? '').trim().slice(0, 160);
    const back = names.length && url.searchParams.has('parentPage') ? {
      parentPage: String(Math.max(1, Math.min(100000, Math.trunc(Number(url.searchParams.get('parentPage'))) || 1))),
      parentQuery: (url.searchParams.get('parentQuery') || '').slice(0, 160),
    } : undefined;
    const cursor = page => ({ ...(query && { q: query }), ...(page > 1 && { page: String(page) }), ...back });
    const requestedPage = Math.max(1, Math.min(100000, Math.trunc(Number(url.searchParams.get('page'))) || 1));
    if (url.searchParams.get('zip') === '1') {
      try { return await streamArchive(response, target, label, protectedRoot, signal, check, request.method); }
      catch (error) {
        if (error.status !== 413 || response.headersSent || !request.headers.accept?.includes('text/html')) throw error;
        response.statusCode = 413;
        const params = new URLSearchParams(cursor(requestedPage));
        const destination = base + relative + (params.size ? '?' + params : '');
        return sendPage(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>请分批下载</title><style>main{max-width:38rem;margin:10vh auto;padding:1rem}</style><main><h1>请分批下载</h1><p>${escape(error.message)}</p><a href="${escape(destination)}">返回目录</a></main></html>`);
      }
    }
    const { contents, entries } = await directoryPage(target, protectedRoot, info, query);
    const pages = Math.max(1, Math.ceil(entries.length / entriesPerPage));
    const current = Math.min(pages, requestedPage);
    const rows = entries.slice((current - 1) * entriesPerPage, current * entriesPerPage).map(entry => ({
      source: path.join(target, entry.name), label: entry.name, href: base + relative + encodeURIComponent(entry.name) + (entry.directory ? '/' : ''), directory: entry.directory,
    }));
    const visible = await showSizes(rows, protectedRoot, check);
    const previous = back ? '?' + new URLSearchParams({ q: back.parentQuery, page: back.parentPage }) : '';
    const parent = names.length ? base + [index, ...encoded.slice(0, -1)].join('/') + '/' + previous + '#' + folderAnchor(label) : base;
    const archive = base + relative + '?' + new URLSearchParams({ zip: '1', ...cursor(current) });
    return sendPage(page(share, base, relative, visible, { name: label, parent, back, archive, query, page: current, pages, portal, total: entries.length, hasEntries: contents.length > 0 }));
  }
  const file = await openSharedFile(target, protectedRoot);
  try {
    check();
    response.setHeader('Content-Type', 'application/octet-stream');
    response.setHeader('Content-Disposition', attachment(label));
    response.setHeader('Content-Length', file.info.size.toString());
    if (request.method === 'HEAD' || file.info.size === 0n) { response.end(); return; }
    await pipeline(file.handle.createReadStream({ end: Number(file.info.size - 1n), autoClose: false }), response, { signal });
  } finally { await file.handle.close(); }
}
