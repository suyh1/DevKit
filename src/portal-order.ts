// Only replace entries in the current editor. Saved keys for unregistered
// workspaces and entries that this visitor cannot access keep their places.
export function updatePortalEntries(
  saved: readonly string[],
  editable: readonly string[],
  next: readonly string[],
) {
  const slots = new Set(editable);
  const result: string[] = [];
  let index = 0;
  for (const key of new Set(saved)) {
    if (!slots.has(key)) result.push(key);
    else if (index < next.length) result.push(next[index++]);
  }
  return [...new Set([...result, ...next.slice(index)])];
}
