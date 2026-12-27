import type { HttpDraft } from './http-model';
import { Modal as WorkspaceDialog } from './project-components';
import { createPortal } from 'react-dom';
import { useMemo, useState, useRef } from 'react';
import qrcode from 'qrcode-generator';
import { QrCode } from 'lucide-react';
import { workspaceModules } from './catalog';
import { useSharingStatus } from './sharing-status';
import { copyText } from './motion-primitives';
import { useWorkspaceResource, workspaceHash } from './workspace-links';
import { type CollabModule, type PageProps } from './collab-api';
import { QuickTransfer } from './QuickTransfer';
import { TransferLinkSettings } from './TransferLinkSettings';
import { PluginPanel } from './WorkspacePlugin';
import { useOfficialPlugins } from './official-plugins';
import { CreateRelated } from './related-workspaces';
import './collaboration.css';

export function CollaborationPage({
  module,
  active,
  edit,
  onPrepareHttp,
  portalActions,
}: PageProps & {
  module: CollabModule;
  onPrepareHttp: (draft: HttpDraft) => void;
  portalActions?: HTMLElement | null;
}) {
  const { registry, desktop } = useOfficialPlugins();
  const provider = registry.workspaces[module];
  const status = useSharingStatus(),
    resource = useWorkspaceResource(module);
  const [invite, setInvite] = useState(false),
    [copyStatus, setCopyStatus] = useState(''),
    [address, setAddress] = useState('');
  const addresses = status?.running && status.services[module]?.enabled ? status.addresses : [];
  const origin = window.devkitCollab
    ? addresses.find((item) => item === address) ||
      addresses.find((item) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(new URL(item).hostname)) ||
      addresses.find((item) => !['127.0.0.1', 'localhost'].includes(new URL(item).hostname)) ||
      addresses[0]
    : location.origin;
  const localOnly = origin && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname);
  const uuid = /^[a-f0-9-]{36}$/;
  const rules = desktop.find((e) => e.group === 'workspaces' && e.id === module)?.invitePaths;
  const [prefix, value, ...rest] = (resource ?? '').split('/');
  const rule = rules?.find((r) => r.prefix === prefix);
  const accepted =
    rule &&
    value &&
    !rest.length &&
    (rule.type === 'uuid'
      ? uuid.test(value)
      : /^(?:\d{1,3}\.){3}\d{1,3}$/.test(value) && value.split('.').every((part) => Number(part) <= 255));
  const target = resource && (uuid.test(resource) || accepted) ? resource : undefined;
  const href = origin && !localOnly ? new URL('/' + workspaceHash(module, target), origin).href : '';
  const qr = useMemo(() => {
    if (!invite || !href) return '';
    const code = qrcode(0, 'M');
    code.addData(href);
    code.make();
    return code.createDataURL(4);
  }, [href, invite]);
  const title = workspaceModules.find((item) => item.id === module)?.name;
  const transferInvite = useRef<((href: string) => boolean) | null>(null);
  const inviteButton = (
    <button
      className="secondary-button"
      aria-expanded={invite}
      aria-controls={invite ? module + '-invite' : undefined}
      onClick={() => {
        setInvite(!invite);
        setCopyStatus('');
      }}
    >
      <QrCode size={16} />
      邀请设备
    </button>
  );
  const transferActions = module === 'transfer' && portalActions === undefined && (
    <div className="collab-actions collab-header">
      {inviteButton}
      {window.devkitCollab && <TransferLinkSettings active={active} />}
    </div>
  );
  return (
    <section className="collab-page" data-module={module}>
      {portalActions !== undefined ? (
        <>
          <h1 className="sr-only">{title}</h1>
          {active &&
            portalActions &&
            createPortal(
              module === 'transfer' ? (
                <>
                  {inviteButton}
                  <TransferLinkSettings readOnly active={active} />
                </>
              ) : (
                inviteButton
              ),
              portalActions,
            )}
        </>
      ) : module === 'transfer' ? (
        <h1 className="sr-only">{title}</h1>
      ) : (
        <header className="collab-header collab-context">
          <div className="collab-identity">
            <div>
              <h1 className="sr-only">{title}</h1>
              {window.devkitCollab && (
                <span className="collab-host" data-online={!!origin && !localOnly}>
                  {origin ? (localOnly ? '本机共享' : '局域网共享') : '本机工作区'}
                  {origin && <code>{new URL(origin).host}</code>}
                </span>
              )}
            </div>
          </div>
          {inviteButton}
        </header>
      )}
      {active && invite && (
        <WorkspaceDialog className="collab-invite-dialog" title="邀请设备" closeLabel="关闭邀请设备" close={() => setInvite(false)}>
          <div className="collab-invite" id={module + '-invite'}>
            {addresses.length > 1 && (
              <label>
                共享主机地址
                <select
                  value={origin}
                  onChange={(e) => {
                    setAddress(e.target.value);
                    setCopyStatus('');
                  }}
                >
                  {addresses.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {href ? (
              <>
                <img src={qr} alt="共享页面二维码" />
                <div>
                  <strong>同一局域网内扫码打开</strong>
                  <p>{href}</p>
                  <div className="invite-actions">
                    <button
                      className="primary-button"
                      onClick={() =>
                        void copyText(href).then(
                          () => setCopyStatus('已复制'),
                          () => setCopyStatus('请手动复制上方链接'),
                        )
                      }
                    >
                      {copyStatus || '复制邀请链接'}
                    </button>
                    {module !== 'transfer' ? (
                      <CreateRelated
                        from={module}
                        page="transfer"
                        resource={href}
                        beforeOpen={() => {
                          setInvite(false);
                          return true;
                        }}
                      >
                        在快传中填写邀请链接
                      </CreateRelated>
                    ) : (
                      edit && (
                        <button
                          onClick={() => {
                            if (transferInvite.current?.(href)) setInvite(false);
                            else setCopyStatus('请先处理待发送内容');
                          }}
                        >
                          填入快传
                        </button>
                      )
                    )}
                  </div>
                </div>
              </>
            ) : (
              <span>在桌面顶栏的“局域网共享”中开放此栏目，并选择局域网监听地址，即可邀请其他设备。</span>
            )}
          </div>
        </WorkspaceDialog>
      )}
      {module === 'transfer' ? (
        <QuickTransfer
          actions={transferActions}
          inviteRef={transferInvite}
          addresses={addresses}
          onAddress={window.devkitCollab ? setAddress : undefined}
          origin={origin}
          active={active}
          edit={edit}
          directory={window.devkitCollab ? status?.directory : undefined}
        />
      ) : (
        <PluginPanel id={provider} props={{ active, edit, resource, onPrepareHttp, origin }} />
      )}
    </section>
  );
}
