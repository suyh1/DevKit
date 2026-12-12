import path from 'node:path';

const statusNames = { available: '未安装', enabled: '已启用', disabled: '已停用', incompatible: '需更新' };
const actions = ['install', 'import', 'enable', 'disable', 'uninstall'];
export function pluginHelp(command) {
  return [
    'DevKit 官方插件',
    `  ${command} list [--json]                 查看插件 ID、版本及当前状态`,
    `  ${command} install <ID>                 从官方目录在线安装并立即启用`,
    `  ${command} import "<路径>.devkit-plugin"   离线导入并启用（install 也接受文件路径）`,
    `  ${command} enable <ID>                  启用已安装的插件`,
    `  ${command} disable <ID>                 停用插件并保留文件与数据`,
    `  ${command} uninstall <ID>               移除插件文件并保留工作数据`,
  ].join('\n');
}

export async function runPluginCommand(plugins, args, command = 'devkit plugin') {
  const [action = 'list', value] = args;
  if (args.length === 1 && ['-h', '--help', 'help'].includes(action)) return pluginHelp(command);
  if (action === 'list' && (args.length <= 1 || args.length === 2 && value === '--json')) {
    const entries = plugins.list();
    if (value === '--json') return JSON.stringify(entries, null, 2);
    return ['ID\t状态\t版本\t插件', ...entries.map(p => [p.id, statusNames[p.status], p.version, p.name].join('\t'))].join('\n');
  }
  if (!actions.includes(action) || args.length !== 2 || !value || value.startsWith('-'))
    throw new Error('命令或参数无效。\n' + pluginHelp(command));
  let id;
  if (action === 'import' || action === 'install' && path.extname(value).toLowerCase() === '.devkit-plugin')
    id = await plugins.importFile(path.resolve(value));
  else if (action === 'install') id = await plugins.install(value);
  else id = await plugins.change(value, action);
  const plugin = plugins.list().find(item => item.id === id);
  return `${plugin.name} (${id}) ${action === 'uninstall' ? '已卸载' : statusNames[plugin.status]}\n插件目录：${plugins.directory}`;
}
