import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { TextArea, TextInput } from "./TextControl";
import SegmentedControl from "./SegmentedControl";
import { newProjectId } from "./project-api";
import { Plus, Trash2 } from "lucide-react";
import CodeEditor from "./CodeEditor";
import { API_LIMITS, API_METHODS, parseApiSchema } from "../shared/api-workspace.mjs";
import type { ApiEndpoint, ApiParameter } from "../shared/api-workspace.mjs";
import { schemaFromExample, type ApiCheck } from "./api-request";

const uid = () => newProjectId();
const schemaChecks = new WeakMap<{ schema: string }, { text: string; invalid: boolean }>();
function invalidSchema(value: string) {
  try {
    parseApiSchema(value);
    return false;
  } catch {
    return true;
  }
}
function schemaInvalid(row: { schema: string }) {
  const text = row.schema ?? "";
  if (!text) return false;
  const previous = schemaChecks.get(row);
  if (previous?.text === text) return previous.invalid;
  const invalid = invalidSchema(text);
  schemaChecks.set(row, { text, invalid });
  return invalid;
}

export function parameterIssues(rows: ApiParameter[]) {
  const seen = new Set<string>(),
    issues = new Map<string, string>();
  for (const row of rows) {
    const name = row.name.trim();
    const key = row.location + ":" + (row.location === "header" ? name.toLowerCase() : name);
    if (!name) issues.set(row.id, "请输入参数名称");
    else if (row.location !== "query" && seen.has(key)) issues.set(row.id, "同位置的参数名称重复");
    else if (schemaInvalid(row)) issues.set(row.id, "请核对 Schema 对象或布尔值");
    seen.add(key);
  }
  return issues;
}

type RowPatch = (id: string, change: Partial<ApiParameter> | null) => void;
const ParameterRow = memo(function ParameterRow({
  row,
  index,
  valuesOnly,
  issue,
  patch,
}: {
  row: ApiParameter;
  index: number;
  valuesOnly: boolean;
  issue?: string;
  patch: RowPatch;
}) {
  const [expanded, setExpanded] = useState(false);
  const errorId = useId();
  const [details, setDetails] = useState(false);
  const schemaIssue = !!issue?.includes("Schema");
  return (
    <tr data-row-id={row.id} data-expanded={details || !!issue || undefined}>
      <td>
        <label className="api-parameter-check">
          <input
            className="form-check"
            type="checkbox"
            aria-label={`参数${index + 1}启用`}
            checked={row.enabled}
            onChange={(event) => patch(row.id, { enabled: event.target.checked })}
          />
          <span>启用</span>
        </label>
        {!valuesOnly && !issue && <button type="button" className="api-row-details text-button"
          aria-expanded={details} onClick={() => setDetails(!details)}>
          {details ? '收起' : '展开'}参数 {index + 1}
        </button>}
      </td>
      <td data-label="位置 / 参数">
        {valuesOnly ? (
          <>
            <small>{row.location}</small>
            <strong>
              {row.name}
              {row.required ? " *" : ""}
            </strong>
          </>
        ) : (
          <div className="api-parameter-name">
            <select
              aria-label={`参数${index + 1}位置`}
              value={row.location}
              onChange={(event) =>
                patch(row.id, {
                  location: event.target.value as ApiParameter["location"],
                  required: event.target.value === "path" || row.required,
                })
              }
            >
              {["query", "path", "header", "cookie"].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
            <TextInput
              aria-label={`参数${index + 1}名称`}
              aria-invalid={!!issue && !schemaIssue}
              aria-describedby={issue && !schemaIssue ? errorId : undefined}
              data-parameter-name=""
              maxLength={200}
              value={row.name}
              onChange={(event) => patch(row.id, { name: event.target.value })}
            />
            <details
              className="api-parameter-schema"
              onToggle={(e) => setExpanded(e.currentTarget.open)}
            >
              <summary>约束Schema</summary>
              {expanded && (
                <TextArea
                  aria-label={`参数${index + 1}Schema`}
                  rows={4}
                  value={row.schema}
                  onChange={(event) => patch(row.id, { schema: event.target.value })}
                  placeholder='{"minLength":1}'
                  aria-invalid={schemaIssue}
                  aria-describedby={schemaIssue ? errorId : undefined}
                />
              )}
            </details>
            {issue && (
              <span id={errorId} className="api-error" style={{ width: "100%" }}>
                第 {index + 1} 行 · {issue}
              </span>
            )}
          </div>
        )}
      </td>
      {!valuesOnly && (
        <>
          <td data-label="类型">
            <select
              aria-label={`参数${index + 1}类型`}
              value={row.type}
              onChange={(event) =>
                patch(row.id, {
                  type: event.target.value as ApiParameter["type"],
                })
              }
            >
              {["string", "integer", "number", "boolean", "array", "object"].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </td>
          <td>
            <label className="api-parameter-check">
              <input
                className="form-check"
                type="checkbox"
                aria-label={`参数${index + 1}必填`}
                checked={row.required}
                onChange={(event) => patch(row.id, { required: event.target.checked })}
              />
              <span>必填</span>
            </label>
          </td>
          <td data-label="说明">
            <TextInput
              aria-label={`参数${index + 1}说明`}
              value={row.description}
              onChange={(event) => patch(row.id, { description: event.target.value })}
            />
          </td>
        </>
      )}
      <td data-label={valuesOnly ? "本次请求值" : "示例 / 默认调试值"}>
        <TextInput
          aria-label={`参数${index + 1}示例`}
          value={row.example}
          onChange={(event) => patch(row.id, { example: event.target.value })}
          placeholder={row.type === "string" ? "支持 {{变量}}" : "JSON值或 {{变量}}"}
        />
      </td>
      {!valuesOnly && (
        <td className="api-parameter-action">
          <button
            className="icon-button"
            aria-label={`删除接口参数${index + 1}`}
            onClick={() => patch(row.id, null)}
          >
            <Trash2 size={14} />
            <span>移除参数</span>
          </button>
        </td>
      )}
    </tr>
  );
});

export function ApiParameters({
  rows,
  onChange,
  valuesOnly = false,
}: {
  rows: ApiParameter[];
  onChange: (rows: ApiParameter[]) => void;
  valuesOnly?: boolean;
}) {
  const table = useRef<HTMLTableElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<string | null>(null);
  const latest = useRef({ rows, onChange });
  const deferred = useDeferredValue(rows);
  const issues = useMemo(
    () => (valuesOnly ? new Map<string, string>() : parameterIssues(deferred)),
    [deferred, valuesOnly],
  );
  const jump = useCallback((index: number, schema = false) => {
    const tr = table.current?.tBodies[0]?.children[index];
    if (!tr) return;
    const details = tr.querySelector("details");
    if (schema && details) {
      details.open = true;
      details.querySelector("summary")?.focus();
    } else tr.querySelector<HTMLInputElement>("[data-parameter-name]")?.focus();
    tr.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, []);
  useLayoutEffect(() => {
    latest.current = { rows, onChange };
    if (returnTo.current === null) return;
    const index = rows.findIndex((row) => row.id === returnTo.current);
    returnTo.current = null;
    if (index === -1) add.current?.focus();
    else jump(index);
  }, [rows, onChange, jump]);
  const patch = useCallback<RowPatch>((id, change) => {
    const { rows, onChange } = latest.current;
    const index = rows.findIndex((row) => row.id === id);
    if (index < 0) return;
    const next = rows.slice();
    if (change) {
      next[index] = { ...rows[index], ...change };
      const cached = schemaChecks.get(rows[index]);
      if (cached && cached.text === next[index].schema) schemaChecks.set(next[index], cached);
    } else {
      next.splice(index, 1);
      returnTo.current = (next[index] ?? next[index - 1])?.id ?? "";
    }
    onChange(next);
  }, []);
  return (
    <div className="api-parameters">
      {issues.size > 0 && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            const index = rows.findIndex((row) => issues.has(row.id));
            if (index >= 0) jump(index, issues.get(rows[index].id)?.includes("Schema"));
          }}
        >
          定位待修正参数 · {issues.size} 行
        </button>
      )}
      <div
        className="api-table-scroll"
        style={{ maxHeight: rows.length > 6 ? "48dvh" : undefined }}
      >
        <table ref={table} aria-label={valuesOnly ? "调试参数" : "接口参数定义"}>
          <thead>
            <tr>
              <th>启用</th>
              <th>位置 / 参数</th>
              {!valuesOnly && (
                <>
                  <th>类型</th>
                  <th>必填</th>
                  <th>说明</th>
                </>
              )}
              <th>{valuesOnly ? "本次请求值" : "示例 / 默认调试值"}</th>
              {!valuesOnly && <th>操作</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <ParameterRow
                key={row.id}
                row={row}
                index={index}
                valuesOnly={valuesOnly}
                issue={issues.get(row.id)}
                patch={patch}
              />
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="api-empty-note">尚未定义参数。</p>}
      {!valuesOnly && (
        <button
          className="text-button"
          type="button"
          ref={add}
          disabled={rows.length >= API_LIMITS.parameters}
          onClick={() => {
            const id = uid();
            returnTo.current = id;
            onChange([
              ...rows,
              {
                id,
                name: "",
                location: "query",
                type: "string",
                required: false,
                enabled: true,
                description: "",
                example: "",
                schema: "",
              },
            ]);
          }}
        >
          <Plus size={14} />
          添加参数{rows.length >= API_LIMITS.parameters && `（最多 ${API_LIMITS.parameters} 项）`}
        </button>
      )}
    </div>
  );
}
export function ApiAuthEditor({
  endpoint,
  onChange,
}: {
  endpoint: ApiEndpoint;
  onChange: (value: ApiEndpoint) => void;
}) {
  const auth = endpoint.auth,
    patch = (change: Partial<typeof auth>) =>
      onChange({ ...endpoint, auth: { ...auth, ...change } });
  return (
    <section className="api-section">
      <h3>鉴权</h3>
      <div className="api-form-grid">
        <div className="choice-field">
          <span>鉴权方式</span>
          <SegmentedControl
            label="API鉴权方式"
            value={auth.type}
            options={[
              { value: "none", label: "无鉴权" },
              { value: "bearer", label: "Bearer Token" },
              { value: "basic", label: "Basic Auth" },
              { value: "apiKey", label: "API Key" },
            ]}
            onChange={(type) => patch({ type })}
          />
        </div>
        {auth.type === "bearer" && (
          <label>
            Token
            <TextInput
              aria-label="API Bearer Token"
              value={auth.token}
              onChange={(event) => patch({ token: event.target.value })}
              placeholder="{{token}}"
            />
          </label>
        )}
        {auth.type === "basic" && (
          <>
            <label>
              用户名
              <TextInput
                aria-label="API Basic 用户名"
                value={auth.username}
                onChange={(event) => patch({ username: event.target.value })}
              />
            </label>
            <label>
              密码
              <TextInput
                aria-label="API Basic 密码"
                type="password"
                value={auth.password}
                onChange={(event) => patch({ password: event.target.value })}
              />
            </label>
          </>
        )}
        {auth.type === "apiKey" && (
          <>
            <div className="choice-field">
              <span>位置</span>
              <SegmentedControl
                label="API Key 位置"
                value={auth.location}
                options={[
                  { value: "header", label: "Header" },
                  { value: "query", label: "Query" },
                ]}
                onChange={(location) => patch({ location })}
              />
            </div>
            <label>
              键名
              <TextInput
                aria-label="API Key 名称"
                value={auth.key}
                onChange={(event) => patch({ key: event.target.value })}
              />
            </label>
            <label>
              值
              <TextInput
                aria-label="API Key 值"
                value={auth.value}
                onChange={(event) => patch({ value: event.target.value })}
              />
            </label>
          </>
        )}
      </div>
      <p className="api-empty-note">
        使用环境变量引用凭据，例如 {"{{token}}"}
        ；保存项目会将定义和环境变量以明文保存在项目所在的主机。
      </p>
    </section>
  );
}
const inlineJsonLimit = 128_000;

// The permissive schema checks syntax in the existing worker without resolving environment values.
export function scheduleJsonCheck(value: string, done: (state: ApiCheck["state"]) => void) {
  let worker: Worker | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  function cancel() {
    if (stopped) return;
    stopped = true;
    clearTimeout(delay);
    clearTimeout(timeout);
    worker?.terminate();
  }
  function finish(state: ApiCheck["state"]) {
    if (stopped) return;
    cancel();
    done(state);
  }
  const delay = setTimeout(() => {
    if (value.length <= inlineJsonLimit) {
      try {
        JSON.parse(value);
      } catch {
        finish("fail");
        return;
      }
      finish("pass");
      return;
    }
    try {
      worker = new Worker(new URL("./api-validation.worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = (event: MessageEvent<ApiCheck>) => finish(event.data.state);
      worker.onerror = () => finish("skip");
      timeout = setTimeout(() => finish("skip"), 2000);
      worker.postMessage({ schema: true, body: value });
    } catch {
      finish("skip");
    }
  }, 300);
  return cancel;
}

function JsonBodyCheck({ value }: { value: string }) {
  const cancel = useRef<(() => void) | undefined>(undefined);
  const [result, setResult] = useState<{
    source: string;
    state: ApiCheck["state"] | "cancelled";
  }>();
  useEffect(() => {
    setResult(undefined);
    if (!value.trim()) return;
    const stop = scheduleJsonCheck(value, (state) => setResult({ source: value, state }));
    cancel.current = stop;
    return () => {
      stop();
      cancel.current = undefined;
    };
  }, [value]);
  const state = result?.source === value ? result.state : undefined;
  if (state === "fail")
    return (
      <p className="api-error" role="status">
        正文不是有效 JSON，请检查引号、括号及变量格式。草稿已保留。
      </p>
    );
  if (state === "skip" || state === "cancelled")
    return (
      <p className="api-empty-note" role="status">
        {state === "skip" ? "未能完成正文校验" : "已取消正文校验"}，草稿原文已保留。
      </p>
    );
  return !state && value.length > inlineJsonLimit && value.trim() ? (
    <button
      type="button"
      className="text-button"
      onClick={() => {
        cancel.current?.();
        setResult({ source: value, state: "cancelled" });
      }}
    >
      取消正文校验
    </button>
  ) : null;
}

export function ApiBodyEditor({
  endpoint,
  onChange,
}: {
  endpoint: ApiEndpoint;
  onChange: (value: ApiEndpoint) => void;
}) {
  return (
    <section className="api-section">
      <div className="api-section-heading">
        <h3>请求正文</h3>
        <SegmentedControl
          label="API正文类型"
          value={endpoint.bodyKind}
          options={[
            { value: "none", label: "无正文" },
            { value: "json", label: "JSON" },
            { value: "text", label: "纯文本" },
            { value: "form", label: "URL Encoded" },
          ]}
          onChange={(bodyKind) => onChange({ ...endpoint, bodyKind })}
        />
      </div>
      {endpoint.bodyKind === "json" && <JsonBodyCheck value={endpoint.body} />}
      {(endpoint.bodyKind !== "none" || endpoint.body) && (
        <div className="api-code-editor" hidden={endpoint.bodyKind === "none"}>
          <CodeEditor
            label="API请求正文"
            value={endpoint.body}
            language={endpoint.bodyKind === "json" ? "json" : "text"}
            onChange={(body) => onChange({ ...endpoint, body })}
            wrap
          />
        </div>
      )}
    </section>
  );
}
export default function ApiEndpointEditor({
  endpoint,
  groups,
  onChange,
  onError,
}: {
  endpoint: ApiEndpoint;
  groups: string[];
  onChange: (value: ApiEndpoint) => void;
  onError: (message: string) => void;
}) {
  const panels = useRef<HTMLDivElement>(null);
  const draft = useDeferredValue(endpoint);
  const requestErrors = useMemo(
    () => Number(invalidSchema(draft.requestSchema)),
    [draft.requestSchema],
  );
  const parameters = useMemo(() => parameterIssues(draft.parameters).size, [draft.parameters]);
  const responseErrors = useMemo(() => {
    const statuses = new Set<string>();
    const invalidStatus = new Set<string>();
    const invalidSchemas = new Set<string>();
    for (const row of draft.responses) {
      if (!/^(?:[1-5][0-9]{2}|[1-5]XX|default)$/.test(row.status) || statuses.has(row.status))
        invalidStatus.add(row.id);
      if (schemaInvalid(row)) invalidSchemas.add(row.id);
      statuses.add(row.status);
    }
    return { invalidStatus, invalidSchemas };
  }, [draft.responses]);
  const sections = [
    { name: "基本信息", errors: Number(!draft.name.trim()) + Number(!draft.path.trim()) },
    { name: "参数", errors: parameters },
    { name: "鉴权", errors: 0 },
    { name: "请求正文", errors: 0 },
    ...(draft.bodyKind === "none" ? [] : [{ name: "请求 Schema", errors: requestErrors }]),
    {
      name: "响应定义",
      errors: responseErrors.invalidSchemas.size + responseErrors.invalidStatus.size,
    },
  ];
  const patch = (change: Partial<ApiEndpoint>) => onChange({ ...endpoint, ...change });
  return (
    <div className="api-editor-with-index">
      <nav className="api-editor-index" aria-label="本接口编辑目录">
        {sections.map((item, index) => (
          <button
            key={item.name}
            type="button"
            className="text-button"
            onClick={() => {
              const heading = panels.current
                ?.querySelectorAll(":scope > section")
                [index]?.querySelector<HTMLElement>("h3");
              if (heading) {
                heading.tabIndex = -1;
                heading.focus();
                heading.scrollIntoView({ block: "nearest" });
              }
            }}
          >
            {item.name}
            {item.errors > 0 && <span> · {item.errors} 项待修正</span>}
          </button>
        ))}
      </nav>
      <div ref={panels} className="api-definition">
        <section className="api-section">
          <h3>基本信息</h3>
          <div className="api-form-grid">
            <label>
              接口名称
              <TextInput
                aria-label="API接口名称"
                maxLength={100}
                value={endpoint.name}
                onChange={(event) => patch({ name: event.target.value })}
              />
            </label>
            <label>
              目录
              <select
                aria-label="API接口目录"
                value={endpoint.group}
                onChange={(event) => patch({ group: event.target.value })}
              >
                <option value="">未分组</option>
                {groups.map((group) => (
                  <option key={group}>{group}</option>
                ))}
              </select>
            </label>
            <label>
              HTTP方法
              <select
                aria-label="API接口方法"
                value={endpoint.method}
                onChange={(event) => patch({ method: event.target.value })}
              >
                {API_METHODS.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              接口路径
              <TextInput
                aria-label="API接口路径"
                value={endpoint.path}
                onChange={(event) => patch({ path: event.target.value })}
                placeholder="/users/{id}"
              />
            </label>
            <label className="api-wide">
              接口说明
              <TextArea
                aria-label="API接口说明"
                rows={3}
                value={endpoint.description}
                onChange={(event) => patch({ description: event.target.value })}
              />
            </label>
            <label className="api-wide">
              独立服务地址（留空使用项目/环境）
              <TextInput
                aria-label="API独立服务地址"
                value={endpoint.server}
                onChange={(event) => patch({ server: event.target.value })}
                placeholder="http://127.0.0.1:8080 或 {{serviceUrl}}"
              />
            </label>
          </div>
        </section>
        <section className="api-section">
          <h3>路径、Query、Header与Cookie参数</h3>
          <ApiParameters
            rows={endpoint.parameters}
            onChange={(parameters) => patch({ parameters })}
          />
        </section>
        <ApiAuthEditor endpoint={endpoint} onChange={onChange} />
        <ApiBodyEditor endpoint={endpoint} onChange={onChange} />
        {endpoint.bodyKind !== "none" && (
          <section className="api-section">
            <div className="api-section-heading">
              <h3>请求正文 Schema</h3>
              <button
                className="text-button"
                onClick={() => {
                  try {
                    patch({
                      requestSchema: JSON.stringify(
                        schemaFromExample(JSON.parse(endpoint.body)),
                        null,
                        2,
                      ),
                    });
                  } catch {
                    onError("生成结构失败，请核对正文的 JSON 格式。");
                  }
                }}
              >
                从正文生成结构
              </button>
            </div>
            {!!requestErrors && (
              <p className="api-error" role="status">
                请求 Schema 无效，请检查 JSON 对象或布尔值及结构大小。
              </p>
            )}
            <div className="api-code-editor">
              <CodeEditor
                label="API请求Schema"
                value={endpoint.requestSchema}
                language="json"
                onChange={(requestSchema) => patch({ requestSchema })}
                wrap
              />
            </div>
          </section>
        )}
        <section className="api-section">
          <div className="api-section-heading">
            <h3>响应定义</h3>
            <button
              className="text-button"
              disabled={endpoint.responses.length >= 20}
              onClick={() =>
                patch({
                  responses: [
                    ...endpoint.responses,
                    {
                      id: uid(),
                      status: "201",
                      description: "成功",
                      contentType: "application/json",
                      schema: "",
                      example: "",
                    },
                  ],
                })
              }
            >
              <Plus size={14} />
              添加响应定义{endpoint.responses.length >= 20 && "（最多 20 项）"}
            </button>
          </div>
          {endpoint.responses.map((row, index) => (
            <article className="api-response-definition" key={row.id}>
              <div className="api-form-grid">
                <label>
                  状态码
                  <TextInput
                    aria-label={`响应${index + 1}状态码`}
                    value={row.status}
                    onChange={(event) =>
                      patch({
                        responses: endpoint.responses.map((item) =>
                          item.id === row.id ? { ...item, status: event.target.value } : item,
                        ),
                      })
                    }
                    placeholder="200 / 2XX / default"
                  />
                </label>
                <label>
                  说明
                  <TextInput
                    aria-label={`响应${index + 1}说明`}
                    value={row.description}
                    onChange={(event) =>
                      patch({
                        responses: endpoint.responses.map((item) =>
                          item.id === row.id ? { ...item, description: event.target.value } : item,
                        ),
                      })
                    }
                  />
                </label>
                <label>
                  Content-Type
                  <TextInput
                    aria-label={`响应${index + 1}类型`}
                    value={row.contentType}
                    onChange={(event) =>
                      patch({
                        responses: endpoint.responses.map((item) =>
                          item.id === row.id ? { ...item, contentType: event.target.value } : item,
                        ),
                      })
                    }
                  />
                </label>
                <button
                  className="text-button api-danger"
                  aria-label={`删除响应定义${index + 1}`}
                  onClick={() =>
                    patch({
                      responses: endpoint.responses.filter((item) => item.id !== row.id),
                    })
                  }
                >
                  <Trash2 size={14} />
                  删除响应
                </button>
              </div>
              {responseErrors.invalidStatus.has(row.id) && (
                <p className="api-error" role="status">
                  响应 {index + 1} 的状态码格式错误或重复，请使用 100–599、2XX 等范围或 default。
                </p>
              )}
              <div className="api-schema-grid">
                <div>
                  <div className="api-section-heading">
                    <h4>JSON Schema</h4>
                    <button
                      className="text-button"
                      onClick={() => {
                        try {
                          patch({
                            responses: endpoint.responses.map((item) =>
                              item.id === row.id
                                ? {
                                    ...item,
                                    schema: JSON.stringify(
                                      schemaFromExample(JSON.parse(row.example)),
                                      null,
                                      2,
                                    ),
                                  }
                                : item,
                            ),
                          });
                        } catch {
                          onError("生成结构失败，请核对响应示例的 JSON 格式。");
                        }
                      }}
                    >
                      由示例生成结构
                    </button>
                  </div>
                  <div className="api-code-editor">
                    <CodeEditor
                      label={`响应${index + 1}Schema`}
                      value={row.schema}
                      language="json"
                      onChange={(schema) =>
                        patch({
                          responses: endpoint.responses.map((item) =>
                            item.id === row.id ? { ...item, schema } : item,
                          ),
                        })
                      }
                      wrap
                    />
                  </div>
                </div>
                <div>
                  <h4>响应示例</h4>
                  <div className="api-code-editor">
                    <CodeEditor
                      label={`响应${index + 1}示例`}
                      value={row.example}
                      language="json"
                      onChange={(example) =>
                        patch({
                          responses: endpoint.responses.map((item) =>
                            item.id === row.id ? { ...item, example } : item,
                          ),
                        })
                      }
                      wrap
                    />
                  </div>
                </div>
              </div>
              {responseErrors.invalidSchemas.has(row.id) && (
                <p className="api-error" role="status">
                  响应 {index + 1} 的 Schema 无效，请使用 JSON 对象或布尔值。
                </p>
              )}
            </article>
          ))}
          {!endpoint.responses.length && (
            <p className="api-empty-note">未定义响应时，调试不会把状态和Schema校验标记为通过。</p>
          )}
        </section>
      </div>
    </div>
  );
}
