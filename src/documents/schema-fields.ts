import type { JsonNode } from '../result-model';
import { fieldPath } from '../json-view-model';

export type SourceValue = { node: JsonNode; sample: number };
type Definition = {
  type?: string;
  properties?: Record<string, Definition>;
  items?: Definition;
  anyOf?: Definition[];
  required?: string[];
};
export type SchemaField = {
  id: string;
  parent?: string;
  path: string;
  name: string;
  depth: number;
  type: string;
  required: boolean;
  samples: number;
  values: SourceValue[];
  nested: boolean;
};

// Only walk the host-generated definition. External validation definitions
// (references, conditionals etc.) are handled exclusively by the validator.
export function schemaFields(sample: JsonNode, generated: string) {
  const fields: SchemaField[] = [];
  function visit(definition: Definition, nodes: JsonNode[], prefix: string, depth: number, parent?: string) {
    if (depth > 100) return;
    for (const shape of definition.anyOf ?? [definition]) {
      if (shape.type === 'array' && shape.items) {
        visit(
          shape.items,
          nodes.flatMap((item) => (item.kind === 'array' ? item.children.map((c) => c.node) : [])),
          prefix + '[]',
          depth,
          parent,
        );
        continue;
      }
      if (shape.type !== 'object' || !shape.properties) continue;
      const inputs = nodes.filter((item) => item.kind === 'object');
      const values = new Map<string, SourceValue[]>();
      inputs.forEach((item, i) => {
        for (const child of item.children) {
          const list = values.get(child.key) ?? [];
          list.push({ node: child.node, sample: i + 1 });
          values.set(child.key, list);
        }
      });
      const required = new Set(shape.required);
      for (const [key, schema] of Object.entries(shape.properties)) {
        const path = fieldPath(prefix, key);
        const fieldValues = values.get(key) ?? [];
        const id = String(fields.length);
        const row: SchemaField = {
          id,
          parent,
          path,
          name: key,
          depth,
          type: schema.type ?? schema.anyOf?.map((item) => item.type).join(' | ') ?? 'any',
          required: required.has(key),
          samples: inputs.length,
          values: fieldValues,
          nested: false,
        };
        fields.push(row);
        const start = fields.length;
        visit(
          schema,
          fieldValues.map((value) => value.node),
          path,
          depth + 1,
          id,
        );
        row.nested = fields.length > start;
      }
    }
  }
  visit(JSON.parse(generated), [sample], '$', 0);
  return fields;
}

export function presence(row: SchemaField) {
  const hits = [...new Set(row.values.map((v) => v.sample))];
  if (hits.length === 1 && hits[0] === 1) return '只在第 1 个样本中出现，共 ' + row.samples + ' 个样本。';
  return `${row.samples} 个样本中有 ${hits.length} 个包含该字段。`;
}

// The validator emits ancestor summaries before their concrete failures.
// Present the deepest sample locations first while keeping the exported report intact.
export function schemaProblems(messages:string[]){
 return messages.map(issue=>{
   const token=issue.match(/^#?(\/\S*|#)(?:\s|$)/)?.[1];
   const pointer=token==='/'||token==='#'?'':token;
   return {issue,pointer,depth:pointer?.split('/').length??0};
 }).sort((a,b)=>b.depth-a.depth);
}
