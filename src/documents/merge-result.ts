import type { MergeBlock } from '../analysis/upgrades';

export type Version = 'a' | 'o' | 'b';
export type Choices = Partial<Record<number, Version>>;

export function mergeResult(blocks: MergeBlock[], choices: Choices) {
  const conflicts = blocks.flatMap((b, index) => (b.conflict ? [{ index, values: b.conflict }] : []));
  const remaining = conflicts.filter((c) => !choices[c.index]).length;
  // Never expose a truncated document while a choice is outstanding.
  const text = remaining ? undefined : blocks.flatMap((b, i) => b.ok ?? b.conflict![choices[i]!]).join('\n');
  return { conflicts, remaining, text };
}
