import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { ReportCard } from './ReportControls';
import ResultPager from '../ResultPager';

// Keep the detail and the page together, including when a re-run reorders rows.
export function useReportIndex<T>(
  items: T[],
  key: (item: T) => string,
  description: (item: T) => ReactNode,
  label: string,
  size = 12,
) {
  const [chosen, choose] = useState<string>();
  const index = Math.max(
    0,
    items.findIndex((item) => key(item) === chosen),
  );
  const current = items[index] as T | undefined;
  const page = Math.floor(index / size),
    pages = Math.ceil(items.length / size),
    start = page * size;
  const visible = items.slice(start, start + size);
  const go = (n: number) => {
    const item = items[n];
    if (item) choose(key(item));
  };
  const pager = pages > 1 && (
    <ResultPager
      page={page}
      pages={pages}
      onPage={(n) => go(n * size)}
      label={label + '分页'}
      jumpLabel={label + '页码'}
    />
  );
  const selected = current ? key(current) : undefined;
  const pane = (filters?: ReactNode) => (
    <ReportCard className="rp-index" title={label} subtitle={items.length + ' 项'}>
      {filters && <div className="rp-index-filters">{filters}</div>}
      {items.length ? (
        <nav aria-label={label}>
          {visible.map((item, i) => (
            <button
              key={key(item)}
              type="button"
              aria-label={label + ' ' + (key(item) || '根节点')}
              aria-current={key(item) === selected}
              onClick={() => go(start + i)}
            >
              <strong>{key(item) || '根节点'}</strong>
              {description(item)}
            </button>
          ))}
        </nav>
      ) : (
        <p>当前条件下没有匹配项。</p>
      )}
      {pager}
    </ReportCard>
  );
  const arrows = items.length > 1 && (
    <div className="rp-line">
      <span className="rp-scope">
        {index + 1} / {items.length}
      </span>
      <button className="icon-button" aria-label={'上一项' + label} disabled={!index} onClick={() => go(index - 1)}>
        <ChevronUp size={16} />
      </button>
      <button
        className="icon-button"
        aria-label={'下一项' + label}
        disabled={index + 1 >= items.length}
        onClick={() => go(index + 1)}
      >
        <ChevronDown size={16} />
      </button>
    </div>
  );
  return { current, pane, arrows, go, selected, page, pages };
}
