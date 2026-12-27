import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, FilePlus, Search } from 'lucide-react';
import { useActiveCatalog } from './active-catalog';
import { byAnalysis } from './analysis/catalog';
import { isColorTool } from './colors';
import { searchToolResults } from './discovery';
import { taskExample } from './task-example';
import { experienceFor } from './tool-experience';
import { toolClient } from './tool-clients';
import { createTask, type Task } from './workbench';
import type { ToolId } from './tools';

export type GuidePane = 'directory' | 'detail';
export type OpenGuideTool = (id: ToolId, example?: Partial<Task>) => void;

// The native dialog opens after its children mount. Reveal a deep-linked chapter
// once it is visible, and keep the directory's own scroll offset on return.
export function useGuideList(pane: GuidePane, selection?: string) {
  const list = useRef<HTMLDivElement>(null);
  const previous = useRef(pane);
  useEffect(() => {
    const returning = pane === 'directory' && previous.current === 'detail';
    previous.current = pane;
    if (!returning && pane === 'directory') return;
    const frame = requestAnimationFrame(() => {
      const item = list.current?.querySelector<HTMLButtonElement>('button[aria-current=true]');
      if (returning && window.matchMedia('(max-width: 900px)').matches) {
        const target = item ?? list.current?.closest('.user-guide-sidebar')?.querySelector('input');
        target?.focus({ preventScroll: true });
      }
      if (item?.getClientRects().length) item.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [pane, selection]);
  return list;
}

export function ToolGuide({ initial, pane, onDetail, open }: {
  initial?: ToolId; pane: GuidePane; onDetail: () => void; open?: OpenGuideTool;
}) {
  const { tools, categories, hasTool } = useActiveCatalog();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [selection, setSelection] = useState(initial);
  const article = useRef<HTMLElement>(null);
  const positions = useRef(new Map<string, number>());
  const matches = useMemo(() => {
    const hits = query.trim() ? searchToolResults(query).map(result => result.item).filter(item => hasTool(item.id)) : tools;
    const group = categories.find(item => item.key === category);
    return group ? hits.filter(tool => group.ids.includes(tool.id)) : hits;
  }, [query, category, categories, tools, hasTool]);
  const selected = matches.find(tool => tool.id === selection) ?? matches[0];
  const list = useGuideList(pane, selected?.id);
  const details = useMemo(() => {
    if (!selected) return;
    const task = createTask(selected.id);
    const experience = experienceFor(selected.id, task.options);
    const file = byAnalysis.get(selected.id)?.ext === 'file';
    const example = file || isColorTool(selected.id) || toolClient(selected.id)?.Workbench ? undefined : taskExample(task);
    return { experience, example, file };
  }, [selected]);
  useLayoutEffect(() => {
    if (selected && article.current) article.current.scrollTop = positions.current.get(selected.id) || 0;
    if (pane === 'directory') return;
    if (window.matchMedia('(max-width: 900px)').matches) article.current?.focus({ preventScroll: true });
  }, [selected, pane]);
  function select(id: string) {
    setSelection(id);
    onDetail();
  }
  return <div className="user-guide-split user-guide-tools" data-pane={pane}>
    <aside className="user-guide-sidebar" aria-label="工具说明目录">
      <label className="user-guide-search"><Search size={14} aria-hidden/>
        <input type="search" aria-label="搜索本地工具说明" placeholder="名称、英文名或用途"
          value={query} onChange={event => { setQuery(event.target.value); list.current?.scrollTo(0,0); }}
          onKeyDown={event => { if (event.key === 'Enter' && selected && !event.nativeEvent.isComposing) select(selected.id); }}/>
      </label>
      <select aria-label="工具分类" value={category} onChange={event => setCategory(event.target.value)}>
        <option value="all">全部工具（{tools.length}）</option>
        {categories.map(item => <option key={item.key} value={item.key}>{item.name}（{item.ids.length}）</option>)}
      </select>
      <div className="user-guide-list" ref={list}>
        {!matches.length && <p role="status">没有匹配的工具。可以换个名称或选择全部工具。</p>}
        {matches.map(tool => <button type="button" key={tool.id} className="user-guide-item"
          aria-current={selected?.id === tool.id ? 'true' : undefined} onClick={() => select(tool.id)}>
          <span className="user-guide-item-body">
            <strong>{tool.name}</strong>
            {tool.id === selected?.id && <small>{tool.english}</small>}
          </span>
        </button>)}
      </div>
    </aside>
    {selected && details ? <article ref={article} tabIndex={-1} data-modal-focus={pane === 'detail' || undefined} className="user-guide-detail"
      onScroll={event => positions.current.set(selected.id, event.currentTarget.scrollTop)}
      aria-label={selected.name + ' 使用说明'}>
      <header className="user-guide-hero">
        <div className="user-guide-hero-title"><div>
          <h3>{selected.name}</h3><small>{selected.english}</small>
        </div></div>
        {open && <button className="secondary-button" type="button" onClick={() => open(selected.id)}>
          打开工具<ArrowUpRight size={14}/>
        </button>}
      </header>
      <p className="user-guide-summary">{selected.description}</p>
      <section className="user-guide-section">
        <h4>开始使用</h4>
        <ol className="user-guide-bullets">
          <li>{details.file ? '选择文件' : details.experience.input}</li>
          <li>{details.experience.action}</li><li>{details.experience.output}</li>
        </ol>
        {details.experience.hint && <p>{details.experience.hint}</p>}
      </section>
      {!!details.example?.input && <section className="user-guide-section">
        <div className="user-guide-section-head"><h4>输入示例</h4>
          {open && <button className="run-button" type="button" onClick={() => open(selected.id, details.example)}>
            <FilePlus size={15}/>用此示例新建
          </button>}
        </div>
        <pre tabIndex={0} className="guide-sample">{details.example.input}</pre>
        {details.example.options?.target && <><strong>对照内容</strong><pre tabIndex={0} className="guide-sample">{details.example.options.target}</pre></>}
      </section>}
      {!open && <p>请在 DevKit 桌面端打开此工具。</p>}
    </article> : <p className="user-guide-detail">请调整目录中的搜索条件。</p>}
  </div>;
}
