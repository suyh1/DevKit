import { renderToStaticMarkup as render } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Layout } from './AppearanceExtensions';
import LayoutPreview from './LayoutPreview';
import OverviewDraft from './OverviewDraft';
import OverviewLinks, { linkedTools } from './OverviewLinks';
import { coreTools } from './tools';
import { createTask, transferOrigin, workspaceSnapshot } from './workbench';

function links(read?: Layout['read']): Layout {
  return {
    publisher:'demo', provider:'new-provider', key:'demo/new-provider/ui/two', id:'two',
    name:'Links', packageName:'Example', description:'Links', surfaces:['desktop'], revision:'one',
    slot:'overview.widgets', mode:'append', read,
    layout:{component:'toolLinks', variant:read ?? '', limit:2, children:['title','links']},
  };
}
const available = (id:string) => id !== 'hidden';

describe('overview layouts', () => {
  it('filters disabled tools and duplicates before applying the authorized limit', () => {
    const favorites = ['hidden','a','a','b','c'];
    const widget = links('favorites');
    expect(linkedTools(widget, favorites, ['d'], available)).toMatchObject({ids:['a','b'],count:3});
    expect(linkedTools(widget, favorites, [], () => true)).toMatchObject({ids:['hidden','a'],count:4});
    expect(favorites).toEqual(['hidden','a','a','b','c']);
  });

  it('keeps history and favorites separate and does not assume a source', () => {
    const history = ['d','hidden','e','d','f'];
    expect(linkedTools(links('history'), ['a'], history, available)).toMatchObject({ids:['d','e'],count:3});
    expect(linkedTools(links(), ['a'], history, available)).toMatchObject({ids:[],count:0});
    expect(render(<LayoutPreview entry={links('history')} />)).toContain('最多 2 项');
  });

  const callbacks = { onBrowse() {}, onFavorite() {}, onChoose() {} };
  const toolIndex = new Map(coreTools.map(tool => [tool.id, tool]));

  it('keeps the complete shortcut name and separates the star from its launch target', () => {
    const favorites = ['cors-csp', 'json', 'timestamp'];
    const entry = linkedTools(links('favorites'), favorites, [], available);
    const view = render(<OverviewLinks {...entry} toolIndex={toolIndex} {...callbacks} />);
    expect(view).toContain('aria-label="3 个可用收藏"');
    expect(view).toContain('<strong>CORS / CSP 安全策略检查与模拟</strong>');
    expect(view).toMatch(/data-tool-id="cors-csp"[^]*?<\/button><button[^>]+aria-label="取消收藏CORS \/ CSP 安全策略检查与模拟"/);
    expect(view.match(/data-tool-id=/g)).toHaveLength(2);
    expect(view).not.toContain('时间戳转换');

    const recent = linkedTools(links('history'), favorites, ['timestamp'], available);
    const history = render(<OverviewLinks {...recent} toolIndex={toolIndex} {...callbacks} />);
    expect(history).toContain('时间戳转换');
    expect(history).not.toContain('取消收藏');
    expect(history).not.toContain('CORS');
  });

  it('distinguishes a hidden favorite from an empty collection', () => {
    const empty = linkedTools(links('favorites'), ['hidden'], [], available);
    const unavailable = render(<OverviewLinks {...empty} toolIndex={toolIndex} {...callbacks} unavailable={1} />);
    expect(unavailable).toContain('1 个收藏暂不可用');
    expect(unavailable).not.toContain('还没有收藏');
    expect(unavailable).not.toContain('data-tool-id');
    const cleared = render(<OverviewLinks {...empty} toolIndex={toolIndex} {...callbacks} unavailable={0} />);
    expect(cleared).toContain('还没有收藏');
    expect(cleared).not.toContain('暂不可用');
  });

  it('previews literal text within a bounded excerpt, with no activity data saved to a workspace', () => {
    const task = createTask('json', '2', '{"html":"<img>","total":35,"long":"'+'x'.repeat(230)+'END"}');
    const view = render(<OverviewDraft draft={task} builtIn name="笔记" at={1700000000000} onResume={() => {}} />);
    expect(view).toContain('&lt;img&gt;');
    expect(view).not.toContain('END');
    for (const token of ['key','number','string']) expect(view).toContain('draft-' + token);
    expect(view).toContain('<time');
    expect(workspaceSnapshot([task],task.id)).not.toContain('1700000000000');
  });

  it('does not preview protected tools, downstream tasks, or plugin input', () => {
    const key = 'private';
    const task = createTask('json','2',key);
    const derived = {...task,...transferOrigin(createTask('json'))};
    for (const draft of [createTask('jwt','2',key),derived,{...task,sensitiveOrigin:true}]) {
      expect(render(<OverviewDraft draft={draft} builtIn name="笔记" onResume={() => {}} />)).not.toContain(key);
    }
    const plugin = render(<OverviewDraft draft={task} builtIn={false} name="笔记" onResume={() => {}} />);
    expect(plugin).not.toContain(key);
    expect(plugin).toContain('未保存');
    expect(plugin).not.toContain('<time');
  });
});
