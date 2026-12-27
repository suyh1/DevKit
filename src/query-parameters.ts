/** The grouped and ordered views share the worker's duplicate-key rules. */
export function groupQuery(pairs: Iterable<readonly [string, string]>) {
  const value: Record<string, string | string[]> = Object.create(null);
  for (const [key, entry] of pairs) {
    const prior = value[key];
    if (prior === undefined) value[key] = entry;
    else if (Array.isArray(prior)) prior.push(entry);
    else value[key] = [prior, entry];
  }
  return value;
}
