import { useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { TextInput } from '../TextControl';
import SegmentedControl from '../SegmentedControl';
import { ReportCard } from '../analysis/ReportControls';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import {
  statusEntries,
  explanation,
  families,
  familyOf,
  exampleResponse,
  common,
  relatedCodes,
  type StatusEntry,
} from '../status-reference';
import './status-documents.css';

const groups = families.map((name, index) => ({
  value: index ? index + 'xx' : '',
  label: index ? index + 'xx' : '全部',
  content: <span title={name}>{index ? index + 'xx' : '全部'}</span>,
}));
const familiesTitle = (code: number) => familyOf(code) + 'xx · ' + families[familyOf(code)];
export default function StatusDocuments() {
  const { task, edit, onEdit, onRun, busy, copy, ready, width } = useDocuments();
  const input = useRef<HTMLInputElement>(null);
  const [list, remember] = useState<{ query: string; rows: StatusEntry[] }>();
  const [active, setActive] = useState<number>();
  const query = task.input.trim().toLowerCase();
  const matches: StatusEntry[] = ready ? JSON.parse(task.output) : [];
  const selection =
    active === undefined
      ? undefined
      : (matches.find((e) => e.code === active) ??
        (query === String(active) && !task.error ? list?.rows.find((e) => e.code === active) : undefined));
  const browsing = selection && list && list.rows.some((i) => i.code === selection.code) ? list : undefined;
  const rows = browsing?.rows ?? matches;
  const single = rows.length === 1;
  const item = selection ?? matches.find((e) => e.code === 404) ?? matches[0];
  const category = browsing?.query ?? query;
  const family = /^[1-5]xx$/.test(category) ? category : single && item ? familyOf(item.code) + 'xx' : '';
  function search(text: string) {
    remember(undefined);
    setActive(undefined);
    if (task.input === text) onRun();
    else edit({ input: text }, true);
  }
  function choose(code: number) {
    const retain = rows.length > 1 && rows.some((r) => r.code === code);
    remember(retain ? { rows, query: category } : undefined);
    setActive(code);
    if (task.input !== String(code)) edit({ input: String(code) }, true);
    else if (!ready) onRun();
  }
  const quick = (
    <div className="status-quick" role="group" aria-label="常用状态码">
      {common.map((code) => (
        <button
          type="button"
          key={code}
          className="text-button"
          title={statusEntries.find((e) => e.code === code)?.description}
          aria-pressed={code === item?.code}
          disabled={busy}
          onClick={() => choose(code)}
        >
          {code}
        </button>
      ))}
    </div>
  );
  const filter = (
    <div className="status-search input-card">
      <Search size={16} aria-hidden />
      <TextInput
        ref={input}
        aria-label="状态码或关键词"
        value={task.input}
        readOnly={busy}
        autoComplete="off"
        spellCheck={false}
        placeholder="404、timeout 或中文关键词"
        onChange={(e) => {
          setActive(undefined);
          remember(undefined);
          onEdit({ input: e.target.value });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            search(task.input);
          }
        }}
      />
      {!!task.input && (
        <button
          type="button"
          className="icon-button"
          aria-label="清除搜索"
          onClick={() => {
            remember(undefined);
            setActive(undefined);
            onEdit({ input: '' });
            input.current?.focus();
          }}
        >
          <X size={14} />
        </button>
      )}
      <kbd>Enter</kbd>
    </div>
  );
  const multi = rows.length > 1;
  const side = multi && width >= 1240;
  const narrow = width < 880;
  const response = item && exampleResponse(item);
  const related = item && relatedCodes(item.code);
  const summary = item && (
    <ReportCard
      className="status-description"
      title={familiesTitle(item.code)}
      actions={
        <button className="text-button" onClick={() => copy(explanation(item))}>
          复制说明
        </button>
      }
    >
      <div className="status-meaning" aria-live="polite">
        <div>
          <strong>{item.code}</strong> <b>{item.name}</b>
        </div>
        <p>{item.description}</p>
        <span>{explanation(item).split('\n')[2]}</span>
      </div>
    </ReportCard>
  );
  const sample = item && (
    <ReportCard
      className="status-example"
      title="响应示例"
      actions={
        <button className="text-button" onClick={() => copy(response)}>
          复制示例
        </button>
      }
    >
      <pre>{response}</pre>
    </ReportCard>
  );
  const detail = item && (
    <section className="output-card status-detail" aria-label="状态说明与响应示例" tabIndex={-1}>
      {summary}
      {sample}
      <ReportCard title="相关状态" className="status-related">
        <div className="rp-line">
          {related.map((r) => (
            <button type="button" key={r.code} disabled={busy} className="text-button" onClick={() => choose(r.code)}>
              {r.code} {r.description}
            </button>
          ))}
        </div>
      </ReportCard>
    </section>
  );
  return (
    <DocumentFrame
      inputLabel="搜索状态码"
      outputLabel="查看结果"
      accept=".txt"
      hidePrevious
      settings={
        <>
          {filter}
          <SegmentedControl label="状态码类别" value={family} options={groups} disabled={busy} onChange={search} />
        </>
      }
      onShow={(side) => {
        if (side !== 'input') return false;
        input.current?.focus();
        return true;
      }}
    >
      {!side && quick}
      {multi && (
        <div className="status-catalog" data-side={side} data-narrow={narrow}>
          {side && (
            <ReportCard title="常用状态码" className="status-side">
              {quick}
            </ReportCard>
          )}
          <ReportCard
            title={family ? families[Number(family[0])] : '查询结果'}
            subtitle={rows.length + ' 项'}
            actions={
              browsing && (
                <button className="text-button" disabled={busy} onClick={() => search(browsing.query)}>
                  返回{browsing.query || '全部'}
                </button>
              )
            }
            className="status-list"
          >
            {rows.map((row) => (
              <button
                key={row.code}
                type="button"
                className="status-row"
                disabled={busy}
                aria-pressed={row.code === item.code}
                onClick={() => choose(row.code)}
              >
                <strong>{row.code}</strong>
                <span>{row.name}</span>
                <span>{row.description}</span>
              </button>
            ))}
          </ReportCard>
          {detail}
        </div>
      )}
      {single && (
        <section className="output-card status-detail is-exact" aria-label="状态说明与响应示例" tabIndex={-1}>
          {summary}
          {sample}
        </section>
      )}
      {!rows.length && !task.error && (
        <div className="status-library">
          {groups.slice(1).map(({ value }, index) => (
            <ReportCard key={value} title={value + ' · ' + families[index + 1]}>
              <div className="rp-line">
                {statusEntries
                  .filter((row) => familyOf(row.code) === index + 1)
                  .map((row) => (
                    <button
                      key={row.code}
                      className="text-button"
                      disabled={busy}
                      onClick={() => choose(row.code)}
                      title={row.name}
                    >
                      {row.code} {row.description}
                    </button>
                  ))}
              </div>
            </ReportCard>
          ))}
        </div>
      )}
    </DocumentFrame>
  );
}
