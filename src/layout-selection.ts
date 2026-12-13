import type { Extension, Layout } from './AppearanceExtensions';

export const titles: Record<string, string> = {
  'shell.layout': '主框架', 'shell.navigation': '导航', 'overview.layout': '总览布局',
  'overview.widgets': '总览组件', 'tool.card': '工具卡片', 'shell.status': '状态栏',
};
export type Selection = Record<string, string[]>;

// Keep the logical entry and physical provider distinct. Consent to read
// local summaries never carries over to a changed package.
export const identity = (entry: Layout) =>
  [entry.publisher, entry.key, entry.provider + '/' + entry.id, entry.slot, entry.read, entry.read ? entry.revision : ''].join('|');
export const instance = (entry: Layout) => identity(entry) + '|' + entry.revision;

// Disabled packages stay installed. An uninstall or new payload must not
// leave a consent record that becomes active again after a reinstall.
export function retainInstalled(current: Selection, installed: Map<string, string>) {
  let next = current;
  for (const [slot, list] of Object.entries(current)) {
    const kept = list.filter(key => {
      const [, , local, registered, read, revision] = key.split('|');
      const digest = installed.get(local?.split('/')[0]);
      return registered === slot && !!digest && (!read || digest === revision);
    });
    if (kept.length !== list.length) {
      if (next === current) next = { ...current };
      next[slot] = kept;
    }
  }
  return next;
}

export function composeLayout(current: Selection, chosen: Layout[]): Selection {
  const next = { ...current };
  const replaced = new Set<string>();
  for (const entry of chosen) {
    const { slot } = entry;
    if (entry.mode === 'replace') {
      if (replaced.has(slot)) throw Error(titles[slot] + '只能选择一项。');
      replaced.add(slot);
      next[slot] = [identity(entry)];
    } else {
      next[slot] = [...new Set([...(next[slot] ?? []), identity(entry)])];
      if (next[slot].length > 128) throw Error(titles[slot] + '最多可添加 128 项。');
    }
  }
  return next;
}

export function resolveLayout(extensions: Extension[], current: Selection, paused = new Set<string>()) {
  const choices = extensions.filter((e): e is Layout =>
    'layout' in e && e.surfaces.includes('desktop') && Object.hasOwn(titles, e.slot));
  const index = new Map(choices.map(item => [identity(item), item]));
  const suspended: Layout[] = [];
  const slots = new Map<string, Layout[]>();
  for (const slot of Object.keys(titles)) {
    const active: Layout[] = [];
    for (const key of new Set(current[slot])) {
      const entry = index.get(key);
      if (!entry || entry.slot !== slot) continue;
      if (paused.has(instance(entry))) suspended.push(entry);
      else active.push(entry);
      if (entry.mode === 'replace') break;
    }
    slots.set(slot, active);
  }
  const active = (slot: string) => [...(slots.get(slot) ?? [])];
  const variant = (slot: string) => active(slot)[0]?.layout.variant;
  return { current, choices, active, suspended,
    frame: variant('shell.layout'), navigation: variant('shell.navigation'),
    overview: variant('overview.layout'), card: variant('tool.card'),
    widgets: active('overview.widgets'), status: active('shell.status') };
}
