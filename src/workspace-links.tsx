import { TextInput } from './TextControl';
import { serviceLocation } from './jar-api';
import { useState, useSyncExternalStore } from 'react';
import { Link2 } from 'lucide-react';
import { copyText } from './motion-primitives';
import { useSharingStatus } from './Sharing';
import { workspaceModules } from './catalog';
import { jarRequest } from './jar-api';
import type { JarState } from './jar-api';
import { nginxRequest } from './nginx-api';
import type { NginxState } from './nginx-api';
import { apiLibrary } from './api-library';
import { monitorRequest } from './monitor-api';
import type { MonitorState } from './monitor-api';
import { eachRemoteLogCatalog, logsRequest } from './logs-api';
import type { LogCatalog } from './logs-api';
import { projectRequest } from './project-api';
import type { ProjectState } from '../shared/projects.mjs';
import type { HostGroup } from './lan-api';
import { fileShareRequest, publishedShares, todoRequest } from './planning-share-api';
import type { FileShareState } from './planning-share-api';
import { gitRequest, type Repository } from './git-api';
import { developmentDocsRequest, knowledgeRequest, type KnowledgePage } from './knowledge-api';
import { pluginAssetUrl } from './official-plugins';
import { parseWorkspaceLink, type WorkspaceLink } from './workspace-link-format';

export type WorkspacePage = typeof workspaceModules[number]['id'];
export { parseWorkspaceLink, type WorkspaceLink } from './workspace-link-format';
export type WorkspaceResult = WorkspaceLink & { label: string; detail: string; host?: string };
export const workspaceHash = (page: WorkspacePage, id?: string) => `#${page}${id ? '/' + encodeURIComponent(id) : ''}`;
export const missingResourceLink = (name: string) => `链接中的${name}已移除或当前访客无权访问。`;
export function inventoryLinkStatus(id: string, instances: { id: string }[], groups: HostGroup[] = []) {
  const host = id.includes(':') ? groups.find(group => group.id === id.split(':')[0]) : undefined;
  if (host?.error || host?.phase === 'failed') return 'failed';
  if (host?.phase && host.phase !== 'ready') return 'pending';
  return instances.some(item => item.id === id) ? 'found' : 'missing';
}
function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  window.addEventListener('popstate', listener);
  return () => { window.removeEventListener('hashchange', listener); window.removeEventListener('popstate', listener); };
}
export function useWorkspaceResource(page: WorkspacePage) {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const link = parseWorkspaceLink(hash);
  return link?.page === page ? link.id : undefined;
}
export function openWorkspaceLink(page: WorkspacePage, id?: string) {
  const hash = workspaceHash(page, id);
  if (location.hash === hash) window.dispatchEvent(new Event('hashchange'));
  else location.hash = hash;
}
export function ResourceLink({ page, id, compact = false }: { page: WorkspacePage; id: string; compact?: boolean }) {
  const sharing = useSharingStatus();
  const addresses = page !== 'lan-hosts' && sharing?.running && sharing.services[page]?.enabled ? sharing.addresses : [];
  const url = new URL(addresses.find(address => !/\/\/(?:127\.0\.0\.1|localhost):/.test(address)) || addresses[0] || location.href);
  url.hash = workspaceHash(page, id);
  return <CopyResourceLink key={url.href} href={url.href} compact={compact} />;
}

function CopyResourceLink({ href, compact }: { href: string; compact: boolean }) {
  const [status, setStatus] = useState('');
  const field = <TextInput readOnly value={href} aria-label="资源链接" onFocus={event => event.target.select()} />;
  const copy = () => void copyText(href).then(() => setStatus('链接已复制'), () => setStatus('复制链接失败'));
  const button = <button type="button" className="text-button" title={status || '复制资源链接'} aria-label={status || '复制资源链接'} onClick={copy}>
    <Link2 size={14} /><span aria-live="polite">{status || '复制链接'}</span></button>;
  return <span className={'resource-copy' + (compact ? ' compact' : '')}>{compact ? <>{button}{field}</> : <>{field}{button}</>}</span>;
}

export function workspaceSearch(pages: WorkspacePage[], add: (results: WorkspaceResult[]) => void, apiProjects = false) {
  const modules = workspaceModules.filter(item => pages.includes(item.id));
  const perModule = (page: WorkspacePage, id: string, label: string, detail: string) => ({ page, id, label, detail });
  add(modules.map(item => ({ page: item.id, label: item.name, detail: item.description })));
  const jobs: Partial<Record<WorkspacePage, () => Promise<void>>> = {
    projects: async () => {
      const state = await projectRequest<ProjectState>('get');
      add(state.profiles.flatMap(profile => profile.projects.map(item => perModule('projects', `${profile.id}:${item.id}`, item.name, profile.name))));
    },
    git: async () => {
      const repositories = await gitRequest<Repository[]>(!window.devkitGit, 'list');
      add(repositories.map(r => perModule('git', r.id, r.name, 'Git 仓库')));
    },
    'dev-docs': async () => {
      const pages = await developmentDocsRequest<Pick<KnowledgePage, 'id' | 'title' | 'folder'>[]>('list', { summary: true });
      add(pages.map(item => perModule('dev-docs', item.id, item.title, item.folder)));
    },
    knowledge: async () => {
      const pages = await knowledgeRequest<Pick<KnowledgePage, 'id' | 'title' | 'project' | 'folder'>[]>('list', { summary: true });
      add(pages.map(item => perModule('knowledge', item.id, item.title, [item.project, item.folder].filter(Boolean).join(' · '))));
    },
    'project-todos': async () => {
      const url = pluginAssetUrl('project-todos', 'todo-text.js');
      const { parseTodo } = await import(/* @vite-ignore */ url) as {
        parseTodo(source: string): { tasks: { text: string; status: string; archived: boolean; line: number }[] };
      };
      const state = await todoRequest(!window.devkitProjectTodos, 'get');
      add(state.documents.flatMap(sheet => [
        perModule('project-todos', sheet.id, sheet.name, '待办清单'),
        ...parseTodo(sheet.body).tasks.filter(task => task.text.trim() && task.status === 'open' && !task.archived)
          .map(task => perModule('project-todos', `${sheet.id}:${task.line}`, task.text, sheet.name)),
      ]));
    },
    'file-shares': async () => {
      const state = window.devkitFileShares ? await fileShareRequest<FileShareState>('get') : await publishedShares();
      const shares = state.shares.filter(item => !('running' in item) || item.running && item.published);
      add(shares.map(item => perModule('file-shares', item.id, item.name, '共享文件')));
    },
    jar: () => inventory('jar', jarRequest<JarState>),
    nginx: () => inventory('nginx', nginxRequest<NginxState>),
    http: async () => {
      const { state } = await apiLibrary('get-library');
      if (apiProjects) { add(state.projects.map(project => perModule('http',project.id,project.name,'API 项目'))); return; }
      add(state.projects.flatMap(project => project.endpoints.map(item => perModule('http', `${project.id}:${item.id}`, item.name, `${project.name} · ${item.method} ${item.path}`))));
    },
    monitor: async () => {
      const state = await monitorRequest<MonitorState>('get');
      add(state.monitors.map(item => perModule('monitor', item.id, item.name, `监控 · ${item.executionHost || item.host || item.url}`)));
    },
    logs: async () => {
      const catalog = await logsRequest<LogCatalog>('sources', { scope: 'inventory-local' });
      const publish = (result: LogCatalog) => add(result.sources.map(item => perModule('logs', item.id, item.name, item.hostName || item.path || '日志来源')));
      publish(catalog);
      let failed = false;
      await eachRemoteLogCatalog(catalog.hosts, () => true, (_host, result) => publish(result), () => { failed = true; });
      if (failed) throw new Error('部分日志来源读取失败');
    },
  };
  async function inventory(page: 'jar' | 'nginx', request: (action: 'get', value: unknown) => Promise<JarState | NginxState>) {
    const base = await request('get', { scope: 'inventory-local' });
    const publish = (state: JarState | NginxState, host = window.devkitDesktop ? '本机' : '共享主机') => add(state.instances.map(item => ({ ...perModule(page, item.id, item.name, [host, 'main' in item ? item.main : serviceLocation(item)].join(' · ')), host })));
    publish(base);
    const hosts = await Promise.allSettled((base.groups || []).filter(group => group.id).map(async group => publish(await request('get', { scope: 'inventory-host', hostId: group.id }), group.name)));
    if (hosts.some(host => host.status === 'rejected')) throw new Error('部分主机目录读取失败');
  }
  return Promise.allSettled(modules.map(item => jobs[item.id]?.()));
}
