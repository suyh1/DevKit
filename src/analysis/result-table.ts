export type ResultSort = { column: number; descending: boolean };
const collator = new Intl.Collator('zh-CN', { numeric: true });

export function indexResultTable(records: string[][], columnLimit?: number) {
  const columns = records[0] ?? [];
  const header = columns.slice(0, columnLimit);
  const rows = records.slice(1);
  const facetColumn = header.findIndex(label => ['问题', '状态', '差异', '严重程度', '变更类型', '结论', '问题类型', '差异类型', '类型变化'].includes(label));
  const facetValue = (row: string[]) => {
    const value = row[facetColumn] ?? '';
    return header[facetColumn] === '问题' ? value.split('：', 1)[0] : value;
  };
  const counts = new Map<string, number>();
  if (facetColumn >= 0) for (const row of rows) {
    const value = facetValue(row);
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return { columns, columnLimit, header, rows, facetColumn, facetValue, counts };
}

export function filterResultRows(index: ReturnType<typeof indexResultTable>, facet: string, needle: string) {
  const { rows, counts, facetValue, columnLimit } = index;
  const byFacet = facet && counts.has(facet);
  if (!byFacet && !needle) return rows;
  return rows.filter(row => (!byFacet || facetValue(row) === facet) &&
    (!needle || row.some((cell, i) => (columnLimit === undefined || i < columnLimit) && cell.toLocaleLowerCase().includes(needle))));
}

export function sortResultRows(matches: string[][], sort: ResultSort | null) {
  if (!sort) return matches;
  return matches.slice().sort((a, b) => {
    const order = collator.compare(a[sort.column] || '', b[sort.column] || '');
    return sort.descending ? -order : order;
  });
}
