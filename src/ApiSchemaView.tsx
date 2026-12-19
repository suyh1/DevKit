import { memo, useMemo, useState } from "react";
import { parseApiSchema } from "../shared/api-workspace.mjs";

export type SchemaField = {
  path: string;
  type: string;
  required: boolean;
  description: string;
  depth: number;
};
type Entry = SchemaField & { key: string; expandable: boolean; closed: boolean };
type Node = Record<string, unknown>;
type Child = { name: string; schema: unknown; required: boolean };
const node = (value: unknown): value is Node =>
  !!value && typeof value === "object" && !Array.isArray(value);
const maxDepth = 16;
const maxRows = 500;
const unions = ["oneOf", "anyOf", "allOf"];

function describe(value: Node) {
  const type = Array.isArray(value.type)
    ? value.type.filter((item) => typeof item === "string").join(" | ")
    : typeof value.type === "string"
      ? value.type
      : (unions.find((key) => value[key]) ?? "object");
  const description = [
    typeof value.description === "string" ? value.description : "",
    typeof value.format === "string" ? "格式 " + value.format : "",
    value.enum ? "枚举 " + JSON.stringify(value.enum) : "",
    typeof value.minimum === "number" ? "最小 " + value.minimum : "",
    typeof value.maximum === "number" ? "最大 " + value.maximum : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const properties = node(value.properties) ? value.properties : {};
  const required = new Set(Array.isArray(value.required) ? value.required : []);
  const children: Child[] = [];
  // No single parent can contribute more than the total visible-row budget.
  for (const name of Object.keys(properties)) {
    children.push({ name, schema: properties[name], required: required.has(name) });
    if (children.length >= maxRows) break;
  }
  if (value.items !== undefined && !Array.isArray(value.items))
    children.push({ name: "[item]", schema: value.items, required: false });
  for (const union of unions) {
    const variants = value[union];
    if (Array.isArray(variants)) {
      for (let i = 0; i < variants.length && children.length < maxRows; i++)
        children.push({ name: union + "[" + (i + 1) + "]", schema: variants[i], required: false });
    }
  }
  return { type, description, children };
}

// Caches belong to this document only. Expansion belongs to an occurrence, not a shared definition.
export function schemaProjection(text: string) {
  const root = parseApiSchema(text);
  const targets = new Map<string, unknown>();
  const descriptions = new WeakMap<Node, ReturnType<typeof describe>>();
  const overrides = new WeakMap<Node, Node>();
  function resolve(ref: string) {
    if (targets.has(ref)) return targets.get(ref);
    let target: unknown = root;
    if (ref !== "#") {
      for (const part of ref.slice(2).split("/")) {
        const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
        if (!target || typeof target !== "object" || !Object.hasOwn(target, key)) {
          target = undefined;
          break;
        }
        target = (target as Node)[key];
      }
    }
    targets.set(ref, target);
    return target;
  }
  return (toggled: ReadonlySet<string>, expandAll = false) => {
    const fields: Entry[] = [];
    let clipped = false,
      deep = false;
    const active = new Set<string>();
    function visit(value: unknown, key: string, path: string, required: boolean, depth: number) {
      if (fields.length >= maxRows) {
        clipped = true;
        return;
      }
      const line = (type: string, description = "", expandable = false, closed = false) =>
        fields.push({ key, path, depth, required, type, description, expandable, closed });
      if (typeof value === "boolean") {
        line(value ? "任意值" : "不允许任何值");
        return;
      }
      if (!node(value)) return;
      if (typeof value.$ref === "string") {
        const ref = value.$ref;
        if (active.has(ref)) {
          line("循环引用", ref);
          return;
        }
        if (!ref.startsWith("#/") && ref !== "#") {
          line("外部引用", "未加载外部模型");
          return;
        }
        if (active.size >= 64) {
          line("引用链过长", "最多跟随 64 次本地引用");
          return;
        }
        let target = resolve(ref);
        if (!node(target) && typeof target !== "boolean") {
          line("未解析引用", ref);
          return;
        }
        if (node(target) && Object.keys(value).length > 1) {
          let merged = overrides.get(value);
          if (!merged) {
            const extras = { ...value };
            delete extras.$ref;
            merged = { ...target, ...extras };
            overrides.set(value, merged);
          }
          target = merged;
        }
        active.add(ref);
        visit(target, key, path, required, depth);
        active.delete(ref);
        return;
      }
      let model = descriptions.get(value);
      if (!model) {
        model = describe(value);
        descriptions.set(value, model);
      }
      const expandable = model.children.length > 0 && depth < maxDepth;
      if (!expandable && model.children.length) deep = true;
      const closed = expandable && !expandAll && depth >= 2 !== toggled.has(key);
      line(model.type, model.description, expandable, closed);
      if (expandable && !closed) {
        for (const [i, child] of model.children.entries()) {
          if (fields.length >= maxRows) {
            clipped = true;
            break;
          }
          visit(child.schema, key + "." + i, child.name, child.required, depth + 1);
        }
      }
    }
    visit(root, "0", "(root)", false, 0);
    return { fields, clipped, deep };
  };
}

export function schemaFields(text: string): SchemaField[] {
  return schemaProjection(text)(new Set(), true).fields.map(
    ({ path, type, required, description, depth }) => ({
      path,
      type,
      required,
      description,
      depth,
    }),
  );
}

export default memo(function ApiSchemaView({ value }: { value: string }) {
  return <SchemaTable key={value} value={value} />;
});

function SchemaTable({ value }: { value: string }) {
  const [toggled, toggle] = useState<Set<string>>(new Set());
  const render = useMemo(() => {
    try {
      return schemaProjection(value);
    } catch {
      return null;
    }
  }, [value]);
  const result = useMemo(() => render?.(toggled), [render, toggled]);
  if (!result) return <p className="api-error">无法解析 Schema，请在接口设计中核对定义。</p>;
  if (!result.fields.length) return null;
  return (
    <div className="api-table-scroll" style={{ maxHeight: "52dvh" }}>
      <table aria-label="Schema字段结构">
        <thead>
          <tr>
            <th>字段</th>
            <th>类型</th>
            <th>必填</th>
            <th>说明 / 约束</th>
          </tr>
        </thead>
        <tbody>
          {result.fields.map((field) => (
            <tr key={field.key}>
              <td style={{ paddingLeft: 12 + Math.min(field.depth, 8) * 12 }}>
                {field.expandable ? (
                  <button
                    type="button"
                    aria-expanded={!field.closed}
                    onClick={() =>
                      toggle((previous) => {
                        const next = new Set(previous);
                        if (next.has(field.key)) next.delete(field.key);
                        else next.add(field.key);
                        return next;
                      })
                    }
                  >
                    {field.closed ? "▸" : "▾"} <code>{field.path}</code>
                  </button>
                ) : (
                  <code>{field.path}</code>
                )}
              </td>
              <td>{field.type}</td>
              <td>{field.required ? "是" : "否"}</td>
              <td>{field.description || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(result.clipped || result.deep) && (
        <p className="api-empty-note" role="status">
          {result.clipped && "已显示 500 项，可收起其他分支。"}
          {result.deep && "结构表最多展开 16 层。"}
          更多内容可查看原始 Schema。
        </p>
      )}
    </div>
  );
}
