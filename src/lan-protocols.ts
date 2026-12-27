import type { HostDraft, LanHost } from './lan-api';
import type { SessionProfile } from '../shared/workspace-plugins.mjs';

export const defaultPort: Record<string, number> = { ssh: 22, sftp: 22, share: 80 };
export const protocolName: Record<string, string> = { ssh: 'SSH', sftp: 'SFTP', share: 'DevKit 共享' };

// Providers can reserve a low range for display numbers. IPv6 endpoints use brackets.
export function displayEndpoint(text: string, base: number, count: number) {
  const match = /^(\[[a-f\d:.]+\]|[a-z\d][a-z\d.-]*):(\d{1,5})$/i.exec(text.trim());
  if (!match) return;
  const address = match[1].replace(/^\[|\]$/g, '').toLowerCase();
  const number = Number(match[2]);
  const port = number < count ? base + number : number;
  if (port < 1 || port > 65535) return;
  if (match[1].startsWith('[')) {
    try {
      new URL('http://' + match[1]);
    } catch {
      return;
    }
  }
  return { address, port };
}

/** Match the public record returned by save, including normalized URL origins and devices. */
export function savedAddress(address: string, mode: string, device = false) {
  const value = address.trim();
  if (device) return /^com/i.test(value) ? value.toUpperCase() : value;
  if (mode === 'share') return new URL(value).origin;
  return value.toLowerCase().replace(/^\[|\]$/g, '');
}

// A save returns the full list, possibly including other users' recent edits.
// Match the store's unique endpoint, account and jump route before connecting.
export function savedConnection(
  rows: readonly LanHost[],
  value: HostDraft,
  inventory: Pick<ReadonlyMap<string, unknown>, 'has'>,
  originalId?: string,
  profile?: Pick<SessionProfile, 'kind' | 'login'>,
) {
  const { mode } = value;
  const ssh = mode === 'ssh' || mode === 'sftp';
  const device = profile?.kind === 'device';
  const address = savedAddress(value.address, mode, device);
  const user = ssh ? value.user.trim() : profile?.login ? value.user?.trim() || profile.login.user : '';
  const matches = rows.filter(host =>
    host.mode === mode && host.address === address && (mode === 'share' || host.port === (device ? 0 : value.port)) &&
    (host.user || '') === user && host.jumpHostId === (ssh ? value.jumpHostId || undefined : undefined));
  const saved = matches[0];
  if (matches.length !== 1 || !saved?.id || (inventory.has(saved.id) && saved.id !== originalId)) return;
  if (mode === 'share' && (saved.visitor || '') !== (value.visitor || '').trim().normalize('NFC')) return;
  return saved;
}

export function linkedPort(
  current: number,
  standard: number,
  override: { port: number; value: string | number } | undefined,
  selection: string | number,
  edited: boolean,
) {
  if (edited || !override || (current !== standard && current !== override.port)) return current;
  return selection === override.value ? override.port : standard;
}
