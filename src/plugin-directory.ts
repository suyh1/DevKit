import type { OfficialPlugin } from './official-plugins';
import { entries } from '../shared/plugin-contract-v2.mjs';

export const logicalKey=(p:OfficialPlugin)=>p.publisher && p.logicalId ? p.publisher+'/'+p.logicalId : p.id;
export type CatalogLanguage = 'zh' | 'en';
export type CatalogOrder = 'catalog' | 'name' | 'name-desc' | 'updates';

// Host snapshots share a single immutable member list for a large group.
const skippedGroups = new WeakMap<NonNullable<OfficialPlugin['linkedUpdates']>, boolean>();
const withdrawnGroups = new WeakMap<NonNullable<OfficialPlugin['linkedUpdates']>, boolean>();
export function withdrawnUpdate(p: OfficialPlugin) {
  if (p.listing === 'withdrawn') return true;
  const group = p.linkedUpdates;
  if (!group?.length) return false;
  if (!withdrawnGroups.has(group)) withdrawnGroups.set(group, group.some(member => member.listing === 'withdrawn'));
  return withdrawnGroups.get(group)!;
}
export function skippedUpdate(p: OfficialPlugin) {
  if (!p.updateAvailable) return false;
  if (p.skipVersion === p.version) return true;
  const group = p.linkedUpdates;
  if (!group?.length) return false;
  if (!skippedGroups.has(group)) skippedGroups.set(group, group.some(member => member.skipVersion === member.version));
  return skippedGroups.get(group)!;
}
export const needsUpdate = (p: OfficialPlugin) => (p.status === 'incompatible' || !!p.updateAvailable) && !skippedUpdate(p) && !withdrawnUpdate(p);

export function orderedPlugins(rows: OfficialPlugin[], order: CatalogOrder, language: CatalogLanguage) {
  // The package list also determines batch installation order. Only sort a display copy.
  if (order === 'catalog') return rows;
  if (order === 'updates') {
    return [...rows].sort((a, b) => Number(needsUpdate(b)) - Number(needsUpdate(a)));
  }
  const collator = new Intl.Collator(language === 'en' ? 'en' : 'zh-CN', { numeric: true });
  const name = (p: OfficialPlugin) => language === 'en' && p.nameEn || p.name;
  const direction = order === 'name' ? 1 : -1;
  return [...rows].sort((a, b) => direction * collator.compare(name(a), name(b)));
}

export function catalogLabels(p:OfficialPlugin, language:CatalogLanguage) {
  const english=language==='en';
  const name=english && p.nameEn || p.name;
  const description=english && p.descriptionEn || p.description;
  const label=(table:string,key:string) => {
    const pair=p.translations?.[table]?.[key];
    return pair?.[english?1:0] || pair?.[0] || key;
  };
  const tags=(p.tags??[]).map(key=>label('tags',key));
  const groups=Object.keys(p.contributes??{}).filter(key=>p.contributes?.[key]?.length && p.translations?.['entry-groups']?.[key])
    .map(key=>label('entry-groups',key));
  return {name,description,groups,tags};
}
type Group={id:string;name:string;items:OfficialPlugin[]};
export function directory(packages:OfficialPlugin[], filters:{term:string;filter:string;category:string;additional:string;domain:string;language?:CatalogLanguage},
    preferred:string, choices:Record<string,string>) {
  const {filter,term,domain,language='zh'}=filters;
  const index=language==='en'?1:0;
  const categoryName=(p:OfficialPlugin,id:string) => p.translations?.categories?.[id]?.[index] ||
    (p.category===id ? (index && p.categoryEn || p.categoryName) : undefined) ||
    p.translations?.categories?.[id]?.[0] || (id==='other'?(index?'Other':'其他'):(index?'Unknown category':'未识别分类'));
  const categories=new Map<string,Group>();
  const domains=new Map<string,string>();
  const variants=new Map<string,OfficialPlugin[]>();
  const results=new Map<string,{plugin:OfficialPlugin;category:string;outcomes:string[]}>();
  const previous = new Map<string,Set<string>>();
  // Respect the signed package order. Secondary entries may refer to a
  // category before its first primary package, including in offline views.
  for (const p of packages) {
    const id=p.category;
    if (id && !categories.has(id))categories.set(id,{id,name:categoryName(p,id),items:[]});
  }
  const rows=packages.map(p=>{
    const rules=p.logicalId && p.contributes ? entries(p) : [{category:p.category||'other',domains:[] as string[],outcome:p.description}];
    for(const rule of rules) {
      const id=rule.category;
      if ('aliases' in rule) for (const alias of rule.aliases ?? []) {
        if (!previous.has(alias)) previous.set(alias,new Set());
        previous.get(alias)!.add(id);
      }
      if(!categories.has(id))categories.set(id,{id,name:categoryName(p,id),items:[]});
      for(const d of rule.domains)domains.set(d,p.translations?.domains?.[d]?.[index]||p.translations?.domains?.[d]?.[0]||d);
    }
    return {p,rules};
  });
  const resolve = (key:string)=>categories.has(key) ? [key] : [...(previous.get(key) ?? [])];
  const primary = resolve(filters.category);
  const selectedCategory=primary[0] ?? '';
  const active=selectedCategory?[...primary,...resolve(filters.additional)]:[];
  if(primary.length>1) {
    categories.set(filters.category,{id:filters.category,name:primary.map(key=>categories.get(key)!.name).join(' / '),items:[]});
  }
  const counts=new Map<string,Set<string>>();
  for(const {p,rules} of rows) {
    if (filter==='installed' && p.status==='available')continue;
    if ((filter === 'enabled' || filter === 'disabled') && p.status !== filter) continue;
    if (filter==='updates' && !needsUpdate(p))continue;
    const key=logicalKey(p);
    const found=rules.filter(r=>(!domains.has(domain)||r.domains.includes(domain)) &&
      (!term||[p.name,p.nameEn,p.description,p.descriptionEn,p.id,p.filename,r.outcome,r.category,
        ...(p.translations?.categories?.[r.category]??[]),...(r.category===p.category?[p.categoryName,p.categoryEn]:[]),
        ...r.domains.flatMap(d=>[d,...(p.translations?.domains?.[d]??[])]),
        ...(p.tags??[]).flatMap(tag=>[tag,...(p.translations?.tags?.[tag]??[])])].join(' ').toLowerCase().includes(term)));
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
  if(primary.length>1) counts.set(filters.category,new Set([...primary].flatMap(id=>[...(counts.get(id)??[])])));
  return {categories,counts,domains,variants,results,selectedCategory:primary.length>1 ? filters.category : selectedCategory,groups:[...categories.values()].filter(g=>g.items.length)};
}
