// Shared by the offline sample preview and the monitoring process.
// Values extracted from a response never appear in a diagnostic or a thrown error.
export const monitorBodyLimit = 256 * 1024;

export function normalizeContentRule(input) {
  if (input == null) return null;
  const literal = v => typeof v === 'string' && v.length <= 512 && !/[\x00-\x1f]/.test(v);
  if (input.kind === 'keyword' && literal(input.value) && input.value.trim())
    return { kind: 'keyword', value: input.value };
  if (input.kind !== 'pointer') throw Error('请填写关键词，最多 512 个字符。');
  if (!literal(input.path) || (input.path !== '' && !input.path.startsWith('/')) || /~(?![01])/.test(input.path))
    throw Error('JSON Pointer 应以 / 开头，用 ~1 表示斜杠、~0 表示波浪号。留空表示整个响应。');
  if (!literal(input.value)) throw Error('请填写预期的 JSON 标量，最多 512 个字符。');
  let value;
  try { value = JSON.parse(input.value); } catch { throw Error('请填写 JSON 标量。字符串需加双引号。'); }
  if (value !== null && typeof value === 'object' || typeof value === 'number' &&
      (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)))
    throw Error('请输入 JSON 标量，支持字符串、有限数字、布尔值或 null。大整数请用字符串。');
  return { kind: 'pointer', path: input.path, value: input.value };
}

export function checkContent(rule, text) {
  return evaluate(rule, text);
}

// Offline sample input only. Network checks call checkContent and cannot ask
// for the extracted value, even with additional arguments or rule fields.
export function previewSample(rule, text) {
  let extracted;
  const verdict = evaluate(rule, text, node => {
    const value = JSON.stringify(node);
    extracted = {
      type: node === null ? 'null' : typeof node,
      value: value.length > 160 ? value.slice(0, 160) + '…' : value,
    };
  });
  return { verdict, extracted };
}

function evaluate(rule, text, preview) {
  if (new TextEncoder().encode(text).length > monitorBodyLimit) return '内容未验证，响应超过 256 KiB';
  if (rule.kind === 'keyword') return text.includes(rule.value) ? '业务内容符合' : '业务内容不符，未找到关键词';
  let node;
  try { node = JSON.parse(text); } catch { return '内容未验证，响应不是有效的 JSON'; }
  for (const token of rule.path.split('/').slice(1)) {
    const key = token.replaceAll('~1', '/').replaceAll('~0', '~');
    if (!node || typeof node !== 'object' || !Object.hasOwn(node, key) ||
        (Array.isArray(node) && !/^(0|[1-9]\d*)$/.test(key))) return '业务内容不符，找不到指定字段';
    node = node[key];
  }
  if (node !== null && typeof node === 'object') return '内容未验证，目标字段不是标量';
  preview?.(node);
  const expected = JSON.parse(rule.value);
  if (typeof node !== typeof expected) return '业务内容不符，字段类型不同';
  return node === expected ? '业务内容符合' : '业务内容不符，字段值不同';
}
