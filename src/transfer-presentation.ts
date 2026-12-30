export type TransferEntry = {
  id: string;
  kind: 'file' | 'text' | 'link';
  name?: string;
  text?: string;
  sender: string;
  locked: boolean;
  direct?: boolean;
  size: number;
  expires: number;
};

export const expiryFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const MiB = 1024 * 1024;
export const browserLimit = 64 * MiB;
export function sizeOf(bytes: number) {
  // Do not round either side of the direct-download limit to the limit itself.
  if (bytes !== browserLimit && Math.abs(bytes - browserLimit) < 0.05 * MiB)
    return (bytes > browserLimit ? '> ' : '< ') + browserLimit / MiB + ' MiB';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return bytes.toFixed(unit ? 1 : 0) + ' ' + units[unit];
}

export function splitTransferName(name: string) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1 || name.length - dot > 18) return [name, ''];
  const start = /\.tar\.(gz|bz2|xz|zst)$/i.test(name) ? dot - 4 : dot;
  return [name.slice(0, start), name.slice(start)];
}
export function transferPorts(values: string[]) {
  const raw = values.flatMap((line) => (line.trim() ? line.trim().split(/[，,、\s]+/u) : []));
  const ports = raw.map(Number);
  if (raw.some((s, i) => !/^\d+$/.test(s) || ports[i] < 1 || ports[i] > 65535)) throw new Error('请输入 1 到 65535 之间的端口。');
  if (new Set(ports).size !== ports.length) throw new Error('端口不能重复。');
  return ports;
}

export function transferSource(entries: TransferEntry[], sender: string, filter: string, owns: (id: string) => boolean, query = '') {
  const text = query.trim().toLowerCase();
  return entries.filter(
    (row) =>
      (!sender || row.sender === sender) &&
      (!text || [row.name, row.sender, row.locked ? '' : row.text].some(value => value?.toLowerCase().includes(text))) &&
      (filter === 'all' || filter === row.kind || (filter === 'mine' && row.locked && owns(row.id))),
  );
}
export const transferMethodText = (direct: boolean, hours: number) => {
  const duration = hours === 168 ? '7 天' : hours + ' 小时';
  return direct
    ? '双方需在线，文件不写入主机。关闭发送页或 ' + duration + ' 后失效。'
    : '无需同时在线，文件在主机暂存 ' + duration + '，到期自动移除。';
};

// A retry is tied to the failed queue head. A stale row must never fall back to sending everything.
export function transferBatch(files: File[], text: string, direct: boolean, only?: File) {
  const selected = only ? (files[0] === only ? [only] : []) : files;
  const sendText = !only && !direct && !!text.trim();
  return { files: selected, sendText, total: selected.length + Number(sendText) };
}
