import {expect,it} from 'vitest';
import {catalogLabels,directory,orderedPlugins} from './plugin-directory';
import type {OfficialPlugin} from './official-plugins';

const sample={id:'demo',name:'Test',publisher:'example',logicalId:'demo',category:'task.a',categoryName:'Category A',
  contributes:{tools:['first'],workspaces:['second']},domains:['alpha'],outcome:'First',
  entryOverrides:{'workspaces/second':{category:'task.b',domains:['beta'],outcome:'Second'}},
  translations:{categories:{'task.b':['Category B','B']}},status:'available',description:'desc',size:1,version:'1',filename:'demo'} as const;
const list=['a','b','c'].map(id=>({...sample,id,platforms:[id]})) as unknown as OfficialPlugin[];
const show=(category='',domain='',additional='',preferred='',choices={})=>directory(list,{filter:'all',term:'',category,domain,additional},preferred,choices);
it('groups platform variants, honors the target in a link and a deliberate platform change',()=>{
  expect(show().groups[0].items).toHaveLength(1);
  expect(show().variants.get('example/demo')).toHaveLength(3);
  expect(show('','','','b').groups[0].items[0].id).toBe('b');
  expect(show('','','','b',{'example/demo':'c'}).groups[0].items[0].id).toBe('c');
});
it('shows the matched entry, deduplicates unions and intersects categories and domains on one entry',()=>{
  expect(show('task.a','beta').groups).toEqual([]);
  expect(show('task.b','beta').results.get('example/demo')?.outcomes).toEqual(['Second']);
  expect(show('task.a','','task.b').results.size).toBe(1);
  expect(show().counts.get('task.b')?.size).toBe(1);
  expect(show('task.b').groups[0].name).toBe('Category B');
});

it('keeps a split filter restricted to the replacement categories',()=>{
  const migrated={...list[0],translations:{categoryAliases:{'task.a':['old.combined'],'task.b':['old.combined']}}};
  const other={...list[1],logicalId:'other',category:'task.c',contributes:{tools:['third']}};
  const result=directory([migrated,other],{term:'',category:'old.combined',filter:'all',additional:'',domain:''},'',{});
  expect(result.selectedCategory).toBe('old.combined');
  expect([...result.results.keys()]).toEqual(['example/demo']);
  expect(result.counts.get('old.combined')?.size).toBe(1);
  expect(result.groups).toHaveLength(1);
});

it('keeps primary group order when an earlier row contributes a later secondary category',()=>{
  const packages=[list[0],{...list[0],id:'middle',logicalId:'middle',category:'task.c'},
    {...list[0],id:'last',logicalId:'last',category:'task.b'}];
  const result=directory(packages,{term:'',filter:'all',category:'',domain:'',additional:''},'',{});
  expect(result.groups.map(g=>g.id)).toEqual(['task.a','task.c','task.b']);
});

it('changes only signed catalog labels, preserving entry filters and selected platform in either language',()=>{
  const packages=list.map(item=>({...item,nameEn:'Signed sample',descriptionEn:'Details',tags:['raw'],
    translations:{categories:{'task.a':['原分类','Primary'],'task.b':['次分类','Secondary']},
      domains:{alpha:['领域甲','Alpha'],beta:['领域乙','Beta']},tags:{raw:['原样','Raw']},
      'entry-groups':{tools:['工具','Tools'],workspaces:['工作区','Workspaces']}}}));
  const filters={term:'次分类',category:'task.b',domain:'beta',filter:'all',additional:''};
  for (const language of ['zh','en'] as const) {
    const result=directory(packages,{...filters,language},'',{'example/demo':'c'});
    expect(result.groups[0].name).toBe(language==='zh'?'次分类':'Secondary');
    expect(result.domains.get('beta')).toBe(language==='zh'?'领域乙':'Beta');
    expect(result.groups[0].items).toEqual([packages[2]]);
    expect(result.results.get('example/demo')?.outcomes).toEqual(['Second']);
    expect(directory(packages,{...filters,language,term:'primary'},'',{}).groups).toHaveLength(0);
  }
  expect(catalogLabels(packages[0],'en')).toEqual({name:'Signed sample',description:'Details',tags:['Raw'],groups:['Tools','Workspaces']});
  expect(catalogLabels(list[0],'en').name).toBe(list[0].name);
});

it('applies enabled and disabled filters before grouping logical packages', () => {
  const packages = list.map((item, i) => ({ ...item, status: (['available', 'disabled', 'enabled'] as const)[i] }));
  const filtered = (filter: string) => directory(packages, {
    term: '', category: '', domain: '', additional: '', filter,
  }, 'a', { 'example/demo': 'a' });
  expect(filtered('enabled').groups[0].items.map(item => item.id)).toEqual(['c']);
  expect(filtered('disabled').groups[0].items.map(item => item.id)).toEqual(['b']);
  expect(filtered('installed').variants.get('example/demo')?.map(item => item.id)).toEqual(['b', 'c']);
  expect(filtered('all').variants.get('example/demo')).toHaveLength(3);
});

it('sorts displayed names and update notices without changing the directory or batch order', () => {
  const rows: OfficialPlugin[] = [
    { ...list[0], name: 'Suite 10', nameEn: 'Suite 1' },
    { ...list[1], name: 'Suite 2', nameEn: 'Suite 20', updateAvailable: true },
    { ...list[2], name: 'Suite 3', status: 'incompatible' },
  ];
  const ids = (items: OfficialPlugin[]) => items.map(p => p.id);
  expect(ids(orderedPlugins(rows, 'name', 'zh'))).toEqual(['b', 'c', 'a']);
  expect(ids(orderedPlugins(rows, 'name-desc', 'en'))).toEqual(['b', 'c', 'a']);
  expect(ids(orderedPlugins(rows, 'name', 'en'))).toEqual(['a', 'c', 'b']);
  expect(ids(orderedPlugins(rows, 'updates', 'en'))).toEqual(['b', 'c', 'a']);
  expect(ids(orderedPlugins(rows, 'catalog', 'en'))).toEqual(['a', 'b', 'c']);
  expect(ids(rows)).toEqual(['a', 'b', 'c']);
});

it('only suppresses the exact skipped version from the default update list, keeping manual selection available', () => {
  const skipped = { ...list[0], status: 'enabled' as const, updateAvailable: true, skipVersion: '2', version: '2' };
  const newer = { ...skipped, id: 'fixed', logicalId: 'fixed', version: '3' };
  const rows = [skipped, newer];
  const filtered = (filter: string) => directory(rows, { term: '', category: '', domain: '', additional: '', filter }, '', {}).groups.flatMap(g => g.items);
  expect(filtered('all')).toEqual(rows);
  expect(filtered('updates')).toEqual([newer]);
  expect(orderedPlugins(rows, 'updates', 'zh')).toEqual([newer, skipped]);
});
