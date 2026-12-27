import ApiSchemaView from './ApiSchemaView';
import { readJsonPreview } from './json-view-model';
import { JsonViewer } from './JsonViewer';
import { useResponseView } from "./useResponseView";
import FloatingDetails from './FloatingDetails';
import { TextInput } from './TextControl';
import type { Notify } from './ToastStack';
import { navigateTabList } from './tab-navigation';
import { debugOverrides, debugRequest } from './api-debug-draft';
import HttpMultipart, { multipartIssue, withMultipart } from './HttpMultipart';
import type { MultipartField } from './HttpMultipart';
import type { DebugOverrides } from './api-debug-draft';
import { useBeforeUnload } from './Confirmation';
import { canSendHttp, canWriteWorkspace, remoteAccess } from './workspace-remote';
import { newProjectId } from './project-api';
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Send,
  Square,
  Copy,
  Download,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import type {
  ApiEndpoint,
  ApiProject,
  ApiEnvironment,
} from "../shared/api-workspace.mjs";
import type { HttpResponse } from "./http-model";
import {
  buildApiRequest,
  responseContract,
  responseDefinition,
  validateResponseSchema,
  validateRequestSchemas,
  schemaFromExample,
} from "./api-request";
import type { ApiCheck } from "./api-request";
import {
  ApiParameters,
  ApiAuthEditor,
  ApiBodyEditor,
} from "./ApiEndpointEditor";
import { sendHttp, cancelHttp } from "./http-api";
import CodeEditor from "./CodeEditor";

import { saveText } from "./files";
import { copyText } from "./motion-primitives";

export type ApiHistory = {
  id: string;
  projectId: string;
  endpoint: ApiEndpoint;
  environmentId: string;
  status: string;
  time: string;
  url: string;
};
function Elapsed() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = setInterval(() => setElapsed((performance.now() - start) / 1000), 200);
    return () => clearInterval(timer);
  }, []);
  return <span role="timer" aria-live="off">{elapsed.toFixed(1)} 秒</span>;
}

export default function ApiDebug({
  project,
  endpoint: definition,
  compact,
  environment,
  onChange,
  onBusy,
  onHistory,
  onGenerate,
  onNotice,
  initialRequest,
  resetRequest,
  otherSending,
  onDraftChange,
}: {
  compact?: boolean;
  otherSending?: boolean;
  initialRequest?: ApiHistory | null;
  resetRequest?: number;
  onDraftChange?: (dirty: boolean) => void;
  project: ApiProject;
  endpoint: ApiEndpoint;
  environment?: ApiEnvironment;
  onChange: (endpoint: ApiEndpoint) => void;
  onBusy: (value: boolean) => void;
  onHistory: (row: ApiHistory) => void;
  onGenerate: (config: string) => void;
  onNotice: Notify;
}) {
  const [overrides, setOverrides] = useState<DebugOverrides>({});
  const [multipart, setMultipart] = useState<MultipartField[] | null>(null);
  const endpoint = useMemo(() => debugRequest(definition, overrides), [definition, overrides]), hasOverrides = Object.keys(overrides).length > 0 || !!multipart;
  const changeRequest = (next: ApiEndpoint) => { setOverrides(debugOverrides(definition, next)); onNotice(''); };
  useEffect(() => { setOverrides(initialRequest ? debugOverrides(definition, initialRequest.endpoint) : {}); setMultipart(null); }, [initialRequest?.id, resetRequest]);
  useBeforeUnload(hasOverrides);
  useEffect(() => { onDraftChange?.(hasOverrides); return () => onDraftChange?.(false); }, [hasOverrides, onDraftChange]);
  const [showResponse, setShowResponse] = useState(false);
  const [preview, setPreview] = useState(false);
  const timeout = endpoint.timeout;
  const [running, setRunning] = useState(false),
    [response, setResponse] = useState<HttpResponse | null>(null),
    [error, setError] = useState(""),
    [tab, setTab] = useState<"body" | "headers" | "checks" | "schema" | "example">("body"),
    [checks, setChecks] = useState<ApiCheck[]>([]),
    [validating, setValidating] = useState(false),
    [pretty, setPretty] = useState(true),
    [headerFilter, setHeaderFilter] = useState("");
  const [responseRule, setResponseRule] = useState<ApiEndpoint['responses'][number]>();
  const [pointer, setPointer] = useState<string>();
  const responseOnly = compact && showResponse && !!response;
  const live = useRef(""),
    mounted = useRef(true),
    sent = useRef(""),
    generation = useRef(0);
  const signature = useMemo(() => JSON.stringify({
    endpoint,
    environment,
    baseUrl: project.baseUrl,
    multipart: multipart?.map(row => [row.name, row.kind, row.value, row.file?.type, row.file?.name, row.file?.size, row.file?.lastModified]),
  }), [endpoint, environment, project.baseUrl, multipart]);
  const request = useMemo(() => {
    try {
      return {
        value: buildApiRequest(project, multipart ? { ...endpoint, body: '', bodyKind: 'none' } : endpoint, environment, timeout),
        error: "",
      };
    } catch (error) {
      return { value: null, error: String(error) };
    }
  }, [project, endpoint, environment, timeout, multipart]);
  const configPreview = useMemo(() => {
    if (!preview || !request.value) return '';
    return JSON.stringify(multipart ? {
      ...request.value, body: 'multipart/form-data（边界由主机生成）',
      fields: multipart.map(({ name, kind, file }) => ({ name, kind, file: file?.name, bytes: file?.size })),
    } : request.value, null, 2);
  }, [preview, request, multipart]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current++;
      if (live.current) void cancelHttp(live.current).catch(() => {});
      live.current = "";
    };
  }, []);
  async function check(result: HttpResponse, definition: ApiEndpoint) {
    const serial = ++generation.current;
    const contract = responseContract(definition, result);
    setChecks(contract.checks);
    if (contract.schema !== null) {
      setValidating(true);
      const next = result.binary
        ? {
            name: "JSON Schema",
            state: "skip" as const,
            detail: "二进制正文不进行JSON Schema校验。",
          }
        : await validateResponseSchema(contract.schema, contract.body);
      if (mounted.current && serial === generation.current) {
        setChecks([...contract.checks, next]);
        setValidating(false);
      }
    } else
      setChecks([
        ...contract.checks,
        {
          name: "JSON Schema",
          state: "skip",
          detail: "没有匹配的Schema定义，未进行结构校验。",
        },
      ]);
  }
  async function send() {
    if (live.current || !request.value) return;
    const input = request.value,
      snapshot = structuredClone(endpoint),
      id = newProjectId();
    live.current = id;
    setRunning(true);
    onBusy(true);
    setError("");
    setResponse(null);
    setShowResponse(false);
    setChecks([]);
    setValidating(false);
    generation.current++;
    sent.current = signature;
    try {
      {
        const validation = await validateRequestSchemas(
          project,
          snapshot,
          environment,
          input.body,
        );
        if (live.current !== id) return;
        if (validation.state !== "pass")
          throw new Error(`请求未通过Schema校验：${validation.detail}`);
      }
      if (live.current !== id) return;
      const next = await withMultipart(input, multipart, () => live.current === id);
      if (live.current !== id) return;
      const result = await sendHttp(id, next);
      if (!mounted.current || live.current !== id) return;
      setPointer(undefined);
      setResponseRule(responseDefinition(snapshot, result));
      setResponse(result);
      setShowResponse(true);
      setTab("body");
      onHistory({
        id,
        projectId: project.id,
        endpoint: snapshot,
        environmentId: environment?.id || "",
        status: String(result.status),
        time: new Date().toLocaleTimeString(),
        url: input.url,
      });
      void check(result, snapshot);
    } catch (error) {
      if (mounted.current && live.current === id) {
        setError(String(error));
        onHistory({
          id,
          projectId: project.id,
          endpoint: snapshot,
          environmentId: environment?.id || "",
          status: "失败",
          time: new Date().toLocaleTimeString(),
          url: input.url,
        });
      }
    } finally {
      if (live.current === id) {
        live.current = "";
        if (mounted.current) {
          setRunning(false);
          onBusy(false);
        }
      }
    }
  }
  async function cancel() {
    const id = live.current;
    if (!id) return;
    live.current = "";
    generation.current++;
    setRunning(false);
    onBusy(false);
    setError("请求已取消。");
    await cancelHttp(id).catch(() => {
      if (mounted.current && !live.current && sent.current === signature)
        onNotice("已停止等待，未能确认服务端是否中止。");
    });
  }
  const { json: responseJson, body, headers, pending } = useResponseView(response, pretty, headerFilter, tab === 'body');
  const selection = tab === 'headers' ? '筛选后的响应头' : tab === 'checks' ? '校验结果' :
    tab === 'schema' ? '响应结构' : tab === 'example' ? '响应示例' : '当前正文';
  const fieldLinks = useMemo(() => {
    if (tab !== 'checks' || !response || response.binary) return [];
    const schema = checks.find(row => row.name === 'JSON Schema' && row.state === 'fail');
    if (!schema || !readJsonPreview(response.body)) return [];
    return [...new Set(schema.detail.split('\n').flatMap(line => {
      const token = line.match(/^#?(\/\S*)\s/);
      return token ? [token[1]] : [];
    }))].sort((a,b) => b.split('/').length - a.split('/').length);
  }, [tab,response,checks]);
  function responseText() {
    if (tab === 'schema') return responseRule?.schema ?? '';
    if (tab === 'example') return responseRule?.example ?? '';
    if (tab === 'headers') return headers.map(row => row.join(': ')).join('\n');
    if (tab === 'checks') return checks.map(row =>
      [row.name, row.state === 'pass' ? '通过' : row.state === 'fail' ? '失败' : '未验证', row.detail].join(' · ')
    ).join('\n');
    return body;
  }
  return (
    <div className="api-debug" data-response-only={responseOnly || undefined}>
      <div className="api-request-controls">
      <div className="api-request-bar">
        <span className={`api-method method-${endpoint.method.toLowerCase()}`}>
          {endpoint.method}
        </span>
        <div className="api-resolved">
          <small>{environment?.name || '项目默认'}{request.value && ' · ' + new URL(request.value.url).host}</small>
          <code tabIndex={0}>{request.value?.url || endpoint.path}</code>
        </div>
        <label>
          超时
          <input
            aria-label="API请求超时"
            type="number"
            min={100}
            max={120000}
            value={timeout}
            disabled={running}
            onChange={(event) =>
              changeRequest({ ...endpoint, timeout: Number(event.target.value) })
            }
          />
        </label>
        <small className="http-execution-host">请求发起方 <strong>{remoteAccess() ? location.host : '桌面本机'}</strong></small>
        {(running || canSendHttp()) && <button
          className="run-button"
          disabled={!running && (otherSending || !request.value || !canSendHttp() || (!window.devkitHttp && !remoteAccess()) || !!(multipart && multipartIssue(multipart)))}
          onClick={() => void (running ? cancel() : send())}
        >
          {running ? <Square size={14} /> : <Send size={14} />}{" "}
          {running ? "取消API请求" : "发送API请求"}
        </button>}
      </div>
      {compact && response && <div className="api-actions" role="group" aria-label="请求与响应">
        <button className="secondary-button" aria-pressed={!responseOnly} onClick={()=>setShowResponse(false)}>请求参数</button>
        <button className="secondary-button" aria-pressed={!!responseOnly} onClick={()=>setShowResponse(true)}>响应 · {response.status}</button>
      </div>}
      </div>
      {!canSendHttp() && <p className="preview-note">当前可查看与填写本地请求草稿，未授予从主机发送请求的权限。</p>}
      {request.error && (
        <p className="api-error" role="status">
          {request.error}
        </p>
      )}
      {error && (
        <p className="api-error" role="alert">
          {error}
        </p>
      )}
      <div className="api-conversation">
      <div className="api-debug-compose" hidden={!!responseOnly}>
      <div className="api-debug-scope"><p>本次请求值仅在此页使用。接口定义、示例与共享鉴权保持不变。</p><button type="button" className="text-button" disabled={running || !hasOverrides} onClick={() => { setOverrides({}); setMultipart(null); onNotice('已恢复接口定义中的请求值。', 'success'); }}>恢复定义值</button></div>
      <fieldset className="api-debug-inputs" disabled={running}>
        <section className="api-section">
          <h3>请求参数</h3>
          <ApiParameters
            rows={endpoint.parameters}
            valuesOnly
            onChange={(parameters) => changeRequest({ ...endpoint, parameters })}
          />
        </section>
        <ApiAuthEditor endpoint={endpoint} onChange={changeRequest} />
        <HttpMultipart fields={multipart} change={setMultipart} disabled={running} />
        {multipart ? <p className="preview-note">仍会校验接口参数。正文 Schema 适用于接口定义中的正文格式。</p> : <ApiBodyEditor endpoint={endpoint} onChange={changeRequest} />}
      </fieldset>
      <FloatingDetails className="api-section api-final-request" onToggle={event => setPreview(event.currentTarget.open)}>
        <summary>查看最终请求配置</summary>
        {preview && !request.value && <p className="api-error">{request.error}</p>}
        {preview && request.value && (
          <>
            <div className="api-code-editor">
              <CodeEditor
                label="API最终请求配置"
                value={configPreview}
                language="json"
                readOnly
                wrap
              />
            </div>
            <button
              className="text-button"
              disabled={!!multipart}
              onClick={() => {
                const { timeout: _timeout, ...config } = request.value!;
                onGenerate(JSON.stringify(config, null, 2));
              }}
            >
              生成请求代码
            </button>
            {multipart && <small>当前包含附件，生成代码前请关闭表单上传。</small>}
          </>
        )}
      </FloatingDetails>
      </div>
      {running && (
        <p><span role="status">正在发送请求</span>（<Elapsed />）；取消和超时将终止连接、读取或解压。</p>
      )}
      {!response && !running && (
        <div className="api-response-empty">
          <Send size={23} />
          <h3>响应将在这里展示</h3>
          <p>
            发送后查看正文、响应头及接口契约校验。只有点击发送才访问目标服务。
          </p>
        </div>
      )}
      {response && (
        <section className="api-section api-live-response" hidden={compact && !responseOnly}>
          <div className="api-section-heading">
            <strong
              className={response.status < 400 ? "success-text" : "api-danger"}
            >
              {response.status} {response.statusText}
            </strong>
            <span>
              {response.elapsed} ms · {response.bytes.toLocaleString()} 字节
              {response.status >= 300 && response.status < 400
                ? " · 未跟随重定向"
                : ""}
            </span>
            <small role="status" className="api-validation-state">
              {validating ? '正在校验…' : `校验 ${checks.filter(row => row.state === 'pass').length}/${checks.length}${checks.some(row => row.state === 'fail') ? ' · 有失败项' : ''}`}
            </small>
          </div>
          <div className="api-actions api-reply-actions">
              {tab === "body" && response.body !== body && <button className="text-button" onClick={() => void copyText(response.body).then(() => onNotice("已复制原始正文。", "success"), e => setError(String(e)))}>复制原始正文</button>}
              <button
                className="text-button"
                disabled={tab === 'checks' && validating}
                onClick={() =>
                  void copyText(
                    responseText(),
                  )
                    .then(() => onNotice("已复制响应。", 'success'))
                    .catch((error) => setError(String(error)))
                }
              >
                <Copy size={14} />
                复制{selection}
              </button>
              <button
                className="text-button"
                disabled={tab === 'checks' && validating}
                onClick={() =>
                  void saveText(
                    responseText(),
                    tab === "schema" ? `api-response-${response.status}.schema.json` :
                      tab === "example" ? `api-response-${response.status}-example.txt` :
                      tab === "headers"
                      ? "api-headers.txt"
                      : tab === "checks" ? "api-checks.txt" : response.binary
                        ? "api-response.base64.txt"
                        : "api-response.txt", onNotice,
                  ).catch((error) => setError(String(error)))
                }
              >
                <Download size={14} />
                导出{selection}{tab === 'headers' && ` · ${headers.length}`}
              </button>
          </div>
          {signature !== sent.current && (
            <p className="stale-banner">
              定义或环境已修改，此处仍是上次发送的响应；校验采用发送时的定义。
            </p>
          )}
          <div className="api-tabs" role="tablist" onKeyDown={navigateTabList} aria-label="API响应区域">
            {[
              ["body", "响应正文"],
              ["headers", `响应头 ${response.headers.length}`],
              ...(responseRule?.schema ? [['schema', '结构']] : []),
              ...(responseRule?.example ? [['example', '样例']] : []),
              [
                "checks",
                `校验 ${checks.filter((row) => row.state === "pass").length}/${checks.length}`,
              ],
            ].map(([id, name]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => { setPointer(undefined); setTab(id as typeof tab); }}
              >
                {name}
              </button>
            ))}
          </div>
          {tab === 'schema' && responseRule?.schema && <>
            <h4>{responseRule.status} · 发送时的响应结构</h4>
            <ApiSchemaView value={responseRule.schema} />
          </>}
          {tab === 'example' && responseRule?.example && <>
            <h4>{responseRule.status} · 发送时的响应示例</h4>
            <div className="api-response-code"><CodeEditor label="响应定义示例" value={responseRule.example}
              readOnly wrap language={/json/i.test(responseRule.contentType) ? 'json' : 'text'}/></div>
          </>}
          {tab === "body" && (
            <>
              <div className="api-section-heading">
                {!responseJson && <div className="api-actions">
                  <button
                    className="text-button"
                    aria-pressed={pretty}
                    onClick={() => setPretty(true)}
                  >
                    格式化
                  </button>
                  <button
                    className="text-button"
                    aria-pressed={!pretty}
                    onClick={() => setPretty(false)}
                  >
                    原始正文
                  </button>
                </div>}
                <button
                  className="text-button"
                  disabled={response.binary || !canWriteWorkspace('http')}
                  onClick={() => {
                    try {
                      const data = JSON.parse(response.body),
                        status = String(response.status),
                        current = definition.responses.find(
                          (row) => row.status === status,
                        );
                      const row = {
                        id: current?.id || newProjectId(),
                        status,
                        description:
                          current?.description || response.statusText,
                        contentType:
                          response.headers
                            .find(
                              ([key]) => key.toLowerCase() === "content-type",
                            )?.[1]
                            .split(";")[0] || "application/json",
                        schema:
                          current?.schema ||
                          JSON.stringify(schemaFromExample(data), null, 2),
                        example: response.body,
                      };
                      onChange({
                        ...definition,
                        responses: current
                          ? definition.responses.map((item) =>
                              item.id === current.id ? row : item,
                            )
                          : [...definition.responses, row],
                      });
                      onNotice("已填入响应定义草稿，保存接口后写入文档。", 'success');
                    } catch (error) {
                      setError(`响应不是JSON，无法生成结构：${error}`);
                    }
                  }}
                >
                  采用为响应示例
                </button>
              </div>
              {pending && <p role="status">正在格式化，当前显示原始正文。</p>}
              {response.binary && (
                <p className="api-empty-note">二进制正文以Base64展示。</p>
              )}
              {!response.binary && response.body && !responseJson && response.headers.some(([name, value]) => name.toLowerCase() === 'content-type' && /json/i.test(value)) &&
                    <p className="preview-note">此正文无法生成字段树，已显示文本。</p>}
              {responseJson ? <JsonViewer key={response.body} initialPointer={pointer} externalCopy node={responseJson} text={response.body} formattedText={body} format label="API响应正文" onModeChange={mode => setPretty(mode !== 'raw')} /> :
              <div className="api-response-code">
                <CodeEditor
                  label="API响应正文"
                  value={body}
                  language="json"
                  readOnly
                  wrap
                />
              </div>}
            </>
          )}
          {tab === "headers" && (
            <>
              <TextInput
                aria-label="API筛选响应头"
                placeholder="筛选名称或值"
                value={headerFilter}
                onChange={(event) => setHeaderFilter(event.target.value)}
              />
              <div className="api-table-scroll">
                <table aria-label="API响应头">
                  <tbody>
                    {headers.map(([name, value], index) => (
                      <tr key={index}>
                        <th>{name}</th>
                        <td>
                          <code>{value}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {tab === "checks" && (
            <>
              <p className="api-empty-note">
                验证状态码、Content-Type及JSON
                Schema；缺少规则、超时和无法校验均不会算作通过。
              </p>
              {validating && <p role="status">正在本地校验Schema…</p>}
              <ul className="api-checks">
                {checks.map((row, index) => (
                  <li key={index} data-result={row.state}>
                    {row.state === "pass" ? (
                      <CheckCircle2 size={17} />
                    ) : (
                      <AlertCircle size={17} />
                    )}
                    <div>
                      <strong>
                        {row.name} ·{" "}
                        {row.state === "pass"
                          ? "通过"
                          : row.state === "fail"
                            ? "失败"
                            : "未验证"}
                      </strong>
                      <pre>{row.detail}</pre>
                      {row.name === 'JSON Schema' && fieldLinks.map(path =>
                        <button key={path} className="text-button" onClick={() => {
                          setPointer(path === '/' ? '' : path);
                          setTab('body');
                        }}>定位 {path}</button>)}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
      </div>
    </div>
  );
}
