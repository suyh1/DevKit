import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  newApiEndpoint,
  API_LIMITS,
  type ApiParameter,
  type ApiProject,
} from "../shared/api-workspace.mjs";
import ApiEndpointEditor, {
  ApiParameters,
  parameterIssues,
  scheduleJsonCheck,
} from "./ApiEndpointEditor";
import ApiDocumentation, { documentationSnapshot } from "./ApiDocumentation";
import ApiSchemaView, { schemaProjection } from "./ApiSchemaView";

vi.mock("./CodeEditor", () => ({
  default: ({ label, value }: { label: string; value: string }) => (
    <pre aria-label={label}>{value}</pre>
  ),
}));

function parameter(index: number, fields: Partial<ApiParameter> = {}): ApiParameter {
  return {
    id: "row-" + index,
    name: "p" + index,
    location: "query",
    enabled: true,
    required: false,
    type: "string",
    description: "",
    example: "",
    schema: "",
    ...fields,
  };
}

describe("API parameter editing", () => {
  it("cancels deferred and in-flight large JSON checks, without applying late replies", () => {
    vi.useFakeTimers();
    const done = vi.fn();
    const postMessage = vi.fn();
    const terminate = vi.fn();
    let worker: { onmessage?: (event: { data: { state: string } }) => void } = {};
    vi.stubGlobal(
      "Worker",
      class {
        onmessage?: (event: { data: { state: string } }) => void;
        postMessage = postMessage;
        terminate = terminate;
        constructor() {
          worker = this;
        }
      },
    );
    try {
      const body = JSON.stringify({ text: "文".repeat(150_000) });
      scheduleJsonCheck("{", done)();
      vi.advanceTimersByTime(301);
      expect(done).not.toHaveBeenCalled();
      const stop = scheduleJsonCheck(body, done);
      vi.advanceTimersByTime(301);
      expect(postMessage).toHaveBeenCalledWith({ schema: true, body });
      stop();
      worker.onmessage?.({ data: { state: "fail" } });
      vi.advanceTimersByTime(2500);
      expect(terminate).toHaveBeenCalledTimes(1);
      expect(done).not.toHaveBeenCalled();
      scheduleJsonCheck(body, done);
      vi.advanceTimersByTime(2500);
      expect(done).toHaveBeenLastCalledWith("skip");
      expect(terminate).toHaveBeenCalledTimes(2);
      scheduleJsonCheck("{", done);
      vi.advanceTimersByTime(301);
      expect(done).toHaveBeenLastCalledWith("fail");
      scheduleJsonCheck("{}", done);
      vi.advanceTimersByTime(301);
      expect(done).toHaveBeenLastCalledWith("pass");
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
  it("tracks row issues by stable identity across middle insertion and deletion", () => {
    const rows = Array.from({ length: 100 }, (_, i) => parameter(i));
    rows[1].name = rows[0].name;
    rows[2] = { ...rows[2], location: "header", name: "X-Auth" };
    rows[3] = { ...rows[3], location: "header", name: " x-AUTH " };
    rows[49].name = "  ";
    rows[70].schema = "[";
    expect([...parameterIssues(rows).keys()]).toEqual(["row-3", "row-49", "row-70"]);
    const changed = rows.slice();
    changed.splice(49, 1, parameter(100, { name: "查询条件" }), parameter(101));
    changed.splice(2, 1);
    expect([...parameterIssues(changed).keys()]).toEqual(["row-70"]);
    const markup = renderToStaticMarkup(<ApiParameters rows={rows} onChange={() => {}} />);
    expect(markup.match(/data-row-id=/g)).toHaveLength(100);
    expect(markup).toContain('data-row-id="row-49"');
    expect(markup).toContain("第 50 行 · 请输入参数名称");
    expect(markup).toContain("第 71 行 · 请核对 Schema");
    expect(markup).toContain("48dvh");
    expect(markup).not.toContain("<textarea");
  });
  it("reports schema and status errors near responses without echoing invalid input", () => {
    const endpoint = newApiEndpoint("draft");
    endpoint.bodyKind = "json";
    endpoint.requestSchema = "[]";
    endpoint.responses.push({
      ...endpoint.responses[0],
      id: "bad-response",
      schema: '{"unfinished":"private-value',
    });
    const markup = renderToStaticMarkup(
      <ApiEndpointEditor endpoint={endpoint} groups={[]} onChange={() => {}} onError={() => {}} />,
    );
    expect(markup).toContain("请求 Schema 无效");
    expect(markup).toContain("响应 2 的状态码格式错误或重复");
    expect(markup).toContain("响应 2 的 Schema 无效");
    expect(markup.match(/响应 2 的 [^<]+/g)?.join("")).not.toContain("private-value");
    const row = parameter(1, { schema: '{"type":"string"}' });
    expect(parameterIssues([row]).size).toBe(0);
    row.schema = "[]";
    expect(parameterIssues([row]).size).toBe(1);
  });
  it("disables add at the service limit and omits editing controls in debug mode", () => {
    const rows = Array.from({ length: API_LIMITS.parameters }, (_, i) => parameter(i));
    const markup = renderToStaticMarkup(<ApiParameters rows={rows} onChange={() => {}} />);
    expect(markup).toContain("最多 " + API_LIMITS.parameters + " 项");
    const debug = renderToStaticMarkup(
      <ApiParameters rows={[parameter(0, { name: "" })]} valuesOnly onChange={() => {}} />,
    );
    expect(debug).toContain("本次请求值");
    expect(debug).not.toMatch(/待修正参数|添加参数|删除接口参数|约束Schema/);
  });
});

describe("API schema projection", () => {
  it("keeps each use of a repeated local model independent and invalidates across documents", () => {
    const schema = (leaf: string) =>
      JSON.stringify({
        properties: Object.fromEntries(
          Array.from({ length: 20 }, (_, i) => ["row" + i, { $ref: "#/$defs/a~1b" }]),
        ),
        $defs: {
          "a/b": { properties: { details: { properties: { [leaf]: { type: "string" } } } } },
        },
      });
    const project = schemaProjection(schema("old"));
    expect(project(new Set()).fields.filter((r) => r.closed)).toHaveLength(20);
    const first = project(new Set(["0.0.0"])).fields;
    expect(first.filter((r) => r.path === "old").map((r) => r.key)).toEqual(["0.0.0.0"]);
    expect(
      project(new Set(["0.0", "0.1.0"]))
        .fields.filter((r) => r.path === "old")
        .map((r) => r.key),
    ).toEqual(["0.1.0.0"]);
    expect(schemaProjection(schema("new"))(new Set(["0.0.0"])).fields[3].path).toBe("new");
  });
  it("distinguishes cycles, missing refs, boolean false, depth and visible budget", () => {
    const text = JSON.stringify({
      properties: {
        self: { $ref: "#" },
        denied: { $ref: "#/$defs/no" },
        bad: { $ref: "#/$defs/absent" },
      },
      $defs: { no: false },
    });
    const types = schemaProjection(text)(new Set(), true).fields.map((row) => row.type);
    expect(types).toContain("循环引用");
    expect(types).toContain("不允许任何值");
    expect(types).toContain("未解析引用");
    let deep: object = { type: "string" };
    for (let i = 0; i < 20; i++) deep = { type: "array", items: deep };
    expect(schemaProjection(JSON.stringify(deep))(new Set(), true).deep).toBe(true);
    const wide = JSON.stringify({
      properties: Object.fromEntries(Array.from({ length: 600 }, (_, i) => ["p" + i, true])),
    });
    const result = schemaProjection(wide)(new Set());
    expect(result.fields).toHaveLength(500);
    expect(result.clipped).toBe(true);
    expect(renderToStaticMarkup(<ApiSchemaView value={wide} />)).toContain("已显示 500 项");
  });
});

describe("API documentation snapshot", () => {
  it("keeps placeholders and large numbers, hides credentials and never mutates definitions", () => {
    const endpoint = newApiEndpoint("test");
    endpoint.auth = {
      ...endpoint.auth,
      type: "apiKey",
      key: "X-Custom",
      value: "sample-credential",
    };
    endpoint.server = "https://name:private-url@example.test/v1?api_key=private-query&a=123";
    endpoint.parameters = [
      parameter(1, { name: "X-Custom", location: "header", example: "private-key" }),
      parameter(2, { name: "Authorization", location: "header", example: "Bearer {{token}}" }),
      parameter(3, { name: "id", location: "cookie", example: "private-id" }),
    ];
    endpoint.bodyKind = "json";
    endpoint.body =
      '{"id":90071992547409931234, "token":"private-token","user":{"pass\\u0077ord":"private-password"},"other":"sample-credential"}';
    endpoint.requestSchema =
      '{"properties":{"password":{"type":"string","examples":["private-schema"]}}}';
    endpoint.responses[0].example = '{"token":"private-response","token":"{{token}}","value":"ok"}';
    const original = structuredClone(endpoint);
    const shown = documentationSnapshot(endpoint, "");
    expect(JSON.stringify(shown)).not.toMatch(/private-|sample-credential/);
    expect(shown.server).toContain("example.test/v1?api_key=[已隐藏]&a=123");
    expect(shown.parameters[1].example).toBe("Bearer {{token}}");
    expect(shown.body).toContain("90071992547409931234, ");
    expect(JSON.parse(shown.requestSchema).properties.password).toEqual({
      type: "string",
      examples: ["[已隐藏]"],
    });
    expect(shown.responses[0].example).toContain("{{token}}");
    expect(endpoint).toEqual(original);
  });
  it("does not fall back to an unmasked malformed or too complex sensitive draft", () => {
    const endpoint = newApiEndpoint("safe");
    endpoint.bodyKind = "json";
    endpoint.body = '{"token":"private-value"';
    endpoint.responses[0].example = '{"link":"https://example.test/?access_token=private-url"}';
    const snapshot = documentationSnapshot(endpoint, "");
    expect(snapshot.body).toBe("[已隐藏]");
    expect(snapshot.responses[0].example).not.toContain("private-url");
    endpoint.body = '{"secret":"private-value","list":[' + "100,".repeat(100_001) + "1]}";
    expect(documentationSnapshot(endpoint, "").body).toBe("[已隐藏]");
  });
  it("never resolves an environment and presents only the current definition snapshot", () => {
    const endpoint = newApiEndpoint("docs");
    endpoint.bodyKind = "form";
    endpoint.body = "key={{key}}&access_%74oken=private-form";
    endpoint.responses[0].example = '{"token":"private-response","data":1}';
    endpoint.responses[0].schema = '{"type":"object"}';
    const project: ApiProject = {
      id: "project",
      name: "API",
      description: "",
      version: "v1.2.0",
      baseUrl: "https://example.test",
      groups: [],
      environments: [
        {
          id: "prod",
          name: "prod",
          baseUrl: "https://private-prod",
          variables: [{ key: "key", value: "private-env", enabled: true }],
        },
      ],
      endpoints: [endpoint],
    };
    const markup = renderToStaticMarkup(<ApiDocumentation endpoint={endpoint} project={project} />);
    expect(markup).toContain("未应用调试环境");
    expect(markup).toContain("v1.2.0");
    expect(markup).toContain("key={{key}}");
    expect(markup).not.toContain("private-");
    expect(markup).toContain("复制请求示例");
    expect(markup).toContain("另存 request-example.txt");
    expect(markup).toContain("另存 response-200-example.json");
    expect(markup).not.toContain("文档200响应Schema");
    const next = renderToStaticMarkup(
      <ApiDocumentation
        endpoint={{ ...endpoint, body: "key=updated" }}
        project={{ ...project, environments: [] }}
      />,
    );
    expect(next).toContain("key=updated");
    expect(next).not.toContain("{{key}}");
  });
});
