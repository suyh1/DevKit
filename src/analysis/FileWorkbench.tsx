import { toolWorkerUrl } from '../tool-plugins';
import { useOfficialPlugins } from '../official-plugins';
import FloatingDetails from '../FloatingDetails';
import { TextArea, TextInput } from '../TextControl';
import { useEffect, useRef, useState } from 'react';
import { ChevronsLeftRight, ClipboardCopy, Download, FileInput, FileSearch, Play, X } from 'lucide-react';
import LocalFilePicker from '../LocalFilePicker';
import SegmentedControl from '../SegmentedControl';
import { MotionButton } from '../Motion';
import FaviconPreview from './FaviconPreview';
import FileMeta from '../FileMeta';
import Skeleton from '../Skeleton';
import AnalysisTable from './AnalysisTable';
import { byAnalysis } from './catalog';
import { saveBlob } from '../files';
import { copyText } from '../motion-primitives';
import type { FileReport } from './file-analysis';
import { parseHexInput } from './binary-struct';
import { exportImageSource, imageReport, imageTools, type ImageReport } from './images';
import './analysis.css';

function useUrl(blob?: Blob) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!blob) {
      setUrl('');
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}
const customBinarySpec = '[{"name":"magic","type":"u16be"},{"name":"flags","type":"bits","bits":["ACK","ENC","FIN"]},{"name":"len","type":"u16le"},{"name":"payload","type":"ascii","length":4},{"name":"crc","type":"crc16-modbus"}]';
const accept: Record<string, string> = {
  'excel-inspect': '.xlsx',
  'jar-inspect': '.jar,.war,.zip',
  'zip-inventory': '.zip,.jar',
  'parquet-view': '.parquet,.pq',
  'cert-inspect': '.pem,.der,.crt,.cer',
  'sqlite-inspect': '.sqlite,.sqlite3,.db,.db3',
  'font-inspect': '.ttf,.otf,.woff,.woff2,.ttc',
};
export type FileAnalysisDraft = { file?: File; right?: File; options?: Record<string, string>; pasteText?: string };
export default function FileWorkbench({ id, preset, initialDraft, onDraft }: {
  id: string; preset?: Record<string, string>; initialDraft?: FileAnalysisDraft; onDraft?: (draft: FileAnalysisDraft) => void;
}) {
  const spec = byAnalysis.get(id);
  const plugins = useOfficialPlugins();
  const workerUrl = toolWorkerUrl(id, plugins);
  const entry = plugins.desktop.find(e => e.group === 'tools' && e.id === id && e.fileView);
  const compareImage = entry?.fileView === 'compare-image';
  const fields = entry?.fields ?? [];
  const [file, setFile] = useState(initialDraft?.file),
    [right, setRight] = useState(initialDraft?.right),
    [o, options] = useState<Record<string, string>>(initialDraft?.options ?? {});
  const params = Object.fromEntries(fields.map(f => {
    const value = o[f.key] ?? f.default;
    const valid = f.entries ? f.entries.some(([key]) => key === value)
      : f.min === undefined || (Number.isInteger(Number(value)) && Number(value) >= f.min && Number(value) <= f.max!);
    return [f.key, valid ? value : f.default];
  }));
  const [report, setReport] = useState<FileReport>(),
    [images, setImages] = useState<ImageReport>(),
    [error, setError] = useState(''),
    [saveMessage, setSaveMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [sheetNames, setSheets] = useState<string[]>([]);
  const [columnFilter, setColumnFilter] = useState('');
  const [columnNames, setColumns] = useState<string[]>([]);
  const [idx, choose] = useState(0),
    [split, slider] = useState(50),
    [zoom, magnify] = useState(100),
    [pasteText, setText] = useState(initialDraft?.pasteText ?? '');
  const seq = useRef(0),
    worker = useRef<Worker | null>(null);
  const original = useUrl(file),
    second = useUrl(right),
    chosen = images?.files[idx],
    out = useUrl(chosen?.blob);
  const [fontFamily, setFontFamily] = useState('');
  useEffect(() => { onDraft?.({ file, right, options: o, pasteText }); }, [onDraft, file, right, o, pasteText]);
  useEffect(() => {
    if (id !== 'font-inspect' || !workerUrl || !file || typeof FontFace === 'undefined') { setFontFamily(''); return; }
    const name = `devkit-font-preview-${Date.now()}`;
    let active = true;
    let loaded: FontFace | null = null;
    try {
      void file.arrayBuffer().then(bytes => new FontFace(name, bytes).load()).then((f) => {
        if (!active) return;
        loaded = f;
        document.fonts.add(f);
        setFontFamily(name);
      }).catch(() => { if (active) setFontFamily(''); });
    } catch { setFontFamily(''); }
    return () => {
      active = false;
      if (loaded) document.fonts.delete(loaded);
    };
  }, [id, file, workerUrl]);
  function reset() {
    seq.current++;
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setReport(undefined);
    setImages(undefined);
    setError('');
    choose(0);
  }
  useEffect(() => {
    reset();
  }, [preset, workerUrl]);
  function option(k: string, v: string) {
    if (k !== 'previewText') reset();
    options(current => ({
      ...current, ...(k === 'template' && v === 'custom' && current.spec === undefined ? { spec: customBinarySpec } : {}), [k]: v,
    }));
  }
  const selectedColumns = o.columns?.trim() ? o.columns.split(',').map(name => name.trim()) : columnNames;
  const visibleColumns = columnNames.filter(name => name.toLocaleLowerCase().includes(columnFilter.trim().toLocaleLowerCase()));
  function pick(f: File | undefined, other = false) {
    reset();
    if (other) setRight(f);
    else {
      setFile(f);
      setSheets([]);
      setColumns([]); setColumnFilter('');
      options((old) => ({ ...old, sheet: '', columns: '', offset: '0' }));
    }
  }
  useEffect(
    () => () => {
      seq.current++;
      worker.current?.terminate();
    },
    [],
  );
  async function run() {
    reset();
    const job = seq.current;
    let source: File | undefined = file;
    if (!source && id === 'encoding-repair' && pasteText) {
      source = new File([pasteText], '粘贴文本.txt');
    } else if (!source && id === 'binary-struct' && pasteText.trim()) {
      try {
        const bytes = parseHexInput(pasteText);
        source = new File([bytes.buffer as ArrayBuffer], 'hex-slice.bin');
      } catch (err) {
        setError((err as Error).message);
        return;
      }
    }
    if (!source) {
      setError(id === 'binary-struct' ? '请先选择本地文件或粘贴十六进制字节' : '请先选择本地文件');
      return;
    }
    setBusy(true);
    try {
      if (isImage) {
        const needsWorker = workerUrl || (id === 'vision-sim' && typeof OffscreenCanvas === 'function');
        let result: ImageReport;
        if (needsWorker) {
          const [leftImage, rightImage] = await Promise.all([exportImageSource(source), right ? exportImageSource(right) : undefined]);
          if (job !== seq.current) return;
          const w = workerUrl ? new Worker(workerUrl, {type:'module'}) : new Worker(new URL('./image.worker.ts', import.meta.url), { type: 'module' });
          worker.current = w;
          result = await new Promise<ImageReport>((resolve, reject) => {
            w.onmessage = event => event.data.error ? reject(Error(event.data.error)) : resolve(event.data.report);
            w.onerror = () => reject(Error('图片处理模块加载失败'));
            w.postMessage({ id, file: leftImage, options: entry ? params : o, right: rightImage });
          });
        } else {
          result = await imageReport(id, source, o);
        }
        if (job !== seq.current) return;
        setImages(result);
        choose(result.selected !== undefined && result.files[result.selected] ? result.selected : 0);
      } else {
        const w = workerUrl ? new Worker(workerUrl, {type:'module'}) : new Worker(new URL('./file.worker.ts', import.meta.url), { type: 'module' });
        worker.current = w;
        const data = await new Promise<FileReport>((resolve, reject) => {
          w.onmessage = (e) => (e.data.error ? reject(Error(e.data.error)) : resolve(e.data.report));
          w.onerror = () => reject(Error('文件处理模块加载失败'));
          const effective = entry ? params : { ...preset, ...o };
          if (id === 'binary-struct' && effective.template === 'custom' && effective.spec === undefined) effective.spec = customBinarySpec;
          w.postMessage({ id, file: source, right, options: effective });
        });
        if (job !== seq.current) return;
        setReport(data);
        if (data.choices) setSheets(data.choices);
        if (data.columnNames) setColumns(data.columnNames);
      }
    } catch (e) {
      if (job === seq.current) setError((e as Error).message);
    } finally {
      if (job === seq.current) {
        worker.current?.terminate();
        worker.current = null;
        setBusy(false);
      }
    }
  }
  const select = (key: string, label: string, values: string[], fallback: string) => (
    <label>
      {label}
      <select value={o[key] ?? fallback} onChange={(e) => option(key, e.target.value)}>
        {values.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </label>
  );
  const text = (key: string, label: string, example = '') => (
    <label>
      {label}
      <TextInput value={o[key] ?? ''} placeholder={example} onChange={(e) => option(key, e.target.value)} />
    </label>
  );
  const isImage = compareImage || imageTools.has(id);
  const isKit = id === 'favicon-kit';
  const hasSecond = ['zip-inventory', 'pixel-diff', 'bundle-size', 'source-map'].includes(id);
  const sourceLabel = id === 'zip-inventory' ? '第一个压缩包' : isKit ? '图标母图' : id === 'pixel-diff' ? '原图' : isImage ? '源图片' : '源文件';
  const secondLabels: Record<string, string> = {
    'pixel-diff': '对照图',
    'zip-inventory': '第二个压缩包（可选）',
    'source-map': '异常堆栈（可在右侧粘贴）',
    'bundle-size': '新版构建统计（可在右侧粘贴）',
  };
  function drop(files: File[], other = false) {
    if (files[0]) pick(files[0], other);
    if (!other && hasSecond && files[1]) pick(files[1], true);
  }
  const field = (other = false) => {
    const selected = other ? right : file;
    const label = other ? (secondLabels[id] ?? '第二张截图') : sourceLabel;
    const format = isImage ? '图片' : accept[id]?.replaceAll('.', '').split(',').join(' / ').toUpperCase();
    return (
      <div className="file-source">
        {hasSecond && id !== 'pixel-diff' && <strong>{label}</strong>}
        <LocalFilePicker
          showSelection={id !== 'pixel-diff'}
          label={(selected ? '更换' : '选择') + label.replace('（可选）', '')}
          hint={id === 'pixel-diff' ? undefined : ['或拖入此处', format, isImage ? '≤ 64 MiB' : '≤ 128 MiB'].filter(Boolean).join(' · ')}
          accept={isImage ? 'image/*' : accept[id]}
          onFiles={(files) => drop(files, other)}
        />
        {selected && (
          <div className="file-selected">
            <FileMeta name={selected.name} encoding={selected.size.toLocaleString() + ' 字节'} />
            <button
              type="button"
              className="icon-button"
              aria-label={'移除' + label}
              onClick={() => pick(undefined, other)}
            >
              <X size={15} />
            </button>
          </div>
        )}
      </div>
    );
  };
  const summary = report?.summary ?? images?.summary,
    exportText = report?.data ?? report?.rows ?? images?.text;
  return (
    <section
      className="analysis-file file-workbench"
      data-file-tool={id}
      tabIndex={id === 'qr-code' ? 0 : undefined}
      onPaste={(e) => {
        if (id === 'qr-code' && e.clipboardData.files[0]) {
          e.preventDefault();
          pick(e.clipboardData.files[0]);
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        drop(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="devkit-bento file-layout">
        <section className="file-input-panel">
          <div className="file-panel-title">
            <FileInput size={18} />
            <h2>{id === 'pixel-diff' ? '待比较的截图' : spec?.inputLabel ?? '二维码图片'}</h2>
          </div>
          {id === 'pixel-diff' && <small className="pixel-file-hint">选择或拖入两张图片，每张最多 64 MiB。</small>}
          <div className="file-sources">
            {field()}
            {hasSecond && field(true)}
          </div>
          <div className="analysis-fields file-options">
            {id === 'encoding-repair' && (
              <>
                <details className="file-advanced"><summary>编码与修复选项</summary>{select('encoding', '源编码', ['auto', 'utf-8', 'gb18030', 'utf-16le', 'utf-16be'], 'auto')}
                {select('dest', '导出编码', ['utf-8', 'gb18030', 'utf-16le', 'utf-16be'], 'utf-8')}
                <label>
                  文本修复
                  <select value={o.repair ?? ''} onChange={(e) => option('repair', e.target.value)}>
                    <option value="">直接读取</option>
                    <option value="gbk">还原被当作 GBK 读取的 UTF-8</option>
                    <option value="latin1">还原被当作 Latin-1 读取的 UTF-8</option>
                  </select>
                </label>
                </details>
                <label>
                  或粘贴乱码文本
                  <TextArea
                    value={pasteText}
                    onChange={(e) => {
                      reset();
                      setText(e.target.value);
                      setFile(undefined);
                    }}
                  />
                </label>
              </>
            )}
            {id === 'cert-inspect' && text('host', '核对域名', 'www.example.com')}
            {id === 'parquet-view' && (
              <>
                {text('columns', '导出列（默认全部）', 'id,name')}
                {text('offset', '起始行偏移', '0')}
                {text('limit', '读取行数', '按单元格上限自动读取')}
                {columnNames.length > 0 && <>
                  <label>查找列名<input type="search" value={columnFilter} onChange={e => setColumnFilter(e.target.value)} /></label>
                  <label>选择导出列 · {selectedColumns.length} / {columnNames.length}
                    <select multiple value={selectedColumns} onChange={e => {
                      const next = new Set(selectedColumns.filter(name => !visibleColumns.includes(name)));
                      for (const opt of e.target.selectedOptions) next.add(opt.value);
                      option('columns', columnNames.filter(name => next.has(name)).join(','));
                    }}>
                      {visibleColumns.map(name => <option key={name}>{name}</option>)}
                    </select>
                  </label>
                  {!visibleColumns.length && <small>无匹配列名</small>}
                </>}
              </>
            )}
            {id === 'font-inspect' && (
              <>
                {text('previewText', '自定义预览样字', 'DevKit 开发者工具箱 0123456789 AaBbCc')}
              </>
            )}
            {id === 'pixel-diff' && (
              <>
                <label>
                  色差容差 {o.tolerance ?? '0.1'}
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step=".01"
                    value={o.tolerance ?? '.1'}
                    onChange={(e) => option('tolerance', e.target.value)}
                  />
                </label>
                <label>
                  <input
                    className="form-check" type="checkbox"
                    checked={o.aa === 'on'}
                    onChange={(e) => option('aa', e.target.checked ? 'on' : 'off')}
                  />
                  计入抗锯齿像素
                </label>
              </>
            )}
            {fields.map(f => {
              if(f.hideWhen && params[f.hideWhen.key] === f.hideWhen.value) return null;
              const value = params[f.key];
              const change = (v: string) => option(f.key, v);
              if (f.entries && f.entries.length <= 3 && f.entries.every(([,name]) => name.length <= 8))
                return <div key={f.key} className="file-format">
                  <span>{f.label}</span>
                  <SegmentedControl label={f.label} value={value} options={f.entries.map(([value,label])=>({value,label}))} onChange={change} />
                </div>;
              if (f.entries) return <label key={f.key}>{f.label}
                <select value={value} onChange={e => change(e.target.value)}>
                  {f.entries.map(([key,label])=><option key={key} value={key}>{label}</option>)}
                </select></label>;
              return <label key={f.key}>{f.label}{f.min !== undefined ? ' ' + value : ''}
                <input type={f.min !== undefined ? 'range' : 'text'} min={f.min} max={f.max}
                  value={value} onChange={e=>change(e.target.value)} />
              </label>;
            })}
            {id === 'binary-struct' && (
              <>
                <label>
                  结构模板
                  <select value={o.template ?? 'auto'} onChange={(e) => option('template', e.target.value)}>
                    <option value="auto">自动识别魔数（ELF / PE / Mach-O / PNG / IPv4-TCP / Modbus）</option>
                    <option value="elf">ELF 可执行/动态库头</option>
                    <option value="pe">Windows PE / COFF 头</option>
                    <option value="macho">macOS Mach-O / Universal 头</option>
                    <option value="png">PNG 数据块与 CRC32 校验</option>
                    <option value="ipv4-tcp">IPv4 / TCP / UDP 报文头</option>
                    <option value="modbus-rtu">Modbus RTU 帧与 CRC16 校验</option>
                    <option value="custom">自定义 JSON 位域模板</option>
                  </select>
                </label>
                {o.template === 'custom' && (
                  <label>
                    自定义位域模板 JSON
                    <TextArea
                      rows={4}
                      value={o.spec ?? customBinarySpec}
                      onChange={(e) => option('spec', e.target.value)}
                    />
                  </label>
                )}
                <label>
                  或直接粘贴十六进制字节（如 Modbus / 协议帧）
                  <TextArea
                    rows={3}
                    placeholder="例如：01 03 00 00 00 02 C4 0B"
                    value={pasteText}
                    onChange={(e) => {
                      reset();
                      setText(e.target.value);
                      setFile(undefined);
                    }}
                  />
                </label>
              </>
            )}
            {id === 'vision-sim' && (
              <label>
                视觉障碍 / 极端屏仿真模式
                <select value={o.mode ?? 'deuteranopia'} onChange={(e) => option('mode', e.target.value)}>
                  <option value="deuteranopia">绿色盲 (Deuteranopia · 最常见)</option>
                  <option value="protanopia">红色盲 (Protanopia)</option>
                  <option value="tritanopia">蓝黄色盲 (Tritanopia)</option>
                  <option value="achromatopsia">全色盲 / 灰度打印</option>
                  <option value="heatmap">红绿色盲色度坍塌风险热图</option>
                  <option value="low-vision">低视力模糊 (3px 失焦)</option>
                  <option value="sunlight">户外强光低对比度反光屏</option>
                </select>
              </label>
            )}
            {id === 'favicon-kit' && text('name', '应用名称', '应用')}
          </div>
          {id === 'encoding-repair' && !file && pasteText && (
            <small>将按 UTF-8 读取粘贴文本，再应用所选修复。</small>
          )}
          <div className="analysis-actions file-run-actions">
            <MotionButton
              className="run-button"
              busy={busy}
              disabled={
                busy || !(file || (['encoding-repair', 'binary-struct'].includes(id) && pasteText.trim())) || (id === 'pixel-diff' && !right)
              }
              onClick={() => void run()}
            >
              <Play size={15} />
              {busy ? '处理中…' : id === 'zip-inventory' && right ? '对比压缩包' : spec?.action ?? '识别二维码'}
            </MotionButton>
            {busy && (
              <button className="secondary-button" onClick={reset}>
                取消
              </button>
            )}
          </div>
          <details className="file-guide"><summary>文件格式与使用说明</summary>
          <p className="file-description">
            {spec?.description ?? '选择二维码图片，或聚焦此区域后粘贴截图。'}
          </p>
          </details>
        </section>
        <section className="file-output-panel">
          {isKit ? (
            <FaviconPreview
              src={file && file.size <= 64 * 1024 * 1024 ? original : ''}
              name={o.name ?? ''}
              hasFile={!!file}
            />
          ) : (
            <div className="file-panel-title">
              <FileSearch size={18} />
              <h2>{spec?.outputLabel ?? '识别结果'}</h2>
            </div>
          )}
          {(id === 'excel-inspect' || id === 'sqlite-inspect') && file && <div className="analysis-fields file-options">
            {id === 'excel-inspect' &&
              sheetNames.length > 0 &&
              select('sheet', '工作表', sheetNames, o.sheet || sheetNames[0])}
            {id === 'sqlite-inspect' && (
              <>
                {sheetNames.length > 0 && select('sheet', '查看数据表', sheetNames, o.sheet || sheetNames[0])}
                {text('query', '行内容筛选（可选）', '关键词')}
                {text('offset', '起始行偏移', '0')}
                {text('limit', '每批行数（最多 5000）', '500')}
              </>
            )}
          </div>}
          {error && (
            <p className="file-error" role="alert">
              {error}
            </p>
          )}
          {!isKit && !busy && !summary && !error && (
            <div className="file-result-empty">
              <FileSearch size={32} strokeWidth={1.4} />
              <strong>{file || pasteText ? '等待处理' : '等待输入'}</strong>
              <span>
                {id === 'pixel-diff'
                  ? '选择两张截图后可查看对照和像素差异。'
                  : '处理完成后可在此查看和导出结果。'}
              </span>
            </div>
          )}
          {busy && <Skeleton kind="list" label="正在分析本地文件" />}
          {id === 'font-inspect' && fontFamily && (
            <div className="font-preview-waterfall" style={{ fontFamily: `"${fontFamily}", sans-serif`, padding: '14px 16px', border: '1px solid var(--line)', borderRadius: '10px', background: 'var(--soft)', display: 'grid', gap: '8px' }}>
              {[28, 20, 15, 12].map((sz) => (
                <div key={sz} style={{ fontSize: `${sz}px`, lineHeight: 1.4, wordBreak: 'break-word' }}>
                  <small style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--muted)', marginRight: '8px' }}>{sz}px</small>
                  {o.previewText || 'DevKit 开发者工具箱 0123456789 AaBbCc 汉字排版预览'}
                </div>
              ))}
            </div>
          )}
          {saveMessage && <p role="status">{saveMessage}</p>}
          {summary && <pre role="status">{summary}</pre>}
          {report?.rows && <AnalysisTable text={report.rows} />}
          {report?.data && ['excel-inspect', 'parquet-view', 'sqlite-inspect'].includes(id) && <section aria-label="行数据">
            <h3>行数据</h3><AnalysisTable text={report.data} />
          </section>}
          {report?.sourceText && <pre>{report.sourceText}</pre>}
          {report?.data && !['excel-inspect', 'parquet-view', 'sqlite-inspect'].includes(id) && (
            <FloatingDetails>
              <summary>查看导出数据</summary>
              <pre>{report.data.slice(0, 16000)}</pre>
            </FloatingDetails>
          )}
          {images?.text && <pre>{images.text}</pre>}
          {images && images.files.length > 1 ? (
            <label>
              导出版本
              <select value={idx} onChange={(e) => choose(Number(e.target.value))}>
                {images.files.map((x, i) => (
                  <option key={x.name} value={i}>
                    {x.name} · {x.blob.size.toLocaleString()} 字节
                  </option>
                ))}
              </select>
            </label>
          ) : (
            chosen && <FileMeta name={chosen.name} encoding={chosen.blob.size.toLocaleString() + ' 字节'} />
          )}
          {images && (compareImage || ['pixel-diff', 'vision-sim'].includes(id)) && (
            <>
              <div className="analysis-fields">
                <label>
                  缩放 {zoom}%
                  <input
                    type="range"
                    min="25"
                    max="300"
                    value={zoom}
                    onChange={(e) => magnify(+e.target.value)}
                  />
                </label>
              </div>
              <div className="image-scroll">
                <div className="analysis-overlay" style={{ width: zoom + '%' }}>
                  <img src={original} alt="原图" />
                  <img
                    style={{ clipPath: 'inset(0 0 0 ' + split + '%)' }}
                    src={id === 'pixel-diff' ? second : out}
                    alt="对照图"
                  />
                  <i className="image-compare-line" style={{ left: split + '%' }} aria-hidden="true">
                    <ChevronsLeftRight size={18} />
                  </i>
                  <input
                    className="image-compare-range"
                    type="range"
                    aria-label="对照分界"
                    aria-valuetext={'原图 ' + split + '%'}
                    value={split}
                    onChange={(event) => slider(Number(event.target.value))}
                  />
                </div>
              </div>
              <div className="image-compare-legend">
                <span>原图 · {file?.size.toLocaleString()} 字节</span>
                <span>{id === 'pixel-diff' ? '第二张截图 · ' + (right?.size ?? 0).toLocaleString() : id === 'vision-sim' ? '仿真视图 · ' + (chosen?.blob.size ?? 0).toLocaleString() : '处理结果 · ' + (chosen?.blob.size ?? 0).toLocaleString()} 字节</span>
              </div>
              {id === 'pixel-diff' && <img className="analysis-heatmap" src={out} alt="不同像素热图" />}
            </>
          )}
          <div className="analysis-actions">
            {exportText !== undefined && (
              <MotionButton
                variant="copy"
                className="secondary-button"
                onClick={() => void copyText(exportText).catch(() => setError('复制失败，请手动选择结果'))}
              >
                <ClipboardCopy size={15} />
                复制结果
              </MotionButton>
            )}
            {(report || chosen) && (
              <MotionButton
                className="secondary-button"
                onClick={() => {
                  const extension = report?.ext ?? 'csv';
                  const stem = file?.name.replace(/\.[^.]+$/, '') || 'result';
                  const table = ['excel-inspect', 'sqlite-inspect'].includes(id) ? o.sheet || sheetNames[0] : '';
                  const filename = chosen?.name ?? [stem, table].filter(Boolean).join('-') + '.' + extension;
                  setSaveMessage('');
                  void saveBlob(chosen?.blob ?? report?.blob ?? new Blob([exportText ?? '']), filename)
                    .then(setSaveMessage, error => setError(error.message));
                }}
              >
                <Download size={15} />
                {isKit ? '下载图标 ZIP' : '下载结果'}
              </MotionButton>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}
