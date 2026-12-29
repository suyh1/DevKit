import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planChanges } from './plugin-group-plan.mjs';

const offer=(id,version)=>({id,version});
const need=(id,min,max=min,optional=false)=>({id,min,max,optional});
function plugin(id,version,provides=[],requires=[]) {
  return {id,version:version+'.0.0',logicalId:id,publisher:'example',provides,requires};
}
const source=plugin('source',1,[offer('palette',1)]);
const sourceNext=plugin('source',2,[offer('palette',2)]);
const consumer=plugin('client',1,[],[need('palette',1)]);
const consumerNext=plugin('client',2,[],[need('palette',2)]);

test('coordinate upgrades and rollbacks only when required capabilities cross a compatibility boundary',()=>{
  const live=[source,consumer], updates=[sourceNext,consumerNext];
  const plan=planChanges(live,updates);
  assert.deepEqual(plan.get('client'),[consumerNext,sourceNext]);
  assert.equal(plan.get('client'),plan.get('source'));
  assert.deepEqual(planChanges(updates,live,true).get('source'),[consumer,source]);
  assert.equal(planChanges(live,updates,true).size,0);
  assert.equal(planChanges(updates,live).size,0);
  assert.equal(planChanges(live,[source,consumerNext]).size,0);
  assert.equal(planChanges([source],updates).size,0);
  assert.equal(planChanges([consumer],updates).size,0);
  for(const change of [{publisher:'elsewhere'},{logicalId:'other'}])
    assert.equal(planChanges(live,[{...sourceNext,...change},consumerNext]).size,0);
});

test('newly required and removed capabilities link both sides, optional and compatible ones stay independent',()=>{
  const idle=plugin('client',1), idleNext=plugin('client',2);
  const compatible=plugin('client',1,[],[need('palette',1,2)]);
  const optional=plugin('client',1,[],[need('palette',1,1,true)]);
  const optionalNext=plugin('client',2,[],[need('palette',2,2,true)]);
  assert.equal(planChanges([source,idle],[sourceNext,consumerNext]).size,2);
  assert.equal(planChanges([source,consumer],[sourceNext,idleNext]).size,2);
  assert.equal(planChanges([source,consumer],[plugin('source',2),idleNext]).size,2);
  assert.equal(planChanges([plugin('source',1),idle],[sourceNext,consumerNext]).size,2);
  assert.equal(planChanges([source,compatible],[sourceNext,{...compatible,version:'2.0.0'}]).size,0);
  assert.equal(planChanges([source,optional],[sourceNext,optionalNext]).size,0);
  assert.equal(planChanges([source,consumer],[{...source,version:'2.0.0'},idleNext]).size,0);
  assert.equal(planChanges([source,idle],[sourceNext,plugin('client',2,[],[need('missing',3)])]).size,0);
});

test('transitive and disjoint changes share only their own sorted target array',()=>{
  const graph=v=>[
    plugin('z',v,[offer('ink',v)]),
    plugin('a',v,[offer('line',v)],[need('ink',v)]),
    plugin('b',v,[],[need('line',v)]),
    plugin('c',v,[],[need('line',v)]),
    plugin('solo',v),
    plugin('x',v,[offer('other',v)]),
    plugin('y',v,[],[need('other',v)]),
  ];
  const groups=planChanges(graph(1),graph(2));
  assert.deepEqual([...groups.keys()],['a','b','c','x','y','z']);
  assert.deepEqual(groups.get('a').map(p=>p.id),['a','b','c','z']);
  for(const id of ['b','c','z']) assert.equal(groups.get(id),groups.get('a'));
  assert.deepEqual(groups.get('y').map(p=>p.id),['x','y']);
  assert.equal(groups.has('solo'),false);
  assert.equal(groups.size,6);
});

test('ten thousand linked packages avoid recursion and duplicated member arrays',()=>{
  const count=10000;
  const chain=v=>Array.from({length:count},(_,i)=>plugin('p'+i,v,[offer('c'+i,v)],i?[need('c'+(i-1),v)]:[]));
  const updates=chain(2).reverse();
  const plan=planChanges(chain(1),updates);
  assert.equal(plan.size,count);
  const group=plan.get('p0');
  assert.equal(group.length,count);
  assert.equal(new Set(plan.values()).size,1);
  assert.deepEqual(group.map(p=>p.id),updates.map(p=>p.id).sort());
  assert.equal(group[0],updates.at(-1));
});

