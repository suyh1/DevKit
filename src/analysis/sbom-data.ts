import { csv, type Opt } from './tabular';
type Component = {
  name: string;
  group?: string;
  type?: string;
  version?: string;
  licenses?: { expression?: string; license?: { id?: string; name?: string } }[];
  components?: Component[];
};
export type ComponentEntry = { label: string; version: string; license: string; pointer: string };
export function components(input: string) {
  const bom = JSON.parse(input);
  if (bom.bomFormat !== 'CycloneDX') throw Error('请输入 CycloneDX JSON');
  const out = new Map<string, ComponentEntry[]>();
  function walk(list: Component[], path: string) {
    for (const [i, c] of list.entries()) {
      const pointer = path + '/components/' + i;
      const key = JSON.stringify([c.type, c.group, c.name]);
      const group = out.get(key) ?? [];
      group.push({
        label: [c.type, c.group, c.name].filter(Boolean).join(' / '),
        pointer,
        version: String(c.version ?? ''),
        license: (c.licenses ?? [])
          .map((x) => x.expression ?? x.license?.id ?? x.license?.name ?? '')
          .sort()
          .join(' / '),
      });
      out.set(key, group);
      if (c.components) walk(c.components, pointer);
    }
  }
  walk(bom.components ?? [], '');
  return out;
}
export function componentChanges(a: ReturnType<typeof components>, b: ReturnType<typeof components>) {
  const changes = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const left = (a.get(key) ?? [])
        .map((x) => x.version + ' · ' + x.license)
        .sort()
        .join('\n'),
      right = (b.get(key) ?? [])
        .map((x) => x.version + ' · ' + x.license)
        .sort()
        .join('\n');
    const [type, group, name] = JSON.parse(key);
    const label = [type, group ? '组 ' + group : '', '名称 ' + name].filter(Boolean).join(' / ');
    if (left !== right)
      changes.push({
        key,
        name: String(name),
        status: !a.has(key) ? '新增' : !b.has(key) ? '移除' : '变更',
        label,
        left,
        right,
      });
  }
  return changes;
}
export function sbom(input: string, o: Opt) {
  const changes = componentChanges(components(input), components(o.target));
  return csv([
    ['状态', '组件', '原版本 / 许可', '新版本 / 许可'],
    ...changes.map(({ status, label, left, right }) => [status, label, left, right]),
  ]);
}

export function readInventory(text: string) {
  try {
    const map = components(text);
    let count = 0;
    for (const items of map.values()) count += items.length;
    return { map, count };
  } catch {
    return;
  }
}
function direction(a: string, b: string) {
  if (!a) return '新增';
  if (!b) return '移除';
  if (!/^\d+(?:\.\d+)*$/.test(a) || !/^\d+(?:\.\d+)*$/.test(b)) return '版本变更';
  const x = a.split('.'),
    y = b.split('.');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const n = BigInt(x[i] ?? 0),
      m = BigInt(y[i] ?? 0);
    if (n !== m) return m > n ? '升级' : '降级';
  }
  return '版本变更';
}
export function fieldChanges(before: ComponentEntry[], after: ComponentEntry[]) {
  // Sort whole entries. Licenses stay in the same order as the versions they belong to.
  function sorted(entries: ComponentEntry[]) {
    return entries.slice().sort((a, b) => {
      const x = a.version + ' · ' + a.license,
        y = b.version + ' · ' + b.license;
      return x === y ? 0 : x < y ? -1 : 1;
    });
  }
  const left = sorted(before),
    right = sorted(after);
  const fields = (['version', 'license'] as const).flatMap((key) => {
    const values = [left, right].map((items) => items.map((item) => item[key]).join('\n'));
    if (values[0] === values[1] && left.length === right.length) return [];
    if (!left.some((item) => item[key]) && !right.some((item) => item[key])) return [];
    return [
      {
        key,
        label: key === 'version' ? '版本' : '许可证',
        values: [left, right].map((items) => items.map((item) => item[key] || '未指定').join('\n')),
        change: !left.length
          ? '新增'
          : !right.length
            ? '移除'
            : key === 'version'
              ? direction(values[0], values[1])
              : '许可变更',
      },
    ];
  });
  return { fields, left, right };
}
