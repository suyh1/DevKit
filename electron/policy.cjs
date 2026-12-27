const path = require('node:path');

const origin = 'devkit://app';
const { csp } = require('./security.json');

function isAppUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'devkit:' && url.hostname === 'app' && !url.port && !url.username && !url.password;
  } catch { return false; }
}

function assetPath(root, value) {
  if (!isAppUrl(value)) return null;
  let pathname;
  try { pathname = decodeURIComponent(new URL(value).pathname); } catch { return null; }
  if (pathname.includes('\\') || pathname.includes('\0')) return null;
  const file = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
  const relative = path.relative(root, file);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? file : null;
}

function validateSave(value) {
  if (!value || typeof value !== 'object') throw new Error('保存内容无效。');
  const { text, bytes, filename } = value;
  if (bytes === undefined ? typeof text !== 'string' || text.length > 16_000_000
    : !(bytes instanceof Uint8Array) || bytes.byteLength > 128 * 1024 * 1024 || text !== undefined)
    throw new Error('保存内容无效或超过大小上限。');
  if (typeof filename !== 'string' || !filename || filename.length > 180 || /[\\/:*?"<>|\x00-\x1f]/.test(filename) || /[. ]$/.test(filename)) throw new Error('保存文件名无效。');
  return bytes === undefined ? { text, filename } : { bytes, filename };
}

// Only called with a validated, leaf-only file name. Keep the default
// extension intact when the system dialog offers to rename a result.
function saveDialogOptions(filename) {
  const extension = path.extname(filename).slice(1);
  const type = extension.toUpperCase();
  return {
    title: type ? `另存 ${type} 文件` : '另存文件',
    defaultPath: filename,
    filters: extension ? [{ name: `${type} 文件 (.${extension})`, extensions: [extension] }] : [],
  };
}

function lanPortalUrl(address, module) {
  if (typeof address !== 'string' || address.length > 2048 || !['jar', 'nginx'].includes(module)) throw new Error('共享主机地址无效。');
  const url = new URL(address);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('请填写 HTTP(S) 共享主机地址。');
  url.hash = module;
  return url;
}

module.exports = { origin, csp, isAppUrl, assetPath, validateSave, saveDialogOptions, lanPortalUrl };
