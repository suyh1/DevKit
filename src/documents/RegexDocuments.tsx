import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Copy, FolderPlus } from 'lucide-react';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import DocumentCode from './DocumentCode';
import RegexCases, { useRegexCases } from '../analysis/Cases';
import SegmentedControl from '../SegmentedControl';
import { TextInput } from '../TextControl';
import { ReportCard } from '../analysis/ReportControls';
import ResultPager from '../ResultPager';
import { sourceHits, type MatchData, type SourceHit } from './regex-source';
import { editorPositions } from '../editor-positions';
import './regex.css';

function Pattern() {
  const {
    task: { options },
    option,
    busy,
  } = useDocuments();
  return (
    <>
      <SegmentedControl
        label="处理方式"
        className="field-mode"
        disabled={busy}
        value={options.mode}
        options={[
          { value: 'match', label: '匹配' },
          { value: 'replace', label: '替换' },
        ]}
        onChange={(mode) => option({ mode })}
      />
      <div className="rx-pattern">
        <label className="field-pattern">
          表达式
          <TextInput
            autoComplete="off"
            aria-label="表达式"
            spellCheck={false}
            value={options.pattern ?? ''}
            placeholder="输入 JavaScript 正则"
            disabled={busy}
            onChange={(e) => option({ pattern: e.target.value })}
          />
        </label>
        <label className="field-flags">
          标志
          <TextInput
            autoComplete="off"
            aria-label="标志"
            spellCheck={false}
            value={options.flags ?? ''}
            placeholder="gim"
            disabled={busy}
            onChange={(e) => option({ flags: e.target.value })}
          />
        </label>
      </div>
      {options.mode === 'replace' && (
        <label className="rp-line field-replacement">
          替换模板
          <TextInput
            aria-label="替换模板"
            disabled={busy}
            value={options.replacement ?? ''}
            placeholder="留空删除命中"
            onChange={(e) => option({ replacement: e.target.value })}
          />
        </label>
      )}
    </>
  );
}

function Groups({ row }: { row: SourceHit }) {
  if (!row.groups.length) return null;
  return (
    <details className="rx-captures">
      <summary>捕获组 · {row.groups.length}</summary>
      <dl>
        {[...row.groups.map((text, i) => ['$' + (i + 1), text]), ...Object.entries(row.namedGroups ?? {})].map(
          ([name, text]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                <code>{text ?? '未参与匹配'}</code>
              </dd>
            </div>
          ),
        )}
      </dl>
    </details>
  );
}
const pageSize = 50;
export default function RegexDocuments() {
  const { task, ready, copy, maximized } = useDocuments();
  const { input, output, options, matchCount, details } = task;
  const replace = options.mode === 'replace';
  const tests = useRegexCases();
  const [selected, point] = useState(0);
  const [raw, showRaw] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const data = useMemo<MatchData | undefined>(
    () => (ready && !replace ? JSON.parse(output) : undefined),
    [ready, replace, output],
  );
  const hits = useMemo(() => (data ? sourceHits(input, data.matches) : []), [input, data]);
  const small = hits.length <= 2;
  const page = Math.floor(selected / pageSize);
  const current = hits[selected];
  const visible = hits.slice(page * pageSize, (page + 1) * pageSize);
  const marks = useMemo(() => {
    if (ready && replace && details?.replacements) {
      const index = editorPositions(input);
      return details.replacements.map((r) => {
        const from = index.doc(r.from),
          to = index.doc(r.to);
        return { from, to, empty: from === to };
      });
    }
    return hits.map((h, i) => ({ from: h.from, to: h.to, empty: h.empty, active: i === selected }));
  }, [hits, selected, details, replace, input, ready]);
  useEffect(() => {
    point(0);
    showRaw(false);
  }, [ready, output]);
  function select(index: number, reveal = true) {
    if (!hits.length) return;
    point((index + hits.length) % hits.length);
    if (!reveal) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const root = box.current;
        const list = root?.querySelector<HTMLElement>('.rx-rows');
        const row = list?.querySelector<HTMLElement>('[data-current]');
        if (list && row) {
          const y = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
          if (y < 0 || y + row.offsetHeight > list.clientHeight) list.scrollTop += y - list.clientHeight / 2;
        }
        root
          ?.querySelector<HTMLElement>('.cm-source-hit.is-current')
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }),
    );
  }
  function actions(row: SourceHit) {
    return (
      <div className="rp-line rx-actions">
        <button
          type="button"
          className="text-button"
          aria-label={'复制匹配 ' + row.number}
          title="复制匹配"
          onClick={() => {
            point(row.number - 1);
            void copy(row.match);
          }}
        >
          <Copy size={14} />
          {small && '复制匹配'}
        </button>
        <button
          type="button"
          className="text-button"
          aria-label={'加入回归样例 ' + row.number}
          title={tests.cases.length >= 30 ? '已达到 30 条上限' : '加入回归样例'}
          disabled={tests.cases.length >= 30}
          onClick={() => {
            point(row.number - 1);
            tests.add({ input: row.match, expected: row.match });
          }}
        >
          <FolderPlus size={14} />
          {small && '加入回归样例'}
        </button>
      </div>
    );
  }
  function value(row: SourceHit) {
    return (
      <button
        type="button"
        aria-label={'定位匹配 ' + row.number}
        aria-pressed={selected === row.number - 1}
        className="text-button rx-value"
        onClick={() => select(row.number - 1)}
      >
        <code>{row.match || '∅ 空匹配'}</code>
      </button>
    );
  }
  const nav = (
    <div className="rp-line rx-navigation">
      <span aria-live="polite">
        {hits.length ? selected + 1 : 0} / {hits.length}
        {data?.limitReached ? ' · 已达上限' : ''}
      </span>
      <button
        type="button"
        className="secondary-button"
        disabled={hits.length <= 1}
        onClick={() => select(selected - 1)}
      >
        <ArrowLeft size={14} />
        上一个
      </button>
      <button
        type="button"
        className="secondary-button"
        disabled={hits.length <= 1}
        onClick={() => select(selected + 1)}
      >
        下一个
        <ArrowRight size={14} />
      </button>
      <button
        className="text-button rp-end"
        disabled={!hits.length}
        onClick={() => void copy(hits.map((h) => h.match).join('\n'))}
      >
        <Copy size={14} />
        {data?.limitReached ? '复制已列出 ' + hits.length.toLocaleString('zh-CN') + ' 项' : '提取全部匹配'}
      </button>
    </div>
  );
  const paired = ready && (replace || raw || !small);
  return (
    <DocumentFrame
      inputLabel="测试文本"
      outputLabel={replace ? '替换全文' : '匹配结果'}
      settings={<Pattern />}
      commands={
        <>
          <button type="button" className="text-button" onClick={tests.show}>
            正则回归样例
          </button>
          <button type="button" className="text-button" disabled={!tests.cases.length} onClick={tests.run}>
            运行回归
          </button>
          {data && (
            <button type="button" className="text-button" onClick={() => showRaw(!raw)}>
              {raw ? '返回命中' : '查看 JSON'}
            </button>
          )}
        </>
      }
      help={
        <p>
          输入 JavaScript 表达式，标志单独填写。偏移从 0 开始，以 UTF-16 码元计。替换模板支持
          $1、$&lt;名称&gt;、$&amp; 和 $$。最多列出 1,000 次命中。
        </p>
      }
    >
      <div
        className="rx-grid"
        ref={box}
        data-pair={(paired && !maximized) || undefined}
        onKeyDown={(e) => {
          if (data && !raw && e.altKey && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault();
            select(selected + (e.key === 'ArrowDown' ? 1 : -1));
          }
        }}
      >
        <DocumentCode
          side="input"
          title="测试文本"
          language="text"
          marks={marks}
          preserveLineEndings
          onCursor={(from) => {
            const i = hits.findIndex((h) => h.from === from || (h.from < from && from < h.to));
            if (i >= 0) select(i, false);
          }}
          footer={
            <span>
              {input ? input.split(/\r\n?|\n/).length : 0} 行 · {input.length} 码元
              {data ? ' · ' + hits.length + ' 个匹配' : ''}
            </span>
          }
        />
        {ready && (replace || raw) && (
          <DocumentCode
            side="output"
            title={replace ? '替换全文' : '匹配结果 JSON'}
            language={replace ? 'text' : 'json'}
            subtitle={
              replace ? (
                <span>
                  {matchCount} 个匹配{(matchCount ?? 0) > 1000 ? ' · 标记前 1000 处' : ''}
                </span>
              ) : undefined
            }
          />
        )}
        {!maximized && data && !raw && (
          <section className="output-card rx-output" tabIndex={-1} aria-label="匹配与捕获组">
            {!hits.length ? (
              <ReportCard title="未找到匹配">
                <p>请核对表达式、标志与测试文本。</p>
              </ReportCard>
            ) : small ? (
              <>
                <div className="rx-cards">
                  {hits.map((row) => (
                    <ReportCard
                      key={row.number}
                      title={'匹配 ' + row.number}
                      subtitle={'偏移 ' + row.index}
                      className={row === current ? 'rx-picked' : ''}
                      footer={actions(row)}
                    >
                      {value(row)}
                      <p>
                        第 {row.line} 行 · {row.match.length} 个码元
                      </p>
                      <Groups row={row} />
                    </ReportCard>
                  ))}
                </div>
                {nav}
              </>
            ) : (
              <ReportCard
                title="匹配列表"
                subtitle={current && '当前偏移 ' + current.index}
                actions={
                  <ResultPager
                    pages={Math.ceil(hits.length / pageSize)}
                    page={page}
                    onPage={(next) => select(next * pageSize)}
                    jumpLabel="命中页"
                  />
                }
                footer={nav}
              >
                <div className="rx-rows">
                  <div className="rx-row rx-heading">
                    <span>原始行</span>
                    <span>匹配值</span>
                    <span>码元</span>
                    <span>操作</span>
                  </div>
                  {visible.map((row) => (
                    <div
                      className="rx-row"
                      key={row.number}
                      data-current={selected === row.number - 1 || undefined}
                    >
                      <span>{row.line}</span>
                      <div>
                        {value(row)}
                        <Groups row={row} />
                      </div>
                      <span>{row.match.length}</span>
                      {actions(row)}
                    </div>
                  ))}
                </div>
              </ReportCard>
            )}
          </section>
        )}
      </div>
      <RegexCases options={options} model={tests} />
    </DocumentFrame>
  );
}
