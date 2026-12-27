import { useMemo } from 'react';
import { Terminal, FolderOpen, Monitor, Cable, Globe } from 'lucide-react';
import type { HostDraft } from './lan-api';
import { protocolName as baseNames } from './lan-protocols';
import { useOfficialPlugins } from './official-plugins';

const baseIcons: Record<string, typeof Terminal> = { ssh: Terminal, sftp: FolderOpen, share: Globe };
const baseDetails: Record<string, string> = { ssh: '登录远程终端', sftp: '浏览与传输文件', share: '接入远程工作台' };
export const empty: HostDraft = {
  mode: 'ssh',
  name: '',
  address: '',
  user: '',
  port: 22,
  platform: 'linux',
  auth: 'password',
  modules: { jar: false, nginx: false },
};
export const titles = { jar: '服务管理', nginx: 'Nginx 配置' };
export function useSessionProfiles() {
  const {
    registry: { sessions },
  } = useOfficialPlugins();
  return useMemo(() => {
    const protocolIcon = { ...baseIcons },
      protocolDetail = { ...baseDetails },
      protocolName = { ...baseNames };
    for (const [slot, profile] of Object.entries(sessions ?? {})) {
      protocolIcon[slot] =
        profile.kind === 'display'
          ? Monitor
          : profile.kind === 'device'
            ? Cable
            : profile.kind === 'files'
              ? FolderOpen
              : Terminal;
      protocolDetail[slot] = profile.detail;
      protocolName[slot] = profile.name;
    }
    return { profiles: sessions ?? {}, protocolIcon, protocolName, protocolDetail };
  }, [sessions]);
}
