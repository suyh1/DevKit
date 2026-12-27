import { useMemo, useState } from "react";
import { copyText } from "./motion-primitives";
import { saveText } from "./files";
import { jsonTree, type JsonNode } from "./result-model";
import FloatingDetails from "./FloatingDetails";
import type { ApiEndpoint, ApiProject } from "../shared/api-workspace.mjs";
import ApiSchemaView from "./ApiSchemaView";
import CodeEditor from "./CodeEditor";

const hidden = "[已隐藏]";
const credential =
  /authorization|cookie|token|passw(?:or)?d|secret|api[-_ ]?key|session(?:id)?|signature|credential|密码|密钥|令牌/i;
const placeholder = /^(?:(?:Bearer|Basic)\s+)?\{\{[A-Za-z_][A-Za-z0-9_]{0,79}\}\}$/i;

// Only definition fields enter the snapshot. Never resolve variables or copy the auth object.
export function documentationSnapshot(endpoint: ApiEndpoint, baseUrl: string) {
  const keyName = endpoint.auth.key.trim().toLowerCase();
  const literals = [endpoint.auth.token, endpoint.auth.password, endpoint.auth.value].filter(
    (value) => value && !placeholder.test(value.trim()),
  );
  const sensitive = (key: string) =>
    credential.test(key) || (!!keyName && key.trim().toLowerCase() === keyName);
  const mask = (text: string) => (!text || placeholder.test(text.trim()) ? text : hidden);
  function plain(text: string) {
    if (placeholder.test(text.trim())) return text;
    if (
      /(?:authorization|cookie|api[-_ ]?key|password|access[-_ ]?token|secret)\s*:\s*\S/i.test(text)
    )
      return hidden;
    let next = text
      .replace(/(\/\/)[^/?#\s@]*@/g, "$1[已隐藏]@")
      .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi, (match) => mask(match));
    for (const literal of literals) {
      if (next === literal) return hidden;
      if (literal.length >= 6) next = next.replaceAll(literal, hidden);
    }
    return next;
  }
  function encoded(text: string) {
    return plain(
      text.replace(
        /(^|[?&#])([^?&#=]+)=([^&#]*)/g,
        (_, delimiter: string, key: string, value: string) => {
          let decoded = key;
          try {
            decoded = decodeURIComponent(key);
          } catch {
            /* preserve malformed field names */
          }
          return delimiter + key + "=" + (sensitive(decoded) ? mask(value) : value);
        },
      ),
    );
  }

  function sample(text: string, schema = false, protectedField = false) {
    if (!text) return text;
    if (!/^\s*[\[{"-]/.test(text)) {
      if (protectedField || (credential.test(text) && text.includes(":"))) return mask(text);
      return encoded(text);
    }
    // Preserve JSON spelling, duplicate keys and integers beyond Number.MAX_SAFE_INTEGER.
    if (
      !protectedField &&
      !credential.test(text) &&
      !/\\u|Bearer |Basic |:\/\//i.test(text) &&
      !(keyName && text.toLowerCase().includes(keyName)) &&
      !literals.some((value) => text.includes(value))
    )
      return text;
    // jsonTree tokenizes before applying its node limit. Avoid allocating a huge token array for dense inputs.
    if (text.length > 300_000) {
      let count = 0;
      for (const char of text)
        if ((char === "," || char === "[" || char === "{") && ++count > 100_000) return hidden;
    }
    let root: JsonNode;
    try {
      root = jsonTree(text, { length: 2_000_000, nodes: 100_000 });
    } catch {
      return hidden;
    }
    let cursor = 0;
    const pieces: string[] = [];
    function visit(node: JsonNode, inSchema: boolean, protect: boolean, properties = false) {
      if (node.kind === "value") {
        const raw = node.raw;
        const value = raw.startsWith('"') ? (JSON.parse(raw) as string) : raw;
        const next = protect && !inSchema ? mask(value) : encoded(value);
        if (value !== next) {
          pieces.push(text.slice(cursor, node.start), JSON.stringify(next));
          cursor = node.end;
        }
        return;
      }
      for (const { key, node: child } of node.children) {
        const data =
          inSchema &&
          !properties &&
          ["example", "examples", "default", "const", "enum"].includes(key);
        const map =
          inSchema &&
          !properties &&
          ["properties", "patternProperties", "$defs", "definitions"].includes(key);
        visit(
          child,
          inSchema && !data,
          protect || ((!inSchema || properties) && sensitive(key)),
          map,
        );
      }
    }
    visit(root, schema, protectedField);
    return cursor ? pieces.join("") + text.slice(cursor) : text;
  }

  return {
    description: plain(endpoint.description),
    server: encoded(endpoint.server || baseUrl),
    path: encoded(endpoint.path),
    parameters: endpoint.parameters.map((row) => {
      const protect = row.location === "cookie" || sensitive(row.name);
      return {
        ...row,
        description: plain(row.description),
        example: protect ? mask(row.example) : sample(row.example),
        schema: sample(row.schema, true, protect),
      };
    }),
    body:
      endpoint.bodyKind === "none"
        ? ""
        : endpoint.bodyKind === "form"
          ? encoded(endpoint.body)
          : sample(endpoint.body),
    requestSchema: endpoint.bodyKind === "none" ? "" : sample(endpoint.requestSchema, true),
    responses: endpoint.responses.map((row) => ({
      ...row,
      description: plain(row.description),
      example: sample(row.example),
      schema: sample(row.schema, true),
    })),
  };
}

function DocExample({ text, status, json }: { text: string; status?: string; json: boolean }) {
  const [result, setResult] = useState<{ text: string; message: string }>();
  const label = status ? " " + status + " 响应示例" : "请求示例";
  const filename = useMemo(() => {
    let extension = ".txt";
    if (json)
      try {
        JSON.parse(text);
        extension = ".json";
      } catch {
        /* draft or redacted content */
      }
    return (status ? "response-" + status : "request") + "-example" + extension;
  }, [text, status, json]);
  async function publish(download: boolean) {
    try {
      const message = download
        ? await saveText(text, filename)
        : await copyText(text).then(() => "已复制示例");
      setResult({ text, message });
    } catch {
      setResult({
        text,
        message: download ? "保存失败，请重试。" : "复制失败，可在示例中选取文本。",
      });
    }
  }
  return (
    <>
      {text && (
        <div className="api-example-actions">
          <small>只读 · 仅包含显示内容</small>
          <button type="button" className="text-button" onClick={() => void publish(false)}>
            复制{label}
          </button>
          <button type="button" className="text-button" onClick={() => void publish(true)}>
            另存 {filename}
          </button>
        </div>
      )}
      {result?.text === text && (
        <p role="status" className="api-empty-note">
          {result.message}
        </p>
      )}
      <div className="api-code-editor">
        <CodeEditor
          label={"文档" + (status || "") + (status ? "响应" : "请求") + "示例"}
          readOnly
          language={json ? "json" : "text"}
          value={text}
          wrap
        />
      </div>
    </>
  );
}

function DocSchema({
  value,
  status,
  parameter,
}: {
  value: string;
  status?: string;
  parameter?: string;
}) {
  const [open, setOpen] = useState(false);
  if (parameter)
    return (
      <FloatingDetails panelTitle={parameter + ' · Schema 约束'} onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>Schema约束</summary>
        {open && <pre>{value}</pre>}
      </FloatingDetails>
    );
  return (
    <>
      <ApiSchemaView value={value} />
      <FloatingDetails className="api-doc-schema" panelTitle={status ? status + ' · 原始响应 Schema' : '请求体 Schema'} onToggle={event => setOpen(event.currentTarget.open)}>
        <summary>{status ? "原始Schema" : "请求Schema"}</summary>
        {open && (
          <div className="api-code-editor">
            <CodeEditor
              label={"文档" + (status ? status + "响应" : "请求") + "Schema"}
              value={value}
              language="json"
              readOnly
              wrap
            />
          </div>
        )}
      </FloatingDetails>
    </>
  );
}

export default function ApiDocumentation({
  project,
  endpoint,
}: {
  project: ApiProject;
  endpoint: ApiEndpoint;
}) {
  const snapshot = useMemo(
    () => documentationSnapshot(endpoint, project.baseUrl),
    [endpoint, project.baseUrl],
  );
  return (
    <article className="api-documentation">
      <div className="api-doc-heading">
        <span className={`api-method method-${endpoint.method.toLowerCase()}`}>
          {endpoint.method}
        </span>
        <code>{snapshot.path}</code>
      </div>
      <h2>{endpoint.name}</h2>
      <details className="api-doc-scope">
        <summary>接口定义 · 只读示例与敏感信息范围</summary>
      <p className="api-empty-note">
        文档版本 {project.version} ·
        本页使用当前接口定义，未应用调试环境或本次请求值。仅显示鉴权方式，隐藏
        Cookie、常见凭据字段和地址中的登录信息。变量占位符会保留。含敏感信息的无效或过于复杂的示例可能整段隐藏，请核对自由文本。复制和另存仅包含对应示例的显示内容，桌面端可选保存位置，网页端由浏览器下载。
      </p>
      </details>
      {snapshot.description && <p className="api-prose">{snapshot.description}</p>}
      {endpoint.bodyKind !== "none" && (
        <section className="api-section">
          <h3>请求正文 · {endpoint.bodyKind.toUpperCase()}</h3>
          <DocExample text={snapshot.body} json={endpoint.bodyKind === "json"} />
          {snapshot.requestSchema && <DocSchema value={snapshot.requestSchema} />}
        </section>
      )}
      <section className="api-section">
        <h3>响应</h3>
        {snapshot.responses.map((row) => (
          <section className="api-doc-response" key={row.id}>
            <h4>
              <span className="api-status">{row.status}</span>
              {row.description}
            </h4>
            <small>{row.contentType || "未限定Content-Type"}</small>
            <div className="api-schema-grid">
              {row.schema && (
                <div>
                  <h4>JSON Schema</h4>
                  <DocSchema value={row.schema} status={row.status} />
                </div>
              )}
              {row.example && (
                <div>
                  <h4>示例</h4>
                  <DocExample
                    text={row.example}
                    status={row.status}
                    json={/json/i.test(row.contentType)}
                  />
                </div>
              )}
            </div>
          </section>
        ))}
        {!snapshot.responses.length && <p>暂无响应定义。</p>}
      </section>

      <div className="api-doc-facts">
        <div>
          <small>服务地址</small>
          <code>{snapshot.server || "尚未设置"}</code>
        </div>
        <div>
          <small>目录</small>
          <strong>{endpoint.group || "未分组"}</strong>
        </div>
        <div>
          <small>鉴权</small>
          <strong>{endpoint.auth.type === "none" ? "无鉴权" : endpoint.auth.type}</strong>
        </div>
      </div>
      {["path", "query", "header", "cookie"].map((location) => {
        const rows = snapshot.parameters.filter((row) => row.location === location);
        return rows.length ? (
          <section key={location} className="api-section">
            <h3>{location.toUpperCase()} 参数</h3>
            <div
              className="api-table-scroll"
              style={{ maxHeight: rows.length > 6 ? "48dvh" : undefined }}
            >
              <table>
                <thead>
                  <tr>
                    <th>名称</th>
                    <th>位置</th>
                    <th>类型</th>
                    <th>必填</th>
                    <th>说明</th>
                    <th>示例</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <strong>{row.name}</strong>
                        {!row.enabled && <small>已停用</small>}
                      </td>
                      <td>{row.location}</td>
                      <td>{row.type}</td>
                      <td>{row.required || row.location === "path" ? "是" : "否"}</td>
                      <td>
                        {(row.description?.length || 0) > 64 ? (
                          <details>
                            <summary>
                              {row.name} · {row.type} · 参数说明
                            </summary>
                            <p className="api-prose disclosure-scroll">{row.description}</p>
                          </details>
                        ) : (
                          row.description || "—"
                        )}
                        {row.schema && <DocSchema value={row.schema} parameter={row.location + " · " + row.name} />}
                      </td>
                      <td>
                        <code>{row.example || "—"}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null;
      })}
    </article>
  );
}
