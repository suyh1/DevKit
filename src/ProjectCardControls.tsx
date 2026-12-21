import type { ReactNode } from 'react';
import { Activity, AlertTriangle, CheckCircle2, ChevronDown, CircleX, Copy, ExternalLink, LoaderCircle, MoreHorizontal, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type { Project, resolveProject } from '../shared/projects.mjs';
import ActionPopover from './ActionPopover';
import { MotionButton } from './Motion';
import type { Health } from './project-api';
import { RelatedLink } from './related-workspaces';
import { ResourceLink } from './workspace-links';

type Entry = ReturnType<typeof resolveProject>;

export function ProjectAddress({ project, result, portal, repair, children }: {
  project: Project; result: Entry; portal: boolean; repair?: (missing: string[]) => void;
  children?: ReactNode;
}) {
  const address = result.error || result.url;
  const warning = portal && result.localOnly ? '此地址指向访问者自己的电脑，共享服务请使用主机局域网 IP。' : '';
  return <div className="pc-address">
    <ActionPopover className="pc-address-details" label={`展开 ${project.name} 完整地址`} keepOpen
      trigger={<>
        <code className={result.error ? 'pc-invalid' : ''} title={address}>{address}</code>
        {warning && <span className="pc-local-warning" title={warning}><AlertTriangle size={13} />仅本机</span>}
        <ChevronDown size={13} />
      </>}>
      <strong>{project.name}</strong>
      {project.description && <p>{project.description}</p>}
      <code className={result.error ? 'pc-invalid' : ''}>{address}</code>
      {warning && <small className="pc-invalid">{warning}</small>}
    </ActionPopover>
    {!!result.missingVariables.length && repair &&
      <button type="button" className="text-button pc-repair-variable"
        title={'填写缺少的变量：' + result.missingVariables.join('、')}
        onClick={() => repair(result.missingVariables)}>补齐变量</button>}
    {children}
  </div>;
}

function probeOutcome(result: Health) {
  const detail = result.status ? 'HTTP ' + result.status : result.error;
  return [result.state === 'online' ? '正常' : '异常', detail, result.elapsed + ' ms'].filter(Boolean).join(' · ');
}

function probeSummary(result: Health) {
  return probeOutcome(result) + ' · ' + new Date(result.checkedAt).toLocaleTimeString() + '（主机检测）';
}

export function ProjectProbeResult({ result, single, error, stop }: {
  result?: Health; single: boolean; error?: string; stop?: () => void;
}) {
  const online = result?.state === 'online';
  const state = stop ? 'pending' : online ? 'online' : 'error';
  const Icon = stop ? LoaderCircle : online ? CheckCircle2 : CircleX;
  const detail = result ? probeSummary(result) : error || (stop ? '主机检测中…' : '已停止检测');
  return <div className="pc-probe-result" data-state={state} role={single ? 'status' : undefined} title={detail}>
    <Icon size={14} />
    {result ? <>
      <span>{probeOutcome(result)}</span>
      <time dateTime={result.checkedAt}>{new Date(result.checkedAt).toLocaleTimeString()}</time>
      <small>主机检测</small>
    </> : <span>{detail}</span>}
    {stop && <button type="button" className="text-button" onClick={stop}>停止检测</button>}
  </div>;
}

export function ProjectCardActions({ project, profileId, result, canMonitor, busy, probing, health, probe, open, copy, edit, duplicate, remove }: {
  project: Project; profileId: string; result: Entry; canMonitor: boolean; busy: boolean; probing: boolean;
  health?: Health; probe?: () => void; open: () => void; copy: () => void;
  edit?: () => void; duplicate: () => void; remove: () => void;
}) {
  const id = profileId + ':' + project.id;
  const state = probing ? 'pending' : !health ? undefined : health.state === 'online' ? 'online' : 'error';
  const ProbeIcon = probing ? LoaderCircle : !health ? ShieldCheck : state === 'online' ? CheckCircle2 : CircleX;
  const detail = probing ? '主机检测中…' : health ? probeSummary(health) :
    result.error || (!project.enabled ? '项目已停用' : '由主机检测当前档案的项目入口');
  return <div className="pc-card-actions" role="group" aria-label={project.name + ' 操作'}>
    {canMonitor && <RelatedLink project={{ name: project.name, id }} page="monitor" id={'source:projects:' + id}>
      <span className="pc-monitor-link" title="关联监控"><Activity size={15} /><span>关联监控</span></span>
    </RelatedLink>}
    <ResourceLink compact page="projects" id={id} />
    {probe && <button type="button" className="pc-probe" aria-label={'探活 ' + project.name}
      disabled={busy || !project.enabled || !!result.error} aria-busy={probing} data-state={state}
      aria-description={detail} title={'探活 · ' + detail} onClick={probe}>
      <ProbeIcon size={15} /><span>探活</span>
    </button>}
    <button type="button" className="pc-open" disabled={!result.enabled || !!result.error}
      aria-label={'打开入口 ' + project.name} title={result.error || (result.enabled ? '打开入口' : '项目已停用')} onClick={open}>
      <ExternalLink size={15} /><span>打开入口</span>
    </button>
    <MotionButton variant="copy" className="pc-copy-address" aria-label={'复制 ' + project.name + ' 地址'}
      title="复制最终地址" disabled={!!result.error} onClick={copy}><Copy size={15} /></MotionButton>
    {edit && <>
      <button className="pc-edit" type="button" aria-label={'编辑 ' + project.name} title="编辑当前方案项目"
        disabled={busy} onClick={edit}><Pencil size={15} /></button>
      <button className="pc-delete" type="button" aria-label={'删除 ' + project.name} title="删除项目"
        disabled={busy} onClick={remove}><Trash2 size={15} /></button>
      <ActionPopover className="pc-more" label={project.name + ' 更多操作'} above trigger={<MoreHorizontal size={17} />}>
        <button type="button" disabled={busy} onClick={duplicate}><Plus size={15} />复制定义</button>
        <button type="button" className="pc-overflow-action" disabled={busy} onClick={edit}><Pencil size={15} />编辑项目</button>
        <button type="button" className="pc-overflow-action pc-delete" disabled={busy} onClick={remove}><Trash2 size={15} />删除项目</button>
      </ActionPopover>
    </>}
  </div>;
}
