import type { OfficialPlugin } from './official-plugins';
import { entries } from '../shared/plugin-contract-v2.mjs';

export const logicalKey=(p:OfficialPlugin)=>p.publisher && p.logicalId ? p.publisher+'/'+p.logicalId : p.id;
type Group={id:string;name:string;items:OfficialPlugin[]};
export function directory(packages:OfficialPlugin[], filters:{term:string;filter:string;category:string;additional:string;domain:string},
    preferred:string, choices:Record<string,string>) {
  const {filter,term,domain}=filters;
  const categories=new Map<string,Group>();
  const domains=new Map<string,string>();
  const variants=new Map<string,OfficialPlugin[]>();
  const results=new Map<string,{plugin:OfficialPlugin;category:string;outcomes:string[]}>();
  const rows=packages.map(p=>{
    const rules=p.logicalId && p.contributes ? entries(p) : [{category:p.category||'other',domains:[] as string[],outcome:p.description}];
    for(const rule of rules) {
      const id=rule.category;
      if(!categories.has(id))categories.set(id,{id,name:p.translations?.categories?.[id]?.[0] || (p.category===id ? p.categoryName : undefined) || (id==='other'?'其他':'未识别分类'),items:[]});
      for(const d of rule.domains)domains.set(d,p.translations?.domains?.[d]?.[0]||d);
    }
    return {p,rules};
  });
  const selectedCategory=categories.has(filters.category)?filters.category:'';
  const active=selectedCategory?[selectedCategory,...(filters.additional && categories.has(filters.additional)?[filters.additional]:[])]:[];
  const counts=new Map<string,Set<string>>();
  for(const {p,rules} of rows) {
    if (filter==='installed' && p.status==='available')continue;
    if (filter==='updates' && !p.updateAvailable && p.status!=='incompatible')continue;
    const key=logicalKey(p);
    const found=rules.filter(r=>(!domains.has(domain)||r.domains.includes(domain)) &&
      (!term||[p.name,p.description,p.id,p.filename,r.outcome,r.category,categories.get(r.category)?.name,
        ...r.domains.map(d=>domains.get(d))].join(' ').toLowerCase().includes(term)));
    for(const r of found) {
      if(!counts.has(r.category))counts.set(r.category,new Set());
      counts.get(r.category)!.add(key);
    }
    const matching=found.filter(r=>!active.length||active.includes(r.category));
    if(!matching.length)continue;
    if(!variants.has(key))variants.set(key,[]);
    variants.get(key)!.push(p);
    const current=results.get(key);
    const priority=(v:OfficialPlugin)=>v.id===choices[key]?3:v.id===preferred?2:v.status==='enabled'?1:0;
    if(!current||priority(current.plugin)<priority(p))results.set(key,{plugin:p,
      category:matching.find(r=>r.category===p.category)?.category ?? matching[0].category,
      outcomes:[...new Set(matching.map(r=>r.outcome))]});
  }
  for(const row of results.values())categories.get(row.category)!.items.push(row.plugin);
  return {categories,counts,domains,variants,results,selectedCategory,groups:[...categories.values()].filter(g=>g.items.length)};
}
