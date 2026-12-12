import { workspaceIds } from './plugin-catalog.mjs';

// Two independently authorized libraries use the same editor. The host keeps
// their stores, credentials, scheduler and audit trail outside the plugin tree.
export function workspacePluginFor(section, action) {
  if (section === 'knowledge' || section === 'dev-docs') return 'documents';
  if (section === 'lan-hosts' && /^(?:open-rdp|vnc-open|rdp-open)$/.test(action)) return 'remote-desktop';
  if (section === 'terminal-tools' || section === 'remote-desktop' || section === 'documents') return;
  return workspaceIds.has(section) ? section : undefined;
}

export function sharedPluginRevisions(plugins, services) {
  if (!plugins) return {};
  const visible = new Set();
  for (const [section, grants] of Object.entries(services)) {
    if (!grants?.enabled) continue;
    const id = workspacePluginFor(section);
    if (id) visible.add(id);
    if (section === 'dev-docs') visible.add('linux-manual');
    if (section === 'mock') visible.add('mock-data');
    if (section === 'project-archive' || section === 'project-todos') visible.add(section);
    if (section === 'lan-hosts') {
      if (grants.rdp) visible.add('remote-desktop');
      if (grants.terminal) visible.add('terminal-tools');
      if (grants.terminal) visible.add('telnet');
      if (grants.terminal && grants.files) visible.add('file-transfer');
    }
  }
  const revisions = {};
  for (const item of plugins.list()) {
    if (item.status === 'enabled' && visible.has(item.id)) revisions[item.id] = item.installedSha256;
  }
  return revisions;
}
