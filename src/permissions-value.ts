export function permissionValue(input: string): number | null {
  const text = input.trim();
  if (/^[0-7]{3,4}$/.test(text)) return parseInt(text, 8);
  const symbols = text.length === 10 && /^[-dlcbps]/.test(text) ? text.slice(1) : text;
  if (!/^[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(symbols)) return null;
  let value = 0;
  for (let group = 0; group < 3; group++) {
    const [r, w, x] = symbols.slice(group * 3, group * 3 + 3);
    value |= ((r === 'r' ? 4 : 0) + (w === 'w' ? 2 : 0) + (/[xst]/.test(x) ? 1 : 0)) << (6 - group * 3);
    if (/[sStT]/.test(x)) value |= 1 << (11 - group);
  }
  return value;
}

export function permissionDetails(value: number) {
  const groups = ['owner', 'group', 'other'].map((role, index) => {
    const bits = (value >> (6 - index * 3)) & 7,
      special = !!(value & (1 << (11 - index)));
    return {
      role,
      read: !!(bits & 4),
      write: !!(bits & 2),
      execute: !!(bits & 1),
      symbolic:
        (bits & 4 ? 'r' : '-') +
        (bits & 2 ? 'w' : '-') +
        (special ? (index === 2 ? (bits & 1 ? 't' : 'T') : bits & 1 ? 's' : 'S') : bits & 1 ? 'x' : '-'),
    };
  });
  const octal = value.toString(8).padStart(4, '0');
  return {
    octal,
    symbolic: groups.map((group) => group.symbolic).join(''),
    groups,
    special: { setuid: !!(value & 0o4000), setgid: !!(value & 0o2000), sticky: !!(value & 0o1000) },
    command: `chmod ${octal} -- <path>`,
    note: '仅供换算参考，不包含 ACL、文件能力或操作系统额外权限规则。命令不会执行，使用前须把 <path> 换为实际路径。',
  };
}
