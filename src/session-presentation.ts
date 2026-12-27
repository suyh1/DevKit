import type { SessionField, SessionProfile } from '../shared/workspace-plugins.mjs';

type Options = Record<string, string | number>;

// Labels come from the provider. Never interpolate user names, passwords,
// free-text fields (including paths), or arbitrary properties of a host.
export function sessionCaption(profile?: SessionProfile, options?: Options) {
  if (!profile) return '';
  const labels = new Map<string, string>();
  const list: string[] = [];
  for (const field of profile.fields) {
    const value = options?.[field.key] ?? field.default;
    const choice = field.choices?.find((item) => item.value === value);
    if (choice) {
      const short = typeof choice.short === 'string' && choice.short.length <= 24 ? choice.short : choice.label;
      labels.set(field.key, short);
      list.push(choice.label);
    } else if (!field.choices && typeof field.default === 'number' && typeof value === 'number') {
      labels.set(field.key, String(value));
      list.push(field.key === profile.summary?.key ? value + ' ' + profile.summary.unit : String(value));
    }
  }
  const pattern = profile.summary?.format;
  if (typeof pattern === 'string' && pattern.length <= 160) {
    const keys = [...pattern.matchAll(/\{([a-zA-Z]\w*)\}/g)];
    if (keys.length && keys.every((match) => labels.has(match[1])))
      return pattern.replace(/\{([a-zA-Z]\w*)\}/g, (_, key: string) => labels.get(key)!);
  }
  return list.join(' · ');
}

export function modeSelector(field: SessionField) {
  return (
    !!field.portOverride &&
    !!field.choices &&
    field.choices.length <= 4 &&
    field.choices.every((item) => item.label.length <= 18)
  );
}

export function connectLabel(profile: SessionProfile | undefined, portal: boolean) {
  if (profile?.launch) return portal ? '进入远程桌面' : '保存并打开客户端';
  if (profile?.kind === 'terminal' || profile?.kind === 'device') return '保存并打开终端';
  return '保存并连接';
}
