import { diffArrays } from 'diff';
import { HOSTS_MARKER_START, HOSTS_MARKER_END, mergeHostsContent } from '../shared/hosts-text.mjs';

export type HostProfile = { id: string; name: string; enabled: boolean; content: string; updatedAt: string };
export type HostsPreview = { current: string; merged: string; hostsPath: string; names: string[]; restore?: boolean };

export function draftHosts(system: string, profiles: HostProfile[], draft: HostProfile | null) {
  const items =
    draft && !profiles.some((p) => p.id === draft.id)
      ? [draft, ...profiles]
      : profiles.map((profile) => (profile.id === draft?.id ? draft : profile));
  return mergeHostsContent(
    system,
    items.filter((item) => item.enabled),
  );
}

export function hostLines(text: string, full = false) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (full) return lines;
  if (!text.trim()) return [];
  // In the mapping view omit only DevKit's generated boundary, label and spacer.
  // The full file view and the confirmation keep all lines and original numbering.
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === HOSTS_MARKER_START) {
      const end = lines.indexOf(HOSTS_MARKER_END, i + 1);
      if (end !== -1) {
        if (result.at(-1) === '') result.pop();
        if (result.length === 1 && result[0] === '') result.pop();
        for (let j = i + 1; j < end; j++) if (!lines[j].startsWith('# Profile: ')) result.push(lines[j]);
        i = end;
        continue;
      }
    }
    result.push(lines[i]);
  }
  return result;
}

type Cell = { text: string; line: number };
export type Pair = { before?: Cell; after?: Cell; added: boolean; removed: boolean };
export function alignHosts(before: string, after: string, full = false) {
  const old = hostLines(before, full),
    next = hostLines(after, full);
  let original = 0,
    updated = 0,
    added = 0,
    removed = 0;
  const rows: Pair[] = [];
  const changes = diffArrays(old, next, { timeout: 120, maxEditLength: 6000 });
  if (!changes) {
    // Never imply that an approximate alignment is an authoritative diff.
    for (let i = 0; i < Math.max(old.length, next.length); i++)
      rows.push({
        before: i < old.length ? { line: i + 1, text: old[i] } : undefined,
        after: i < next.length ? { line: i + 1, text: next[i] } : undefined,
        added: false,
        removed: false,
      });
    return { rows, added, removed, aligned: false };
  }
  let waiting: Pair[] = [];
  for (const change of changes) {
    if (change.removed) {
      waiting = change.value.map((text) => ({ before: { text, line: ++original }, removed: true, added: false }));
      removed += waiting.length;
      for (const row of waiting) rows.push(row);
    } else if (change.added) {
      added += change.value.length;
      change.value.forEach((text, i) => {
        const cell = { text, line: ++updated };
        if (waiting[i]) {
          waiting[i].after = cell;
          waiting[i].added = true;
        } else rows.push({ after: cell, removed: false, added: true });
      });
      waiting = [];
    } else {
      waiting = [];
      for (const text of change.value)
        rows.push({
          before: { text, line: ++original },
          after: { text, line: ++updated },
          added: false,
          removed: false,
        });
    }
  }
  return { rows, added, removed, aligned: true };
}
