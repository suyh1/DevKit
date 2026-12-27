import { TextInput } from './TextControl';
import { useEffect, useRef, useState } from 'react';
import { Plus, Radar } from 'lucide-react';
import { lanRequest, type HostDraft } from './lan-api';
import { Modal, ModalCancel } from './project-components';

type Network = { name: string; address: string; suggestion: string };
type ScanResult = {
  scanned: number;
  devices: { address: string; name?: string; mac?: string; portOpen: boolean; response: string; elapsed?: number }[];
};
const networkId = (network: Network) => JSON.stringify([network.name, network.address]);

export default function LanDiscovery({ close, onChoose }: { close: () => void; onChoose?: (draft: Partial<HostDraft>) => void }) {
  const [interfaces, setInterfaces] = useState<Network[]>([]),
    [selected, setSelected] = useState('');
  const [range, setRange] = useState(''),
    [port, setPort] = useState(22);
  const [error, setError] = useState(''),
    [result, setResult] = useState<ScanResult>(),
    [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const activeScan = useRef('');
  useEffect(() => {
    let mounted = true;
    void lanRequest<Network[]>('scan-interfaces')
      .then((networks) => {
        if (!mounted) return;
        setInterfaces(networks);
        if (networks[0]) {
          setSelected(networkId(networks[0]));
          setRange(networks[0].suggestion);
        } else setError('未找到可用的 IPv4 网卡。');
      })
      .catch((error) => {
        if (mounted) setError(error.message);
      });
    return () => {
      mounted = false;
      if (activeScan.current) void lanRequest('scan-cancel', { id: activeScan.current }).catch(() => {});
    };
  }, []);
  async function scan() {
    const network = interfaces.find((item) => networkId(item) === selected);
    if (!network || activeScan.current) return;
    const bytes = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const id = `${bytes.slice(0, 8)}-${bytes.slice(8, 12)}-${bytes.slice(12, 16)}-${bytes.slice(16, 20)}-${bytes.slice(20)}`;
    activeScan.current = id;
    setCancelled(false);
    setResult(undefined);
    setError('');
    setBusy(true);
    try {
      const result = await lanRequest<ScanResult>('scan-start', {
        id,
        name: network.name,
        address: network.address,
        range,
        port,
      });
      if (activeScan.current === id) setResult(result);
    } catch (failure) {
      if (activeScan.current === id) {
        const message = (failure as Error).message;
        if (/abort|取消/i.test(message)) setCancelled(true);
        else setError(message);
      }
    } finally {
      if (activeScan.current === id) {
        activeScan.current = '';
        setBusy(false);
      }
    }
  }
  async function cancel() {
    const id = activeScan.current;
    if (!id) return;
    try {
      await lanRequest('scan-cancel', { id });
      if (id === activeScan.current) {
        activeScan.current = '';
        setBusy(false);
        setCancelled(true);
      }
    } catch (error) {
      if (id === activeScan.current) setError((error as Error).message);
    }
  }
  const actions = (
    <footer>
      {busy ? (
        <>
          <span className="lan-scan-progress" role="status">
            <progress aria-label="正在扫描网段" />
            正在扫描 {range}
          </span>
          <button className="secondary-button" onClick={() => void cancel()}>
            取消扫描
          </button>
        </>
      ) : (
        <ModalCancel />
      )}
      {!busy && (
        <button type="submit" form="lan-scan-form" className="run-button" disabled={busy || !selected}>
          扫描网段
        </button>
      )}
    </footer>
  );
  return (
    <Modal
      className="lan-scan-dialog"
      title="发现局域网主机"
      icon={<Radar size={18} />}
      closeLabel="关闭主机扫描"
      close={close}
      footer={actions}
    >
      <form
        id="lan-scan-form"
        className="lan-scan-fields"
        onSubmit={(event) => {
          event.preventDefault();
          void scan();
        }}
      >
        <label className="lan-field">
          <span>网卡</span>
          <select
            value={selected}
            disabled={busy || !interfaces.length}
            onChange={(event) => {
              const network = interfaces.find((item) => networkId(item) === event.target.value)!;
              setSelected(event.target.value);
              setRange(network.suggestion);
              setResult(undefined);
            }}
          >
            {interfaces.map((item) => (
              <option key={networkId(item)} value={networkId(item)}>
                {item.name} · {item.address}
              </option>
            ))}
          </select>
        </label>
        <label className="lan-field">
          <span>IPv4 网段或起止地址</span>
          <TextInput
            value={range}
            maxLength={45}
            required
            disabled={busy}
            onChange={(event) => {
              setRange(event.target.value);
              setResult(undefined);
            }}
          />
        </label>
        <label className="lan-field">
          <span>SSH 探测端口</span>
          <input
            type="number"
            min={1}
            max={65535}
            required
            value={port || ''}
            disabled={busy}
            onChange={(event) => {
              setPort(Number(event.target.value));
              setResult(undefined);
            }}
          />
        </label>
      </form>
      <p className="lan-note">每次最多扫描所选网卡直连网段内的 256 个 IPv4 地址。邻居缓存仅供识别设备。</p>
      {cancelled && (
        <p className="lan-note" role="status">
          扫描已取消，可重新扫描。
        </p>
      )}
      {result && (
        <>
          <p className="lan-note" role="status">
            已扫描 {result.scanned} 个地址，发现 {result.devices.length} 台设备。
          </p>
          <ul className="lan-scan-results">
            {result.devices.map((device) => (
              <li key={device.address}>
                <div>
                  <strong>{device.name || device.address}</strong>
                  <small>
                    {device.name ? `${device.address} · ` : ''}
                    {device.mac || '未取得 MAC'}
                  </small>
                </div>
                <span data-open={device.portOpen}>
                  {device.portOpen
                    ? '端口可达' + (device.elapsed == null ? '' : ` · ${device.elapsed} ms`)
                    : device.response === 'refused'
                      ? '端口拒绝连接'
                      : '见于邻居缓存'}
                </span>
                {onChoose && (
                  <button
                    className="secondary-button"
                    aria-label={`添加 ${device.address}`}
                    onClick={() => onChoose({ address: device.address, name: device.name || '', port, mac: device.mac })}
                  >
                    <Plus size={14} />
                    添加
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p className="pc-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
