import {expect,it} from 'vitest';
import {directory} from './plugin-directory';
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
