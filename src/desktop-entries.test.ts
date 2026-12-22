import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { validatePreferences, pairedAnalysisSample, sameTaskProvider, createTask, workspaceSnapshot, importWorkspace } from './workbench';
import { afterEach, expect, it } from 'vitest';
import { builtInToolIds, createPluginRegistry } from '../shared/workspace-plugins.mjs';
const pluginToolIds = new Set(['example-text']);
import { portalEntries, syncDesktopEntries, type DesktopEntry } from './desktop-entries';
import { parseWorkspaceLink } from './workspace-link-format';
import { activeCatalog } from './active-catalog';
import { byAnalysis } from './analysis/catalog';
import { tools } from './tools';
import { searchTools, searchWorkspaceModules } from './discovery';
import { configSuggestion, detectTools } from './detection';
import { findTaskAction, taskActions } from './task-discovery';
import { activePreferences, defaultPreferences, normalizeFavorites, savedPreferences } from './workbench';
import { toolAddress, workspaceAddress } from './entry-routes';
import { imageReceivers, setToolClients, toolClient } from './tool-clients';

const empty = createPluginRegistry([]);
const registry = createPluginRegistry([
  { id: 'ext', publisher:'fixture',logicalId:'ext',format:2, capability: adapterTypes.worker, contributes: { tools: ['extra-text'] } },
  { id: 'panel', publisher:'fixture',logicalId:'panel',format:2, capability: adapterTypes.panel, contributes: { workspaces: ['extra-panel'] } },
]);
const entries: DesktopEntry[] = [
  { provider: 'ext', group: 'tools', id: 'extra-text', name: '字符重组', description: '字符倒序处理',
    commands: ['重组'], examples: ['给我重排这些字母'] },
  { provider: 'panel', group: 'workspaces', id: 'extra-panel', name: '资料分组', description: '整理本地资料',
    commands: ['分组'] },
];
afterEach(() => syncDesktopEntries([], empty));

it('opens configuration storage only for explicit backup requests', () => {
  for (const input of ['下载 configs ZIP', '请将工作台配置保存到文件夹', '保存 configs ZIP', '把配置备份导出到目录'])
    expect(configSuggestion(input), input).toMatchObject({ kind: 'config', id: 'config-storage' });
  for (const input of ['保存到文件夹', '保存项目到目录', '不要保存 configs ZIP', 'configs.zip'])
    expect(configSuggestion(input), input).toBeUndefined();
});

it('routes namesakes by identity across navigation, search, favorites, clients and dormant drafts',()=>{
  const packs=['alpha','beta'].map(id=>({id,publisher:'test',logicalId:id,format:2,
    contributes:{tools:['mirror'],workspaces:['mirror']}}));
  const keys=packs.map(p=>'test/'+p.id+'/tools/mirror');
  function mount(selected:typeof packs) {
    const registry=createPluginRegistry(selected);
    const rows=Object.entries(registry.entries!).map(([key,{route:id,provider}])=>{
      const group=key.split('/')[2] as 'tools'|'workspaces';
      return {group,key,id,provider,owner:'test/'+provider,name:provider+' '+group,
        commands:[provider+'-'+group,'mirror'],description:provider};
    });
    syncDesktopEntries(rows,registry);
    setToolClients(selected.map(p=>[p.id,{tools:{mirror:{inputLimit:100+p.id.length}}}]),registry.tools);
  }
  mount(packs.slice(0,1));
  const favorite=toolAddress('mirror'),link='#'+workspaceAddress('mirror')+'/item%2Fone';
  const draft=createTask('mirror','2','alpha draft');
  const archived=workspaceSnapshot([draft],draft.id);
  const prefs=savedPreferences({...defaultPreferences,startup:'mirror',pinnedSharedModules:['mirror'],sharedModuleOrder:['mirror']});
  expect(favorite).toBe(keys[0]);
  for (const selected of [packs,[...packs].reverse()]) {
    mount(selected);
    expect(parseWorkspaceLink('#mirror')).toBeUndefined();
    expect(findTaskAction('mirror abc')).toBeUndefined();
    expect(activePreferences(prefs)).toMatchObject({startup:keys[0],pinnedSharedModules:['test/alpha/workspaces/mirror'],
      sharedModuleOrder:['test/alpha/workspaces/mirror']});
    expect(parseWorkspaceLink(link)).toEqual({page:'test/alpha/workspaces/mirror',id:'item/one'});
    expect(normalizeFavorites([favorite,'mirror'])).toEqual([keys[0]]);
    expect(importWorkspace(archived).tasks[0]).toMatchObject({toolId:keys[0],input:'alpha draft'});
    for(const [i,{id}] of packs.entries()){
      expect(findTaskAction(id+'-tools hi')).toMatchObject({id:keys[i],input:'hi'});
      expect(findTaskAction(keys[i]+' hello')).toMatchObject({id:keys[i],input:'hello'});
      expect(findTaskAction(id+'-workspaces')).toMatchObject({id:'test/'+id+'/workspaces/mirror'});
      expect(toolClient(keys[i])?.inputLimit).toBe(100+id.length);
    }
  }
  const dormant=createTask(keys[0],'2','keep');
  const saved=workspaceSnapshot([dormant],dormant.id);
  mount(packs.slice(1));
  expect(findTaskAction(keys[0]+' hi')).toBeUndefined();
  expect(parseWorkspaceLink(link)).toBeUndefined();
  expect(toolClient(keys[0])).toBeUndefined();
  expect(sameTaskProvider(importWorkspace(saved).tasks[0])).toBe(false);
  mount(packs.slice(0,1));
  expect(importWorkspace(saved).tasks[0]).toMatchObject({toolId:'mirror',input:'keep'});
  expect(normalizeFavorites([favorite])).toEqual(['mirror']);
  setToolClients([],{});
});

it('offers image handoff only to enabled workbenches that opt in', () => {
  const entries = [{id: 'sample', name: '图片示例'}];
  const providers = { sample: 'demo' };
  const client = { imageAction: '检查图片', Workbench: () => null };
  try {
    setToolClients([['demo', {tools: {sample: client}}]], providers);
    expect(imageReceivers(entries)).toEqual([{...entries[0], client}]);
    setToolClients([['demo', {tools: {sample: {imageAction: '检查图片'}}}]], providers);
    expect(imageReceivers(entries)).toEqual([]);
    setToolClients([['demo', {tools: {sample: client}}]], {});
    expect(imageReceivers(entries)).toEqual([]);
  } finally { setToolClients([], {}); }
});

it('reserves precisely the built-in tool slots, even when no plugin is installed', () => {
  expect(new Set(tools.map(tool => tool.id))).toEqual(builtInToolIds);
});
it('restores compatible definitions when an updated package is disabled', () => {
  expect(tools.filter(item=>pluginToolIds.has(item.id))).toHaveLength(0);
  const id=[...pluginToolIds][0];
  const original: DesktopEntry={provider:'installed',group:'tools',id,name:'原版标题',description:'旧版说明',sample:'original'};
  const providers={...empty,tools:{[id]:'installed'}};
  syncDesktopEntries([original],providers);
  const base=tools.find(item=>item.id===id)!;
  expect(base.name).toBe(original.name);
  const entry: DesktopEntry = { provider: 'installed', group: 'tools', id: base.id, declared: true,
    name: '自定义标题', description: '在插件中维护的说明', sample: 'MySample', commands: ['运行示例'] };
  syncDesktopEntries([entry], { ...empty, tools: { [base.id]: 'installed' } });
  expect(tools.find(item => item.id === base.id)).toMatchObject({ name: entry.name, sample: entry.sample });
  expect(findTaskAction('运行示例 AbC')?.id).toBe(base.id);
  syncDesktopEntries([], empty);
  expect(tools.find(item => item.id === base.id)).toBeUndefined();
  expect(findTaskAction('运行示例 AbC')).toBeUndefined();
  syncDesktopEntries([original],providers);
  expect(tools.find(item=>item.id===base.id)).toEqual(base);
});

it('publishes only live entries to navigation, search, overview input and local semantic search', () => {
  const initialCount = taskActions.length;
  syncDesktopEntries(entries, registry);
  syncDesktopEntries(entries, registry);
  expect(taskActions.length).toBe(initialCount + 2);
  expect(activeCatalog(registry).tools.filter(tool => String(tool.id) === 'extra-text')).toHaveLength(1);
  expect(activeCatalog(registry).workspaceModules.some(panel => String(panel.id) === 'extra-panel')).toBe(true);
  expect(validatePreferences({pinnedSharedModules:['extra-panel']}).pinnedSharedModules).toEqual(['extra-panel']);
  expect(searchTools('字符重组')[0]?.id).toBe('extra-text');
  expect(searchWorkspaceModules('资料分组')[0]?.id).toBe('extra-panel');
  expect(detectTools('重组 AbC def')[0]).toMatchObject({ kind: 'tool', id: 'extra-text', input: 'AbC def' });
  expect(findTaskAction('给我重排这些字母')?.id).toBe('extra-text');
  expect(findTaskAction('分组')).toMatchObject({id:'extra-panel', workspaceInput:'分组'});
  expect(findTaskAction('重组')).toMatchObject({id:'extra-text', input:undefined});
  expect(findTaskAction('分组 /Home/Case Dir')).toMatchObject({ id: 'extra-panel', workspaceInput: '分组 /Home/Case Dir' });
  syncDesktopEntries([{ ...entries[0], name: '新版重组', commands: ['倒转'] }], registry);
  expect(detectTools('重组 abc').some(s => String(s.id) === 'extra-text')).toBe(false);
  expect(detectTools('倒转 ABC')[0]).toMatchObject({ name: '新版重组', input: 'ABC' });
  expect(searchWorkspaceModules('资料分组').some(m => String(m.id) === 'extra-panel')).toBe(false);
  syncDesktopEntries(entries, empty);
  expect(taskActions.length).toBe(initialCount);
  expect(searchTools('新版重组').some(t => String(t.id) === 'extra-text')).toBe(false);
  expect(findTaskAction('给我重排这些字母')?.id).not.toBe('extra-text');
});

it('updates and disposes file view metadata for an unknown signed tool', () => {
  const entry: DesktopEntry = {...entries[0], fileView:'compare-image', action:'绘图', input:'图层', output:'预览',
    fields:[{key:'mode', default:'mono', label:'视图', entries:[['mono','单色']]}]};
  syncDesktopEntries([entry], registry);
  expect(byAnalysis.get(entry.id)).toMatchObject({ext:'file', options:{mode:'mono'}, action:'绘图', inputLabel:'图层'});
  syncDesktopEntries([{...entry, description:'新版绘图', fields:[]}],registry);
  expect(byAnalysis.get(entry.id)).toMatchObject({description:'新版绘图', options:{}});
  syncDesktopEntries([],empty);
  expect(byAnalysis.has(entry.id)).toBe(false);
});

it('registers a new guest route from the authorized projection and removes the deep link on revocation', () => {
  const row = {id:'extra-panel', name:'资料分组', description:'主机说明', portalDescription:'访客说明',
    readLabel:'查看分组', component:'editor', section:'collab', permissions:[]};
  const guest = {...registry, sharing:{'extra-panel':row, private:{...row,id:'private'}}};
  const exposed = portalEntries(guest);
  expect(exposed).toEqual([expect.objectContaining({id:'extra-panel', description:'访客说明',component:'editor'})]);
  syncDesktopEntries(exposed,guest);
  expect(parseWorkspaceLink('#extra-panel/doc')).toEqual({page:'extra-panel',id:'doc'});
  expect(searchWorkspaceModules('资料分组')[0]?.id).toBe('extra-panel');
  syncDesktopEntries(portalEntries(empty),empty);
  expect(parseWorkspaceLink('#extra-panel/doc')).toBeUndefined();
  expect(searchWorkspaceModules('资料分组')).toHaveLength(0);
});

it('keeps a disabled provider’s draft private when a different publisher claims the same slot',()=>{
  const entry={...entries[0],owner:'first/records',fields:[{key:'rows',label:'行数',default:'3'}]};
  syncDesktopEntries([entry],registry);
  const task=createTask(entry.id,'2','draft');
  task.options.rows='7';
  const file=workspaceSnapshot([task],task.id);
  syncDesktopEntries([],empty);
  const saved=importWorkspace(file).tasks[0];
  expect(saved).toMatchObject({provider:'first/records',input:'draft',options:{rows:'7'}});
  expect(sameTaskProvider(saved)).toBe(false);
  syncDesktopEntries([{...entry,owner:'other/records',fields:[]}],registry);
  const restored=importWorkspace(workspaceSnapshot([saved],saved.id)).tasks[0];
  expect(restored.options).toEqual({rows:'7'});
  expect(sameTaskProvider(restored)).toBe(false);
  syncDesktopEntries([entry],registry);
  expect(sameTaskProvider(restored)).toBe(true);
  const invalid=JSON.parse(file);
  invalid.tasks[0].provider='../outside';
  expect(()=>importWorkspace(JSON.stringify(invalid))).toThrow('来源');
});

it('replaces both report panes and the export format on an independent upgrade',()=>{
  const entry={...entries[0],sample:'before',analysis:{ext:'csv',second:'目标',sampleTarget:'after'},
    fields:[{key:'target',default:'',label:'目标'}]};
  syncDesktopEntries([entry],registry);
  expect(pairedAnalysisSample(createTask(entry.id))).toMatchObject({input:'before',options:{target:'after'}});
  syncDesktopEntries([{...entry,analysis:{ext:'json'}}],registry);
  expect(byAnalysis.get(entry.id)?.ext).toBe('json');
  expect(pairedAnalysisSample(createTask(entry.id))).toBeUndefined();
  syncDesktopEntries([],empty);
  expect(byAnalysis.has(entry.id)).toBe(false);
});
it('never saves file tasks as empty text after a provider goes offline',()=>{
  syncDesktopEntries([{...entries[0],analysis:{ext:'file'}}],registry);
  const task=createTask(entries[0].id);
  syncDesktopEntries([],empty);
  expect(JSON.parse(workspaceSnapshot([task],task.id)).tasks).toEqual([]);
});
it('keeps declared view choices attached to the right entry across replacement',()=>{
  const entry={...entries[0],analysis:{ext:'svg'},fields:[{key:'view',label:'视图',default:'list',entries:[['list','列表'] as [string,string]]}]};
  syncDesktopEntries([entry],registry);
  expect(byAnalysis.get(entry.id)?.labels).toEqual({view:[['list','列表']]});
  expect(createTask(entry.id).options.view).toBe('list');
  syncDesktopEntries([],empty);
  expect(createTask(entry.id).options).not.toHaveProperty('view');
});
