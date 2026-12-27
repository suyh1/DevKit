import { copyText } from './motion-primitives';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FileText, Files, Folder, ShieldCheck } from 'lucide-react';
import { TextInput } from './TextControl';
import { fileDigest } from './file-digest';
import { downloadBlob, readText, saveText } from './files';
import { Modal } from './project-components';
import { digestFormatError, digestMatches } from './tool-experience';
import LocalFilePicker from './LocalFilePicker';
import ChecksumList from './ChecksumList';
import {
  checksumPaths,
  parseManifest,
  checksumRows,
  manifestText,
  type FileEntry,
  type Comparison,
} from './checksum-model';
import './checksums.css';
export { checksumPaths, parseManifest } from './checksum-model';

export default function FileChecksums({
  active,
  initial,
  modes,
  headingActions,
}: {
  active: boolean;
  initial?: 'source' | 'manifest';
  modes: ReactNode;
  headingActions?: ReactNode;
}) {
  const [rows, setRows] = useState(new Map<string, FileEntry>());
  const [comparison, compare] = useState<Comparison>();
  const [manifestError, problem] = useState('');
  const [folder, setFolder] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [page, setPage] = useState(0);
  const [expected, setExpected] = useState('');
  const [open, show] = useState(false);
  const generation = useRef(0);
  const version = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const report = useMemo(() => checksumRows(rows, comparison), [rows, comparison]);
  const first = report.rows[0];
  const single = rows.size === 1 ? first : undefined;
  const value = single?.actual?.hex ?? '';
  const mismatch = digestFormatError(value, expected, 'hex');
  const equal = digestMatches(value, expected, 'hex');
  useEffect(() => {
    if (active && initial) show(true);
  }, [active, initial]);
  useEffect(
    () => () => {
      generation.current++;
      version.current++;
    },
    [],
  );
  function cancel() {
    generation.current++;
    setBusy(false);
    setStatus('已取消计算');
  }
  async function calculate(files: File[], directory = false) {
    if (!files.length) return;
    const current = ++generation.current;
    const name = directory ? files[0].webkitRelativePath?.split('/')[0] || '当前目录' : '';
    setBusy(true);
    setStatus('准备读取 ' + files.length + ' 个文件');
    try {
      const paths = checksumPaths(files);
      const result = new Map<string, FileEntry>();
      for (const [index, file] of files.entries()) {
        if (generation.current !== current) return;
        const path = paths[index];
        const hex = await fileDigest(
          file,
          (read) => {
            if (generation.current === current)
              setStatus(
                (name ? name + ' · ' : '') +
                  (index + 1) +
                  ' / ' +
                  files.length +
                  ' · ' +
                  path +
                  ' · ' +
                  Math.floor((100 * read) / Math.max(file.size, 1)) +
                  '%',
              );
          },
          () => generation.current !== current,
        );
        result.set(path, { hex, bytes: file.size });
      }
      if (generation.current !== current) return;
      setRows(result);
      setExpected('');
      setPage(0);
      setFolder(name);
      setStatus('已计算 ' + result.size + ' 个文件');
    } catch (e) {
      if (generation.current === current)
        setStatus((e instanceof Error ? e.message : String(e)) + (rows.size ? ' 仍显示上次结果。' : ''));
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }
  function baseline() {
    if (!folder || !rows.size || busy) return;
    version.current++;
    setReading(false);
    problem('');
    compare({ name: folder, folder: true, entries: new Map([...rows].map(([key, { hex }]) => [key, hex])) });
    setPage(0);
    setStatus('基准已保存，待选择比对目录');
  }
  async function loadManifest(files: File[]) {
    if (!files.length) return;
    const current = ++version.current;
    setReading(true);
    problem('');
    try {
      if (files.length !== 1) throw Error('一次只可导入一个对照清单。');
      const file = files[0],
        entries = parseManifest((await readText(file)).text);
      if (current !== version.current) return;
      compare({ name: file.name, entries });
      setPage(0);
      setStatus('已导入校验清单');
    } catch (e) {
      if (current === version.current)
        problem((e instanceof Error ? e.message : String(e)) + (comparison ? ' 仍使用原对照。' : ''));
    } finally {
      if (current === version.current) setReading(false);
    }
  }
  async function copy(text: string) {
    const current = generation.current;
    try {
      await copyText(text);
      if (current === generation.current) setStatus('已复制完整 SHA-256');
    } catch {
      if (current === generation.current) setStatus('剪贴板不可用，请选中完整值手动复制。');
    }
  }
  async function save() {
    const current = generation.current;
    try {
      const text = manifestText(rows);
      // Chromium adds .txt to extensionless text/plain downloads.
      const message = window.devkitDesktop
        ? await saveText(text, 'SHA256SUMS')
        : downloadBlob(new Blob([text], { type: 'application/octet-stream' }), 'SHA256SUMS');
      if (generation.current === current) setStatus(message);
    } catch (e) {
      if (generation.current === current) setStatus(e instanceof Error ? e.message : String(e));
    }
  }
  if (!active) return null;
  const chooseFolder = comparison?.folder ? '选择待比较目录' : folder ? '重新计算目录' : '计算目录';
  const summary = (
    <div className="rp-line check-feedback">
      {folder && (
        <b>
          <Folder size={15} /> {folder}
        </b>
      )}
      {comparison && (
        <span>
          {comparison.folder ? '基准' : '清单'} · {comparison.name} · {comparison.entries.size} 项
        </span>
      )}
      <span role="status" aria-live="polite">
        {status}
      </span>
      {busy && (
        <button type="button" className="secondary-button" onClick={cancel}>
          取消计算
        </button>
      )}
    </div>
  );
  const list = !!rows.size && !busy && (
    <ChecksumList report={report} page={page} change={setPage} save={save} copy={copy} dialog={open} />
  );
  const verify = single && !busy && !folder && (
    <div className="check-one">
      <label>
        预期 SHA-256 · {single.name}
        <TextInput
          aria-label="预期 SHA-256"
          value={expected}
          placeholder="可选 · 64 个十六进制字符"
          spellCheck={false}
          onChange={(e) => setExpected(e.target.value)}
        />
      </label>
      {equal !== null && (
        <strong role="status" data-bad={!equal}>
          {equal ? '预期值一致' : mismatch || '预期值不一致'}
        </strong>
      )}
    </div>
  );
  function close() {
    show(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  return (
    <div className="rp-scroll tool-document checksum-work" data-block-run="true">
      <div className="rp-line rp-commands">
        {modes}
        <span>SHA-256</span>
        <button ref={trigger} className="secondary-button" type="button" onClick={() => show(true)}>
          <Files size={15} />
          文件校验与清单核对
        </button>
        <div className="rp-end">{headingActions}</div>
      </div>
      {!open && (
        <>
          {summary}
          {verify}
          {list}
          {!busy && !rows.size && (
            <section
              className="report-card check-start"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void calculate(Array.from(e.dataTransfer.files));
              }}
            >
              <ShieldCheck size={24} />
              <h2>选择或拖入待校验文件</h2>
              <p>可同时选取多份文件，也可选择目录并导入 SHA256SUMS 核对。</p>
              <button type="button" className="primary-button" onClick={() => show(true)}>
                选择文件或目录
              </button>
            </section>
          )}
        </>
      )}
      {open && (
        <Modal
          title="文件 SHA-256 与批量校验"
          wide
          className="checksum-panel"
          close={close}
          closeLabel="关闭文件校验"
          footer={
            <div className="pc-actions">
              <button type="button" className="primary-button" onClick={close}>
                {rows.size && !busy ? '返回清单' : '返回文件校验'}
              </button>
            </div>
          }
        >
          <div className="check-sources">
            <section>
              <h3>待校验文件</h3>
              <label
                className="check-pick"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void calculate(Array.from(e.dataTransfer.files));
                }}
              >
                <Files size={17} />
                选择或拖入文件
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  data-modal-focus={initial !== 'manifest' ? true : undefined}
                  aria-label="选择或拖入待校验文件"
                  onChange={(e) => {
                    void calculate(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
                <small>可同时选择多个文件</small>
              </label>
              <div className="rp-line">
                <LocalFilePicker
                  label={chooseFolder}
                  directory
                  showSelection={false}
                  onFiles={(files) => void calculate(files, true)}
                />
                {folder && !busy && (
                  <button className="text-button" type="button" onClick={baseline}>
                    将当前目录设为对照基准
                  </button>
                )}
              </div>
            </section>
            <section>
              <h3>对照清单 · 可选</h3>
              <label
                className="check-pick"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void loadManifest(Array.from(e.dataTransfer.files));
                }}
              >
                <FileText size={17} />
                导入 SHA256SUMS
                <input
                  className="sr-only"
                  type="file"
                  data-modal-focus={initial === 'manifest' ? true : undefined}
                  aria-label="导入 SHA256SUMS"
                  onChange={(e) => {
                    void loadManifest(Array.from(e.target.files ?? []));
                    e.target.value = '';
                  }}
                />
                <small>
                  {reading
                    ? '正在读取清单'
                    : comparison
                      ? comparison.name + ' · ' + comparison.entries.size + ' 项'
                      : '只选一个清单文件'}
                </small>
              </label>
              {manifestError && <span role="alert">{manifestError}</span>}
              {comparison && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    version.current++;
                    setReading(false);
                    compare(undefined);
                    setPage(0);
                    problem('');
                    setStatus('已移除对照');
                  }}
                >
                  移除对照
                </button>
              )}
            </section>
          </div>
          {verify}
          {summary}
          {list}
        </Modal>
      )}
    </div>
  );
}
