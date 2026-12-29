import { useMemo, useRef, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import SegmentedControl from '../SegmentedControl';
import { TextInput } from '../TextControl';
import { EditLink, ExportReport, ReportCard, usePages } from './ReportControls';
import { useReport } from './report-context';
import { cookieChecks, type Verdict, type CookieTarget } from './cookie-checks';
import { utc } from './response-time';
import './response.css';
import './cookies.css';

const labels = {
  origin: '设置来源',
  page: '顶层页面',
  url: '请求地址',
  method: '方法',
  setAt: '设置时间',
  at: '观察时间',
};
type Field = keyof typeof labels;

function Check({ item, jump }: { item: Verdict; jump: (to: CookieTarget, line: number) => void }) {
  const { name, status, domain, path, secure, mode, other, line, reqSite, pageSite, errors, reason, fields } = item;
  const data = [
    ['域名', domain],
    ['Path', path],
    ...(fields.includes('secure') ? [['Secure', secure]] : []),
    [fields.includes('samesite') ? 'SameSite' : 'SameSite（默认）', mode],
    ['请求站点', reqSite],
    ['页面站点', pageSite],
    ['其他条件', other],
  ];
  return (
    <article className="cookie-check">
      <div className="cookie-outcome">
        <strong>{name || '第 ' + line + ' 行'}</strong>
        <span
          className="response-badge"
          data-fresh={status === '发送'}
          data-failed={status === '不发送' || status === '格式错误'}
        >
          {status}
        </span>
        {reason && <span>{reason}</span>}
        {errors.map(({ message, target }) => (
          <button key={message} type="button" className="text-button" onClick={() => jump(target, line)}>
            {message}
            <ArrowUpRight size={13} />
          </button>
        ))}
      </div>
      <details>
        <summary>判定细节 · 第 {line} 行</summary>
        <dl>
          {data
            .filter(([, v]) => v)
            .map(([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
        <button className="text-button" onClick={() => jump('input', line)}>
          定位 Set-Cookie 第 {line} 行
        </button>
      </details>
    </article>
  );
}
export default function CookieReport() {
  const { header, task, editing, ready, option, disabled, report, editSource } = useReport();
  const { options: o, input } = task;
  const refs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({});
  const items = useMemo(() => cookieChecks(report, input, o), [report, input, o]);
  const pages = usePages(items, 20, report, '发送判定');
  const first = items[0];
  const small =
    ready &&
    !editing &&
    items.length === 1 &&
    first.status === '发送' &&
    first.fields.every((x) => x === 'path') &&
    first.path === '/ ✓' &&
    first.reqSite === first.pageSite;
  function field(key: Field) {
    const clock = key === 'at' || key === 'setAt';
    const value = o[key] ?? '';
    return (
      <label className={'cookie-field cookie-' + key}>
        <span>
          {labels[key]}
          {clock ? '（可选）' : ''}
        </span>
        <TextInput
          ref={(node) => {
            refs.current[key] = node;
          }}
          spellCheck={false}
          autoComplete="off"
          readOnly={disabled}
          aria-label={labels[key]}
          value={value}
          placeholder={clock ? (key === 'at' ? '当前时间' : '例如 2026-01-01T00:00Z') : 'https://example.com/'}
          onChange={(e) => option({ [key]: e.target.value })}
        />
        {clock && value.trim() && <small>{utc(Date.parse(value)) || '时间格式无效'}</small>}
      </label>
    );
  }
  function jump(key: CookieTarget, line: number) {
    if (key === 'input') {
      editSource('input', line);
      return;
    }
    const target = refs.current[key];
    target?.focus();
    target?.select();
  }
  const context = (
    <SegmentedControl
      label="请求场景"
      value={o.context}
      options={[
        { value: 'fetch', label: '子资源请求' },
        { value: 'nav', label: '顶层导航' },
      ]}
      disabled={disabled}
      onChange={(context) => o.context !== context && option({ context }, ready)}
    />
  );
  const verdicts = (
    <>
      {!small && <div className="cookie-scenario">
        <strong>{task.inputMeta?.kind === 'sample' && !task.inputMeta.modified ? '示例条件' : '本次条件'} · {o.method} · {o.context === 'nav' ? '顶层导航' : '子资源请求'}</strong>
        {(['origin','page','url','at'] as const).map(key => <button type="button" key={key} className="text-button" onClick={() => jump(key, 1)}>
          {labels[key]}　{key === 'at' ? (o.at || '检查时刻') : o[key] || '未填写'}
        </button>)}
      </div>}
      {pages.visible.map((item) => (
        <Check key={item.line} item={item} jump={jump} />
      ))}
      {!items.length && <p>没有可以判定的 Set-Cookie 行。</p>}
      {pages.pager}
    </>
  );
  function form(editor: ReactNode, actions: ReactNode) {
    return (
      <>
        {small && (
          <div className="rp-line cookie-mini">
            <code>{o.method}</code>
            {context}
            <span>{o.at ? '观察 ' + utc(Date.parse(o.at)) : '按检查时刻判定'}</span>
            {actions}
          </div>
        )}
        <div className="response-pair cookie-forms" hidden={small}>
          <ReportCard title="写入 Cookie">
            <div className="cookie-fields">
              {field('origin')}
              {editor}
              {field('setAt')}
            </div>
          </ReportCard>
          <ReportCard title="发送请求">
            <div className="cookie-fields">
              <div className="rp-line cookie-options">
                {!small && field('method')}
                {!small && context}
              </div>
              {field('page')}
              {field('url')}
              <div className="rp-line cookie-actions">
                {!small && field('at')}
                {!small && actions}
              </div>
            </div>
          </ReportCard>
        </div>
        {task.error && (['origin', 'page', 'url', 'at', 'setAt'] as const).filter(key => task.error.includes(labels[key])).map(key =>
          <button type="button" className="text-button" key={key} onClick={() => jump(key, 1)}>检查{labels[key]}</button>)}
        {small ? (
          <div className="response-pair cookie-short">
            <ReportCard title="写入 Cookie" actions={<EditLink label="编辑条件" />}>
              <div className="cookie-mini-input">
                <code>{o.origin}</code>
                <code>{task.input}</code>
              </div>
              {o.setAt && <footer>写入时间 {utc(Date.parse(o.setAt))}</footer>}
            </ReportCard>
            <ReportCard className="rp-output" title="发送判定" actions={<ExportReport />}>
              <div className="cookie-mini-input">
                <code>
                  {o.method} {o.url}
                </code>
                <span>顶层页面 {o.page}</span>
              </div>
              {verdicts}
            </ReportCard>
          </div>
        ) : (
          ready && (
            <ReportCard
              className="rp-output cookie-decisions"
              title="发送判定"
              subtitle={items.length > 1 ? items.length + ' 条' : undefined}
              actions={<ExportReport />}
            >
              {verdicts}
            </ReportCard>
          )
        )}
      </>
    );
  }
  return header(undefined, form);
}
