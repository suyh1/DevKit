import { useOfficialPlugins } from './official-plugins';
import { TextArea } from './TextControl';
import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { readText } from './files';
import { lanRequest, type HostDraft, type HostImportRow, type LanHost } from './lan-api';
import { parseHostCsv, parseSshHosts, previewHostImport } from './lan-import';
import { Modal, ModalCancel } from './project-components';

export default function LanHostImport({
  protocols,
  close,
  onImport,
}: {
  protocols: HostDraft['mode'][];
  close: () => void;
  onImport: (hosts: LanHost[], added: string[] | undefined, total: number) => void;
}) {
  const [format, setFormat] = useState('csv'),
    [source, setSource] = useState('');
  const [filename, setFilename] = useState('');
  const [preview, setPreview] = useState<{ rows: HostImportRow[]; drafts: HostDraft[]; signature: string }>();
  const [selected, setSelected] = useState<number[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const {
    registry: { sessions },
  } = useOfficialPlugins();
  const signature = JSON.stringify([protocols, sessions]);
  const columns = [...new Set(protocols.flatMap((id) => sessions?.[id]?.fields.map((f) => f.key) ?? []))];
  const rows = preview?.signature === signature ? preview.rows : undefined;
  const file = useRef<HTMLInputElement>(null);
  function change(text: string, name = '') {
    setSource(text);
    setFilename(name);
    setPreview(undefined);
    setError('');
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const actions = (
    <footer>
      {rows && (
        <span className="lan-import-count" role="status">
          已选 {selected.length} / {rows.length} · {rows.filter((r) => r.error).length} 条失效
        </span>
      )}
      <ModalCancel />
      {preview && rows ? (
        <button
          className="run-button"
          disabled={busy || !selected.length}
          onClick={() =>
            void run(async () => {
              const result = await lanRequest<(LanHost & { imported?: boolean })[]>(
                'import-connections', preview.drafts.filter((_, index) => selected.includes(index)),
              );
              const added = result.length && result.every(host => typeof host.imported === 'boolean')
                ? result.filter(host => host.imported).map(host => host.id) : undefined;
              onImport(result.map(({ imported, ...host }) => host), added, rows.length);
            })
          }
        >
          导入选中的 {selected.length} 条
        </button>
      ) : (
        <button
          className="run-button"
          disabled={busy || !source.trim()}
          onClick={() =>
            void run(async () => {
              const parsed = format === 'csv' ? parseHostCsv(source, sessions) : parseSshHosts(source);
              if (!parsed.length) throw new Error('没有可导入的连接。');
              const rows = await previewHostImport(parsed, protocols, (items) => lanRequest('import-preview', items));
              setPreview({ drafts: parsed, rows, signature });
              setSelected(rows.filter((row) => !row.error).map((row) => row.index));
            })
          }
        >
          预览导入
        </button>
      )}
    </footer>
  );
  return (
    <Modal
      className="lan-import-dialog"
      title="导入主机连接"
      icon={<Upload size={18} />}
      closeLabel="关闭主机导入"
      close={close}
      busy={busy}
      footer={actions}
    >
      <div className="lan-import-fields">
        <label className="lan-field">
          <span>文件格式</span>
          <select
            value={format}
            disabled={busy}
            onChange={(event) => {
              setFormat(event.target.value);
              change('');
            }}
          >
            <option value="csv">CSV</option>
            <option value="ssh">OpenSSH config</option>
          </select>
        </label>
        <input
          ref={file}
          hidden
          type="file"
          onChange={(event) => {
            const input = event.currentTarget,
              selectedFile = input.files?.[0];
            input.value = '';
            if (selectedFile)
              void run(async () => {
                if (selectedFile.size > 262144) throw new Error('文件最多 256 KiB。');
                change((await readText(selectedFile)).text, selectedFile.name);
              });
          }}
        />
        <button className="file-pick-button" disabled={busy} onClick={() => file.current?.click()}>
          选择文件
        </button>
        <small className="lan-note" role="status">
          {filename && `${filename} · 已读取 · `}最多 256 KiB
        </small>
      </div>
      <label className="lan-field lan-import-source">
        <span>连接内容</span>
        <TextArea
          value={source}
          disabled={busy}
          maxLength={262144}
          rows={6}
          spellCheck={false}
          onChange={(event) => change(event.target.value)}
          placeholder={
            format === 'csv'
              ? 'name,address,user,port,group,tags\n测试机,192.168.1.20,dev,22,测试,linux|api'
              : 'Host test\n  HostName 192.168.1.20\n  User dev\n  Port 22'
          }
        />
      </label>
      <p className="lan-note">
        {format === 'csv'
          ? `必填列 address。可选列 name、mode、user、port、platform、auth、group、tags、pinned、jar、nginx。mode 可填 ${protocols.join('、')}。${columns.length ? '支持协议列 ' + columns.join('、') + '。' : ''}省略端口时使用协议默认值。标签用 | 分隔。`
          : '读取 Host、HostName、User 和 Port。密钥和跳板机可在导入后配置。'}
      </p>
      {preview && !rows && (
        <p role="status" className="lan-note">
          可用的连接方式已变化，请重新预览。
        </p>
      )}
      {rows && (
        <div className="lan-import-review">
          <label className="lan-import-all">
            <input
              className="form-check"
              type="checkbox"
              checked={selected.length > 0 && selected.length === rows.filter((row) => !row.error).length}
              disabled={busy || !rows.some((row) => !row.error)}
              onChange={(event) =>
                setSelected(event.target.checked ? rows.filter((row) => !row.error).map((row) => row.index) : [])
              }
            />
            选择全部有效连接
          </label>
          <ul className="lan-import-results" aria-label="导入预览">
            {rows.map((row) => (
              <li key={row.index}>
                <label>
                  <input
                    className="form-check"
                    type="checkbox"
                    disabled={!!row.error || busy}
                    checked={selected.includes(row.index)}
                    onChange={(event) =>
                      setSelected((current) =>
                        event.target.checked ? [...current, row.index] : current.filter((index) => index !== row.index),
                      )
                    }
                  />
                  <strong>{row.host?.name || preview?.drafts[row.index].name || `第 ${row.index + 1} 条`}</strong>
                  <span>
                    {row.host?.address || preview?.drafts[row.index].address} {row.error && <small>{row.error}</small>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p className="pc-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
