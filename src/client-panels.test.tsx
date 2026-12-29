import { ConfirmationProvider } from './Confirmation';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { syncDesktopEntries } from './desktop-entries';
import { resultRoutes, type ResultSource, clientHeading, setToolClients, siblingTool, siblingWorkspaces } from './tool-clients';
import { createTask, defaultPreferences } from './workbench';
import ToolWorkspace from './ToolWorkspace';
import FileWorkbench from './analysis/FileWorkbench';

const registry = createPluginRegistry([]);
const noop = () => {};
afterEach(() => {
  setToolClients([], {});
  syncDesktopEntries([], registry);
});

it('resolves only installed siblings, including colliding names, without accepting another address', () => {
  const providers = { alpha: 'one', 'test/one/tools/beta': 'one', 'test/two/tools/beta': 'two', gamma: 'two' };
  expect(siblingTool(providers, 'alpha', 'beta')).toBe('test/one/tools/beta');
  expect(siblingTool(providers, 'alpha', 'gamma')).toBeUndefined();
  expect(siblingTool(providers, 'alpha', 'test/two/tools/beta')).toBeUndefined();
  expect(siblingTool(providers, 'missing', 'alpha')).toBeUndefined();
  expect(siblingTool(providers, '__proto__', 'alpha')).toBeUndefined();
  expect(siblingTool({ alpha: 'one' }, 'alpha', 'beta')).toBeUndefined();
});
it('keeps legacy workbench headings and exposes only declared inline controls', () => {
  const tools = {
    plain: { Workbench: () => null },
    integrated: { Workbench: () => null, inlineControls: true },
    orphan: { inlineControls: true },
  };
  setToolClients([['demo', { tools }]], { plain: 'demo', integrated: 'demo', orphan: 'demo' });
  expect(clientHeading('plain')).toBe(false);
  expect(clientHeading('integrated')).toBe(true);
  expect(clientHeading('orphan')).toBe(false);
  setToolClients([], {});
  expect(clientHeading('integrated')).toBe(false);
});
it('lets a file panel render both sources and the task menu without the default file grid', () => {
  setToolClients(
    [
      [
        'demo',
        {
          tools: {
            fiction: {
              file: {
                Workbench: ({ file, right, headingActions, busy, report, run, cancel, download, copy }) => {
                  expect([run, cancel, download, copy].every((fn) => typeof fn === 'function')).toBe(true);
                  expect(busy).toBe(false);
                  expect(report).toBeUndefined();
                  return (
                    <div>
                      {headingActions}
                      <b>{file?.name}</b>
                      <b>{right?.name}</b>
                    </div>
                  );
                },
              },
            },
          },
        },
      ],
    ],
    { fiction: 'demo' },
  );
  const draft = { file: new File([], 'a.txt'), right: new File([], 'b.txt') };
  const html = render(
    <FileWorkbench id="fiction" initialDraft={draft} headingActions={<button>任务菜单</button>} />,
  );
  expect(clientHeading('fiction')).toBe(true);
  expect(html).toContain('data-file-tool="fiction"');
  expect(html).toContain('<button>任务菜单</button><b>a.txt</b><b>b.txt</b>');
  expect(html).not.toContain('file-sources');
  setToolClients([], {});
  expect(render(<FileWorkbench id="fiction" />)).toContain('file-sources');
});
it('uses the host document layout for a registered tool and removes it on disable', () => {
  const id = 'fiction-note';
  syncDesktopEntries(
    [{ provider: 'demo', group: 'tools', id, name: '笔记', description: '示例', sample: '草稿',
      fields: [
        { key: 'quantity', label: '本数', min: 1, max: 37, default: '7' },
        { key: 'other', label: '其余选项', default: '' },
      ],
    }],
    { ...registry, tools: { [id]: 'demo' } },
  );
  setToolClients(
    [
      [
        'demo',
        {
          tools: {
            [id]: {
              inputLimit: 200_000,
              Document: ({ Frame, Code, Pair, busy, ready, task, focusDocument, copy, option, run, resultRouting, routes, renderOptions, onSample, status, openInput }) => {
                expect(routes).toEqual([]);
                expect([focusDocument, copy, option, onSample, openInput].every((fn) => typeof fn === 'function')).toBe(true);
                expect(busy || ready).toBe(false);
                return (
                  <Frame outputLabel="预览" inlineSample inlineRun showRouting={false} settings={renderOptions?.(["quantity", "missing"])}>
                    {run}{status}
                    {ready && resultRouting}
                    <Pair single>
                      <Code side="input" title="原始笔记" body={<p>{task.input}</p>} />
                    </Pair>
                  </Frame>
                );
              },
            },
          },
        },
      ],
    ],
    { [id]: 'demo' },
  );
  const task = createTask(id, '2', 'notebook');
  const view = (
    <ConfirmationProvider><ToolWorkspace
      task={task}
      preferences={defaultPreferences}
      headingActions={<button>任务菜单</button>}
      onEdit={noop}
      onSend={noop}
      onNotice={noop}
      onRun={noop}
      onCancel={noop}
    /></ConfirmationProvider>
  );
  const html = render(view);
  expect(clientHeading(id)).toBe(true);
  expect(html).toContain('原始笔记');
  expect(html.match(/class="run-button/g)).toHaveLength(1);
  expect(html).toContain('200,000');
  expect(html).toContain('status-idle');
  expect(html).toContain('本数');
  expect(html).toContain('max="37"');
  expect(html).not.toContain('其余选项');
  expect(html).not.toContain('发送到其他工具');
  expect(html).toContain('<p>notebook</p>');
  expect(html).toContain('任务菜单');
  setToolClients([], {});
  expect(render(view)).not.toContain('原始笔记');
});

it('lists only active workspaces from the same provider and invalidates stale pointers', () => {
  const opened: string[] = [];
  const id = 'test/one/workspaces/shared';
  const routes = {
    registry: { tools: { alpha: 'one' }, workspaces: { [id]: 'one', shared: 'two', removed: 'one' } },
    modules: [{id: 'shared', name: '外部'}, {id, name: '同一提供方'}],
    navigate: (route: string) => { opened.push(route); },
  };
  let current = routes;
  const links = siblingWorkspaces(routes, 'alpha', () => current);
  expect(links).toMatchObject([{id: 'shared', name:'同一提供方'}]);
  links[0].open();
  current = {...routes,modules:[]};
  links[0].open();
  current = {...routes,registry:{...routes.registry,tools:{alpha:'two'}}};
  links[0].open();
  current = {...routes,registry:{...routes.registry,workspaces:{...routes.registry.workspaces,[id]:'two'}}};
  links[0].open();
  expect(opened).toEqual([id]);
  expect(siblingWorkspaces(routes, '__proto__', () => current)).toEqual([]);
});

it('offers only declared result destinations, checking limits, ownership, and task revision at use', () => {
  const task = { ...createTask('text', '4', 'demo'), toolId: 'postcard', output: 'note', status: 'success' as const };
  const delivered: string[] = [];
  const sender = { destinations: ['address', 'tiny', 'missing'] };
  const active = { postcard: sender, address: { inputLimit: 4 }, tiny: { inputLimit: 2 } };
  const providers = { postcard: 'demo', address: 'demo', tiny: 'demo' };
  setToolClients([['demo', { tools: active }]], providers);
  const initial: ResultSource = {
    task, blocked: false,
    destinations: ['address','tiny','foreign'].map(id => ({ id, name: id.toUpperCase() })),
    send: id => { delivered.push(id); },
  };
  let live: ResultSource | undefined = initial;
  const routes = resultRoutes(initial, () => live);
  expect(routes).toMatchObject([{ id:'address', name:'ADDRESS' }]);
  routes[0].send();
  for (const patch of [{ status: 'stale' as const }, { output: 'next' }, { id: 'other' }, { revision: 5 }]) {
    live = { ...initial, task: { ...task, ...patch } };
    routes[0].send();
  }
  live = { ...initial, destinations: [] };
  routes[0].send();
  live = { ...initial, blocked: true };
  routes[0].send();
  live = undefined;
  routes[0].send();
  live = initial;
  setToolClients([['demo',{tools: { ...active, address: {} }}]], providers);
  routes[0].send();
  expect(resultRoutes({ ...initial, task: { ...task, output:'x'.repeat(2_000_001) } }, () => live)).toEqual([]);
  const fresh = resultRoutes(initial, () => live);
  sender.destinations.length = 0;
  fresh[0].send();
  setToolClients([], {});
  routes[0].send();
  expect(delivered).toEqual(['address']);
});
