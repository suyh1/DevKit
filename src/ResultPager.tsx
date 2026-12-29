import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function ResultPager({ page, pages, onPage, jumpLabel, label = '结果分页' }: {
  label?: string;
  jumpLabel?: string;
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <nav className="analysis-pagination" aria-label={label}>
      <button type="button" className="icon-button" aria-label="上一页" disabled={page === 0} onClick={() => onPage(page - 1)}>
        <ChevronLeft size={16} />
      </button>
      {jumpLabel && pages > 200 ? <input key={page} type="text" inputMode="numeric" size={String(pages).length + 1}
        aria-label={jumpLabel} defaultValue={page + 1} title="输入页码后按回车跳转"
        onFocus={event => event.currentTarget.select()}
        onBlur={event => { event.currentTarget.value = String(page + 1); }}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.currentTarget.blur(); return; }
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          const target = Number(event.currentTarget.value);
          if (Number.isInteger(target) && target >= 1 && target <= pages) onPage(target - 1);
          else event.currentTarget.select();
        }} /> : jumpLabel && <select aria-label={jumpLabel} value={page} onChange={event => onPage(Number(event.target.value))}>
        {Array.from({ length: pages }, (_, index) => <option key={index} value={index}>第 {index + 1} 页</option>)}
      </select>}
      <span aria-live="polite">{page + 1} / {pages}</span>
      <button type="button" className="icon-button" aria-label="下一页" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>
        <ChevronRight size={16} />
      </button>
    </nav>
  );
}
