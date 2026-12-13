import { byAnalysis } from './analysis/catalog';
import { syncEntryRoutes } from './entry-routes';
import { BookOpen } from 'lucide-react';
import { aliases, categories, sharedModuleGroups, workspaceModules, type WorkspaceModule, type WorkspaceModuleId } from './catalog';
import { defaultOptions, tools, syncTaskProviders, updateToolProviders, type ToolId } from './tools';
import { pluginIcon, toolIcons, workspaceModuleNav } from './ui';
import { toolExperiences } from './tool-experience';
import { sharedWorkspaceGuides } from './shared-workspace-guides';
import { refreshDiscovery } from './discovery';
import { setDesktopActions } from './task-discovery';
import { invalidateSemanticCatalog } from './task-semantic';
import type { PluginRegistry, WorkspaceShortcut, InvitePath } from '../shared/workspace-plugins.mjs';

export type OptionField = { key: string; label: string; default: string; area?:'input'|'output'|'toolbar'; hideWhen?: {key:string;value:string}; min?: number; max?: number; entries?: [string,string][] };
export const installedFields = new Map<string,OptionField[]>();
export type DesktopEntry = {
  key?:string;
  shortcuts?:WorkspaceShortcut[]; invitePaths?:InvitePath[];
  icon?:string; statusText?:string; badge?:string; relatedFrom?:string[];
  analysis?:Pick<import('./analysis/catalog').AnalysisSpec,'ext'|'sampleTarget'|'largeFile'|'table'> & {second?:string};
  workflow?:string; fileView?: 'compare-image' | 'table';
  owner?:string; provider: string; group: 'tools' | 'workspaces'; id: string; name: string; description: string;
  sample?: string; input?: string; output?: string; action?: string; component?: string;
  guide?: import('./shared-workspace-guides').SharedWorkspaceGuide;
  defaults?:Record<string,string>; aliases?:string[]; section?:string; english?:string; hint?:string; fields?: OptionField[]; declared?: boolean; commands?: string[]; examples?: string[];
};

// The portal receives the visitor's projection, never the installation catalog.
export function portalEntries(registry: PluginRegistry): DesktopEntry[] {
  const entries: DesktopEntry[] = [];
  for (const row of Object.values(registry.sharing ?? {})) {
    const provider = registry.workspaces[row.id];
    if (!provider || provider === 'core') continue;
    entries.push({provider, owner:row.owner, group:'workspaces', id:row.id, declared:true, name:row.name,
      description:row.portalDescription ?? row.description, section:row.section, component:row.component, icon:row.icon, hint:row.hint, relatedFrom:row.relatedFrom,
      shortcuts:row.shortcuts,invitePaths:row.invitePaths,guide:row.guide as DesktopEntry['guide']});
  }
  return entries;
}

const remove = <T>(items: T[], item: T) => {
  const index = items.indexOf(item);
  if (index !== -1) items.splice(index, 1);
};
const cleanup: (() => void)[] = [];
let signature = '[]';

// Register the installed revision before publishing its routes to React. Restore
// the base definitions when a provider disappears, including its search terms.
export function syncDesktopEntries(entries: DesktopEntry[], registry: PluginRegistry, packages: Parameters<typeof updateToolProviders>[0] = []) {
  updateToolProviders(packages);
  const active = entries.filter(entry => registry[entry.group]?.[entry.id] === entry.provider);
  const next = JSON.stringify(active);
  if (signature === next) return;
  for (const dispose of cleanup.splice(0)) dispose();
  syncEntryRoutes(active);
  syncTaskProviders(active);
  for (const entry of active) {
    const { name, description } = entry;
    if (entry.group === 'tools') {
      const id = entry.id as ToolId;
      if(entry.aliases){
        const previous=aliases[id];
        aliases[id]=entry.aliases.join(' ');
        cleanup.push(()=>{if(previous===undefined)delete aliases[id];else aliases[id]=previous});
      }
      if (entry.fields) {
        const previous = defaultOptions[id];
        installedFields.set(id,entry.fields);
        defaultOptions[id] = {...entry.defaults,...Object.fromEntries(entry.fields.map(field => [field.key,field.default]))};
        cleanup.push(() => {
          installedFields.delete(id);
          if (previous) defaultOptions[id] = previous;
          else Reflect.deleteProperty(defaultOptions,id);
        });
      }
      const category = categories.find(c=>c.key===entry.section) ?? categories.find(c => c.key === 'text')!;
      if (entry.fileView || entry.analysis) {
        const base = byAnalysis.get(id);
        byAnalysis.set(id, { id, name, description, english:entry.english ?? id, category:category.name,
          inputLabel:entry.input ?? '输入文件', outputLabel:entry.output ?? '输出文件', action:entry.action ?? '运行',
          largeFile:entry.analysis?.largeFile, table:entry.analysis?.table,
          ext:entry.analysis?.ext ?? 'file', options:defaultOptions[id] ?? {}, sample:entry.sample ?? '',
          labels:Object.fromEntries((entry.fields??[]).map(f=>[f.key,f.entries??f.label])),
          sampleTarget:entry.analysis?.sampleTarget, second:entry.analysis?.second ?? '' });
        cleanup.push(()=>{if(base) byAnalysis.set(id,base); else byAnalysis.delete(id);});
      }
      if (!Object.hasOwn(toolIcons,id)) {
        toolIcons[id] = pluginIcon(entry.icon);
        cleanup.push(()=>{ Reflect.deleteProperty(toolIcons,id); });
      }
      const existing = tools.findIndex(tool => tool.id === id);
      if (existing >= 0) {
        if (entry.declared) {
          const base = tools[existing], experience = toolExperiences[id];
          tools[existing] = { ...base, name, description, english:entry.english??base.english, sample: entry.sample ?? base.sample };
          toolExperiences[id] = { ...experience, input: entry.input || experience.input, output: entry.output || experience.output,
            action: entry.action || experience.action, hint: entry.hint ?? description };
          cleanup.push(() => { tools[existing] = base; toolExperiences[id] = experience; });
        }
        continue;
      }
      const tool = { id, name, description, category: category.name, english: entry.english??id, sample: entry.sample ?? 'hello' };
      tools.push(tool);
      category.ids.push(id);
      if (!entry.fields) defaultOptions[id] = {};
      toolExperiences[id] = { workflow: entry.analysis?.second ? 'compare' : entry.workflow === 'format' ? 'format' : 'convert', input: entry.input || '输入',
        output: entry.output || '处理结果', action: entry.action || '运行', hint: entry.hint ?? description };
      cleanup.push(() => {
        remove(tools, tool);
        remove(category.ids, id);
        Reflect.deleteProperty(defaultOptions, id);
        Reflect.deleteProperty(toolIcons, id);
        Reflect.deleteProperty(toolExperiences, id);
      });
    } else {
      const id = entry.id as WorkspaceModuleId;
      if (workspaceModules.some(panel=>panel.id===id)) continue;
      const group = sharedModuleGroups.find(g=>g.id===entry.section) ?? sharedModuleGroups.find(g => g.id === 'ops')!;
      const ids = group.ids as unknown as WorkspaceModuleId[];
      const panel: WorkspaceModule = { id, name, description, category: '工作台', badge:entry.badge ?? '插件', group:group.id, aliases:entry.aliases };
      workspaceModules.push(panel);
      ids.push(id);
      workspaceModuleNav[id] = { Icon: entry.icon ? pluginIcon(entry.icon) : BookOpen, hint:entry.hint ?? description };
      for (const parent of entry.relatedFrom ?? []) {
        const related=sharedWorkspaceGuides[parent]?.related;
        if (!related || related.includes(id) || parent===id) continue;
        related.push(id);
        cleanup.push(()=>remove(related,id));
      }
      sharedWorkspaceGuides[id] = entry.guide ?? { id, tagline: name, summary: description, scenarios: entry.examples ?? [],
        prerequisites: [], steps: [{ title: name, detail: description }], playbooks: [], permissions: [],
        storage: '由插件管理。', tips: [], related: [], keywords: entry.commands ?? [] };
      cleanup.push(() => {
        remove(workspaceModules, panel);
        remove(ids, id);
        Reflect.deleteProperty(workspaceModuleNav, id);
        Reflect.deleteProperty(sharedWorkspaceGuides, id);
      });
    }
  }
  refreshDiscovery();
  setDesktopActions(active);
  invalidateSemanticCatalog();
  signature = next;
}
