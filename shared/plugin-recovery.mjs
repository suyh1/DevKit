// Only a registered local driver may group platform variants. Remote runtimes
// and unknown records keep their individual package IDs.
const platformId = /^([a-z][a-z0-9-]*)-(win32-x64|darwin-arm64|linux-(?:arm64|x64))$/;
const logical = id => typeof id==='string' ? platformId.exec(id)?.[1] : undefined;
export function sameDriverFamily(id, source) {
  return id!==source && !!logical(id) && logical(id)===logical(source);
}

function localDrivers(plugins) {
  const drivers = new Map();
  for (const p of plugins) {
    if (p.localOnly || p.kind!=='driver' || !p.logicalId || logical(p.id)!==p.logicalId) continue;
    // Ambiguous declarations must never merge unrelated backup records.
    drivers.set(p.logicalId, drivers.has(p.logicalId) ? null : p);
  }
  return drivers;
}

export function mergePluginRecords(records, plugins=[]) {
  const drivers=localDrivers(plugins), merged=new Map();
  for (const record of records) {
    const preferred = drivers.get(logical(record.id))?.id;
    if (!preferred) {
      merged.set(record.id, record);
      continue;
    }
    const previous = merged.get(preferred);
    const selected = previous?.id===preferred && record.id!==preferred ? previous : record;
    const origins = [previous?.sourceId, previous?.id, record.sourceId, record.id];
    const sourceId = origins.find(id=>sameDriverFamily(selected.id,id));
    merged.set(preferred, { ...selected, ...(sourceId && { sourceId }) });
  }
  return [...merged.values()];
}

export function compareRestoredPlugins(inventory, plugins) {
  const catalog = new Map(plugins.map(p => [p.id, p]));
  const drivers = localDrivers(plugins);
  return mergePluginRecords(inventory, plugins).map(({id, version, enabled, incompatible, sourceId}) => {
    const driver=drivers.get(logical(id));
    const target=driver ?? catalog.get(id);
    const installedVersion = target?.installedVersion;
    const localEnabled = target?.status === 'enabled';
    const state = enabled == null ? '启停未知' : enabled ? '启用' : '停用';
    const origin = sourceId || (driver && driver.id !== id ? id : '');
    const prefix = '备份' + (version ? ' v' + version : '版本未知') + '（' + state +
      (incompatible ? '，原安装需核对' : '') + (origin ? '，来源 ' + (platformId.exec(origin)?.[2] ?? origin) : '') + '）';
    const row = (issue, detail) => ({
      id: target?.id || id, name: target?.name || id, version, enabled, installedVersion,
      localEnabled, issue, detail: prefix + '，' + detail,
    });
    if (!target) return row('unknown', '当前主程序未收录此插件，数据仍会保留。');
    if (target.status === 'incompatible') return row('incompatible', '本机插件不兼容或已损坏，请核对可用版本。');
    if (!installedVersion) return row('missing', target.id !== id
      ? '请按当前主机平台安装对应驱动。' : '本机尚未安装。');
    const local = '本机 v' + installedVersion + '（' + (localEnabled ? '启用' : '停用') + '）';
    if (incompatible) return row('review', local + '，原安装未通过检查，请核对版本和启停选择。');
    if (installedVersion !== version) return row('version', local + '，保留本机版本。');
    if (localEnabled !== enabled) return row('state', local + '，保留本机状态。');
    return row('matched', local);
  });
}
