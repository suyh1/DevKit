export function parseManifest(text: string) {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const row = /^([a-f0-9]{64}) [ *](.+)$/i.exec(line);
    if (!row || values.has(row[2])) throw new Error('清单包含无效行或重复文件名。');
    values.set(row[2], row[1].toLowerCase());
  }
  if (!values.size) throw new Error('清单为空。');
  return values;
}

export function checksumPaths(files: File[]) {
  const seen = new Set<string>();
  return files.map((file) => {
    const path = file.webkitRelativePath?.split('/').slice(1).join('/') || file.name;
    if (seen.has(path) || /[\r\n\\]/.test(path)) throw Error('请选择相对路径唯一且不含换行或反斜线的文件。');
    seen.add(path);
    return path;
  });
}

export type FileEntry = { hex: string; bytes: number };
export type Comparison = { entries: Map<string, string>; name: string; folder?: boolean };
export function checksumRows(results: Map<string, FileEntry>, manifest?: Comparison) {
  const entries = manifest?.entries;
  const absent = entries && results.size ? [...entries.keys()].filter((name) => !results.has(name)) : [];
  let mismatches = 0,
    unlisted = 0;
  const rows = [...results.keys(), ...absent].map((name) => {
    const actual = results.get(name),
      expected = entries?.get(name);
    const status = !actual
      ? '缺少文件'
      : !entries
        ? '已计算'
        : !expected
          ? '清单未列出'
          : expected === actual.hex
            ? '清单一致'
            : '清单不一致';
    if (status === '清单不一致') mismatches++;
    if (status === '清单未列出') unlisted++;
    return { name, actual, expected, status };
  });
  return { rows, missing: absent.length, mismatches, unlisted };
}
export function manifestText(rows: Map<string, FileEntry>) {
  return [...rows].map(([name, entry]) => entry.hex + '  ' + name + '\n').join('');
}
