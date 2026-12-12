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
    `  ${command} folder [路径 | --clear]      查看、设置或忘记离线插件文件夹`,
    `  ${command} offline [--json]              离线扫描已设置的文件夹，查看可用包和校验结果`,
    `  ${command} install <ID> --offline       仅从已设置的文件夹安装或更新插件`,
    `  ${command} import "<路径>.devkit-plugin"   离线导入并启用（install 也接受文件路径）`,
    `  ${command} enable <ID>                  启用已安装的插件`,
    `  ${command} disable <ID>                 停用插件并保留文件与数据`,
    `  ${command} uninstall <ID>               移除插件文件并保留工作数据`,
  ].join('\n');
}

export async function runPluginCommand(plugins, args, command = 'devkit plugin') {
  const [action = 'list', value] = args;
  if (args.length === 1 && ['-h', '--help', 'help'].includes(action)) return pluginHelp(command);
  if (action === 'folder' && args.length <= 2) {
    if (value === '--clear') {
      await plugins.clearOfflineFolder();
      return '已忘记离线插件文件夹。原文件和已安装的插件均已保留。';
    }
    if (args.length === 2 && (!value || value.startsWith('-'))) throw new Error('请指定文件夹路径或使用 --clear。');
    const folder = value ? await plugins.setOfflineFolder(path.resolve(value)) : await plugins.offlineFolder();
    return folder ? '离线插件文件夹：' + folder : '未设置离线插件文件夹。';
  }
  const localList = action === 'offline' && (args.length === 1 || args.length === 2 && value === '--json');
  const localInstall = action === 'install' && args.length === 3 && args[2] === '--offline' && value && !value.startsWith('-');
  if (localList || localInstall) {
    const scan = await plugins.scanOffline();
    if (localList && value === '--json') return JSON.stringify(scan, null, 2);
    if (!scan.folder) throw new Error('请先运行 ' + command + ' folder "<路径>" 设置离线插件文件夹。');
    if (localList) {
      return ['离线插件文件夹：' + scan.folder, scan.warning,
        scan.packages.length ? 'ID\t状态\t版本\t文件' : '未找到 .devkit-plugin 文件。',
        ...scan.packages.map(({plugin: p, filename, problem}) => p && !problem
          ? [p.id, p.updateAvailable ? '可更新' : statusNames[p.status], p.version, filename].join('\t')
          : ['—', problem, '—', filename].join('\t'))].filter(Boolean).join('\n');
    }
    const item = scan.packages.find(row => !row.problem && row.plugin?.id === value);
    if (!item) throw new Error('没有找到可用的离线插件包。请运行 ' + command + ' offline 查看文件和校验结果。');
    const { plugin } = item;
    if (plugin.sha256 !== plugin.installedSha256)
      await plugins.installOffline(plugin.id, plugin.sha256, item.filename);
    const installed = plugins.list().find(p => p.id === value);
    if (!installed || installed.installedSha256 !== plugin.sha256) throw new Error('插件状态已变化，请重新扫描。');
    return installed.name + ' (' + value + ') v' + installed.installedVersion + ' ' + statusNames[installed.status] + '\n来源：' + path.join(scan.folder, item.filename);
  }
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
    const targets = all.filter(item => item.online && item.status !== 'available' && (!value || item.id === value));
    if (value && !targets.length) throw new Error('未找到已安装的插件，请先运行 ' + command + ' list。');
    const results = [];
    let failed = false;
    for (const item of targets) {
      if (!item.updateAvailable && item.status !== 'incompatible') continue;
      try {
        await plugins.install(item.id, true, true);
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
  else if (action === 'install') { await plugins.check(); id = await plugins.install(value, false, true); }
  else id = await plugins.change(value, action);
  const plugin = removed || plugins.list().find(item => item.id === id);
  return `${plugin.name} (${id}) ${action === 'uninstall' ? '已卸载' : statusNames[plugin.status]}\n插件目录：${plugins.directory}`;
}
