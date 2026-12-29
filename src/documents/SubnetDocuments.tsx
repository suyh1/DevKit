import { useRef } from 'react';
import { Copy, Network, Waypoints } from 'lucide-react';
import { TextInput } from '../TextControl';
import { DocumentFrame } from './DocumentFrame';
import { useDocuments } from './document-context';
import { octets, type IPv4Result } from './ip-bits';
import './subnet.css';

const addresses = ['192.168.1.42/24', '10.0.0.1/16', '192.168.1.0/31'];

function SubnetDetails({ data }: { data: IPv4Result }) {
  const { copy } = useDocuments();
  const { network, cidr, prefix, firstHost, lastHost, usableHosts, totalAddresses, netmask, wildcard, broadcast } =
    data;
  function quick(label: string, value: string) {
    return (
      <button
        type="button"
        className="icon-button"
        title={'复制' + label}
        aria-label={'复制' + label}
        onClick={() => void copy(value)}
      >
        <Copy size={14} />
      </button>
    );
  }
  function end(label: string, value: string) {
    return (
      <div>
        <span>{label}</span>
        <div className="rp-line">
          <strong>{value}</strong>
          {quick(label, value)}
        </div>
      </div>
    );
  }
  const secondary = [
    ['网络地址', network],
    ['子网掩码', netmask],
    ['反掩码', wildcard],
    ['广播地址', broadcast],
  ] as const;
  const range = firstHost === lastHost ? firstHost : firstHost + ' – ' + lastHost;
  return (
    <div className="ip4-results output-card" tabIndex={-1}>
      <section className="report-card ip4-range">
        <div className="rp-line">
          <Waypoints size={18} />
          <h2>可用主机范围</h2>
          <button type="button" className="text-button rp-end" onClick={() => void copy(range)}>
            <Copy size={14} />
            复制范围
          </button>
        </div>
        <div className="ip4-addresses">
          {end('首个可用地址', firstHost)}
          <span className="ip4-rule" />
          {end('末个可用地址', lastHost)}
          <div className="ip4-total">
            <div className="rp-line">
              <span>共 {totalAddresses.toLocaleString()} 个地址</span>
              {quick('地址总数', String(totalAddresses))}
            </div>
            <div className="rp-line">
              <strong>{usableHosts.toLocaleString()} 台可用</strong>
              {quick('可用主机数', String(usableHosts))}
            </div>
          </div>
        </div>
        <p className={prefix >= 31 ? 'ip4-point' : undefined}>{data.note}</p>
      </section>
      <section className="report-card ip4-map">
        <div className="rp-line">
          <Network size={18} />
          <h2>网络前缀</h2>
          <strong>{cidr}</strong>
          {quick('网络前缀', cidr)}
          <div className="rp-end rp-line">
            <span className="ip4-net">网络 {prefix} 位</span>
            <span className="ip4-host">主机 {32 - prefix} 位</span>
          </div>
        </div>
        <div className="ip4-octets" aria-label={'网络位 ' + prefix + '，主机位 ' + (32 - prefix)}>
          {octets(data.address, prefix).map(({ word, binary, network, role }, index) => (
            <div key={index} className="ip4-word">
              <div className="rp-line">
                第 {index + 1} 段<strong className="rp-end">{word}</strong>
              </div>
              <div className="ip4-bits" role="img" aria-label={word + ' 对应 ' + binary + '，' + role}>
                {Array.from(binary, (bit, n) => (
                  <span
                    aria-hidden="true"
                    key={n}
                    className={n < network ? 'ip4-net' : 'ip4-host'}
                    data-bit={bit}
                    title={'第 ' + (index * 8 + n + 1) + ' 位 · ' + (n < network ? '网络' : '主机') + ' · ' + bit}
                  >
                    {bit}
                  </span>
                ))}
              </div>
              <div className="ip4-divide">
                {!!network && <span style={{ flex: network }} className="ip4-net" />}
                {network < 8 && <span style={{ flex: 8 - network }} className="ip4-host" />}
              </div>
              <span>{role}</span>
            </div>
          ))}
        </div>
      </section>
      <div className="ip4-extra">
        {secondary.map(([label, value]) => (
          <section key={label} className="report-card">
            <div className="rp-line">
              <h2>{label}</h2>
              {value && quick(label, value)}
            </div>
            <strong>{value || '无广播地址'}</strong>
          </section>
        ))}
      </div>
    </div>
  );
}

export default function SubnetDocuments() {
  const { task, ready, busy, onEdit, edit, load } = useDocuments();
  const field = useRef<HTMLInputElement>(null);
  return (
    <DocumentFrame
      runFirst
      inputLabel="地址输入"
      outputLabel={ready ? '主机范围' : '计算子网'}
      onShow={(side) => {
        if (side === 'input') {
          field.current?.focus();
          return true;
        }
      }}
      settings={
        <label
          className="ip4-control input-card rp-line"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) e.preventDefault();
          }}
          onDrop={(e) => {
            const files = e.dataTransfer.files;
            if (files.length) {
              e.preventDefault();
              void load(files, false);
            }
          }}
        >
          IPv4 / CIDR
          <TextInput
            ref={field}
            aria-label="IPv4 / CIDR"
            placeholder="192.168.10.42/24"
            spellCheck={false}
            autoComplete="off"
            disabled={busy}
            value={task.input}
            onChange={(e) => onEdit({ input: e.target.value })}
          />
        </label>
      }
      extra={
        <div className="rp-line ip4-presets">
          {task.fileName && <span title={task.fileName}>{task.fileName}</span>}
          <span>常用示例</span>
          {addresses.map((input) => (
            <button
              className="text-button"
              key={input}
              type="button"
              aria-pressed={input === task.input}
              disabled={busy}
              onClick={() => edit({ input, fileName: undefined, encoding: undefined }, true)}
            >
              {input}
            </button>
          ))}
        </div>
      }
    >
      {ready && <SubnetDetails data={JSON.parse(task.output)} />}
    </DocumentFrame>
  );
}
