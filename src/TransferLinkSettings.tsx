import FloatingDetails from './FloatingDetails';
import { TextInput } from './TextControl';
import { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { ExternalLink, Link2, QrCode, RefreshCw, Plus, X } from 'lucide-react';
import { collab, useOperation } from './collab-api';
import { transferPorts } from './transfer-presentation';
import { copyText } from './motion-primitives';

type Link = { port: number; short: boolean; addresses: string[]; error?: string };

export function TransferLinkSettings({ readOnly = false, active = true }: { readOnly?: boolean; active?: boolean }) {
  const [open, setOpen] = useState(false);
  const [links, setLinks] = useState<Link[]>();
  const [ports, setPorts] = useState<string[]>(['']);
  const portList = useRef<HTMLDivElement>(null);
  const firstEmpty = useRef<HTMLButtonElement>(null);
  function focusPort(index: number) {
    requestAnimationFrame(() => {
      (portList.current?.querySelectorAll('input')[index] ?? firstEmpty.current)?.focus();
    });
  }
  function replacePorts(result: Link[]) {
    setPorts(result.length ? result.map((row) => String(row.port)) : ['']);
  }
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
      setQrAddress((address) => (result.some((link) => link.addresses.includes(address)) ? address : ''));
      if (!editing.current) replacePorts(result);
    } catch (error) {
      if (request === revision.current && (!signal || signal.alive)) setLoadError((error as Error).message);
    }
  }, []);

  // On shared web portal, prefetch when transfer page is active so the badge shows live count.
  useEffect(() => {
    if (!readOnly || !active) return;
    const signal = { alive: true };
    void fetchLinks(signal);
    return () => {
      signal.alive = false;
    };
  }, [readOnly, active, fetchLinks]);

  useEffect(() => {
    if (!open) {
      editing.current = false;
      setQrAddress('');
      return;
    }
    const signal = { alive: true };
    setShorten([]);
    void fetchLinks(signal);
    return () => {
      signal.alive = false;
    };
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
      const selected = transferPorts(ports);
      const request = ++revision.current;
      const result = await collab<Link[]>('transfer', 'links-save', {
        ports: selected,
        shorten: shorten.filter((port) => selected.includes(port)),
      });
      if (request !== revision.current) return '已提交，请刷新核对生效地址';
      editing.current = false;
      setLinks(result);
      setShorten([]);
      setQrAddress('');
      replacePorts(result);
      return result.length ? '快速链接已生效 · 监听端口 ' + result.map((link) => link.port).join('、') : '已关闭全部快速链接';
    });
  }

  const activeCount = links?.filter((l) => l.addresses.length > 0).length ?? 0;

  return (
    <FloatingDetails
      className="transfer-link-settings"
      panelTitle={readOnly ? '快速链接 · 只读' : '快速链接设置'}
      onToggle={(event) => {
        op.clear();
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className="secondary-button">
        <Link2 size={15} aria-hidden="true" />
        <span>{readOnly ? '快速链接' : '快速链接设置'}</span>
        {activeCount > 0 && <small className="transfer-link-badge">{activeCount}</small>}
      </summary>
      {open && (
        <>
          {readOnly ? (
            <div className="transfer-portal-links-head">
              <p>
                以下为桌面主机已开启的局域网快传快速链接。同一局域网设备打开对应地址或扫码即可直接收发，无需共享口令；已设取件密码的内容仍需凭密码领取。
              </p>
              <button type="button" className="text-button" disabled={op.busy} onClick={() => void fetchLinks()}>
                <RefreshCw size={13} />
                刷新
              </button>
            </div>
          ) : (
            <div className="transfer-port-editor">
              <p>能访问端口的人可直接收发共享收件箱的内容，无需共享口令。受保护的内容仍需取件密码。</p>
              <div className="transfer-port-fields" ref={portList}>
                {ports.map((value, index) => (
                  <label key={index}>
                    <span>监听端口 {index + 1}</span>
                    <TextInput
                      value={value}
                      inputMode="numeric"
                      disabled={!links || op.busy}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          savePorts();
                        }
                      }}
                      onChange={(event) => {
                        editing.current = true;
                        setPorts(ports.map((current, i) => (i === index ? event.target.value : current)));
                        op.clear();
                      }}
                      placeholder="例如 8780"
                    />
                    <button
                      type="button"
                      aria-label={'移除端口 ' + (value || index + 1)}
                      disabled={!links || op.busy}
                      onClick={() => {
                        editing.current = true;
                        setPorts(ports.filter((_, i) => i !== index));
                        op.clear();
                        focusPort(Math.min(index, ports.length - 2));
                      }}
                    >
                      <X size={14} />
                    </button>
                  </label>
                ))}
              </div>
              <div className="transfer-port-commit">
                <button
                  type="button"
                  className="secondary-button"
                  ref={firstEmpty}
                  disabled={!links || op.busy}
                  onClick={() => {
                    editing.current = true;
                    setPorts([...ports, '']);
                    focusPort(ports.length);
                  }}
                >
                  <Plus size={14} />
                  添加端口
                </button>
                <span>移除后保存即关闭相应链接</span>
                <button type="button" className="primary-button" disabled={!links || op.busy} onClick={savePorts}>
                  保存端口
                </button>
              </div>
            </div>
          )}
          {(loadError || op.message) && (
            <p role="status">
              {loadError || op.message}
              {loadError && !readOnly && <button onClick={() => void fetchLinks()}>重试</button>}
            </p>
          )}
          {readOnly && links && links.length === 0 && !loadError && (
            <p className="transfer-links-empty">
              共享主机尚未开启快速链接。可在桌面端「局域网快传 → 快速链接设置」中配置监听端口。
            </p>
          )}
          {links?.map((link) => (
            <div key={link.port} className="transfer-port-links">
              <strong>
                端口 {link.port} · {link.addresses.length ? '监听中' : '未监听'} · {link.short ? '局域网短地址' : '仅限完整链接'}
              </strong>
              {!readOnly && !link.short && (
                <label>
                  <input
                    className="form-check"
                    type="checkbox"
                    disabled={op.busy}
                    checked={shorten.includes(link.port)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setShorten((current) => (checked ? [...current, link.port] : current.filter((port) => port !== link.port)));
                    }}
                  />
                  为旧端口 {link.port} 开启短地址（原长链接仍可用）
                </label>
              )}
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
                      className="text-button"
                      disabled={op.busy}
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
                      onClick={(event) => {
                        const row = event.currentTarget.parentElement?.parentElement;
                        setQrAddress((current) => (current === address ? '' : address));
                        if (address !== qrAddress) requestAnimationFrame(() => row?.scrollIntoView({ block: 'nearest' }));
                      }}
                    >
                      <QrCode size={13} />
                      二维码
                    </button>
                    {readOnly && (
                      <a className="text-button" href={address} target="_blank" rel="noopener noreferrer">
                        <ExternalLink size={13} />
                        打开
                      </a>
                    )}
                  </div>
                  {qrDataUrl && qrAddress === address && (
                    <div className="transfer-link-qr">
                      <img src={qrDataUrl} alt="快速链接二维码" />
                      <div>
                        <strong>扫码直达局域网快传</strong>
                        <code>{qrAddress}</code>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </FloatingDetails>
  );
}
