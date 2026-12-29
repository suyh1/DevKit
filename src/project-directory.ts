import { LIMITS, resolveProfile, validateState, type Profile, type Project, type ProjectState } from '../shared/projects.mjs';
import type { Health } from './project-api';

export const projectsPerPage = 30;

export function selectionScope(projects: Project[], matching: Set<string>, enabled: boolean) {
  const matched = projects.filter(item => matching.has(item.id));
  const outside = projects.filter(item => !matching.has(item.id));
  const changes = (items: Project[]) => items.filter(item => item.enabled !== enabled);
  return { matched, outside, changed: changes(matched), allChanged: changes(projects) };
}

export function indexProjects(profile?: Profile) {
  const projects = profile?.projects ?? [];
  const results = profile ? resolveProfile(profile) : [];
  const byId = new Map(projects.map((project, i) => [project.id, results[i]]));
  const groups = [...new Set(projects.map(item => item.group))].filter(Boolean).sort();
  const missingVariables = [...new Set(results.flatMap(item => item.missingVariables))];
  const disabled = results.filter(item => !item.enabled).length;
  const available = results.filter(item => item.enabled && !item.error).length;
  const invalid = results.filter(item => item.error).length;
  return { projects, byId, groups, missingVariables, disabled, available, invalid };
}

export function filterProjects(index: ReturnType<typeof indexProjects>, search: string, group: string, filter: string, sort: string) {
  const needle = search.trim().toLowerCase();
  const projects = index.projects.filter(item => {
    const result = index.byId.get(item.id)!;
    return (!group || item.group === group) &&
      (filter === 'all' || (filter === 'enabled' && result.enabled) ||
       (filter === 'disabled' && !result.enabled) || (filter === 'invalid' && result.error)) &&
      (!needle || [item.name, item.code, item.group, item.description, result.url].join(' ').toLowerCase().includes(needle));
  });
  if (sort === 'name' || sort === 'group') {
    const { compare } = new Intl.Collator('zh-CN');
    projects.sort((a, b) => (sort === 'group' && compare(a.group, b.group)) || compare(a.name, b.name));
  }
  return projects;
}

// Validate changed fields on each keystroke. The full state (including the
// aggregate size limit) is validated once more when submitting.
export function projectDraftError(data: ProjectState, profile: Profile, entry: Project | null, draft: Profile | null) {
  try {
    if (entry) {
      const others = profile.projects.filter(item => item.id !== entry.id);
      validateState({ ...data, profiles: [{ ...profile, projects: [entry] }] });
      if (others.length >= LIMITS.projects) return `项目最多 ${LIMITS.projects} 项。`;
      if (others.some(item => item.code === entry.code.trim())) return '项目编码不能重复。';
    } else if (draft) {
      validateState({ ...data, profiles: [{ ...draft, projects: [] }] });
      const others = data.profiles.filter(item => item.id !== draft.id);
      if (others.length >= LIMITS.profiles) return `配置档案最多 ${LIMITS.profiles} 项。`;
      if (others.some(item => item.name === draft.name.trim())) return '档案名称不能重复。';
    }
  } catch (failure) {
    return (failure as Error).message;
  }
  return '';
}

// One batch in flight. The host already shares three probe slots across all
// clients. Its responses arrive in completion order, not request order.
export async function probeBatches(ids: string[], signal: AbortSignal,
  request: (batch: string[]) => Promise<Health[]>, publish: (batch: Health[]) => void) {
  for (let start = 0; start < ids.length && !signal.aborted; start += 20) {
    const batch = ids.slice(start, start + 20);
    const results = await request(batch);
    if (signal.aborted) return;
    const byId = new Map(results.map(result => [result.id, result]));
    publish(batch.map(id => byId.get(id) ?? {
      id, state: 'error', error: '主机未返回检测结果。', elapsed: 0, checkedAt: new Date().toISOString(),
    }));
  }
}

/** Narrow containers always use a temporary picker. A manual fold does not
 * hide the short list of direct choices when there is room for it. */
export function profilePresentation(count: number, narrow: boolean, fits: boolean, preference: 'auto'|'expand'|'collapse') {
  if (narrow) return 'picker';
  if (preference === 'expand') return 'sidebar';
  if (count <= 1) return 'name';
  if (count <= 5 && fits) return 'inline';
  return preference === 'collapse' ? 'picker' : 'sidebar';
}
