import FloatingDetails from './FloatingDetails';
import { Modal } from './project-components';
import { useCardLight } from './tool-card-motion';
import { useEffect, useState, useRef } from 'react';
import { type Project, projectResourceIds, changeProjectResource, resourceLimit } from '../shared/projects.mjs';
import './project-resources.css';
import { BentoGrid, BentoGridItem } from '../build/ui-sources/bento-grid';
import { workspaceSearch, type WorkspaceResult } from './workspace-links';
import { RelatedLink } from './related-workspaces';
import { remoteAccess, canReadWorkspaceLogs } from './workspace-remote';
import { monitorRequest, type MonitorState } from './monitor-api';
import { jarRequest, type JarState, type JarStatus } from './jar-api';
import { nginxRequest, type NginxState, type NginxStatus } from './nginx-api';
import { apiLibrary } from './api-library';
import Skeleton from './Skeleton';
import './workbench-extensions.css';

const modules = ['http', 'jar', 'nginx', 'monitor'] as const;
type Module = (typeof modules)[number];
const labels = { http: 'API 项目', jar: '应用服务', nginx: 'Nginx 实例', monitor: '监控项' };
const allowed = (module: Module) => !remoteAccess() || !!remoteAccess()?.services?.[module]?.enabled;

export function ResourceFields({
  project,
  change,
}: {
  project: Project;
  change: (value: NonNullable<Project['resources']>) => void;
}) {
  const [open, setOpen] = useState(false),
    [loading, setLoading] = useState(false);
  const [items, setItems] = useState<WorkspaceResult[]>([]);
  const [partial, setPartial] = useState(false);
  const [revision, retry] = useState(0);
  const [filter, setFilter] = useState('');
  const access = modules.filter(allowed).join(',');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let live = true;
    setLoading(true);
    setItems([]);
    setPartial(false);
    void workspaceSearch(
      modules.filter(allowed),
      (rows) => {
        if (live) setItems((all) => [...all, ...rows.filter((row) => row.id)]);
      },
      true, controller.signal,
    ).then(results => {
      if (live) setPartial(results.some(item => item.status === 'rejected'));
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => {
      live = false;
      controller.abort();
    };
  }, [open, revision, access]);
  return (
    <FloatingDetails className="devkit-panel" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>关联运维资源 · 已选 {modules.filter(allowed).reduce((count,module) =>
        count + projectResourceIds(project.resources,module).length,0)}</summary>
      {loading && <small>正在读取可用资源…</small>}
      {partial && <p role="status">部分资源读取失败，已有选择将保留。
        <button type="button" className="text-button" onClick={() => retry(x => x + 1)}>重试</button></p>}
      <div className="devkit-fields">
        {(['http','monitor'] as const).filter(allowed).map(module => {
          const id = project.resources?.[module] || '';
          const choices = items.filter(row => row.page === module);
          return <label key={module}>{labels[module]}
            <select value={id} onChange={e=>{
              const next = {...project.resources};
              if(e.target.value) next[module]=e.target.value;
              else delete next[module];
              change(next);
            }}>
              <option value="">未关联</option>
              {id&&!choices.some(row=>row.id===id)&&<option value={id}>{loading?'正在读取':'当前不可用'}</option>}
              {choices.map(row=><option key={row.id} value={row.id}>{row.label} · {row.detail}</option>)}
            </select>
          </label>
        })}
      </div>
      {(['jar','nginx'] as const).some(allowed) && <label className="pc-link-filter">查找服务或主机
        <input type="search" placeholder="名称、路径或主机" value={filter} onChange={e=>setFilter(e.target.value)} />
      </label>}
      {(['jar','nginx'] as const).filter(allowed).map(module=>{
        const selected=projectResourceIds(project.resources,module);
        const choices=items.filter(row=>row.page===module && row.id);
        const byId = new Map(choices.map(row=>[row.id!,row]));
        const ids = Array.from(new Set([...byId.keys(),...selected]));
        const matched=ids.filter(id=>{
          const item=byId.get(id);
          return !item||[item.label,item.detail,item.host].join(' ').toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase());
        });
        return <fieldset key={module} className="pc-link-group">
          <legend>{labels[module]} · 已选 {selected.length} / {resourceLimit}</legend>
          <div className="pc-link-list">
           {matched.map(id=>{
             const item=byId.get(id);
             const checked=selected.includes(id);
             return <label key={id}>
               <input type="checkbox" checked={checked} disabled={!checked&&selected.length>=resourceLimit}
                onChange={e=>change(changeProjectResource(project.resources,module,id,e.target.checked))}/>
               <span>{item?.label || (loading?'正在读取':'原关联暂不可用')}<small>{item?.detail || '取消勾选可解除关联'}</small></span>
             </label>;
           })}
           {!loading&&!matched.length&&<small>{filter?'没有匹配项，清空搜索可显示全部。':'暂无可关联的资源。'}</small>}
          </div>
        </fieldset>;
      })}
    </FloatingDetails>
  );
}

type Card = { module: Module; failed?: boolean; staleAt?: string; id: string; name: string; detail: string; fault?: string; host?: string; hostId?: string; unavailable?: boolean; abnormal?: boolean };
const states: Record<string, string> = {
  running: '运行中',
  stopped: '已停止',
  exited: '已退出',
  up: '正常',
  down: '故障',
  pending: '待确认',
  paused: '已暂停',
  maintenance: '维护中',
  unknown: '待确认',
  stale: '已过期',
};
export function ProjectOverview({
  project,
  profileId,
  profileName,
  url,
  children,
}: {
  project: Project;
  profileId: string;
  profileName: string;
  url: string;
  children: (show: (trigger: HTMLButtonElement) => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(false);
  const access = modules.filter(allowed).join(',');
  const [snapshot, setSnapshot] = useState<{
    projectId: string; links: Project['resources']; profileId: string; access: string; cards: Card[]; readAt: string;
  }>();
  // Keep the old timestamp during a manual refresh only. A different
  // selection or authorization scope must never inherit the old cards.
  const current = snapshot?.projectId === project.id && snapshot.links === project.resources && snapshot.profileId === profileId
    && snapshot.access === access ? snapshot : undefined;
  const cards = current?.cards ?? [];
  const grid = useRef<HTMLDivElement>(null);
  useCardLight(grid, open && !loading && cards.length > 0, '[data-resource-card]');
  const trigger = useRef<HTMLButtonElement>(null);
  const origin = { name: project.name, id: profileId + ':' + project.id, opener: trigger.current };
  const links = project.resources;
  const restoreCard = useRef('');
  const groups = new Map<string,Card[]>();
  for(const card of cards) {
    if(!allowed(card.module)) continue;
    const key=card.hostId??'';
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(card);
  }
  useEffect(()=>{
    if (!open || loading || !grid.current || !restoreCard.current) return;
    const key=restoreCard.current;
    restoreCard.current='';
    const el=Array.from(grid.current.querySelectorAll<HTMLElement>('[data-resource-card]')).find(node=>node.dataset.resourceCard===key);
    const target=el?.querySelector('button')??el;
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest'});
  },[open,loading,cards]);
  useEffect(() => {
    if (!open) { setSnapshot(undefined); return; }
    let live = true;
    setLoading(true);
    async function load(module: Module): Promise<Card[]> {
      const [id] = projectResourceIds(links,module);
      if (!allowed(module) || (!id && module !== 'monitor')) return [];
      if (module === 'monitor') {
        const state = await monitorRequest<MonitorState>('get');
        const cards = state.monitors
          .filter(
            (m) =>
              m.id === id ||
              (m.source?.type === 'project' &&
                m.source.profileId === profileId &&
                m.source.projectId === project.id),
          )
          .map((m) => ({
            module,
            id: m.id,
            name: m.name,
            detail: states[m.state] || m.state,
            fault:
              m.incidents[0] &&
              new Date(m.incidents[0].start).toLocaleString() + ' · ' + m.incidents[0].detail,
          }));
        if (id && !cards.some((c) => c.id === id))
          return [...cards, { module, id, name: labels[module], detail: '已移除或无权查看', unavailable: true }];
        return cards;
      }
      if (!id) return [];
      if (module === 'http') {
        const api = (await apiLibrary('get-library')).state.projects.find((item) => item.id === id);
        return [
          {
            module,
            id,
            name: api?.name || labels[module],
            detail: api ? api.endpoints.length + ' 个接口' : '已移除或无权查看', unavailable: !api,
          },
        ];
      }
      const byHost = new Map<string,string[]>();
      for(const key of projectResourceIds(links,module)){
        const hostId = key.includes(':') ? key.split(':')[0] : '';
        if(!byHost.has(hostId)) byHost.set(hostId,[]);
        byHost.get(hostId)!.push(key);
      }
      const entries=[...byHost.entries()];
      const results:Card[][]=[];
      let cursor=0;
      async function read(){
        while(live && cursor<entries.length){
          const index=cursor++;
          const [hostId,ids]=entries[index];
          const scope = hostId ? {scope:'inventory-host',hostId} : {scope:'inventory-local'};
          const fallback = hostId?'远程主机':window.devkitDesktop?'本机':'共享主机';
          try {
            const inventory = module==='jar'?await jarRequest<JarState>('get',scope):await nginxRequest<NginxState>('get',scope);
            if(!live)return;
            const statuses = await (module==='jar'?jarRequest<JarStatus[]>('statuses',scope):nginxRequest<NginxStatus[]>('statuses',scope)).catch(()=>[]);
            const host=inventory.groups?.find(g=>g.id===hostId)?.name||fallback;
            results[index]=ids.map(key=>{
              const instance=inventory.instances.find(item=>item.id===key);
              if(!instance)return {module,id:key,name:labels[module],detail:'已移除或当前不可用',host,hostId,unavailable:true};
              const state=statuses.find(item=>item.id===key)?.state;
              return {module,id:key,name:instance.name,host,hostId,failed:!state,detail:state?states[state]||'状态不可用':'状态读取失败或待确认',abnormal:state==='exited'||state==='unknown'||!state};
            });
          } catch {
            results[index]=ids.map(key=>({module,id:key,name:labels[module],host:fallback,hostId,unavailable:true,failed:true,detail:'读取失败，请刷新重试'}));
          }
        }
      }
      await Promise.all(Array.from({length:Math.min(3,entries.length)},read));
      return results.flat();
    }
    void Promise.all(
      modules.map((module) =>
        load(module).catch(() => [
          { module, id: projectResourceIds(links,module)[0] || '', name: labels[module], failed:true, detail: '读取失败，请刷新重试', unavailable: true },
        ]),
      ),
    ).then((all) => {
      if (live) {
        const readAt = new Date().toLocaleTimeString();
        // A failed desktop refresh may keep its last status, clearly dated.
        // Never carry data across projects, scopes or a change of visitor rights.
        const next = all.flat().map(card => {
          if (!card.failed || remoteAccess() || !current) return card;
          const prior = current.cards.find(old => old.id === card.id && old.module === card.module);
          if (!prior || prior.unavailable && !prior.staleAt) return card;
          return { ...card, detail: prior.detail, staleAt: prior.staleAt || current.readAt, abnormal:true };
        });
        setSnapshot({ projectId: project.id, links, profileId, access, cards: next, readAt });
        setLoading(false);
      }
    });
    return () => {
      live = false;
    };
  }, [open, revision, links, profileId, project.id, access]);
  return (
    <>
      {children(button => { trigger.current = button; setOpen(true); })}
      {open && (
        <Modal wide description={profileName + ' · ' + project.code + (project.enabled ? ' · 已启用' : ' · 已停用')} title={project.name + ' · 运维总览'} close={() => setOpen(false)}>
          <div className="devkit-panel pc-resource-panel">
            <div className="pc-resource-heading">
              <p>{url || '入口地址待配置'}</p>
              {current && <small role="status">{current.readAt} · {cards.filter(card => card.abnormal || card.unavailable || card.detail === '故障').length} 项异常或待核对</small>}
              <button className="text-button" disabled={loading} onClick={() => setRevision((r) => r + 1)}>
                {loading ? '正在刷新…' : '刷新运行状态'}
              </button>
            </div>
            {!current ? (
              <Skeleton kind="list" label="读取关联资源…" />
            ) : (
              <div ref={grid} aria-busy={loading}>
              <BentoGrid className="devkit-bento pc-resource-groups">
                {[...groups.entries()].map(([hostId,list])=>{
                  const host=list.find(item=>item.host)?.host||(window.devkitDesktop?'本机':'共享主机');
                  const problems=list.filter(card=>card.abnormal||card.unavailable||card.detail==='故障').length;
                  return <BentoGridItem key={hostId} className="pc-resource-host"
                    title={<h3><span>{host}</span><span>{list.length} 项</span>
                      <span className={problems ? 'needs-review' : ''}>{problems} 项异常或待核对</span>
                      <small>读取于 {current.readAt}</small></h3>}
                    description={<div className="devkit-bento pc-resource-grid">
                    {list.map(card=>{
                      const identity=card.module+':'+card.id;
                      const restore=()=>{restoreCard.current=identity;setLoading(true);setOpen(true)};
                      const returnTo=(card.module==='jar'||card.module==='nginx')?{...origin,restore}:origin;
                      return <section tabIndex={-1} data-resource-card={identity} key={identity}
                        data-review={card.abnormal || card.unavailable || card.detail === '故障' || undefined}>
                        <strong>{card.name}</strong>
                        <small>{labels[card.module]}</small>
                        <p>{card.detail}</p>
                        {card.staleAt && <small className="pc-invalid">刷新失败 · 上次状态 {card.staleAt}</small>}
                        {card.fault && <p>最近故障 · {card.fault}</p>}
                        {card.id && !card.unavailable && (
                          <RelatedLink project={returnTo} onOpen={()=>setOpen(false)} page={card.module} id={card.id}>
                            打开{labels[card.module]}
                          </RelatedLink>
                        )}
                        {(card.module==='jar'||card.module==='nginx')&&card.id&&!card.unavailable&&canReadWorkspaceLogs(card.module)&&(
                          <RelatedLink project={returnTo} onOpen={()=>setOpen(false)} page="logs" id={'instance:'+card.id}>
                            查看日志
                          </RelatedLink>
                        )}
                      </section>;
                    })}
                    </div>} />;
                })}
                {!groups.size&&<p>暂无可查看的关联资源。</p>}
              </BentoGrid>
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
