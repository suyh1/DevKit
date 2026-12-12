// Backup records describe the source only. All names and installation targets
// come from the receiving host's verified catalog, never from the archive.
export function compareRestoredPlugins(inventory, plugins) {
  const catalog = new Map(plugins.map(p => [p.id, p]));
  const driver = plugins.find(p => p.id.startsWith('serial-driver-'));
  return inventory.map(({id, version, enabled}) => {
    const serial = /^serial-driver-(win32-x64|darwin-arm64|linux-(?:arm64|x64))$/.test(id);
    const target = catalog.get(id) || (serial ? driver : undefined);
    const installedVersion = target?.installedVersion;
    const localEnabled = target?.status === 'enabled';
    const state = enabled ? '启用' : '停用';
    const prefix = '备份 v' + version + '（' + state + '）';
    const row = (issue, detail) => ({
      id: target?.id || id, name: target?.name || id, version, enabled, installedVersion,
      localEnabled, issue, detail: prefix + '，' + detail,
    });
    if (!target) return row('unknown', '当前主程序未收录此插件，数据仍会保留。');
    if (target.status === 'incompatible') return row('incompatible', '本机插件不兼容，请核对可用版本。');
    if (!installedVersion) return row('missing', target.id !== id
      ? '请按当前主机平台安装串口驱动。' : '本机尚未安装。');
    const local = '本机 v' + installedVersion + '（' + (localEnabled ? '启用' : '停用') + '）';
    if (installedVersion !== version) return row('version', local + '，保留本机版本。');
    if (localEnabled !== enabled) return row('state', local + '，保留本机状态。');
    return row('matched', local);
  });
}
