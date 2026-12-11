import { openPluginManager } from './official-plugins';

const targets: Record<string, string> = { 'Windows x64': 'win32-x64', 'Linux x64': 'linux-x64', 'Linux ARM64': 'linux-arm64' };
export default function RuntimePluginLink({ message }: { message: string }) {
  const target = /安装「远程托管运行时（(Windows x64|Linux x64|Linux ARM64)）」/.exec(message)?.[1];
  if (!target) return null;
  return window.devkitPlugins ? <button type="button" className="text-button" onClick={() => openPluginManager('ssh-node-' + targets[target])}>查看 {target} 运行时插件</button> : <small>请联系这台 DevKit 管理主机的管理员安装插件。</small>;
}
