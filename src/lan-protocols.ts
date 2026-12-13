export const defaultPort = { ssh: 22, sftp: 22, vnc: 5900, rdp: 3389, ftp: 21, telnet: 23, serial: 0, share: 80 };
export const protocolName = { ssh: 'SSH', sftp: 'SFTP', vnc: 'VNC', rdp: 'RDP', telnet: 'Telnet', ftp: 'FTP', serial: '串口', share: 'DevKit 共享' };

// VNC viewers interpret :0 through :99 as display numbers. IPv6 endpoints use brackets.
export function vncEndpoint(text: string) {
  const match = /^(\[[a-f\d:.]+\]|[a-z\d][a-z\d.-]*):(\d{1,5})$/i.exec(text.trim());
  if (!match) return;
  const address = match[1].replace(/^\[|\]$/g, '').toLowerCase();
  const number = Number(match[2]);
  const port = number < 100 ? defaultPort.vnc + number : number;
  if (port < 1 || port > 65535) return;
  if (match[1].startsWith('[')) {
    try { new URL('http://' + match[1]); } catch { return; }
  }
  return { address, port };
}
