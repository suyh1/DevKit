import { pathToFileURL } from 'node:url';
import { pluginContract } from './plugin-catalog.mjs';
import { resolveEntry, localEntry } from '../shared/workspace-plugins.mjs';
import { officialPlugins } from './official-plugins.mjs';
import { acquireWorkspaceLease } from './workspace-lease.mjs';

const platform = process.platform + '-' + process.arch;
const missing = message => Object.assign(new Error(message), { status: 503 });

async function loadDriver(mode, plugins, owner) {
  const registry=plugins?.snapshot?.()?.registry;
  const registration=registry && resolveEntry(registry,'protocols',mode);
  const contract=registration ? plugins.current(registration.provider)
    : pluginContract(plugins?.list?.(), 'protocols', mode);
  if (!contract) throw missing('当前主机平台不支持该协议（' + platform + '）。');
  const { id, name } = contract;
  if ((registry && !registration) || !plugins?.has(id)) throw missing('请在主机的「官方插件」安装并启用「' + name + '」。');
  const release = await acquireWorkspaceLease(id, plugins);
  try {
    const active=plugins.current?.(id) ?? contract;
    if (!active.contributes?.protocols?.includes(localEntry(mode))) throw missing('连接入口已变化，请重新选择。');
    if (owner && owner !== active.publisher+'/'+active.logicalId) throw missing('连接提供方已变更，请重新保存档案。');
    const url = pathToFileURL(plugins.file(id, 'server/driver.mjs'));
    const driver = await import(url.href).catch(() => {
      throw missing('无法加载「' + name + '」插件，请在主机重新安装后重试。');
    });
    return { driver, release };
  } catch (error) {
    await release();
    throw error;
  }
}

export async function protocolDevices(mode, plugins = officialPlugins) {
  const { driver, release } = await loadDriver(mode, plugins);
  try {
    if (driver.sessionKind !== 'device' || typeof driver.listDevices !== 'function') throw missing('请更新设备驱动插件。');
    return await driver.listDevices();
  } finally { await release(); }
}

// A session owns its lease from the start of connection setup until both the
// transport and any active file transfer have finished, including cleanup.
export async function openProtocol(host, { size, password, session, portal = false } = {}, plugins = officialPlugins) {
  const { driver, release } = await loadDriver(host.mode, plugins, host.provider);
  try {
    const kind = driver.sessionKind;
    if (!['terminal','device','files'].includes(kind) || typeof driver.openSession !== 'function' ||
        kind === 'files' && typeof driver.transferFile !== 'function') throw missing('请更新连接插件。');
    if (portal && kind === 'device') throw Error('此设备只允许从桌面端连接。');
    if (session && session !== (kind === 'files' ? 'files' : 'terminal')) throw Error('此插件不提供所选会话类型。');
    // Never pass the saved record, its credential storage or the host's
    // terminal/session object through a driver registration.
    const { address, port, user } = host;
    const endpoint = Object.freeze({ address, port, user, mode: localEntry(host.mode),
      options: Object.freeze(structuredClone(host.options ?? {})) });
    const opened = await driver.openSession(endpoint, { size, password });
    const fileSession = kind === 'files' && { ...opened, host: endpoint };
    const connection = opened.connection ?? opened.client;
    let transfer, closing;
    const dispose = () => closing ??= Promise.resolve().then(async () => {
      if (opened.dispose) await opened.dispose();
      else opened.client.destroy();
      if (transfer) await Promise.allSettled([transfer]);
    }).finally(release);
    const disconnected = () => { void dispose().catch(() => {}); };
    connection.once('close', disconnected);
    opened.stream?.once('close', disconnected);
    if (connection.destroyed || opened.stream?.destroyed) {
      await dispose();
      throw Error('连接已断开，请重试。');
    }
    return {
      ...opened, dispose,
      ...(fileSession && {
        fileWorkbench: driver.fileWorkbench === true,
        transferFile(_entry, action, value, file, control) {
          transfer = driver.transferFile(fileSession, action, value, file, control);
          return transfer;
        },
      }),
    };
  } catch (error) {
    await release();
    throw error;
  }
}
