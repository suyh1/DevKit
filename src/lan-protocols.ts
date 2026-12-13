export const defaultPort:Record<string,number> = { ssh: 22, sftp: 22, share: 80 };
export const protocolName:Record<string,string> = { ssh: 'SSH', sftp: 'SFTP', share: 'DevKit 共享' };

// Providers can reserve a low range for display numbers. IPv6 endpoints use brackets.
export function displayEndpoint(text: string, base: number, count: number) {
  const match = /^(\[[a-f\d:.]+\]|[a-z\d][a-z\d.-]*):(\d{1,5})$/i.exec(text.trim());
  if (!match) return;
  const address = match[1].replace(/^\[|\]$/g, '').toLowerCase();
  const number = Number(match[2]);
  const port = number < count ? base + number : number;
  if (port < 1 || port > 65535) return;
  if (match[1].startsWith('[')) {
    try { new URL('http://' + match[1]); } catch { return; }
  }
  return { address, port };
}
