export function octets(address: string, prefix: number) {
  return address.split('.').map((word, index) => {
    const binary = Number(word).toString(2).padStart(8, '0');
    const network = Math.min(8, Math.max(0, prefix - index * 8));
    const role =
      network === 0 ? '主机位' : network === 8 ? '网络位' : '网络 ' + network + ' · 主机 ' + (8 - network);
    return { word, binary, network, role };
  });
}
export type IPv4Result = {
  address: string;
  cidr: string;
  prefix: number;
  firstHost: string;
  lastHost: string;
  usableHosts: number;
  totalAddresses: number;
  netmask: string;
  wildcard: string;
  network: string;
  broadcast: string | null;
  note: string;
};
