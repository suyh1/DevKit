// Backup records are reminders only. Only serial drivers are interchangeable
// across receiving hosts. SSH packages describe independent remote targets.
const serial = /^serial-driver-(win32-x64|darwin-arm64|linux-(?:arm64|x64))$/;
const driverKey = Symbol('serial-driver');
export function isSerialDriver(id) {
  return typeof id === 'string' && serial.test(id);
}

export function mergePluginRecords(records, preferredDriver) {
  const merged = new Map();
  for (const record of records) {
    if (!isSerialDriver(record.id)) {
      merged.set(record.id, record);
      continue;
    }
    const previous = merged.get(driverKey);
    const selected = previous && previous.id === preferredDriver && record.id !== preferredDriver ? previous : record;
    const origins = new Set([previous?.sourceId, previous?.id, record.sourceId, record.id]);
    const sourceId = [...origins].find(id => isSerialDriver(id) && id !== selected.id);
    merged.set(driverKey, { ...selected, ...(sourceId && { sourceId }) });
  }
  return [...merged.values()];
}

export function compareRestoredPlugins(inventory, plugins) {
  const catalog = new Map(plugins.map(p => [p.id, p]));
  const driver = plugins.find(p => !p.localOnly && isSerialDriver(p.id));
  return mergePluginRecords(inventory, driver?.id).map(({id, version, enabled, incompatible, sourceId}) => {
    const target = isSerialDriver(id) && driver ? driver : catalog.get(id);
    const installedVersion = target?.installedVersion;
    const localEnabled = target?.status === 'enabled';
    const state = enabled == null ? '启停未知' : enabled ? '启用' : '停用';
    const origin = sourceId || (isSerialDriver(id) && target?.id !== id ? id : '');
    const prefix = '备份' + (version ? ' v' + version : '版本未知') + '（' + state +
      (incompatible ? '，原安装需核对' : '') + (origin ? '，来源 ' + origin.slice('serial-driver-'.length) : '') + '）';
    const row = (issue, detail) => ({
      id: target?.id || id, name: target?.name || id, version, enabled, installedVersion,
      localEnabled, issue, detail: prefix + '，' + detail,
    });
    if (!target) return row('unknown', '当前主程序未收录此插件，数据仍会保留。');
    if (target.status === 'incompatible') return row('incompatible', '本机插件不兼容或已损坏，请核对可用版本。');
    if (!installedVersion) return row('missing', target.id !== id
      ? '请按当前主机平台安装串口驱动。' : '本机尚未安装。');
    const local = '本机 v' + installedVersion + '（' + (localEnabled ? '启用' : '停用') + '）';
    if (incompatible) return row('review', local + '，原安装未通过检查，请核对版本和启停选择。');
    if (installedVersion !== version) return row('version', local + '，保留本机版本。');
    if (localEnabled !== enabled) return row('state', local + '，保留本机状态。');
    return row('matched', local);
  });
}
