// Mount the signed baseline through the same entry registration used on desktop.
// A test may have no plugin checkout and no downloaded packages.
import catalog from '../test/fixtures/v1-signed.json';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { syncDesktopEntries, type DesktopEntry } from './desktop-entries';

const registry = createPluginRegistry(catalog.plugins);
export function installTools(entries: DesktopEntry[]) { syncDesktopEntries(entries,registry); }
installTools(catalog.plugins.flatMap(p => (p.contributes.tools ?? []).map(id=>({
  group:'tools' as const, id, provider:p.id, name:p.name, description:p.description,
}))));
