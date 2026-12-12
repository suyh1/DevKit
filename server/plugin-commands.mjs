import path from 'node:path';

const statusNames = { available: '未安装', enabled: '已启用', disabled: '已停用', incompatible: '需更新' };
const actions = ['install', 'import', 'enable', 'disable', 'uninstall'];
export function pluginHelp(command) {
  return [
    'DevKit 官方插件',
    `  ${command} list [--json]                 按分类查看插件 ID、版本及当前状态`,
    `  ${command} check [--json]                检查兼容的插件更新`,
    `  ${command} update [ID]                  更新指定插件或全部已安装插件，保留启停状态`,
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
  if (['list','check'].includes(action) && (args.length <= 1 || args.length === 2 && value === '--json')) {
    const entries = action === 'check' ? await plugins.check() : plugins.list();
    if (value === '--json') return JSON.stringify(entries, null, 2);
    return Object.entries(Object.groupBy(entries, p => p.categoryName || '其他')).map(([name, group]) =>
      ['【' + name + '】', 'ID\t状态\t版本\t插件', ...group.map(p =>
        [p.id, statusNames[p.status], p.updateAvailable ? p.installedVersion + ' → ' + p.version : p.version, p.name].join('\t'))]
        .join('\n')).join('\n\n');
  }
  if (action === 'update' && (args.length === 1 || args.length === 2 && value && !value.startsWith('-'))) {
    const all = await plugins.check();
    const targets = all.filter(item => item.status !== 'available' && (!value || item.id === value));
    if (value && !targets.length) throw new Error('未找到已安装的插件，请先运行 ' + command + ' list。');
    const results = [];
    let failed = false;
    for (const item of targets) {
      if (!item.updateAvailable && item.status !== 'incompatible') continue;
      try {
        await plugins.install(item.id, true);
        results.push(item.name + ' 已更新到 ' + item.version);
      } catch (error) { failed = true; results.push(item.name + ' 更新失败。' + error.message); }
    }
    if (failed) throw new Error(results.join('\n'));
    return results.join('\n') || '已安装插件均为最新兼容版本。';
  }
  if (!actions.includes(action) || args.length !== 2 || !value || value.startsWith('-'))
    throw new Error('命令或参数无效。\n' + pluginHelp(command));
  const removed = action === 'uninstall' && plugins.list().find(item => item.id === value);
  let id;
  if (action === 'import' || action === 'install' && path.extname(value).toLowerCase() === '.devkit-plugin')
    id = await plugins.importFile(path.resolve(value));
  else if (action === 'install') { await plugins.check(); id = await plugins.install(value); }
  else id = await plugins.change(value, action);
  const plugin = removed || plugins.list().find(item => item.id === id);
  return `${plugin.name} (${id}) ${action === 'uninstall' ? '已卸载' : statusNames[plugin.status]}\n插件目录：${plugins.directory}`;
}
