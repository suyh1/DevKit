import { compareVersion } from './plugin-catalog.mjs';

const accepts = (rule,version) => version>=rule.min && version<=rule.max;

// Both inputs have already been filtered for this host. Only a change to an
// existing, active physical package can participate in a coordinated switch.
export function planChanges(live,candidates,rollback=false) {
  const current=new Map(live.map(plugin=>[plugin.id,plugin]));
  const targets=new Map();
  for (const plugin of candidates) {
    const old=current.get(plugin.id);
    if (!old || old.publisher!==plugin.publisher || old.logicalId!==plugin.logicalId) continue;
    const delta=compareVersion(plugin.version,old.version);
    if (rollback ? delta<0 : delta>0) targets.set(plugin.id,plugin);
  }
  const parents=new Map();
  function root(id) {
    while (parents.has(id)) {
      const parent=parents.get(id);
      if (parents.has(parent)) parents.set(id,parents.get(parent));
      id=parent;
    }
    return id;
  }
  function link(consumer,provider) {
    const a=root(consumer), b=root(provider);
    if (a!==b) parents.set(a,b);
  }

  // Look in both directions: a new requirement can depend on an upgrade,
  // and changing or dropping an offer can break a still-running consumer.
  function connect(selected,other) {
    const index=new Map();
    for (const id of targets.keys()) {
      const alternate=new Map(other.get(id).provides?.map(p=>[p.id,p.version]));
      for (const offer of selected.get(id).provides ?? []) {
        if (!index.has(offer.id)) index.set(offer.id,[]);
        index.get(offer.id).push({id,version:offer.version,alternate:alternate.get(offer.id)});
      }
    }
    for (const offers of index.values()) offers.sort((a,b)=>a.version-b.version);
    for (const id of targets.keys()) for (const rule of selected.get(id).requires ?? []) {
      const offers=index.get(rule.id);
      if (rule.optional || !offers) continue;
      // A valid selection has exactly one matching provider. Never guess
      // among conflicts or scan every provider for each consumer.
      let lo=0, hi=offers.length;
      while (lo<hi) {
        const mid=(lo+hi)>>>1;
        if (offers[mid].version<rule.min) lo=mid+1;
        else hi=mid;
      }
      const match=offers[lo];
      if (match && match.version<=rule.max && !(offers[lo+1]?.version<=rule.max) &&
          !accepts(rule,match.alternate)) link(id,match.id);
    }
  }
  connect(targets,current);
  connect(current,targets);

  // Allocate one sorted array per component, including long transitive chains.
  const groups=new Map(), plan=new Map(), ids=[...targets.keys()].sort();
  for (const id of ids) {
    const key=root(id);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(targets.get(id));
  }
  for (const id of ids) {
    const group=groups.get(root(id));
    if (group.length>1) plan.set(id,group);
  }
  return plan;
}

