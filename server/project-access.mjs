import { projectModules, resolveProject, validateState } from '../shared/projects.mjs'

function filterLinks(resources, services) {
  const visible = {}
  for (const key of projectModules)
    if (services[key]?.enabled && resources?.[key] !== undefined) visible[key] = structuredClone(resources[key])
  if (Array.isArray(visible.jar) || Array.isArray(visible.nginx)) visible.version = 2
  return visible
}

// The portal can read the project, but that grant does not include the IDs of
// links into disabled sections, including the existence of such links.
export function projectView(state, services, scope, visibleMonitors) {
  if (!services.projects?.enabled) return { schemaVersion: 2, revision: 0, profiles: [] }
  if (scope !== undefined && !(scope?.version === 1 && scope.mode === 'inherit')) {
    const allowed = new Set(scope?.version === 1 && scope.mode === 'selected' && Array.isArray(scope.allow) ? scope.allow : [])
    // Whitelist fields before counting, searching or exporting. Project URLs
    // are resolved on the host, never send the variable dictionary, inactive
    // parameters, archive notes or a revision shared with hidden projects.
    const profiles = state.profiles.flatMap(profile => {
      const projects = profile.projects.flatMap(project => {
        if (!allowed.has(profile.id + ':' + project.id)) return []
        const { id, name, code, group, description, enabled } = project
        const resolved = resolveProject(project, profile)
        const resources = filterLinks(project.resources, services)
        if (!visibleMonitors?.has(resources.monitor)) delete resources.monitor
        return [{
          id, name, code, group, description, enabled, url: resolved.url, query: [],
          ...(Object.keys(resources).length && { resources }),
        }]
      })
      return projects.length ? [{ id: profile.id, name: profile.name, description: '', variables: [], projects }] : []
    })
    return { schemaVersion: 2, revision: 0, profiles }
  }
  const view = structuredClone(state)
  for (const profile of view.profiles) for (const project of profile.projects) {
    const visible = filterLinks(project.resources,services)
    if (Object.keys(visible).length) project.resources = visible
    else delete project.resources
  }
  return view
}

export function mergeProjectEdit(current, submitted, services, resourceVersion) {
  const editable = validateState(submitted)
  const existing = new Map(current.profiles.flatMap(profile=>profile.projects.map(p=>[profile.id+':'+p.id,p])))
  if(resourceVersion !== 2 && [...existing.values()].some(p=>filterLinks(p.resources,services).version===2))
    throw Object.assign(Error('项目含多项资源关联，请更新客户端后再编辑。'),{status:409})
  for (const profile of editable.profiles) for (const project of profile.projects) {
    const before = existing.get(profile.id+':'+project.id)
    const resources = filterLinks(project.resources,services)
    for (const key of projectModules) {
      if(services[key]?.enabled) continue
      if(project.resources?.[key]!==undefined)
        throw Object.assign(Error('不能修改未授权栏目的项目关联。'),{status:403})
      if(before?.resources?.[key]!==undefined)resources[key]=structuredClone(before.resources[key])
    }
    if(Array.isArray(resources.jar)||Array.isArray(resources.nginx))resources.version=2
    if(Object.keys(resources).length) project.resources=resources
    else delete project.resources
  }
  return editable
}
