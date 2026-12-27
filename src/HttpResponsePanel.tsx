import { useMemo, useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { MotionButton, MotionGroup } from './Motion';
import { TextInput } from './TextControl';
import { JsonViewer } from './JsonViewer';
import CodeEditor from './CodeEditor';
import { useResponseView } from './useResponseView';
import { copyText } from './motion-primitives';
import { modShortcut } from './platform-keys';
import { saveText } from './files';
import type { HttpResponse } from './http-model';
import type { Notify } from './ToastStack';

export default function HttpResponsePanel({ response, running, stale, cancelled, onNotice, onError }: {
  response: HttpResponse | null;
  running: boolean;
  stale: boolean;
  cancelled: boolean;
  onNotice: Notify;
  onError: (message: string) => void;
}) {
  const [tab, setTab] = useState<'body' | 'headers' | 'checks'>('body');
  const [pretty, setPretty] = useState(true);
  const [filter, setFilter] = useState('');
  const { json, body, headers, pending } = useResponseView(response, pretty, filter, tab !== 'headers');
  const headerText = useMemo(() => headers.map(row => row.join(': ')).join('\n'), [headers]);
  const current = tab === 'headers' ? headerText : body;
  const type = response?.headers.find(([key]) => key.toLowerCase() === 'content-type')?.[1];
  const advertisesJson = !!type && /json/i.test(type);
  const binary = !!response?.binary;
  const copy = (text: string) => void copyText(text)
    .then(() => onNotice('响应已复制。', 'success'), error => onError(String(error)));
  const filename = tab === 'headers' ? 'http-response-headers.txt' : binary ? 'http-response.base64.txt' : 'http-response.txt';

  return <section className="http-response" aria-label="响应" tabIndex={-1}>
    <header className="http-response-summary" aria-live="polite">
      <h2>响应</h2>
      {response && <>
        <strong className={response.status >= 400 ? 'pc-invalid' : 'success-text'}>
          {response.status} {response.statusText}
        </strong>
        {response.status >= 300 && response.status < 400 && <small>未跟随重定向</small>}
        {stale && <small className="stale-banner" role="status">请求已修改 · 上次响应</small>}
        <span>{response.elapsed} ms　·　{response.bytes.toLocaleString()} 字节</span>
      </>}
    </header>
    {!response ? <p role="status" className={'preview-note' + (cancelled ? ' http-cancelled' : '')}>
      {running ? '正在等待响应…' : cancelled ? '请求已取消。' : '发送请求后查看正文、响应头和校验结果。'}
    </p> : <>
      <div className="http-response-switch">
        <MotionGroup className="http-response-tabs">
          <button className="text-button" aria-pressed={tab === 'body'} onClick={() => setTab('body')}>正文</button>
          <button className="text-button" aria-pressed={tab === 'headers'} onClick={() => setTab('headers')}>响应头</button>
          <button className="text-button" aria-pressed={tab === 'checks'} onClick={() => setTab('checks')}>校验</button>
        </MotionGroup>
        {tab === 'headers' && <TextInput aria-label="筛选响应头" placeholder="筛选响应头…" value={filter}
          onChange={event => setFilter(event.target.value)} />}
        {tab === 'body' && !json && !binary && <div className="http-response-controls">
          <button className="text-button" aria-pressed={pretty} onClick={() => setPretty(true)}>格式化</button>
          <button className="text-button" aria-pressed={!pretty} onClick={() => setPretty(false)}>原始正文</button>
        </div>}
      </div>
      {tab === 'body' && pending && <p role="status">正在格式化，当前显示原始正文。</p>}
      {tab === 'body' && binary && <p className="preview-note">二进制或无法解码的正文以 Base64 展示。</p>}
      {tab === 'body' && advertisesJson && !binary && response.body && !json &&
        <p className="preview-note">此正文无法生成字段树，已显示文本。</p>}
      <div className="http-response-content">
        <div hidden={tab !== 'headers'} className="http-headers-table">
          <table aria-label="HTTP 响应头">
            <tbody>{headers.map(([key, value], index) => <tr key={index}><td>{key}</td><td>{value}</td></tr>)}</tbody>
          </table>
          {!headers.length && <p className="preview-note">没有匹配的响应头。</p>}
        </div>
        {tab === 'checks' && <dl className="http-response-checks">
          <dt>HTTP 状态</dt>
          <dd>{response.status} · {response.status >= 400 ? '请求返回错误' : response.status >= 300 ? '重定向或缓存响应' : '请求成功'}</dd>
          <dt>Content-Type</dt><dd>{type || '未返回此响应头'}</dd>
          <dt>正文</dt><dd>{!response.body ? '无正文' : binary ? '二进制或无法解码，跳过文本检查' :
            pending ? '正在检查正文…' : json ? '可解析为 JSON 字段树' :
            advertisesJson ? '无法构建字段树，请检查原始正文和数据大小' : '文本响应'}</dd>
          <dt>传输大小</dt><dd>{response.transferredBytes.toLocaleString()} 字节</dd>
        </dl>}
        {tab === 'body' && (!body ? <p className="preview-note">此响应没有正文。</p> : json ?
          <JsonViewer node={json} text={response.body} formattedText={body} initialView={pretty ? 'format' : 'raw'}
            format externalCopy label="HTTP 响应正文" onModeChange={mode => setPretty(mode !== 'raw')} /> :
          <div className="http-response-editor">
            <CodeEditor label="HTTP 响应正文" value={body} language={advertisesJson && !binary ? 'json' : 'text'} readOnly wrap />
          </div>)}
      </div>
      {tab !== 'checks' && <footer className="http-response-footer">
        <small>{tab === 'headers' ? `匹配 ${headers.length} / ${response.headers.length} 项${filter ? ' · ' + filter : ''}` :
          `上次响应 · ${binary ? 'Base64 文本' : json ? 'JSON' : '文本'}`}</small>
        {tab === 'body' && body !== response.body && <button className="text-button" onClick={() => copy(response.body)}>
          复制原始正文
        </button>}
        <button className="text-button" disabled={!current} title={filename} onClick={() =>
          void saveText(current, filename, onNotice).catch(error => onError(String(error)))}>
          <Download size={14}/>{tab === 'headers' ? `另存响应头 · ${headers.length}` : binary ? '另存 Base64' : '另存正文'}
        </button>
        <MotionButton variant="copy" className="text-button" disabled={!current}
          title={tab === 'body' ? modShortcut('F') + ' 搜索正文' : undefined} onClick={() => copy(current)}>
          <Copy size={14}/>复制{tab === 'body' ? '正文' : '筛选后的响应头'}
        </MotionButton>
      </footer>}
    </>}
  </section>;
}
