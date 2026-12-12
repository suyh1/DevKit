import { pathToFileURL } from 'node:url';
import { officialPlugins } from './official-plugins.mjs';
import { acquireWorkspaceLease } from './workspace-lease.mjs';

const platform = process.platform + '-' + process.arch;
const serialId = 'serial-driver-' + platform;
const modes = new Map([
  ['serial', [serialId, '串口驱动']],
  ['telnet', ['telnet', 'Telnet 终端']],
  ['ftp', ['file-transfer', 'FTP 与 FTPS']],
]);
const missing = message => Object.assign(new Error(message), { status: 503 });

async function loadDriver(mode, plugins) {
  if (mode === 'serial' && !['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64'].includes(platform))
    throw missing('串口驱动暂不支持当前主机平台（' + platform + '）。');
  const [id, name] = modes.get(mode);
  if (!plugins?.has(id)) throw missing('请在主机的「官方插件」安装并启用「' + name + '」。');
  const release = await acquireWorkspaceLease(id, plugins);
  try {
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

export async function serialDevices(plugins = officialPlugins) {
  const { driver, release } = await loadDriver('serial', plugins);
  try { return await driver.serialDevices(); }
  finally { await release(); }
}

// A session owns its lease from the start of connection setup until both the
// transport and any active file transfer have finished, including cleanup.
export async function openProtocol(host, { size, password } = {}, plugins = officialPlugins) {
  const { driver, release } = await loadDriver(host.mode, plugins);
  try {
    const opened = host.mode === 'serial' ? await driver.openSerial(host)
      : host.mode === 'ftp' ? await driver.openFtp(host, password)
      : await driver.openTelnet(host, size);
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
      ...(host.mode === 'ftp' && {
        useFtp(entry, action, value, file) {
          transfer = driver.useFtp(entry, action, value, file);
          return transfer;
        },
      }),
    };
  } catch (error) {
    await release();
    throw error;
  }
}
