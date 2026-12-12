const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
function referenceTarget(root, ref) {
  const match = typeof ref === 'string' && /^#\/(\$defs|definitions)\/([^/]+)$/.exec(ref);
  if (!match || !Object.hasOwn(root[match[1]] || {}, match[2]))
    throw new Error('仅支持已定义的本地 Schema 引用。');
  return root[match[1]][match[2]];
}

export function resolveSchemaObject(root, value) {
  const seen = new Set();
  while (value?.$ref !== undefined) {
    if (seen.has(value.$ref) || seen.size >= 20) throw new Error('Schema 引用循环或嵌套过深。');
    seen.add(value.$ref);
    value = referenceTarget(root, value.$ref);
  }
  return record(value) ? value : undefined;
}
