import FloatingDetails from './FloatingDetails';
import { TextInput } from './TextControl';
import { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { ExternalLink, Link2, QrCode, RefreshCw } from 'lucide-react';
import { collab, useOperation } from './collab-api';
import { copyText } from './motion-primitives';

type Link = { port: number; short: boolean; addresses: string[]; error?: string };

export function TransferLinkSettings({ readOnly = false, active = true }: { readOnly?: boolean; active?: boolean }) {
  const [open, setOpen] = useState(false);
  const [links, setLinks] = useState<Link[]>();
  const [ports, setPorts] = useState('');
  const [shorten, setShorten] = useState<number[]>([]);
  const [loadError, setLoadError] = useState('');
  const [qrAddress, setQrAddress] = useState('');
  const op = useOperation();

  const revision = useRef(0);
  const editing = useRef(false);
  const fetchLinks = useCallback(async (signal?: { alive: boolean }) => {
    const request = ++revision.current;
    setLoadError('');
    try {
      const result = await collab<Link[]>('transfer', 'links-get');
      if (request !== revision.current || (signal && !signal.alive)) return;
      setLinks(result);
      if (!editing.current) setPorts(result.map((link) => link.port).join(', '));
    } catch (error) {
      if (request === revision.current && (!signal || signal.alive)) setLoadError((error as Error).message);
    }
  }, []);

  // On shared web portal, prefetch when transfer page is active so the badge shows live count.
  useEffect(() => {
    if (!readOnly || !active) return;
    const signal = { alive: true };
    void fetchLinks(signal);
    return () => { signal.alive = false; };
  }, [readOnly, active, fetchLinks]);

  useEffect(() => {
    if (!open) { editing.current = false; setQrAddress(''); return; }
    const signal = { alive: true };
    setShorten([]);
    void fetchLinks(signal);
    return () => { signal.alive = false; };
  }, [open, fetchLinks]);

  const qrDataUrl = useMemo(() => {
    if (!open || !qrAddress) return '';
    const code = qrcode(0, 'M');
    code.addData(qrAddress);
    code.make();
    return code.createDataURL(4);
  }, [open, qrAddress]);

  function savePorts() {
    if (readOnly) return;
    void op.run(async () => {
      const values = ports.trim() ? ports.trim().split(/[，,、\s]+/u) : [];
      if (values.some((value) => !/^\d+$/.test(value)))
        throw new Error('请输入端口数字，多个端口用逗号分隔。');
      const selected = values.map(Number);
      const request = ++revision.current;
      const result = await collab<Link[]>('transfer', 'links-save', {
        ports: selected, shorten: shorten.filter(port => selected.includes(port)),
      });
      if (request !== revision.current) return '已提交，请刷新核对生效地址';
      editing.current = false;
      setLinks(result);
      setShorten([]);
      setQrAddress('');
      setPorts(result.map((link) => link.port).join(', '));
      return result.length ? '快速链接已生效' : '已关闭全部快速链接';
    });
  }

  const activeCount = links?.filter((l) => l.addresses.length > 0).length ?? 0;

  return (
    <FloatingDetails className="transfer-link-settings" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="secondary-button">
        <Link2 size={15} aria-hidden="true" />
        <span>{readOnly ? '快速链接' : '快速链接设置'}</span>
        {activeCount > 0 && <small className="transfer-link-badge">{activeCount}</small>}
      </summary>
      {open && (
        <>
          {readOnly ? (
            <div className="transfer-portal-links-head">
              <p>以下为桌面主机已开启的局域网快传快速链接。同一局域网设备打开对应地址或扫码即可直接收发，无需共享口令；已设取件密码的内容仍需凭密码领取。</p>
              <button type="button" className="text-button" disabled={op.busy} onClick={() => void fetchLinks()}>
                <RefreshCw size={13} />刷新
              </button>
            </div>
          ) : (
            <>
              <p>新端口只需告诉对方局域网 IP 和端口，例如 192.168.1.20:8780。能连到该端口的人可直接收发同一收件箱的内容，无需共享口令或访客账号。已设取件密码的内容仍需凭密码领取。</p>
              <div className="transfer-port-fields">
                <label>
                  监听端口
                  <TextInput
                    value={ports}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); savePorts(); } }}
                    disabled={!links || op.busy}
                    onChange={(event) => { editing.current = true; setPorts(event.target.value); }}
                    placeholder="例如 8780, 8781"
                  />
                  <small>多个端口用逗号分隔。移除端口并保存即可关闭对应链接。</small>
                </label>
                <button type="button" className="secondary-button" onClick={savePorts} disabled={!links || op.busy}>
                  保存端口
                </button>
              </div>
            </>
          )}
          {(loadError || op.message) && <p role="status">{loadError || op.message}</p>}
          {readOnly && links && links.length === 0 && !loadError && (
            <p className="transfer-links-empty">共享主机尚未开启快速链接。可在桌面端「局域网快传 → 快速链接设置」中配置监听端口。</p>
          )}
          {links?.map((link) => (
            <div key={link.port} className="transfer-port-links">
              {!readOnly && !link.short && <label>
                <input className="form-check" type="checkbox" disabled={op.busy} checked={shorten.includes(link.port)}
                  onChange={event => {
                    const checked = event.target.checked;
                    setShorten(current => checked ? [...current, link.port] : current.filter(port => port !== link.port));
                  }} />
                为旧端口 {link.port} 开启短地址（原长链接仍可用）
              </label>}
              {link.error && (
                <p role="status">
                  端口 {link.port} · {link.error}
                </p>
              )}
              {link.addresses.map((address) => (
                <div key={address}>
                  <code>{address}</code>
                  <div className="transfer-link-row-actions">
                    <button
                      type="button"
                      className="text-button" disabled={op.busy}
                      onClick={() =>
                        void op.run(async () => {
                          await copyText(address);
                          return '已复制快速链接';
                        })
                      }
                    >
                      复制链接
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      aria-pressed={qrAddress === address}
                      onClick={() => setQrAddress(current => current === address ? '' : address)}
                    >
                      <QrCode size={13} />二维码
                    </button>
                    {readOnly && (
                      <a className="text-button" href={address} target="_blank" rel="noopener noreferrer">
                        <ExternalLink size={13} />打开
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))}
          {qrDataUrl && (
            <div className="transfer-link-qr">
              <img src={qrDataUrl} alt="快速链接二维码" />
              <div>
                <strong>扫码直达局域网快传</strong>
                <code>{qrAddress}</code>
              </div>
            </div>
          )}
        </>
      )}
    </FloatingDetails>
  );
}
