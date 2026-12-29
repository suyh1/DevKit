import { useSingleFile } from '../ToolFileAssignment';
import { useState } from 'react';
import { Copy, Download, Files } from 'lucide-react';
import { base64File } from '../base64-file';
import { safeFilename, saveBlob } from '../files';
import { Modal } from '../project-components';
import LocalFilePicker from '../LocalFilePicker';
import SegmentedControl from '../SegmentedControl';
import { TextArea, TextInput } from '../TextControl';
import { copyText } from '../motion-primitives';
import { size } from './codec-links';

const title = '文件与 Base64 / Data URL 互转';

export default function Base64Files() {
  const [open, show] = useState(false);
  const [mode, choose] = useState<'encode' | 'restore'>('encode');
  const [file, select] = useState<{ name: string; bytes: number; url: string }>();
  const [draft, edit] = useState('');
  const [dataUrl, asUrl] = useState(true);
  const [name, rename] = useState('decoded.bin');
  const [message, note] = useState('');
  const [error, warn] = useState('');
  const [busy, wait] = useState(false);
  const restoring = mode === 'restore';
  const value = file ? (dataUrl ? file.url : file.url.slice(file.url.indexOf(',') + 1)) : draft;
  const truncated = value.length > 100_000;
  const filename = safeFilename(name.trim() || 'decoded.bin');
  function reset() {
    note('');
    warn('');
  }
  const pickFile = useSingleFile(encode);
  async function encode(source: File) {
    reset();
    wait(true);
    try {
      if (source.size > 16_000_000) throw Error('文件超过 16 MB 上限');
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(Error('文件读取失败'));
        reader.readAsDataURL(source);
      });
      select({ url, name: source.name, bytes: source.size });
      rename(source.name);
      edit('');
    } catch (reason) {
      warn(source.name + ' · ' + (reason as Error).message);
    } finally {
      wait(false);
    }
  }
  async function restore() {
    reset();
    wait(true);
    try {
      const blob = file?.bytes === 0 ? new Blob([]) : base64File(value);
      note(await saveBlob(blob, filename));
    } catch (reason) {
      warn('无法还原 ' + filename + ' · ' + (reason as Error).message);
    } finally {
      wait(false);
    }
  }
  function change(next: string) {
    select(undefined);
    edit(next);
    reset();
  }
  const close = () => show(false);
  return (
    <>
      <button
        type="button"
        className="text-button"
        aria-haspopup="dialog"
        aria-label={title}
        onClick={() => show(true)}
      >
        <Files size={15} />
        文件互转
      </button>
      {open && (
        <Modal
          title={title}
          closeLabel="关闭文件互转"
          close={close}
          busy={busy}
          className="report-detail doc-patch codec-files"
          footer={
            <footer>
              <span>
                将保存为 <strong>{filename}</strong>
              </span>
              <button className="secondary-button" type="button" disabled={busy} onClick={close}>
                关闭
              </button>
              <button
                className="run-button"
                type="button"
                disabled={busy || (!value && !file)}
                onClick={() => (restoring ? void restore() : choose('restore'))}
              >
                {restoring ? (
                  <>
                    <Download size={15} />
                    还原并保存
                  </>
                ) : (
                  '还原文件'
                )}
              </button>
            </footer>
          }
        >
          <div className="codec-file-body" data-upgrade="base64">
            <SegmentedControl
              value={mode}
              label="文件任务"
              disabled={busy}
              options={[
                { value: 'encode', label: '编码' },
                { value: 'restore', label: '还原' },
              ]}
              onChange={(value) => {
                reset();
                choose(value);
              }}
            />
            {!restoring && (
              <div className="rp-line codec-pick">
                <LocalFilePicker
                  label="编码文件"
                  showSelection={false}
                  disabled={busy}
                  onFiles={pickFile}
                />
                <span>可拖入任意文件 · 最大 16 MB</span>
                <label className="rp-line">
                  <input
                    type="checkbox"
                    className="form-check"
                    checked={dataUrl}
                    disabled={busy}
                    onChange={(e) => {
                      reset();
                      asUrl(e.target.checked);
                    }}
                  />
                  编码时附带 Data URL
                </label>
              </div>
            )}
            {file && (
              <p className="codec-file-meta">
                {file.name} · {size(file.bytes)} 字节 · {dataUrl ? '附带 Data URL' : '纯 Base64'}
              </p>
            )}
            <div className="rp-line">
              <strong>
                {truncated ? '仅预览前 4,096 字符' : '完整编码'} · {size(value.length)} 字符
              </strong>
              <button
                type="button"
                className="text-button rp-end"
                disabled={busy || !value}
                onClick={async () => {
                  reset();
                  try {
                    await copyText(value);
                    note('已复制完整编码');
                  } catch {
                    warn('复制失败，请重试');
                  }
                }}
              >
                <Copy size={15} />
                复制完整编码
              </button>
            </div>
            {truncated && (
              <p>
                复制与还原使用完整内容。
                <button type="button" className="text-button" disabled={busy} onClick={() => change('')}>
                  清空后重新粘贴
                </button>
              </p>
            )}
            <TextArea
              aria-label="文件 Base64"
              spellCheck={false}
              readOnly={!restoring || truncated || busy}
              rows={1}
              placeholder={restoring ? '粘贴 Base64 或 Data URL' : '请选择待编码文件'}
              value={truncated ? value.slice(0, 4096) : value}
              onChange={(event) => change(event.target.value)}
            />
            {restoring && (
              <label className="rp-line">
                恢复文件名
                <TextInput
                  value={name}
                  placeholder="decoded.bin"
                  disabled={busy}
                  onChange={(event) => {
                    reset();
                    rename(event.target.value);
                  }}
                />
              </label>
            )}
            {error && (
              <p className="task-error" role="alert">
                {error}
              </p>
            )}
            {message && <p role="status">{message}</p>}
          </div>
        </Modal>
      )}
    </>
  );
}
