import { useEffect, useState } from 'react';
import {
  ChevronRight,
  HardDrive,
  KeyRound,
  Laptop,
  Monitor,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import ActionPopover from './ActionPopover';
import { splitTransferName, type TransferEntry } from './transfer-presentation';

export function TransferFileName({ name }: { name: string }) {
  const [base, extension] = splitTransferName(name);
  return (
    <span className="transfer-filename" title={name} dir="ltr">
      <span>{base}</span>
      {extension && <span>{extension}</span>}
    </span>
  );
}

export function TransferFileGlyph({ name }: { name: string }) {
  const extension = splitTransferName(name)[1].toLowerCase();
  const icon = /^\.(png|jpe?g|gif|webp|heic|svg|avif)$/.test(extension)
    ? 'image'
    : /^\.(csv|xlsx?|numbers|ods)$/.test(extension)
      ? 'table'
      : /^\.(tar.*|zip|rar|7z|gz)$/.test(extension)
        ? 'archive'
        : 'document';
  const Icon = { image: FileImage, table: FileSpreadsheet, archive: FileArchive, document: FileText }[icon];
  return (
    <span className="entry-glyph" data-format={icon} aria-hidden="true">
      <Icon size={17} />
    </span>
  );
}

type Props = {
  origin?: string;
  quickLink: boolean;
  addresses?: string[];
  onAddress?: (url: string) => void;
  direct: boolean;
  edit: boolean;
  busy: boolean;
  onMode: (direct: boolean) => void;
  sources: string[];
  source: string;
  onSource: (sender: string) => void;
  selected: boolean;
  onReceipts: () => void;
  pending: number;
  draft: boolean;
};
export function TransferCards({
  origin,
  quickLink,
  addresses,
  onAddress,
  direct,
  edit,
  busy,
  onMode,
  sources,
  source,
  onSource,
  selected,
  onReceipts,
  pending,
  draft,
}: Props) {
  const host = origin ? new URL(origin).host : quickLink ? window.location?.host || '快速链接' : '本机工作区';
  const context = quickLink ? '快速链接' : origin ? '共享主机' : '未开启栏目共享';
  return (
    <div className="transfer-devices">
      <ActionPopover
        label={'共享主机与收件来源 · ' + (source || host)}
        className="transfer-device"
        triggerClassName="transfer-card"
        trigger={
          <>
            <Laptop />
            <span>
              <b>{source || host}</b>
              <small>{source ? '收件来源' : context}</small>
            </span>
            <ChevronRight />
          </>
        }
      >
        <strong>
          {context} · {host}
        </strong>
        <p>
          发送到共享收件箱{pending ? ' · ' + pending + ' 个待发文件' : ''}
          {draft ? ' · 含文字草稿' : ''}
        </p>
        {!!onAddress && !!addresses && addresses.length > 1 && (
          <>
            <strong>邀请地址</strong>
            {addresses.map((url) => (
              <button key={url} aria-pressed={url === origin} onClick={() => onAddress(url)}>
                {url}
              </button>
            ))}
          </>
        )}
        <strong>按发送者查看收件</strong>
        <button aria-pressed={!source} onClick={() => onSource('')}>
          全部来源
        </button>
        {sources.map((value) => (
          <button key={value} onClick={() => onSource(value)} aria-pressed={value === source}>
            {value}
          </button>
        ))}
      </ActionPopover>
      {edit && (
        <>
          <button className="transfer-card" data-mode="direct" disabled={busy} aria-pressed={direct} onClick={() => onMode(true)}>
            <Monitor />
            <span>
              <b>在线直传</b>
              <small>发送端保持在线</small>
            </span>
            <ChevronRight />
          </button>
          <button className="transfer-card" data-mode="stored" disabled={busy} aria-pressed={!direct} onClick={() => onMode(false)}>
            <HardDrive />
            <span>
              <b>主机暂存</b>
              <small>到期释放空间</small>
            </span>
            <ChevronRight />
          </button>
          <button className="transfer-card" data-mode="receipts" aria-pressed={selected} onClick={onReceipts}>
            <KeyRound />
            <span>
              <b>取件密码</b>
              <small>查看已发布记录</small>
            </span>
            <ChevronRight />
          </button>
        </>
      )}
    </div>
  );
}

export function ResumeHint({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const id = setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now() + 5));
    return () => clearTimeout(id);
  }, [until]);
  return (
    <span>
      {now >= until
        ? '续传时段已结束，再次发送将从头上传。'
        : '预计可续传至 ' + new Date(until).toLocaleTimeString() + '。请在同一页使用原文件、有效期和密码。'}
    </span>
  );
}

export type SendIssue = { file: File; message: string; until?: number; paused?: boolean };

export function removeDescription(item: TransferEntry) {
  return item.kind === 'file' ? item.name : item.kind === 'text' ? '文字' : '链接';
}
