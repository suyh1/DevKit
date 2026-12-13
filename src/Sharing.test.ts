import { describe, expect, it } from 'vitest';
import { emptySharingServices } from '../shared/sharing.mjs';
import { createPluginRegistry, type PluginRegistry } from '../shared/workspace-plugins.mjs';
import { registeredSharingServices } from './Sharing';

const core: PluginRegistry = {
  workspaces: { projects: 'core', 'lan-hosts': 'core' }, tools: {}, features: {},
  protocols: { ssh: 'core', sftp: 'core', share: 'core' },
};
function withHandbooks(manual:boolean):PluginRegistry {
  const workspaces=['knowledge','dev-docs'];
  const pack={id:'handbooks',logicalId:'handbooks',publisher:'fixture',format:2,service:{},contributes:{workspaces},
    permissions:[{id:'edit',label:'编辑',risk:'write'}],
    desktop:workspaces.map(id=>({id,group:'workspaces',name:id,description:'手册',
      whenFeature:{id:'linux-manual',sharingDescription:'Linux 命令手册'}}))};
  const registry=createPluginRegistry([pack,...(manual?[{id:'manual',contributes:{features:['linux-manual']}}]:[])]);
  return {
  ...core, sharing:registry.sharing,features:registry.features,
  workspaces: { ...core.workspaces, knowledge: 'handbooks', 'dev-docs': 'handbooks' },
  protocols: { ...core.protocols, ftp: 'files', telnet: 'terminal', rdp: 'desktop', vnc: 'desktop' },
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
    expect(labels).not.toContain('远程桌面连接');

    const { serviceCatalog } = registeredSharingServices(extended);
    expect(serviceCatalog.map(s => s.id)).toContain('knowledge');
    expect(serviceCatalog.find(s => s.id === 'dev-docs')?.description).not.toContain('Linux');
    const registered = serviceCatalog.find(s => s.id === 'lan-hosts')!.permissions.map(p => p.label);
    expect(registered).toEqual(expect.arrayContaining(['使用 SSH / Telnet 终端', 'SFTP / FTP 文件', '远程桌面连接']));
    const withManual = registeredSharingServices(withHandbooks(true));
    expect(withManual.serviceCatalog.find(s => s.id === 'dev-docs')?.description).toContain('Linux');
  });

  it('preserves unregistered grants across bulk edits and updates them again after registration', () => {
    const current = emptySharingServices(extended.sharing);
    current.knowledge = { enabled: true, edit: true };
    current['lan-hosts'] = { ...current['lan-hosts'], enabled: true, rdp: true, terminal: true };
    const next = emptySharingServices(extended.sharing);
    next['lan-hosts'].enabled = true;
    next['dev-docs'].enabled = true;
    const changed = registeredSharingServices(core).applyAvailable(current, next);
    expect(changed.knowledge).toEqual(current.knowledge);
    expect(changed['dev-docs'].enabled).toBe(false);
    expect(changed['lan-hosts']).toMatchObject({ enabled: true, rdp: true, terminal: false });
    expect(current['lan-hosts'].terminal).toBe(true);
    expect(registeredSharingServices(extended).applyAvailable(changed, next)).toEqual(next);
  });
});
