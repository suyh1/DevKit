import catalog from '../official-plugins.json' with { type: 'json' };
import { emptySharingServices } from './sharing.mjs';

// Each extension declares the slots it contributes in the signed package.
// Reserve the host's extension points even if no package is installed. A
// package cannot replace a built-in or bind a different package's routes.
const services = emptySharingServices();
const owners = new Map();
const toolOwners = new Map();
for (const plugin of catalog.plugins) {
  const slots = plugin.contributes;
  for (const id of slots?.workspaces ?? []) if (Object.hasOwn(services, id)) owners.set(id, plugin.id);
  for (const id of slots?.tools ?? []) toolOwners.set(id, plugin);
}
// Reserve only host-owned slots. New signed desktop entries never grant a service,
// protocol, scheduler or native driver. A test checks this set against the UI.
export const builtInToolIds = new Set(`json-lines markdown-table qr-code semver css-flex css-motion-shadow reconcile csv-health pivot
json-map pseudonym invisible intervals git-ignore npm-lock-diff changelog sbom-diff rrule tokens i18n-diff markdown-lint
ast-search spring-config har-waterfall openapi-diff http-cache cookie-context css-grid encoding-repair cert-inspect
file-signature zip-inventory http-raw template-render log-analyze route-match secret-scan snowflake cors-csp otp-debug
binary-struct repro-anonymize state-rbac-verify trace-stitch vision-sim yaml csv-json sql diff url-inspect password
json-path json-schema query-string http-code cron env properties hmac unicode css-unit http-status xml gzip ipv4 chmod
ulid text-stats json json-code type-json json-csv base64 url html timestamp hash uuid regex jwt radix text color-picker
color-convert color-palette color-gradient color-contrast color-mix`.split(/\s+/));
const pages = new Set(['core', 'home', 'favorites', 'recent', 'settings', 'plugins', 'task', ...Object.keys(services)]);
export function desktopOwner(group, slot) {
  if (Object.hasOwn(Object.prototype, slot) || slot === 'core') return 'core';
  if (group === 'tools') return toolOwners.get(slot)?.id ?? (builtInToolIds.has(slot) || ['json-java','json-ts'].includes(slot) ? 'core' : undefined);
  return owners.get(slot) ?? (pages.has(slot) ? 'core' : undefined);
}
export const pluginToolIds = new Set(toolOwners.keys());
export function toolProviderName(id) {
  return toolOwners.get(id)?.name;
}
export function workspaceProvider(section) {
  return owners.get(section);
}

export function createPluginRegistry(active) {
  const registry = {
    workspaces: Object.fromEntries(Object.keys(services).filter(id => !owners.has(id)).map(id => [id, 'core'])),
    tools: {}, protocols: { ssh: 'core', sftp: 'core', share: 'core' }, features: {},
  };
  for (const plugin of active) {
    const slots = plugin.contributes;
    if (!slots || plugin.id === 'core' || Object.hasOwn(Object.prototype, plugin.id)) continue;
    for (const group of ['ui','themes','providers','resources']) for (const v of slots[group] ?? []) {
      const local = v.id ?? v;
      const index = registry[group] ??= {};
      if (Object.hasOwn(index, local)) throw Error('重复插件入口：' + group + '/' + local);
      index[local] = plugin.id;
    }
    for (const id of slots.workspaces ?? []) {
      const owner = desktopOwner('workspaces', id);
      if (owner === plugin.id || (!owner && plugin.capability === 'workspace-ui-v1' && !Object.hasOwn(registry.workspaces, id))) {
        registry.workspaces[id] = plugin.id;
        if (plugin.format === 2 && plugin.service && plugin.permissions) {
          const entry = plugin.desktop?.find(e=>e.group === 'workspaces' && e.id === id);
          const sharing = registry.sharing ??= {};
          const grants=entry?.grants;
          sharing[id] = {
            owner: plugin.publisher + '/' + plugin.logicalId,
            ...(entry?.guide && {guide:entry.guide}),
            collaborationPreset:entry?.collaborationPreset===true, id, name:entry?.name ?? plugin.name, description:entry?.description ?? plugin.description,
            readLabel:entry?.readLabel ?? '已授权的内容', permissions:plugin.permissions.filter(p=>!grants || grants.some(g=>g.key===p.id)).map(p=>({
              key:p.id,label:grants?.find(g=>g.key===p.id)?.label ?? p.label,detail:grants?.find(g=>g.key===p.id)?.detail ?? p.detail ?? p.label,risk:p.risk
            })) };
        }
      }
    }
    for (const id of slots.tools ?? []) {
      const owner = desktopOwner('tools', id);
      if (owner === plugin.id || (!owner && plugin.capability === 'tool-worker-v1' && !Object.hasOwn(registry.tools, id)))
        registry.tools[id] = plugin.id;
    }
    for (const id of slots.protocols ?? []) if (!Object.hasOwn(registry.protocols, id)) registry.protocols[id] = plugin.id;
    for (const id of slots.features ?? []) if (!Object.hasOwn(registry.features, id)) registry.features[id] = plugin.id;
  }
  return registry;
}
