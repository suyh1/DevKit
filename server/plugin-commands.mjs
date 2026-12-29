import path from 'node:path';
import { isPluginLibraryIPv4 } from '../shared/plugin-library-address.mjs';

const statusNames = { available: '未安装', enabled: '已启用', disabled: '已停用', incompatible: '需更新' };
// Avoid printing the same huge linked group once per member. The first
// member carries the complete plan, later rows identify its owner by ID.
function inventoryJson(value) {
  const owners=new Map();
  return JSON.stringify(value,function(key,items) {
    if (!['linkedUpdates','linkedRollbacks'].includes(key) || !Array.isArray(items)) return items;
    if (owners.has(items)) return {groupOf:owners.get(items)};
    owners.set(items,this.id);
    return items;
  },2);
}
function localStatus(item) {
  if (item.listing==='withdrawn') return '已下架，本机'+statusNames[item.status];
  if (item.skipVersion===item.version) return statusNames[item.status]+'，批量更新跳过 v'+item.version;
  if (item.dependencyError) return '依赖不可用：'+item.dependencyError;
  if (item.status !== 'incompatible') return statusNames[item.status];
  const preference = item.preference ? statusNames[item.preference] : '启停未知';
  return '需修复或更新（原选择：' + preference + '）';
}
function listingNote(item) {
  if (item.listing==='withdrawn') return '\n已下架，使用了明确指定的历史介质。';
  if (item.listing==='unknown') return '\n无法确认当前上架状态。';
  return '';
}
function localVersion(item) {
  if (item.status === 'available') return item.version;
  const version = item.recordOnly ? '未知' : item.installedVersion || item.recordedVersion || '未知';
  return item.online && (item.updateAvailable || item.status === 'incompatible') ? version + ' → ' + item.version : version;
}
const actions = ['install', 'import', 'enable', 'disable', 'uninstall', 'rollback'];
export function pluginHelp(command) {
  return [
    'DevKit 官方插件',
    `  ${command} list [--json]                 按分类查看插件 ID、版本及当前状态`,
    `  ${command} check [--json]                检查兼容的插件更新`,
    `  ${command} update [ID]                  更新指定插件或全部已安装插件，保留启停状态`,
    `  ${command} rollback <ID>                回退至可用的上一版，批量更新跳过刚回退的版本`,
    `  ${command} install <ID>                 在线安装，保留已选启停状态`,
    `  ${command} folder [路径 | --clear]      查看、设置或忘记离线插件文件夹`,
    `  ${command} offline [--json]              离线扫描已设置的文件夹，查看可用包和校验结果`,
    `  ${command} install <ID> --offline       仅从已设置的文件夹安装或更新插件`,
    `  ${command} theme-access <ID> <主题入口> <portal|transfer|both|none>  设置访客可选的主题`,
    `  ${command} share <IPv4> <端口>          在前台只读共享离线插件库，按 Ctrl+C 停止`,
    `  ${command} lan <地址> [--json]           查看局域网插件库，例如 192.168.1.10:48731`,
    `  ${command} install <ID> --lan <地址>    仅从指定局域网插件库安装或更新插件`,
    `  ${command} import "<路径>.devkit-plugin"   离线导入（install 也接受文件路径）`,
    `  ${command} enable <ID>                  启用已安装的插件（请先确认后台服务的运行影响）`,
    `  ${command} disable <ID>                 停用插件并保留文件与数据`,
    `  ${command} uninstall <ID>               移除插件文件并保留工作数据`,
  ].join('\n');
}

async function shareLibrary(plugins, host, port, command) {
  if (!isPluginLibraryIPv4(host)) throw new Error('请指定本机局域网 IPv4 地址或 127.0.0.1。');
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error('端口必须是 1 至 65535 的整数。');
  const folder = await plugins.offlineFolder();
  if (!folder) throw new Error('请先运行 ' + command + ' folder "<路径>" 设置离线插件文件夹。');
  const status = await plugins.library.start({ host, port: Number(port), folder });
  // Both CLI entry points await this command. Keep it pending until shutdown completes.
  const stopped = Promise.withResolvers();
  process.on('SIGINT', stopped.resolve);
  process.on('SIGTERM', stopped.resolve);
  try {
    console.log('正在只读共享插件库：' + status.addresses[0]);
    console.log('离线插件文件夹：' + status.folder + '（' + status.count + ' 个插件包）');
    console.log('保持此窗口打开，按 Ctrl+C 停止共享。');
    await stopped.promise;
  } finally {
    try { await plugins.library.stop(); }
    finally {
      process.off('SIGINT', stopped.resolve);
      process.off('SIGTERM', stopped.resolve);
    }
  }
  return '已停止共享插件库。';
}

export async function runPluginCommand(plugins, args, command = 'devkit plugin') {
  const [action = 'list', value] = args;
  const reminder = item => item?.service?.consent && item.status === 'disabled'
    ? '\n插件仍暂停。确认后运行 ' + command + ' enable ' + item.id + '。' + item.service.consent.enable : '';
  if (args.length === 1 && ['-h', '--help', 'help'].includes(action)) return pluginHelp(command);
  if (action === 'theme-access') {
    const choices={portal:['portal'],transfer:['transfer'],both:['portal','transfer'],none:[]};
    if(args.length!==4 || !Object.hasOwn(choices,args[3]))throw Error('请指定插件 ID、主题入口和开放范围。');
    const selected=plugins.snapshot().extensions?.find(e=>e.provider===value && e.tokensVersion && e.id===args[2]);
    if(!selected)throw Error('未找到已启用的主题入口。');
    await plugins.shareTheme({id:value,entry:selected.id,revision:selected.revision,surfaces:choices[args[3]]});
    return selected.name+' · 访客主题范围已更新 '+args[3];
  }
  if (action === 'folder' && args.length <= 2) {
    if (value === '--clear') {
      await plugins.clearOfflineFolder();
      return '已忘记离线插件文件夹。原文件和已安装的插件均已保留。';
    }
    if (args.length === 2 && (!value || value.startsWith('-'))) throw new Error('请指定文件夹路径或使用 --clear。');
    const folder = value ? await plugins.setOfflineFolder(path.resolve(value)) : await plugins.offlineFolder();
    return folder ? '离线插件文件夹：' + folder : '未设置离线插件文件夹。';
  }
  if (action === 'share' && args.length === 3) return shareLibrary(plugins, value, args[2], command);
  const localList = action === 'offline' && (args.length === 1 || args.length === 2 && value === '--json');
  const localInstall = action === 'install' && args.length === 3 && args[2] === '--offline' && value && !value.startsWith('-');
  const lanList = action === 'lan' && (args.length === 2 || args.length === 3 && args[2] === '--json') && value && !value.startsWith('-');
  const lanInstall = action === 'install' && args.length === 4 && args[2] === '--lan' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
  const lan = lanList || lanInstall;
  if (localList || localInstall || lan) {
    const scan = lan ? await plugins.library.scan(lanList ? value : args[3]) : await plugins.scanOffline();
    if ((localList || lanList) && args.at(-1) === '--json') return inventoryJson(scan);
    if (!lan && !scan.folder) throw new Error('请先运行 ' + command + ' folder "<路径>" 设置离线插件文件夹。');
    if (localList || lanList) {
      return [lan ? '局域网插件库：' + scan.address : '离线插件文件夹：' + scan.folder, scan.warning,
        scan.packages.length ? 'ID\t状态\t版本\t文件' : '未找到 .devkit-plugin 文件。',
        ...scan.packages.map(({plugin: p, filename, problem}) => p && !problem
          ? [p.id, (p.listing==='withdrawn' ? '已下架，' : p.listing==='unknown' ? '无法确认当前上架状态，' : '')+
            (p.updateAvailable ? '可更新' : statusNames[p.status]), p.version, filename].join('\t')
          : ['—', problem, '—', filename].join('\t'))].filter(Boolean).join('\n');
    }
    const item = scan.packages.find(row => !row.problem && row.plugin?.id === value);
    if (!item && lan) throw new Error('没有找到可用的局域网插件包。请运行 ' + command + ' lan ' + scan.address + ' 查看插件和校验结果。');
    if (!item) throw new Error('没有找到可用的离线插件包。请运行 ' + command + ' offline 查看文件和校验结果。');
    const { plugin } = item;
    if (lan && plugin.listing==='withdrawn') throw Error('插件已下架，无法通过局域网安装。');
    if (lan) await plugins.library.install({ id: plugin.id, sha256: plugin.sha256, address: scan.address, expected: plugin });
    else await plugins.installOffline(plugin.id, plugin.sha256, item.filename, plugin);
    const installed = plugins.list().find(p => p.id === value);
    if (!installed || installed.installedSha256 !== plugin.sha256) throw new Error('插件状态已变化，请重新扫描。');
    const source = lan ? scan.address : path.join(scan.folder, item.filename);
    return installed.name + ' (' + value + ') v' + installed.installedVersion + ' ' + statusNames[installed.status] + '\n来源：' + source + listingNote(plugin) + reminder(installed);
  }
  if (['list','check'].includes(action) && (args.length <= 1 || args.length === 2 && value === '--json')) {
    const entries = action === 'check' ? await plugins.check() : plugins.list();
    if (value === '--json') return inventoryJson(entries);
    return Object.entries(Object.groupBy(entries, p => p.categoryName || '其他')).map(([name, group]) =>
      ['【' + name + '】', 'ID\t状态\t版本\t插件', ...group.map(p =>
        [p.id, localStatus(p) + (!p.online && p.listing!=='withdrawn' && p.status !== 'available' ? '，暂无在线版本可核对' : ''), localVersion(p), p.name].join('\t'))]
        .join('\n')).join('\n\n');
  }
  if (action === 'update' && (args.length === 1 || args.length === 2 && value && !value.startsWith('-'))) {
    const all = await plugins.check();
    const targets = all.filter(item => item.status !== 'available' && (!value || item.id === value));
    if (value && !targets.length) throw new Error('未找到已安装的插件，请先运行 ' + command + ' list。');
    const results = [], updated = [];
    let failed = false;
    const visited=new Set();
    // Repair missing providers before checking installations they may unblock.
    const ordered=targets.toSorted((a,b)=>Number(!!a.dependencyError)-Number(!!b.dependencyError));
    let refreshed;
    for (let item of ordered) {
      if (visited.has(item.id)) continue;
      if (item.dependencyError) {
        refreshed??=new Map(plugins.list().map(p=>[p.id,p]));
        item=refreshed.get(item.id) ?? item;
      }
      if (!item.online) {
        const reason = item.id + ' 本机版本 ' + localVersion(item) + '，' + localStatus(item) +
          '。在线库没有匹配的兼容包，请核对离线安装包。';
        if (value) throw new Error(reason);
        results.push(reason);
        continue;
      }
      if (!item.updateAvailable && item.status !== 'incompatible') continue;
      const members=[item,...item.linkedUpdates?.filter(other=>other.id!==item.id) ?? []];
      for (const p of members) visited.add(p.id);
      const skipped=members.find(p=>p.skipVersion===p.version);
      if (!value && skipped) {
        results.push('已跳过 '+skipped.id+' v'+skipped.version+' 及其关联更新。若要重装，请运行 '+command+' update '+skipped.id+'。');
        continue;
      }
      try {
        if (item.dependencyError && !item.updateAvailable) throw Error(item.dependencyError);
        await plugins.install(item.id, true, true, item);
        if (item.dependencyError) refreshed=undefined;
        if (item.service?.consent) updated.push([results.length,item.id]);
        for (const p of members) results.push(p.name + ' 已更新到 ' + p.version);
      } catch (error) { failed = true; results.push(item.name + ' 更新失败。' + error.message); }
    }
    if (updated.length) {
      const installed = new Map(plugins.list().map(item=>[item.id,item]));
      for (const [index,id] of updated) results[index] += reminder(installed.get(id));
    }
    if (failed) throw new Error(results.join('\n'));
    return results.join('\n') || (targets.length ? '在线库可核对的已安装插件均为最新兼容版本。' : '本机尚未安装插件。');
  }
  if (!actions.includes(action) || args.length !== 2 || !value || value.startsWith('-'))
    throw new Error('命令或参数无效。\n' + pluginHelp(command));
  const removed = action === 'uninstall' && plugins.list().find(item => item.id === value);
  let id, note='';
  if (action === 'import' || action === 'install' && path.extname(value).toLowerCase() === '.devkit-plugin') {
    const filename = path.resolve(value);
    const preview=await plugins.previewImport(filename);
    note='\n来源：'+filename+listingNote(preview);
    id = await plugins.importFile(filename,preview);
  } else if (action === 'install') {
    const item = (await plugins.check()).find(p => p.id === value && p.online);
    if (!item) throw new Error('在线库未收录此插件。');
    id = await plugins.install(value, false, true, item);
  } else if (action==='rollback') {
    const row=plugins.list().find(p=>p.id===value);
    if (!row?.rollbackVersion) throw Error(row?.rollbackProblem || '没有可验证的回退版本。');
    await plugins.change(value,action,row);
    const current=new Map(plugins.list().map(p=>[p.id,p]));
    return [...new Set([value,...row.linkedRollbacks?.map(p=>p.id) ?? []])].map(key=>{
      const result=current.get(key);
      return key+' 已回退至 v'+result.installedVersion+'，'+statusNames[result.status]+'。批量更新跳过 v'+result.skipVersion+'。';
    }).join('\n');
  } else id = await plugins.change(value, action,removed || undefined);
  if (removed?.recordOnly) return value+' 仅移除了安装记录，未核验的文件已保留。\n插件目录：'+plugins.directory;
  const plugin = removed || plugins.list().find(item => item.id === id);
  return `${plugin.name} (${id}) ${action === 'uninstall' ? '已卸载' : statusNames[plugin.status]}\n插件目录：${plugins.directory}` + note + (['import', 'install'].includes(action) ? reminder(plugin) : '');
}
