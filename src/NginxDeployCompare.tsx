import { useEffect, useMemo, useState } from 'react';
import { diffLines } from 'diff';
import { Modal } from './project-components';
import Skeleton from './Skeleton';
import type { DeployFile } from './nginx-api';
import type { DistFile } from './nginx-dist-source';

type Block = { online?: string; incoming?: string; same?: boolean };
export function configurationDiff(online: string, incoming: string) {
  // Keep adjacent deletions and insertions aligned. One DOM node per
  // contiguous block also keeps long, mostly unchanged config files cheap.
  const changes = diffLines(online, incoming, { timeout: 80, maxEditLength: 2000 });
  const blocks: Block[] = [];
  if (!changes || changes.length > 1500) return { blocks: [{ online, incoming } as Block], coarse: true };
  for (const change of changes) {
    const previous = blocks.at(-1);
    if (change.removed) blocks.push({ online: change.value });
    else if (!change.added) blocks.push({ online: change.value, incoming: change.value, same: true });
    else if (previous && previous.incoming === undefined) previous.incoming = change.value;
    else blocks.push({ incoming: change.value });
  }
  return { blocks, coarse: false };
}

export function ConfigurationDiff({ online, incoming }: { online: string; incoming: string }) {
  const { blocks, coarse } = useMemo(() => configurationDiff(online, incoming), [online, incoming]);
  const equal = online === incoming;
  const endings = !equal && online.replace(/\r\n?/g, '\n') === incoming.replace(/\r\n?/g, '\n');
  return <>
    <p className="ngd-compare-note">
      {equal ? '两份文本相同。' : endings ? '两份文本的换行格式不同。' :
        coarse ? '差异较多，显示两份原文，请逐项核对。' : '高亮显示不同的行。请核对地址、环境和接口配置。'}
    </p>
    <div className="ngd-diff" role="region" aria-label="配置原文对比" tabIndex={0}>
      <div className="ngd-diff-title"><strong>− 线上版本</strong><strong>＋ 部署包</strong></div>
      {blocks.map(({ online, incoming, same }, i) => (
        <div key={i} className="ngd-diff-block" data-same={same}>
          <pre data-empty={online === undefined} aria-label={same ? '相同内容' : '线上版本'}>{online}</pre>
          <pre data-empty={incoming === undefined} aria-label="部署包">{incoming}</pre>
        </div>
      ))}
      {equal && !online && <p>两个文件都为空。</p>}
    </div>
  </>;
}

export async function packageText(row: DeployFile, file: DistFile | undefined) {
  if (row.size > 128 * 1024) throw Error('仅支持对比不超过 128 KiB 的文本配置。');
  if (!file || file.name !== row.name || file.blob.size !== row.size)
    throw Error('部署包文件已变化，请返回上一步重新选择。');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.blob.arrayBuffer());
  } catch {
    throw Error('无法读取部署包中的 UTF-8 文本，请核对文件内容与权限。');
  }
  if (text.includes('\0')) throw Error('部署包文件包含二进制内容，不能按文本对比。');
  return text;
}

export default function NginxDeployCompare({ row, file, read, close, change }: {
  row: DeployFile;
  file?: DistFile;
  read: () => Promise<{ text: string }>;
  close: () => void;
  change: (keep: boolean) => void;
}) {
  const [pair, setPair] = useState<{ online: string; incoming: string }>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let stale = false;
    setError('');
    void (async () => {
      const incoming = await packageText(row, file);
      if (stale) return;
      const { text } = await read();
      if (typeof text !== 'string' || text.includes('\0')) throw Error('线上文件无法按文本对比。');
      if (!stale) setPair({ online: text, incoming });
    })().catch(reason => {
      if (!stale) setError((reason as Error).message);
    });
    return () => { stale = true; };
    // The parent keys this dialog by session, plan and slot. Never cache text across previews.
  }, [retry, row, file]);

  return <Modal title="对比配置" className="ngd ngd-compare" description={row.name}
    closeLabel="关闭配置对比" close={close} footer={<footer>
      <button className="secondary-button" onClick={close}>返回清单</button>
      {error && <button className="run-button" onClick={() => setRetry(n => n + 1)}>重新读取</button>}
      {pair && <button className="run-button" onClick={() => change(!row.keep)}>
        {row.keep ? '改用部署包' : '保留线上文件'}
      </button>}
    </footer>}>
    {error ? <div role="alert" className="ngd-alert">{error}</div>
      : pair ? <ConfigurationDiff {...pair} /> : <Skeleton label="正在读取两份配置…" kind="list" />}
    <small>当前选择为{row.keep ? '保留线上文件' : '使用部署包'}。这里仅调整清单，不会直接写入站点。</small>
  </Modal>;
}
