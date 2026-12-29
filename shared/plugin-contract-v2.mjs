// Public contract 2.0. No Node or host imports. Publisher is bound to the verified key by the caller.
export const contractVersion = '2.0';
// Both ends look up the package API by kind/capability. A provider ID never
// participates in this lookup. Keep the wire names intact for SDK consumers.
const adapters = new Map([
  ['tool/tool-worker-v1',       { name: 'worker',      apiVersion: 3 }],
  ['workspace/workspace-ui-v1', { name: 'panel',       apiVersion: 4 }],
  ['enhancement/task-search-v1',{ name: 'search',      apiVersion: 2 }],
  ['runtime/ssh-node-v1',       { name: 'nodeRuntime', apiVersion: 1 }],
]);
export const adapterTypes = Object.freeze(Object.fromEntries(
  Array.from(adapters, ([key, spec]) => [spec.name, key.split('/')[1]])
));
export function matchesAdapter({ kind, capability, apiVersion }, name) {
  if (typeof kind !== 'string' || typeof capability !== 'string') return false;
  const spec = adapters.get(`${kind}/${capability}`);
  return !!spec && spec.name === name && spec.apiVersion === apiVersion;
}
export const groups = ['tools','workspaces','protocols','features','themes','ui','resources','providers'];
export const slots = ['shell.layout','shell.navigation','overview.layout','overview.widgets','tool.card','shell.status'];
const id = s => typeof s === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(s) && s.length <= 64 &&
  !Object.hasOwn(Object.prototype, s) && s !== 'core';
const label = s => typeof s === 'string' && s.trim() && s.length <= 512;
const list = (a, valid, min, max) => Array.isArray(a) && a.length >= min && a.length <= max &&
  a.every(valid) && new Set(a).size === a.length;
const leaf = s => typeof s === 'string' && s.split('.').length === 2 && s.split('.').every(id);
const asset = s => typeof s === 'string' && /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*\.json$/.test(s);
export const entryKey = (item, group, local) => [item.publisher,item.logicalId,group,local].join('/');
export function entries(item) {
  return Object.entries(item.contributes).flatMap(([group, values]) => values.map(value => {
    const local = value.id ?? value;
    const path = group + '/' + local;
    const override = item.entryOverrides?.[path];
    const category = override?.category ?? item.category;
    const aliases = item.translations?.categoryAliases?.[category];
    return { key:entryKey(item, group, local), path, category, ...(aliases?.length && {aliases}),
      domains:override?.domains ?? item.domains, outcome:override?.outcome ?? item.outcome };
  }));
}

export function validateAssets(assets) {
  const member = path => typeof path === 'string' && path.length <= 240 && path.toLowerCase() !== 'plugin.json' &&
    path.split('/').every(part => /^[a-z0-9_@-][a-z0-9_.@-]*$/i.test(part) && !part.endsWith('.') &&
      !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
  if (!assets || !list(assets.files,member,1,149) || new Set(assets.files.map(f=>f.toLowerCase())).size !== assets.files.length ||
      !list(assets.web,f=>assets.files.includes(f) && !/^(server\/|package\.json$)/i.test(f) &&
        /\.(?:m?js|css|json|wasm|onnx|woff2?|png|webp)$/.test(f),0,149)) throw Error('插件资源声明无效。');
}

// External service calls always resolve a rule within one signed entry.
// Grouping identical rules keeps policy files readable without wildcards.
export function serviceActions(item, table = {}) {
  const rules = new Map();
  const fail = field => { throw Error(item.id + ': invalid service.actions.' + field); };
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  const entries = new Set([
    ...(item.contributes.workspaces ?? []).map(key => 'workspaces/' + key),
    ...(item.sessionProfiles ?? []).filter(profile => profile.kind === 'display').map(p => 'protocols/' + p.slot),
  ]);
  const grants = new Set((item.permissions ?? []).map(p => p.id));
  function add(entry, action, rule) {
    const key = entry + '/' + action;
    if (!entries.has(entry) || !id(action) || rules.has(key) || rules.size >= 512 || !object(rule)) fail(key);
    const { surfaces, write, scope, maxBytes, methods = ['POST'], anyPermission = [], permission: required, ...unknown } = rule;
    if (Object.keys(unknown).length) fail(key);
    const permission = Array.isArray(required) ? required : [required];
    if (!list(surfaces,s => ['desktop','portal','cli','service','plugin','anonymous'].includes(s),1,6) ||
        !list(permission,p => p === 'enabled' || grants.has(p),1,32) ||
        !list(anyPermission,p => grants.has(p) && !permission.includes(p),0,32) ||
        !['own','shared'].includes(scope) || typeof write !== 'boolean' ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16_100_000) fail(key);
    const anonymous = surfaces.includes('anonymous');
    if (anonymous ? !item.service?.publicRoute || action !== 'public' || surfaces.length !== 1 || !rule.methods ||
          permission.length !== 1 || permission[0] !== 'enabled' || anyPermission.length || scope !== 'shared'
        : action === 'public' || (action === 'command' && (surfaces.length !== 1 || surfaces[0] !== 'cli')) ||
          (write && surfaces.some(s => s === 'portal' || s === 'plugin') &&
            !permission.some(p => grants.has(p)) && !anyPermission.length)) fail(key);
    if (entry.startsWith('protocols/')) {
      const slot = entry.split('/')[1];
      const local = item.sessionProfiles?.find(p => p.slot === slot)?.localRoutes;
      const remote = item.portalAccess?.find(link => link.group === 'protocols' && link.slot === slot &&
        link.operations && Object.hasOwn(link.operations, action));
      if (!surfaces.every(s => s === 'desktop' ? local?.includes(action) : s === 'portal' && remote)) fail(key);
    }
    const allowed = anonymous ? ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'] : ['POST','GET'];
    if (!list(methods,method => allowed.includes(method),1,allowed.length) ||
        !anonymous && (write && methods.includes('GET') || !methods.includes('POST'))) fail(key);
    rules.set(key, Object.freeze({ entry, id: action, write, scope, maxBytes,
      surfaces: Object.freeze([...surfaces]), methods: Object.freeze([...methods]),
      permission: Object.freeze([...permission]), anyPermission: Object.freeze([...anyPermission]) }));
  }
  if (!item.service || !object(table)) fail('table');
  for (const [entry, groups] of Object.entries(table)) {
    if (!entries.has(entry) || !object(groups) || !Object.keys(groups).length) fail(entry);
    for (const [actions, rule] of Object.entries(groups)) for (const action of actions.split(' ')) add(entry, action, rule);
  }
  for (const { entry, id: action, ...rule } of item.actions ?? []) {
    if (entries.has(entry)) add(entry, action, rule);
  }
  if (!rules.size) fail('missing');
  for (const entry of entries) {
    if (![...rules.values()].some(rule => rule.entry === entry)) fail(entry);
    if (entry.startsWith('workspaces/')) {
      if (item.service.publicRoute && !rules.has(entry + '/public')) fail(entry + '/public');
      if (item.service.resources && !rules.has(entry + '/workspace-resources')) fail(entry + '/workspace-resources');
    }
  }
  for (const profile of item.sessionProfiles ?? []) if (profile.kind === 'display') {
    for (const action of profile.localRoutes) {
      const key = 'protocols/' + profile.slot + '/' + action;
      if (!rules.get(key)?.surfaces.includes('desktop')) fail(key);
    }
  }
  for (const link of item.portalAccess ?? []) if (link.group === 'protocols') {
    for (const [action, operation] of Object.entries(link.operations ?? {})) {
      const key = 'protocols/' + link.slot + '/' + action;
      const rule = rules.get(key);
      if (!rule?.surfaces.includes('portal') || operation.maxBytes !== undefined && rule.maxBytes !== operation.maxBytes ||
          !link.grants.filter(p => grants.has(p)).every(p => rule.permission.includes(p))) fail(key);
    }
  }
  return rules;
}

export function validateDeclaration(item) {
  const check = (ok, field) => { if (!ok) throw Error(item.id + ': invalid ' + field); };
  check(item.format === 2 && id(item.id) && id(item.logicalId) && id(item.publisher), 'identity');
  check(leaf(item.category) && /^\d+\.\d+$/.test(item.taxonomyVersion), 'category/taxonomyVersion');
  check(list(item.domains,id,1,3) && list(item.tags ?? [],id,0,5) && label(item.outcome), 'domains/tags/outcome');
  check(item.contributes && typeof item.contributes === 'object', 'contributes');
  if (item.assets !== undefined) validateAssets(item.assets);
  const passive = ['theme','ui'].includes(item.kind);
  if (passive) {
    check(item.apiVersion === 1 && item.capability === item.kind + '-v1', 'apiVersion');
    for (const k of ['client','service','desktop','actions','permissions','panels','collaboration','tools','provides','assets'])
      check(item[k] === undefined,k);
  }
  for (const [group,values] of Object.entries(item.contributes)) {
    const objects = ['themes','ui'].includes(group);
    check(groups.includes(group) && Array.isArray(values) && values.length <= 128 && passive === objects, group);
    check(list(values.map(v=>objects?v?.id:v),id,0,128),'contributes.' + group);
    if (objects) for (const v of values) {
      check(label(v.name) && list(v.surfaces,s=>['desktop','portal','transfer'].includes(s),1,3),group + '.surfaces');
      if (group === 'themes') check(item.kind === 'theme' && v.id !== 'default' && v.tokensVersion === 1 && asset(v.light) && asset(v.dark),group);
      else check(item.kind === 'ui' && slots.includes(v.slot) && v.layoutVersion === 1 && asset(v.layout) &&
        (v.slot==='overview.widgets' ? ['history','favorites'].includes(v.read) : v.read===undefined) &&
        v.mode === (['overview.widgets','shell.status'].includes(v.slot)?'append':'replace'),group);
    }
  }
  if (item.themePreviews !== undefined) {
    const themes=item.contributes.themes;
    check(item.kind==='theme' && Array.isArray(themes) && Array.isArray(item.themePreviews) &&
      item.themePreviews.length===themes.length,'themePreviews');
    item.themePreviews.forEach((sample,index)=>{
      check(sample?.id===themes[index].id && Object.keys(sample).length===3,'themePreviews.id');
      for (const mode of ['light','dark']) {
        const values=sample[mode];
        check(values && Object.keys(values).every(k=>previewColors.includes(k)),'themePreviews.'+mode);
        validateTokens(values);
      }
    });
  }
  const paths = new Set(entries(item).map(e=>e.path));
  check(paths.has(item.primaryEntry),'primaryEntry');
  const offers = item.provides ?? [], dependencies = item.requires ?? [];
  check(Array.isArray(offers) && Array.isArray(dependencies), 'capabilities');
  const version = v => Number.isSafeInteger(v) && v >= 1 && v <= 65535;
  check(list(offers.map(p=>p.id),id,0,64) && offers.every(p=>version(p.version)), 'provides');
  check(list(dependencies.map(r=>r.id),id,0,64), 'requires');
  for (const r of dependencies) {
    check(version(r.min) && version(r.max) && r.min <= r.max && typeof r.optional === 'boolean' &&
      !offers.some(p=>p.id === r.id), 'requires.' + r.id);
    if (r.optional) check(!passive && list(r.entries,k=>paths.has(k) && k !== item.primaryEntry &&
      /^(?:tools|workspaces)\//.test(k),1,128), 'requires.entries');
    else check(r.entries === undefined, 'requires.entries');
  }

  for (const [key,o] of Object.entries(item.entryOverrides ?? {})) {
    check(paths.has(key) && key !== item.primaryEntry && Object.keys(o).every(k=>['category','domains','outcome'].includes(k)) &&
      (o.category === undefined || leaf(o.category)) && (o.domains === undefined || list(o.domains,id,1,3)) &&
      (o.outcome === undefined || label(o.outcome)), 'entryOverrides.' + key);
  }
  const current = new Set(entries(item).map(e=>e.category));
  for (const [category, aliases] of Object.entries(item.translations?.categoryAliases ?? {}))
    check(current.has(category) && list(aliases, key=>leaf(key) && !current.has(key),1,64),'categoryAliases');
  if (item.configGuide !== undefined) {
    const plain = (value, limit) => label(value) && value.length <= limit &&
      !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value);
    const safe = name => !Object.hasOwn(Object.prototype, name) && /^[a-z0-9*][a-z0-9_.*-]{0,80}\/?$/i.test(name) && !name.includes('..');
    check(list(item.configGuide, g => g && id(g.folder) && plain(g.title, 80) &&
      Object.keys(g).every(k => ['folder','title','files','restoreNotice'].includes(k)) &&
      (g.restoreNotice === undefined || plain(g.restoreNotice, 240)) &&
      g.files && typeof g.files === 'object' && !Array.isArray(g.files) &&
      list(Object.keys(g.files), k => safe(k) && plain(g.files[k], 240), 1, 24), 1, 8) &&
      new Set(item.configGuide.map(g=>g.folder)).size === item.configGuide.length, 'configGuide');
  }
  if(item.featureViews!==undefined) {
    check(item.kind==='workspace' && list(item.featureViews,view=>
      view?.mount==='terminal.toolbar' && id(view.slot) && item.contributes.features?.includes(view.slot) &&
      typeof view.component==='string' && /^[A-Z][a-zA-Z0-9]{0,79}$/.test(view.component) &&
      Object.keys(view).every(k=>['mount','slot','component'].includes(k)),1,12),'featureViews');
    const keys=item.featureViews.map(view=>view.slot);
    check(new Set(keys).size===keys.length,'featureViews.slot');
    if(Array.isArray(item.portalAccess)) for(const rule of item.portalAccess) {
      if(rule?.group==='features' && keys.includes(rule.slot))
        check(rule.section==='lan-hosts' && Array.isArray(rule.grants) && rule.grants.includes('terminal'),'featureViews.terminal');
    }
  }
  if (item.sessionProfiles!==undefined) {
    check(list(item.sessionProfiles,s=>id(s?.slot),1,12) && new Set(item.sessionProfiles.map(s=>s.slot)).size===item.sessionProfiles.length,'sessionProfiles');
  }
  for (const s of item.sessionProfiles ?? []) {
    check(s.tips===undefined || list(s.tips,label,1,6),'sessionProfile.tips');
    const port=n=>Number.isInteger(n)&&n>0&&n<=65535;
    const display=s.kind==='display';
    check(s.secondary===undefined || display && s.launch && ['win32','linux','darwin'].includes(s.secondary?.platform),'sessionProfile.secondary');
    check(!passive && item.contributes.protocols?.includes(s.slot) &&
      (display ? item.kind==='workspace' && item.service && list(s.localRoutes,id,1,32) &&
        /^[A-Z][A-Za-z0-9]{0,63}$/.test(s.dialog) &&
        (s.launch ? s.localRoutes.includes(s.launch) : /^[A-Z][A-Za-z0-9]{0,63}$/.test(s.component)) &&
        (s.displayNumbers===undefined || Number.isInteger(s.displayNumbers) && s.displayNumbers>0 && s.displayNumbers<=100 && s.port+s.displayNumbers<=65536) &&
        (s.passwordLabel===undefined || label(s.passwordLabel)) &&
        s.login===undefined : ['protocol','driver'].includes(item.kind) && ['terminal','files','device'].includes(s.kind) &&
        s.passwordLabel===undefined && s.localRoutes===undefined && s.launch===undefined && s.dialog===undefined && s.component===undefined && s.displayNumbers===undefined) && label(s.title) && label(s.detail) && label(s.name) &&
      (s.kind==='device' ? s.port===0 && label(s.addressHint) && !s.login : port(s.port)) &&
      (s.login===undefined || label(s.login?.user) && label(s.login.passwordLabel)),'sessionProfile');
    const keys=new Set();
    check(list(s.fields,f=>{
      if(!f || !/^[a-z][a-zA-Z0-9]{0,47}$/.test(f.key) || Object.hasOwn(Object.prototype,f.key) ||
        ['password','secret','privateKey','keyPath','address','port','user','mode'].includes(f.key) ||
        keys.has(f.key) || !label(f.label) || f.identity!==undefined && typeof f.identity!=='boolean') return false;
      keys.add(f.key);
      if(f.portOverride!==undefined && (!port(f.portOverride?.port) || s.kind==='device' ||
         !Array.isArray(f.choices) || !f.choices.some(c=>c?.value===f.portOverride.value))) return false;
      if(f.choices!==undefined) return list(f.choices,c=>label(c?.label) &&
        typeof c.value===typeof f.default && (label(c.value)||Number.isSafeInteger(c.value)),1,64) &&
        new Set(f.choices.map(c=>c.value)).size===f.choices.length && f.choices.some(c=>c.value===f.default);
      if(typeof f.default==='number') return [f.min,f.max,f.default].every(Number.isSafeInteger) && f.min<=f.default && f.default<=f.max;
      return typeof f.default==='string' && Number.isInteger(f.maxLength) && f.maxLength>0 && f.maxLength<=4096 &&
        f.default.length<=f.maxLength && (f.placeholder===undefined || label(f.placeholder));
    },0,32) && s.fields.filter(f=>f.portOverride).length<=1 &&
      (s.summary===undefined || keys.has(s.summary?.key)&&label(s.summary.unit)), 'sessionProfile.fields');
  }
  if (item.portalAccess!==undefined) {
    check(!passive && list(item.portalAccess,a=>
      ['features','protocols'].includes(a?.group) && item.contributes[a.group]?.includes(a.slot) &&
      id(a.section) && list(a.grants,id,0,32) && list(a.routes,id,0,32),1,64),'portalAccess');
    for (const rule of item.portalAccess) if (rule.operations!==undefined) {
      check(rule.group==='protocols' && item.service && rule.grants.length>0 && rule.operations &&
        !Array.isArray(rule.operations) && typeof rule.operations==='object' &&
        Object.entries(rule.operations).every(([key,operation])=>rule.routes.includes(key) &&
          ['json','text','binary','upload'].includes(operation?.mode) &&
          (operation.mode==='upload' ? operation.maxBytes===undefined : Number.isSafeInteger(operation.maxBytes) &&
          operation.maxBytes>0 && operation.maxBytes<=16100000) &&
          (operation.audit===undefined || typeof operation.audit==='boolean') &&
          (operation.grants===undefined || list(operation.grants,id,0,16))), 'portalAccess.operations');
    }
    const routes=item.portalAccess.flatMap(a=>a.routes.map(r=>a.section+'/'+r));
    check(new Set(routes).size===routes.length,'portalAccess.routes');
  }
  const permissions = item.permissions ?? [], actions = item.actions ?? [];
  check(list(permissions.map(p=>p.id),id,0,128) && permissions.every(p=>p.id !== 'enabled' && label(p.label) &&
    ['read','write','destructive'].includes(p.risk) &&
    (p.presets === undefined || (p.risk === 'write' && list(p.presets, v=>v==='edit' || v==='collab',1,2)))), 'permissions');
  for (const rule of item.portalAccess ?? []) {
    if(rule.group!=='protocols' || rule.section!=='lan-hosts') continue;
    const assigned=[...rule.grants,...Object.values(rule.operations ?? {}).flatMap(op=>op.grants ?? [])];
    const reserved=['terminal','files','edit','wake','discover','diagnose'];
    check(assigned.every(key=>{
      const declaration=permissions.find(p=>p.id===key);
      return reserved.includes(key) ? !declaration : !!declaration && (declaration.detail===undefined || label(declaration.detail));
    }),'portalAccess.grants');
  }
  check(list(actions.map(a=>a.id),id,0,128),'actions');
  for (const a of actions) check(permissions.some(p=>p.id === a.permission) && paths.has(a.entry) &&
    list(a.surfaces,s=>['desktop','portal','cli','service','plugin'].includes(s),1,5) &&
    ['own','shared'].includes(a.scope) && typeof a.write === 'boolean' &&
    Number.isSafeInteger(a.maxBytes) && a.maxBytes > 0 && a.maxBytes <= 1048576, 'actions.' + a.id);
  for (const e of item.desktop ?? []) {
    if (e.auditLabels !== undefined) {
      const labels = e.auditLabels;
      check(e.group === 'workspaces' && labels && typeof labels === 'object' && !Array.isArray(labels) &&
        list(Object.keys(labels), id, 1, 128) && Object.values(labels).every(s => label(s) && !/[\r\n]/.test(s)), 'auditLabels');
    }
    if (e.shortcuts!==undefined) check(e.group==='workspaces' && list(e.shortcuts,s=>
      id(s?.from) && s.from!==e.id && ['create','open'].includes(s.action) && label(s.label) &&
      (s.action!=='create' || permissions.some(p=>p.id===s.permission)) &&
      (s.prefix===undefined || (s.action==='open' && /^[a-z0-9:-]{1,64}$/.test(s.prefix))),1,16),'shortcuts');
    if (e.invitePaths!==undefined) check(e.group==='workspaces' && list(e.invitePaths,r=>
      id(r?.prefix) && ['uuid','ipv4'].includes(r.type),1,16),'invitePaths');
    if(e.statusText!==undefined)check(e.group==='workspaces' && label(e.statusText),'statusText');
    if(e.relatedFrom!==undefined)check(e.group==='workspaces' && list(e.relatedFrom,x=>id(x) && x!==e.id,1,32),'relatedFrom');
    if(e.aliases!==undefined)check(list(e.aliases,label,0,128),'aliases');
    if (e.analysis !== undefined) {
      const a=e.analysis;
      if (a?.table!==undefined) check(label(a.table?.label) && [a.table.columns,a.table.details].every(n=>Number.isInteger(n)&&n>0&&n<=128),'analysis.table');
      if (a?.largeFile!==undefined) check(typeof a.largeFile==='boolean','analysis.largeFile');
      check(e.group==='tools' && a && ['file','csv','svg','auto','sql','json','txt','md','xml'].includes(a.ext) &&
        (a.second===undefined || label(a.second)) &&
        (a.sampleTarget===undefined || (label(a.second) && typeof a.sampleTarget==='string' && a.sampleTarget.length<=65536)) &&
        (!e.fileView || a.ext==='file'),'analysis');
    }
    if (e.fileView !== undefined) check(e.group === 'tools' && item.capability === adapterTypes.worker &&
      ['compare-image','table'].includes(e.fileView), 'fileView');
    if (e.grants) check(list(e.grants.map(g=>g.key),k=>permissions.some(p=>p.id===k),0,128) &&
      e.grants.every(g=>label(g.label)&&label(g.detail)), 'grants');
    if (e.guide) check(e.guide.id===e.id && Array.isArray(e.guide.permissions) && Array.isArray(e.guide.related),
      'guide');
    const fields = e.fields ?? [];
    check(list(fields.map(f=>f.key),k=>typeof k === 'string' && /^[a-z][a-zA-Z0-9]{0,47}$/.test(k) && !Object.hasOwn(Object.prototype,k),0,64),'fields');
    for (const f of fields) {
      check(label(f.label) && typeof f.default === 'string' && f.default.length <= 512,'fields.'+f.key);
      if (f.entries) check(list(f.entries.map(pair=>pair[0]),label,1,64) &&
        f.entries.every(pair=>Array.isArray(pair) && pair.length === 2 && label(pair[1])) &&
        f.entries.some(pair=>pair[0] === f.default),'fields.entries');
      if (f.area!==undefined) check(['input','output','toolbar'].includes(f.area),'fields.area');
      if (f.hideWhen !== undefined) {
        const other = fields.find(x=>x.key === f.hideWhen?.key);
        check(other && other !== f && !other.hideWhen && other.entries?.some(([value])=>value===f.hideWhen.value),'fields.hideWhen');
      }
      if (f.min !== undefined || f.max !== undefined) check(!f.entries && [f.min,f.max,Number(f.default)].every(Number.isSafeInteger) &&
        f.default !== '' && f.min <= Number(f.default) && Number(f.default) <= f.max,'fields.range');
    }
  }
  return item;
}

// Evaluate only verified active revisions. Optional edges gate individual secondary entries.
// An inactive or corrupt supplier cannot satisfy a requirement through its cached catalog row.
export function resolveCapabilities(packages) {
  const offers = new Map(), blocked = new Map(), visiting = new Set(), done = new Set();
  for (const p of packages) for (const offer of p.format===2 ? p.provides ?? [] : []) {
    const existing = offers.get(offer.id);
    if (existing) {
      const reason = '能力冲突：' + offer.id;
      blocked.set(existing.provider.id,reason);
      blocked.set(p.id,reason);
    } else offers.set(offer.id,{provider:p,version:offer.version});
  }
  function provider(r) {
    const item = offers.get(r.id);
    if (item && r.min <= item.version && item.version <= r.max) return item.provider;
  }
  // An installed dependency chain can be as deep as the catalog. Keep
  // traversal state on the heap and propagate the first failed prerequisite.
  const stack = [];
  function enter(item) {
    visiting.add(item.id);
    stack.push({item, next:0, rules:item.format===2 ? item.requires ?? [] : []});
  }
  for (const root of packages) {
    if (done.has(root.id) || blocked.has(root.id)) continue;
    enter(root);
    while (stack.length) {
      const frame = stack.at(-1), p = frame.item;
      if (frame.next === frame.rules.length || blocked.has(p.id)) {
        visiting.delete(p.id);
        done.add(p.id);
        stack.pop();
        continue;
      }
      const r = frame.rules[frame.next];
      if (r.optional) { frame.next++; continue; }
      const owner = provider(r);
      if (!owner || blocked.has(owner.id)) {
        blocked.set(p.id, owner ? blocked.get(owner.id) :
          p.name + ' 需要能力 ' + r.id + '（接口版本 ' + r.min + '–' + r.max + '）。请先启用匹配的提供方。');
      } else if (visiting.has(owner.id)) {
        blocked.set(p.id, '循环依赖：' + [...visiting, owner.id].join(' → '));
      } else if (done.has(owner.id)) {
        frame.next++;
      } else enter(owner);
    }
  }
  const active = [];
  for (const p of packages) {
    if (blocked.has(p.id)) continue;
    const hidden = new Set();
    for (const r of p.format===2 ? p.requires ?? [] : []) {
      if (!r.optional) continue;
      const owner = provider(r);
      if (!owner || blocked.has(owner.id)) for (const key of r.entries) hidden.add(key);
    }
    if (!hidden.size) { active.push(p); continue; }
    const contributes = {...p.contributes};
    for (const group of ['tools','workspaces']) if (contributes[group])
      contributes[group] = contributes[group].filter(id=>!hidden.has(group+'/'+id));
    active.push({...p,contributes,tools:contributes.tools,
      desktop:p.desktop?.filter(e=>!hidden.has(e.group+'/'+e.id)),
      actions:p.actions?.filter(a=>!hidden.has(a.entry))});
  }
  return {active,blocked};
}

// Match all dimensions on one authorized entry. Platform variants count once.
export function filterCatalog(items, {categories=[],domains=[],visible=()=>true}={}) {
  const result = new Map();
  for (const item of items) {
    const key = item.publisher + '/' + item.logicalId;
    const matches = entries(item).filter(e=>visible(e.key) && (!categories.length || categories.includes(e.category) || e.aliases?.some(id=>categories.includes(id))) &&
      (!domains.length || e.domains.some(d=>domains.includes(d))));
    if (!matches.length) continue;
    if (!result.has(key)) result.set(key,{key,matches,packages:[]});
    result.get(key).packages.push(item);
  }
  return [...result.values()];
}

export function validateVariants(items) {
  const targets = new Map(), identities = new Map(), routeOwners = new Map(), grantOwners = new Map();
  for (const item of items) {
    validateDeclaration(item);
    const identity = item.publisher + '/' + item.logicalId;
    const signature = JSON.stringify([item.kind,item.primaryEntry,entries(item),item.portalAccess,item.sessionProfiles,item.featureViews,item.permissions]);
    for (const rule of item.portalAccess ?? []) {
      if(rule.group!=='protocols' || rule.section!=='lan-hosts') continue;
      for (const grant of [...rule.grants,...Object.values(rule.operations ?? {}).flatMap(op=>op.grants ?? [])]) {
        if(!item.permissions?.some(p=>p.id===grant)) continue;
        if(grantOwners.has(grant) && grantOwners.get(grant)!==identity) throw Error('portalAccess: duplicate grant '+grant);
        grantOwners.set(grant,identity);
      }
    }
    for (const rule of item.portalAccess ?? []) for (const route of rule.routes) {
      const key = rule.section+'/'+route;
      if(routeOwners.has(key) && routeOwners.get(key)!==identity) throw Error('portalAccess: duplicate operation '+key);
      routeOwners.set(key,identity);
    }
    if (identities.has(identity) && identities.get(identity) !== signature) throw Error(identity + ': conflicting contributions');
    identities.set(identity,signature);
    // Only the platforms already claimed by this logical plugin can conflict.
    const claimed = targets.get(identity) ?? new Set();
    targets.set(identity,claimed);
    for (const platform of item.platforms) {
      if (claimed.has(platform) || claimed.has('all') || (platform==='all' && claimed.size))
        throw Error(identity + '/' + platform + ': duplicate platform');
      claimed.add(platform);
    }
  }
}

// Only allow semantic colors. No arbitrary style strings, scripts or URLs.
const colors = new Set(('bg surface surface-raised soft text muted subtle line line-strong accent accent-hover accent-ink tint '+
  'syntax-key syntax-string syntax-number syntax-keyword syntax-type syntax-function focus selection disabled warning error '+
  'chart terminal-bg terminal-text').split(' '));
function luminance(hex) {
  return [1,3,5].reduce((sum,offset,i)=>{
    const c=parseInt(hex.slice(offset,offset+2),16)/255;
    return sum + [0.2126,0.7152,0.0722][i]*(c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
  },0);
}
const previewColors=['bg','surface','line','muted','text','accent','accent-ink','error','syntax-key'];
export function themePreview(tokens) {
  validateTokens(tokens);
  return Object.fromEntries(previewColors.filter(key=>Object.hasOwn(tokens,key)).map(key=>[key,tokens[key]]));
}
export function validateTokens(tokens) {
  for (const [key,value] of Object.entries(tokens)) {
    if (typeof value === 'string') {
      if (['panel-radius','control-radius','work-panel-radius'].includes(key) && /^(?:[0-9]|1[0-9]|2[0-4])px$/.test(value)) continue;
      if (key==='finish' && ['flat','plain','outline','translucent','raised','blend','double'].includes(value)) continue;
      if (key==='heading' && ['system','serif','compact'].includes(value)) continue;
    }
    if (!colors.has(key) || typeof value!=='string' || !/^#[a-f0-9]{6}$/i.test(value)) throw Error('Invalid token '+key);
  }
  for (const key of ['line','bg','surface','muted','text','accent','accent-ink']) if (!tokens[key]) throw Error('Missing token '+key);
  for (const [a,b] of [['bg','text'],['surface','text'],['surface','muted'],['accent','accent-ink']]) {
    const x=luminance(tokens[a]),y=luminance(tokens[b]);
    if ((Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)<4.5) throw Error('Insufficient contrast: '+a+'/'+b);
  }
  return tokens;
}
// Declarative, bounded trees. Children are required platform mounts, never executable markup.
const layoutShapes = Object.freeze({
  'shell.layout': ['frame', ['navigation','content','status'], ['left','right']],
  'shell.navigation': ['navigation', ['entries'], ['compact','spacious','top','floating']],
  'overview.layout': ['overview', ['search','actions'], ['columns','stack']],
  'overview.widgets': ['toolLinks', ['title','links'], ['history','favorites']],
  'tool.card': ['card', ['icon','title','description','actions'], ['accent','plain']],
  'shell.status': ['counter', ['label','value'], ['opened','running']],
});
export function validateLayout(entry,layout) {
  const invalid = () => { throw Error('Unsupported layout: '+entry.slot); };
  if (!Object.hasOwn(layoutShapes,entry.slot) || !layout || typeof layout!=='object' || Array.isArray(layout)) invalid();
  const [type,required,variants] = layoutShapes[entry.slot];
  const widget = type==='toolLinks';
  if (layout.component!==type || !variants.includes(layout.variant) ||
      Object.keys(layout).some(k=>!['component','variant','children',...(widget?['limit']:[])].includes(k)) ||
      !Array.isArray(layout.children) || layout.children.length!==required.length ||
      !required.every((name,i)=>layout.children[i]===name)) invalid();
  if (widget && (!Number.isInteger(layout.limit) || layout.limit<1 || layout.limit>8)) invalid();
  if (entry.read !== (widget ? layout.variant : undefined)) invalid();
  return layout;
}
