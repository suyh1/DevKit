import { parseRecords, pathNode } from './record-source';
import { chosenFields, reportTable } from './report-model';

export type AliasRecord = {
  number: number;
  columns: string[];
  values: string[];
  context: string[];
  aliases: Map<string, string>;
};
export type AliasGroup = { name: string; fields: Set<string>; items: AliasRecord[] };

function scalar(raw: string) {
  if (raw === 'null') return '';
  return raw.startsWith('"') ? (JSON.parse(raw) as string) : raw;
}

// Never reconstruct a row from the input. In JSON, a projected alias can be
// nested inside a larger object. Render the rewritten token from the copy.
export function aliasGroups(copy: string, keys: string) {
  const selected = chosenFields(keys);
  const groups = new Map<string, AliasGroup>();
  const records: AliasRecord[] = [];
  const meta = { fields: [] as string[], issue: '' };
  function add(row: AliasRecord) {
    records.push(row);
    const seen = new Set<string>();
    for (const [field, name] of row.aliases) {
      if (!name) continue;
      let group = groups.get(name);
      if (!group) {
        group = { name, fields: new Set(), items: [] };
        groups.set(name, group);
      }
      group.fields.add(field);
      if (!seen.has(name)) group.items.push(row);
      seen.add(name);
    }
  }
  if (copy)
    try {
      if (/^\s*[[{]/.test(copy)) {
        const data = parseRecords(copy);
        data.forEach((record, index) => {
          const aliases = new Map<string, string>();
          for (const key of selected) {
            const node = pathNode(record, key.split('.'));
            if (node) aliases.set(key, scalar(node.raw));
          }
          const rest = record.children.filter(({ key }) => !aliases.has(key));
          const columns = [...aliases.keys(), ...rest.map((c) => c.key)];
          const values = [...aliases.values(), ...rest.map((c) => scalar(c.node.raw))];
          const context = rest.filter((c) => c.node.kind === 'value').map((c) => scalar(c.node.raw));
          if (!index) {
            const paths = (node: typeof record, prefix: string): string[] =>
              node.children.flatMap((child) => {
                const path = prefix + child.key;
                return child.node.kind === 'value' ? [path] : paths(child.node, path + '.');
              });
            meta.fields = paths(record, '');
          }
          add({ number: index + 1, columns, values, context, aliases });
        });
      } else {
        const { header, rows } = reportTable(copy);
        const order = [...selected, ...header.filter((h) => !selected.includes(h))];
        const indices = order.map((k) => header.indexOf(k));
        meta.fields = header;
        rows.forEach((row, index) => {
          const values = indices.map((i) => row[i]);
          add({
            number: index + 2,
            columns: order,
            values,
            context: values.slice(selected.length),
            aliases: new Map(selected.map((k, i) => [k, values[i]])),
          });
        });
      }
    } catch {
      meta.issue = '无法展开当前副本，请用结果原文核对。';
    }
  return { records, groups: [...groups.values()], ...meta };
}
