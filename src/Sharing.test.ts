import { describe, expect, it } from 'vitest';
import { emptySharingServices } from '../shared/sharing.mjs';
import { createPluginRegistry, type PluginRegistry } from '../shared/workspace-plugins.mjs';
import { registeredSharingServices } from './Sharing';

const core: PluginRegistry = {
  workspaces: { projects: 'core', 'lan-hosts': 'core' }, tools: {}, features: {},
  protocols: { ssh: 'core', sftp: 'core', share: 'core' },
};
function withHandbooks(manual:boolean):PluginRegistry {
  const workspaces=['topic','reference'];
  const pack={id:'handbooks',logicalId:'handbooks',publisher:'fixture',format:2,service:{},contributes:{workspaces},
    permissions:[{id:'edit',label:'编辑',risk:'write'}],
    desktop:workspaces.map(id=>({id,group:'workspaces',name:id,description:'手册',
      whenFeature:{id:'extra-guide',sharingDescription:'扩展 命令手册'}}))};
  const registry=createPluginRegistry([pack,...(manual?[{id:'manual',publisher:'fixture',logicalId:'manual',format:2,contributes:{features:['extra-guide']}}]:[])]);
  return {
  ...core, sharing:registry.sharing,features:registry.features,
  workspaces: { ...core.workspaces, topic: 'handbooks', 'reference': 'handbooks' },
  protocols: { ...core.protocols, sample: 'surface' },
  protocolGrants:{inspect:{key:'inspect',owner:'example/surface',label:'查看画面',detail:'仅查看',risk:'read'}},
  };
}
const extended=withHandbooks(false);

describe('sharing grants follow registered workspaces and protocols', () => {
  it('offers only registered sections, permissions and descriptions', () => {
    const { serviceCatalog: base } = registeredSharingServices(core);
    expect(base.map(s => s.id)).toEqual(['projects', 'lan-hosts']);
    const labels = base.find(s => s.id === 'lan-hosts')!.permissions.map(p => p.label);
    expect(labels).toContain('使用 SSH 终端');
    expect(labels).toContain('SFTP 文件');
    expect(labels).not.toContain('查看画面');

    const { serviceCatalog } = registeredSharingServices(extended);
    expect(serviceCatalog.map(s => s.id)).toContain('topic');
    expect(serviceCatalog.find(s => s.id === 'reference')?.description).not.toContain('扩展');
    const registered = serviceCatalog.find(s => s.id === 'lan-hosts')!.permissions.map(p => p.label);
    expect(registered).toEqual(expect.arrayContaining(['使用 SSH 终端', 'SFTP 文件', '查看画面']));
    const withManual = registeredSharingServices(withHandbooks(true));
    expect(withManual.serviceCatalog.find(s => s.id === 'reference')?.description).toContain('扩展');
  });

  it('preserves unregistered grants across bulk edits and updates them again after registration', () => {
    const current = emptySharingServices(registeredSharingServices(extended).serviceCatalog);
    current.topic = { enabled: true, edit: true };
    current['lan-hosts'] = { ...current['lan-hosts'], enabled: true, inspect: true, terminal: true };
    const next = emptySharingServices(registeredSharingServices(extended).serviceCatalog);
    next['lan-hosts'].enabled = true;
    next['reference'].enabled = true;
    const changed = registeredSharingServices(core).applyAvailable(current, next);
    expect(changed.topic).toEqual(current.topic);
    expect(changed['reference'].enabled).toBe(false);
    expect(changed['lan-hosts']).toMatchObject({ enabled: true, inspect: true, terminal: false });
    expect(current['lan-hosts'].terminal).toBe(true);
    expect(registeredSharingServices(extended).applyAvailable(changed, next)).toEqual(next);
  });
});
