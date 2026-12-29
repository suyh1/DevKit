import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditLink, ExportReport, ImportLink, ReportCard } from './ReportControls';
import { useReport } from './report-context';
import { useReportIndex } from './ReportIndex';
import { reportTable } from './report-model';
import {
  applyTranslation,
  correctedParameter,
  englishSuggestion,
  localeName,
  parameterPattern,
  resourceRoot,
  resourceSpan,
} from './locale-edit';
import SourceLines from './SourceLines';

function message(value: string) {
  return value.startsWith('"') ? (JSON.parse(value) as string) : value;
}

function Message({ text }: { text: string }) {
  return (
    <span className="rp-icu">
      {text.split(parameterPattern).map((s, i) => (i % 2 ? <mark key={i}>{s}</mark> : s))}
    </span>
  );
}

function category(issue: string) {
  if (issue.startsWith('ICU 参数')) return '参数';
  if (issue.startsWith('ICU 语法')) return '语法';
  return issue.replace(/键$/, '');
}

function resource(raw: string, path: string) {
  try {
    return resourceSpan(resourceRoot(raw), path);
  } catch {
    return undefined;
  }
}

type Draft = { text?: string; start?: number; end?: number };
type DraftSet = { source: string; target: string; entries: Map<string, Draft> };

export default function LocaleReport() {
  const { task, report, ready, option, header, disabled } = useReport();
  const { input, options } = task;
  const target = options.target || '';
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<{ key: string; target: string }>();
  const [sets, setSets] = useState<DraftSet[]>([]);
  const search = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const sourceLanguage = useMemo(() => localeName(task.fileName, input), [task.fileName, input]);
  const targetLanguage = useMemo(() => localeName(options.targetFileName, target), [options.targetFileName, target]);
  const sourceTitle = '基准' + (sourceLanguage ? ' · ' + sourceLanguage : '');
  const targetTitle = '译文' + (targetLanguage ? ' · ' + targetLanguage : '');
  const rows = useMemo(
    () =>
      reportTable(report).rows.filter(
        ([key, issue, left, right]) =>
          key || !((issue === '缺失键' && left === '{}') || (issue === '多余键' && right === '{}')),
      ),
    [report],
  );
  const categories = [...new Set(rows.map((row) => category(row[1])))];
  const type = filter;
  const multiple = rows.length > 1 || !!filter || !!query;
  const results = multiple
    ? rows.filter(
        ([key, issue]) => (!type || category(issue) === type) && key.toLowerCase().includes(query.trim().toLowerCase()),
      )
    : rows;
  const { current, pane, arrows, go } = useReportIndex(
    results,
    (row) => row[0],
    (row) => (
      <span>
        {category(row[1])}
        <small>{row[1].split('：')[0]}</small>
      </span>
    ),
    '差异键',
  );
  const [path = '', issue = '', left = '', right = ''] = current ?? [];
  const entries = sets.find((s) => s.source === input && s.target === target)?.entries;
  const active = entries?.get(path);
  const draft = active?.text ?? message(right);
  const changed = draft !== message(right);
  const original = message(left);
  const suggestion =
    (!right && (!targetLanguage || targetLanguage.includes('英语')) && englishSuggestion(original)) || '';
  const fix = category(issue) === '参数' && correctedParameter(original, draft);
  const sourceNode = useMemo(() => resource(input, path), [input, path]);
  const targetNode = useMemo(() => resource(target, path), [target, path]);
  const inputLine = sourceNode ? input.slice(0, sourceNode.start).split('\n').length : undefined;
  const targetLine = targetNode ? target.slice(0, targetNode.start).split('\n').length : undefined;
  const single = rows.length === 1 && !multiple;
  function remember(patch: Draft, next = target, remove = false) {
    setSets((old) => {
      const selected = old.find((s) => s.source === input && s.target === target);
      const map = new Map(selected?.entries);
      if (remove) map.delete(path);
      else map.set(path, { ...map.get(path), ...patch });
      return [{ source: input, target: next, entries: map }, ...old.filter((s) => s !== selected)].slice(0, 2);
    });
  }
  function update(value: string) {
    setError('');
    setSaved(undefined);
    remember({ text: value });
  }
  function save(value: string) {
    try {
      const next = applyTranslation(target, path, value);
      if (next.length > 2_000_000) throw Error('保存后超过 2,000,000 字符，请缩小译文后重试。');
      remember({}, next, true);
      option({ target: next }, true);
      setError('');
      setSaved({ key: path || '根节点', target: next });
      // Advance by key, even when removing the current row changes the page.
      const index = results.findIndex(row => row[0] === path);
      if (index >= 0 && results.length > 1) go((index + 1) % results.length);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useLayoutEffect(() => {
    setError('');
    if (text.current && active?.start !== undefined)
      text.current.setSelectionRange(active.start, active.end ?? active.start);
  }, [path, target, ready]);
  const files = (
    <div className="rp-pair rp-locales">
      <ReportCard
        title={sourceTitle}
        actions={
          <>
            <EditLink label="定位基准" line={inputLine} />
            <ImportLink side="input" label="导入基准" />
          </>
        }
      >
        <SourceLines value={input} label="基准语言原文" marked={sourceNode} />
      </ReportCard>
      <ReportCard
        title={targetTitle}
        actions={
          <>
            <EditLink label="定位译文" line={targetLine} side="target" />
            <ImportLink side="target" label="导入译文" />
          </>
        }
      >
        <SourceLines value={target} label="译文原文" marked={targetNode} />
      </ReportCard>
    </div>
  );
  return (
    <>
      {header(
        <>
          <ImportLink side="input" label="导入基准资源" />
          {multiple && (
            <label>
              问题类型
              <select aria-label="问题类型" value={type} onChange={(e) => setFilter(e.target.value)}>
                <option value="">全部差异 {rows.length}</option>
                {filter && !categories.includes(filter) && <option value={filter}>{filter} 0</option>}
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c} {rows.filter((row) => category(row[1]) === c).length}
                  </option>
                ))}
              </select>
            </label>
          )}
          {ready && <ExportReport />}
        </>,
      )}
      {ready && saved?.target === target && (
        <div className="rp-scope" role="status">
          已更新当前任务的译文 · {saved.key}，原始文件保持不变。
          {!!rows.length && !results.length && <>当前筛选已处理完。
            <button type="button" className="text-button" onClick={() => { setFilter(''); setQuery(''); }}>
              查看其余 {rows.length} 项
            </button>
          </>}
        </div>
      )}
      {ready && !rows.length && (
        <ReportCard className="rp-output" title="两份资源一致" actions={<EditLink side="target" label="查看译文" />}>
          <p>键路径、值类型和 ICU 参数均匹配。</p>
        </ReportCard>
      )}
      {ready && single && files}
      {ready && !!rows.length && (
        <div className="rp-translation" data-many={multiple}>
          {multiple &&
            pane(
              rows.length > 8 || query || !current ? (
                <>
                  <input
                    ref={search}
                    aria-label="筛选键路径"
                    type="search"
                    placeholder="筛选键路径"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {!current && (
                    <button
                      className="text-button rp-output"
                      type="button"
                      onClick={() => {
                        setFilter('');
                        setQuery('');
                        search.current?.focus();
                      }}
                    >
                      清除筛选
                    </button>
                  )}
                </>
              ) : null,
            )}
          {current && (
            <ReportCard
              className="rp-output rp-message"
              title={<code>{path || '根节点'}</code>}
              subtitle={category(issue)}
              actions={arrows}
            >
              <div className="rp-message-body">
                <div className="rp-line">
                  <strong>{sourceTitle}</strong>
                  <EditLink line={inputLine} label="查看基准" />
                </div>
                {left ? <Message text={original} /> : <span className="rp-scope">基准资源中没有这个键。</span>}
                <div className="rp-line">
                  <strong>{targetTitle}</strong>
                  <EditLink side="target" line={targetLine} label="查看译文" />
                </div>
                {left.startsWith('"') ? (
                  <>
                    <textarea
                      key={path}
                      disabled={disabled}
                      ref={text}
                      rows={Math.min(8, Math.max(2, draft.split('\n').length))}
                      aria-label="编辑当前译文"
                      placeholder="输入译文，保留基准中的占位参数"
                      value={draft}
                      onChange={(e) => update(e.target.value)}
                      onBlur={(e) => remember({ start: e.target.selectionStart, end: e.target.selectionEnd })}
                    />
                    {draft.includes('{') && <Message text={draft} />}
                  </>
                ) : (
                  <code>{right || '暂无译文'}</code>
                )}
                <div className="rp-callout rp-line">
                  <span>{issue}</span>
                  {fix && (
                    <button className="text-button rp-end" onClick={() => update(fix)}>
                      替换参数
                    </button>
                  )}
                </div>
                {suggestion && !changed && (
                  <div className="rp-line">
                    <span>建议英文译文</span>
                    <Message text={suggestion} />
                    <button className="secondary-button" onClick={() => save(suggestion)}>
                      采用译文
                    </button>
                  </div>
                )}
                {error && (
                  <p role="alert" className="rp-warn">
                    {error}
                  </p>
                )}
                {left.startsWith('"') && (
                  <div className="rp-line">
                    <span className="rp-scope">{changed ? '尚未保存 · ' : ''}仅更新当前任务</span>
                    <button
                      className="primary-button rp-end"
                      disabled={disabled || (!changed && !!right)}
                      onClick={() => save(draft)}
                    >
                      保存译文
                    </button>
                  </div>
                )}
              </div>
            </ReportCard>
          )}
        </div>
      )}
      {ready && multiple && (
        <details className="rp-inline">
          <summary>
            对照原文 · {sourceTitle} / {targetTitle}
          </summary>
          {files}
        </details>
      )}
    </>
  );
}
