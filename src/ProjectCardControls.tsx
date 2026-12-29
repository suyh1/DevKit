import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Activity, AlertTriangle, CheckCircle2, ChevronDown, CircleX, Copy, ExternalLink, LoaderCircle, MoreHorizontal, Pencil, Plus, ShieldCheck, Trash2, Box, Server, Globe2, PanelsTopLeft, Link2, FileSearch } from 'lucide-react';
import type { Project, resolveProject } from '../shared/projects.mjs';
import ActionPopover from './ActionPopover';
import { MotionButton } from './Motion';
import type { Health } from './project-api';
import { ProjectOverview } from './ProjectOverview';
import { RelatedLink } from './related-workspaces';
import { ResourceLink } from './workspace-links';

type Entry = ReturnType<typeof resolveProject>;

export function ProjectAddress({ project, result, portal, repair }: {
  project: Project; result: Entry; portal: boolean; repair?: (missing: string[]) => void;
}) {
  const address = result.error || result.url;
  const warning = portal && result.localOnly ? '此地址指向访问者自己的电脑，共享服务请使用主机局域网 IP。' : '';
  return <div className="pc-address">
    <ActionPopover className="pc-address-details" label={`展开 ${project.name} 完整地址`} keepOpen
      trigger={<>
        <Link2 size={13}/><code className={result.error ? 'pc-invalid' : ''} title={address}>{address}</code>
        {warning && <span className="pc-local-warning" title={warning}><AlertTriangle size={13} />仅本机</span>}
        <ChevronDown size={13} />
      </>}>
      <strong>{project.name}</strong>
      <small>{[project.group,project.code].filter(Boolean).join(' · ')}</small>
      {project.description && <p>{project.description}</p>}
      <code tabIndex={0} className={result.error ? 'pc-invalid' : ''}>{address}</code>
      {warning && <small className="pc-invalid">{warning}</small>}
    </ActionPopover>
    {!!result.missingVariables.length && repair &&
      <button type="button" className="text-button pc-repair-variable"
        title={'填写缺少的变量：' + result.missingVariables.join('、')}
        onClick={() => repair(result.missingVariables)}>补齐变量</button>}
  </div>;
}

export function probeOutcome(result: Health) {
  const detail = result.status ? 'HTTP ' + result.status : result.error;
  return [result.state === 'online' ? '正常' : '异常', detail, result.elapsed + ' ms'].filter(Boolean).join(' · ');
}

// Anchor inside the toolbar: scrolling and card motion carry the tip with it.
// Clamp the bubble to this card but keep its arrow on the button.
function useProbePosition(visible: boolean) {
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const trigger = button.current, panel = tip.current;
    const bar = trigger?.parentElement;
    if (!visible || !trigger || !panel || !bar) return;
    const place = () => {
      const center = trigger.offsetLeft + trigger.offsetWidth / 2;
      const left = Math.max(0, Math.min(center - panel.offsetWidth / 2, bar.clientWidth - panel.offsetWidth));
      panel.style.left = left + 'px';
      panel.style.setProperty('--probe-arrow', (center - left) + 'px');
    };
    place();
    const observer = new ResizeObserver(place);
    for (const element of [bar, trigger, panel]) observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);
  return { button, tip };
}

export function ProjectProbe({ name, blocked, busy, probing, health, auto, single, error, onProbe, onStop }: {
  name: string; blocked: string; busy: boolean; probing: boolean; health?: Health;
  auto: boolean; single: boolean; error?: string; onProbe: () => void; onStop: () => void;
}) {
  const id = useId();
  // Only an intentional return to this result extends the automatic preview.
  const [hovered, setHovered] = useState<Health>();
  const [focused, setFocused] = useState<Health>();
  const [dismissed, setDismissed] = useState<Health>();
  const [pinned, setPinned] = useState<Health>();
  const visible = health
    ? health !== dismissed && (auto || hovered === health || focused === health || pinned === health)
    : single;
  const { button, tip } = useProbePosition(visible);
  const state = probing ? 'pending' : !health ? undefined : health.state === 'online' ? 'online' : 'error';
  const Icon = probing ? LoaderCircle : !health ? ShieldCheck : state === 'online' ? CheckCircle2 : CircleX;
  const hint = blocked || '由主机检测当前档案的项目入口';
  return <>
    <button ref={button} type="button" className="pc-probe" aria-label={'探活 ' + name}
      disabled={busy || !!blocked} aria-busy={probing} data-state={state}
      aria-describedby={visible ? id : undefined} title={!health && !visible ? '探活 · ' + hint : undefined}
      onPointerEnter={event => {
        if (event.pointerType !== 'touch' && health) { setDismissed(undefined); setHovered(health); }
      }}
      onPointerLeave={() => setHovered(undefined)}
      onFocus={event => {
        if (health && event.currentTarget.matches(':focus-visible')) { setDismissed(undefined); setFocused(health); }
      }}
      onBlur={event => {
        setFocused(undefined);
        if (!tip.current?.contains(event.relatedTarget)) setPinned(undefined);
      }}
      aria-expanded={health ? pinned === health : undefined}
      onKeyDown={event => { if (event.key === 'Escape' && health) { setDismissed(health); setPinned(undefined); } }}
      onClick={() => {
        if (!health) { onProbe(); return; }
        if (health === pinned) { setDismissed(health); setPinned(undefined); }
        else { setDismissed(undefined); setPinned(health); }
      }}>
      <Icon size={14} /><span>{probing ? '检测中' : health ? (health.state === 'online' ? health.elapsed + ' ms' : '异常') : '探活'}</span>
    </button>
    {visible && <div ref={tip} id={id} className="pc-probe-result" data-state={state ?? 'error'}
      role={probing ? 'status' : pinned && pinned === health ? 'group' : 'tooltip'} aria-live={single ? 'polite' : undefined}
      data-pinned={!!pinned && pinned === health}
      onBlur={event => { if (event.relatedTarget !== button.current) setPinned(undefined); }}
      onKeyDown={event => {
        if (event.key === 'Escape' && health) { button.current?.focus(); setDismissed(health); setPinned(undefined); }
      }}>
      {health ? <>
        <Icon size={14} />
        <span>{probeOutcome(health)}</span>
        <time dateTime={health.checkedAt}>{new Date(health.checkedAt).toLocaleTimeString()}</time>
        {pinned === health ? <button type="button" disabled={busy}
          onClick={() => { setPinned(undefined); onProbe(); }}>复查</button> : <small>主机检测</small>}
      </> : probing ? <>
        <span>主机检测中…</span>
        <button type="button" className="text-button" onClick={onStop}>停止检测</button>
      </> : <span>{error || '已停止检测'}</span>}
    </div>}
  </>;
}

export function ProjectCardContents({ project, profileId, profileName, result, canMonitor, busy, probe, open, copy, edit, duplicate, remove,
  toggle, portal, repair, selection }: {
  project: Project; profileId: string; profileName: string; result: Entry; canMonitor: boolean; busy: boolean;
  probe?: ReactNode; open: () => void; copy: () => void; toggle: () => void; portal: boolean;
  edit?: () => void; duplicate: () => void; remove: () => void;
  repair?: (missing: string[]) => void; selection?: ReactNode;
}) {
  const id = profileId + ':' + project.id;
  const ready = result.enabled && !result.error;
  const kind = project.resources?.jar ? 'service' : project.resources?.nginx ? 'gateway'
    : project.resources?.http ? 'api' : result.localOnly ? 'local' : 'web';
  const Icon = { service: Box, gateway: Server, local: PanelsTopLeft, api: Link2, web: Globe2 }[kind];
  // The identifier keeps a project's color stable as the result is sorted or filtered.
  let tone = 0;
  for (const c of project.code) tone = (tone * 31 + c.charCodeAt(0)) % 6;
  return <ProjectOverview project={project} profileId={profileId} profileName={profileName} url={result.url}>
    {overview => <>
      <div className="pc-card-identity">
        {selection || <span className="pc-project-icon" data-tone={tone}><Icon size={17}/></span>}
        <h3>
          <button type="button" className="pc-overview-trigger"
            title={project.name + ' · ' + project.code + ' · 运维总览'}
            aria-label={project.name + '，查看运维总览'}
            onClick={event => overview(event.currentTarget)}>{project.name}</button>
        </h3>
      </div>
      <ActionPopover className="pc-more" label={project.name + ' 更多操作'} triggerClassName="icon-button" trigger={<MoreHorizontal size={17}/>}>
        <small>{[project.group,project.code].filter(Boolean).join(' · ')}</small>
        <MotionButton variant="copy" type="button" className="pc-copy-address" aria-label={'复制 ' + project.name + ' 地址'}
          disabled={!!result.error} onClick={copy}><Copy size={15} />复制最终地址</MotionButton>
        <div data-keep-open><ResourceLink compact page="projects" id={id} /></div>
        {edit && <>
          <button className="pc-edit" type="button" aria-label={'编辑 ' + project.name} disabled={busy} onClick={edit}><Pencil size={15}/>编辑项目</button>
          <button type="button" disabled={busy} onClick={duplicate}><Plus size={15}/>复制定义</button>
        </>}
        <button type="button" onClick={e => overview(e.currentTarget.closest('.pc-more')!.querySelector('button')!)}>
          <FileSearch size={15}/>运维总览
        </button>
        {canMonitor && <RelatedLink project={{ name: project.name, id }} page="monitor" id={'source:projects:' + id}>
          <Activity size={15}/>关联监控
        </RelatedLink>}
        {edit && <button className="pc-delete" type="button" aria-label={'删除 ' + project.name}
          disabled={busy} onClick={remove}><Trash2 size={15}/>删除项目</button>}
      </ActionPopover>
      <ProjectAddress project={project} result={result} portal={portal} repair={repair} />
      <div className="pc-card-actions" role="group" aria-label={project.name + ' 操作'}>
        {!edit && portal ? <>
          <code className="pc-entry-code" title={project.code}>{project.code}</code>
          {!result.enabled && <small className="pc-status">已停用</small>}
        </> : <button className={'pc-status' + (result.enabled ? ' enabled' : '')}
          disabled={busy || !edit}
          aria-label={edit ? `${result.enabled ? '停用' : '启用'} ${project.name}（仅当前档案）` : undefined}
          onClick={toggle}>{result.enabled ? '已启用' : '已停用'}</button>}
        {probe}
        {ready ? <button type="button" className="pc-open" aria-label={'打开入口 ' + project.name}
          title={'打开入口 · ' + result.url} onClick={open}><ExternalLink size={14}/><span>打开</span></button> :
          <button type="button" className="pc-open pc-inspect" aria-label={'查看 ' + project.name}
            title={result.error || '已停用，查看项目信息'} onClick={e => overview(e.currentTarget)}><FileSearch size={14}/><span>查看</span></button>}
      </div>
    </>}
  </ProjectOverview>;
}
