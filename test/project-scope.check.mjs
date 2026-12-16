/**
 * Scope feasibility fixture. Intentionally outside the shipped service assets.
 * No visitor grant is defined until every consumer can enforce its projection.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialState, resolveProject, validateState } from '../shared/projects.mjs'
import { projectView } from '../server/project-access.mjs'
import { updateVisitors } from '../server/sharing-visitors.mjs'
import { emptySharingServices } from '../shared/sharing.mjs'

function preview(state, global, visitor, scope) {
  if (!global.projects.enabled || !visitor?.projects.enabled) return []
  if (scope?.mode === 'inherit') return projectView(state, visitor).profiles
  if (scope?.mode !== 'selected' || !Array.isArray(scope.allow)) return []
  const valid = scope.allow.every(x=>typeof x==='string'&&/^[\w-]{1,80}:[\w-]{1,80}$/.test(x))
  if (!valid) return []
  const allow = new Set(scope.allow)
  // Deny unrelated profile variables and annotations. Only a resolved URL, not
  // its variable dictionary, is necessary for a read-only visitor.
  return state.profiles.flatMap(profile=>{
    const entries = profile.projects.flatMap(project=>{
      if(!allow.has(profile.id+':'+project.id)) return []
      const resolved=resolveProject(project,profile)
      return [{id:project.id,name:project.name,url:resolved.url,enabled:resolved.enabled}]
    })
    return entries.length?[{id:profile.id,name:profile.name,projects:entries}]:[]
  })
}
function fixture(){
 const state=initialState()
 const a=state.profiles[0]
 a.variables.push({key:'private',value:'do-not-disclose.example'})
 const entry=(id,host)=>({id,name:id,code:id,group:'',description:'',url:'https://{{'+host+'}}',query:[],enabled:true,resources:{jar:'service-name'}})
 a.projects=[entry('alpha','host'),entry('beta','private')]
 state.profiles.push({...structuredClone(a),id:'archive',name:'archive-only'})
 const services=emptySharingServices()
 services.projects.enabled=true
 return {state:validateState(state),services}
}
test('the preflight scopes include profile identity and exclude unselected metadata before search and counts',()=>{
 const {state,services}=fixture()
 const visible=preview(state,services,services,{mode:'selected',allow:['default:alpha']})
 const names=visible.flatMap(p=>p.projects.map(item=>item.name))
 assert.deepEqual(names,['alpha'])
 assert.doesNotMatch(JSON.stringify(visible),/beta|archive-only|private|do-not-disclose|service-name/)
 const b=preview(state,services,services,{mode:'selected',allow:['archive:beta']})
 assert.equal(b.length,1);assert.equal(b[0].id,'archive')
 assert.doesNotMatch(JSON.stringify(b),/alpha|default/)
 for(const scope of [undefined,{mode:'unknown'},{mode:'selected',allow:[]},{mode:'selected',allow:['alpha']},{mode:'closed'}]){
  assert.deepEqual(preview(state,services,services,scope),[])
 }
 assert.deepEqual(preview(state,emptySharingServices(),services,{mode:'inherit'}),[])
 assert.deepEqual(preview(state,services,emptySharingServices(),{mode:'inherit'}),[])
})
test('current account persistence has no project scope and a UI-only scope would be lost',()=>{
 const {services,state}=fixture()
 const [visitor]=updateVisitors([{name:'test',password:'fixture-only',services,projectScope:{mode:'selected',allow:['default:alpha']}}])
 assert.equal(Object.hasOwn(visitor,'projectScope'),false)
 const current=projectView(state,visitor.services)
 assert.ok(current.profiles.some(profile=>profile.projects.some(project=>project.id==='beta')))
})
