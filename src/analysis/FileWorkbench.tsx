import { toolWorkerUrl } from '../tool-plugins';
import { localEntry } from '../../shared/workspace-plugins.mjs';
import { useOfficialPlugins } from '../official-plugins';
import FloatingDetails from '../FloatingDetails';
import { TextInput } from '../TextControl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronsLeftRight, ClipboardCopy, Download, FileInput, FileSearch, Play, X } from 'lucide-react';
import LocalFilePicker from '../LocalFilePicker';
import { SurfaceLight } from '../SurfaceEffects';
import SegmentedControl from '../SegmentedControl';
import { MotionButton } from '../Motion';
import {toolClient} from '../tool-clients';
import FileMeta from '../FileMeta';
import Skeleton from '../Skeleton';
import LargeFileReport from './LargeFileReport';
import {sizeDefinition} from './structure-fields';
import VisionDesk from './VisionDesk';
import type { VisionMode } from './vision-sim';
import CertificateDesk from './CertificateDesk';
import InspectorDesk from './InspectorDesk';
import QrReader from './QrReader';
import ZipDesk from './ZipDesk';
import AnalysisTable from './AnalysisTable';
import { reportPreview } from './report-preview';
import { byAnalysis } from './catalog';
import { saveBlob } from '../files';
import { copyText } from '../motion-primitives';
import type { FileReport } from './file-analysis';
import { parseHexInput } from './binary-struct';
import { exportImageSource, imageReport, imageTools, type ImageReport } from './images';
import { toolFamily } from '../tool-layout';
import { focusVisible } from '../surface-layout';
import './analysis.css';

function ReportTable({ text }: { text: string }) {
  const preview = useMemo(() => reportPreview(text), [text]);
  const [expanded, setExpanded] = useState(false);
  if (!preview || expanded) return <AnalysisTable text={text} />;
  return <>
    <div className="file-table-preview">
      <span>{preview.rows ? '当前仅预览前 ' + preview.rows + ' 行数据' + (preview.wide ? '、前 ' + preview.columnLimit + ' 列' : '') + '，筛选和排序只作用于预览。' : '表格超出预览范围，已暂缓加载。'}复制和下载范围不变。</span>
      <button type="button" className="secondary-button" onClick={() => setExpanded(true)}>加载完整表格</button>
    </div>
    {preview.rows > 0 && <AnalysisTable key="preview" text={preview.text} />}
  </>;
}

function useUrl(blob?: Blob) {
  const [value, setUrl] = useState<{blob:Blob;url:string}>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl({blob,url:u});
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return value?.blob === blob ? value?.url ?? '' : '';
}
const customBinarySpec = '[{"name":"magic","type":"u16be"},{"name":"flags","type":"bits","bits":["ACK","ENC","FIN"]},{"name":"len","type":"u16le"},{"name":"payload","type":"ascii","length":4},{"name":"crc","type":"crc16-modbus"}]';
const accept: Record<string, string> = {
  'cert-inspect': '.pem,.der,.crt,.cer',
};
export type FileAnalysisDraft = { file?: File; right?: File; options?: Record<string, string>; pasteText?: string };
export default function FileWorkbench({ id, preset, initialDraft, onDraft, headingActions, onOpen, onGenerateQr }: {
  onGenerateQr?: (text: string) => void;
  onOpen?: (localId:string) => void;
  headingActions?: React.ReactNode;
  id: string; preset?: Record<string, string>; initialDraft?: FileAnalysisDraft; onDraft?: (draft: FileAnalysisDraft) => void;
}) {
  const spec = byAnalysis.get(id);
  const plugins = useOfficialPlugins();
  const workerUrl = toolWorkerUrl(id, plugins);
  const entry = plugins.desktop.find(e => e.group === 'tools' && e.id === id && e.fileView);
  const view = toolClient(id)?.file;
  const {Fields,ResultFields,Preview,Header} = view ?? {};
  const compareImage = view?.compare || entry?.fileView === 'compare-image';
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
  useEffect(() => { onDraft?.({ file, right, options: o, pasteText }); }, [onDraft, file, right, o, pasteText]);
  function reset(){ clearReport(false); }
  function clearReport(retain:boolean) {
    seq.current++;
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
    setSaveMessage('');
    if(!retain) setReport(undefined);
    setImages(undefined);
    setError('');
    choose(0);
  }
  useEffect(() => {
    reset();
  }, [preset, workerUrl]);
  function option(k: string, v: string) {
    if (!view?.live?.includes(k)) reset();
    options(current => ({
      ...current, ...(k === 'template' && v === 'custom' && current.spec === undefined ? { spec: customBinarySpec } : {}), [k]: v,
    }));
  }
  function pick(f: File | undefined, other = false) {
    reset();
    if (other) setRight(f);
    else {
      setFile(f);
      if (id === 'cert-inspect') options(old => ({...old, certificateIndex: '1'}));
      if(id==='encoding-repair'||id==='binary-struct')options(old=>({...old,sourceInput:'file'}));
      setSheets([]);
      setColumns([]);
      if (view?.onPick) options(old => ({ ...old, ...view.onPick?.(f) }));
    }
  }
  useEffect(
    () => () => {
      seq.current++;
      worker.current?.terminate();
    },
    [],
  );
  const pasted = (id==='encoding-repair'||id==='binary-struct') &&
    (o.sourceInput === 'paste' || (!o.sourceInput && !file && !!pasteText));
  function run(){return analyze();}
  async function analyze(dest?:string,selectedIndex?:string,visionMode?:VisionMode) {
    clearReport(!!dest);
    const job = seq.current;
    let source: File | undefined = pasted ? undefined : file;
    if (pasted && id === 'encoding-repair' && pasteText) {
      source = new File([pasteText], '粘贴文本.txt');
    } else if (pasted && id === 'binary-struct' && pasteText.trim()) {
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
        const imageOptions = visionMode ? { ...o, mode: visionMode } : o;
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
            w.postMessage({ id: localEntry(id), file: leftImage, options: entry ? params : imageOptions, right: rightImage });
          });
        } else {
          result = await imageReport(id, source, imageOptions);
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
          const effective:Record<string,string> = entry ? params : { ...preset, ...o };
          if(dest) effective.dest=dest;
          if(selectedIndex) effective.certificateIndex=selectedIndex;
          if(id==='binary-struct' && effective.template==='u16be'){
            effective.template='custom';
            effective.spec=sizeDefinition;
          }
          if (id === 'binary-struct' && effective.template === 'custom' && effective.spec === undefined) effective.spec = customBinarySpec;
          w.postMessage({ id: localEntry(id), file: source, right, options: effective });
        });
        if (job !== seq.current) return;
        setReport(id==='binary-struct'?{...data,bytesSource:source}:data);
        if (data.choices) setSheets(data.choices);
        if (data.columnNames) setColumns(data.columnNames);
      }
    } catch (e) {
      if (job === seq.current) { setReport(undefined);setError((e as Error).message); }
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
  const controls = {file,options:o,option,choices:sheetNames,columnNames,text,select};
  const isImage = view?.image || compareImage || imageTools.has(id);
  const pair = !!view?.second;
  const hasSecond = pair;
  const sourceLabel = view?.source ?? (isImage ? '源图片' : '源文件');
  const extensions = view?.accept ?? accept[id];
  function drop(files: File[], other = false) {
    if (files[0]) pick(files[0], other);
    if (!other && hasSecond && files[1]) pick(files[1], true);
  }
  const field = (other = false) => {
    const selected = other ? right : file;
    const label = other ? (view?.second ?? '第二个压缩包（可选）') : sourceLabel;
    const format = isImage ? '图片' : extensions?.replaceAll('.', '').split(',').join(' / ').toUpperCase();
    return (
      <div className="file-source">
        {hasSecond && !pair && <strong>{label}</strong>}
        <LocalFilePicker
          showSelection={!pair}
          label={(selected ? '更换' : '选择') + label.replace('（可选）', '')}
          hint={pair ? undefined : ['或拖入此处', format, isImage ? '≤ 64 MiB' : '≤ 128 MiB'].filter(Boolean).join(' · ')}
          accept={isImage ? 'image/*' : extensions}
          onFiles={(files) => drop(files, other)}
        />
        {!other && !selected && !pair && <SurfaceLight />}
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
  const family = toolFamily(id);
  const inputPanel = useRef<HTMLElement>(null), outputPanel = useRef<HTMLElement>(null);
  const summary = report?.summary ?? images?.summary,
    exportText = report?.data ?? report?.rows ?? images?.text;
  const hasResult = !!(summary || error || Header || busy);
  useEffect(() => {
    if (!family || busy || !summary && !error) return;
    const panel = outputPanel.current;
    if (!panel || panel.clientWidth >= 900 || !panel.getClientRects().length) return;
    const frame = requestAnimationFrame(() => focusVisible(panel, 'start'));
    return () => cancelAnimationFrame(frame);
  }, [summary, error, family, busy]);
  async function copyResult() {
    if (busy || exportText === undefined) return;
    const job = seq.current;
    try {
      await copyText(exportText);
      if (job === seq.current) setSaveMessage('已复制到剪贴板');
    } catch {
      if (job === seq.current) setError('复制失败，请手动选择结果');
    }
  }
  async function downloadResult() {
    if (busy || (!chosen && !report)) return;
    const job = seq.current;
    setSaveMessage('');
    try {
      const extension = report?.ext ?? 'csv';
      const stem = file?.name.replace(/\.[^.]+$/, '') || 'result';
      const table = view?.exportSuffix?.(o,sheetNames);
      const filename = chosen?.name ?? [stem, table].filter(Boolean).join('-') + '.' + extension;
      const saved = await saveBlob(chosen?.blob ?? report?.blob ?? new Blob([exportText ?? '']), filename);
      if (job === seq.current) setSaveMessage(saved);
    } catch (error) {
      if (job === seq.current) setError(error instanceof Error ? error.message : '保存失败');
    }
  }
  const PluginPanel = view?.Workbench;
  if (PluginPanel) return (
    <section className="plugin-file-workbench" data-file-tool={id}>
      <PluginPanel {...controls} right={right} report={report} images={images} selected={idx}
        selectResult={index => { if (images?.files[index]) choose(index); }}
        error={error} saveMessage={saveMessage} busy={busy} headingActions={headingActions}
        pick={pick} run={run} cancel={reset} download={downloadResult} copy={copyResult} onOpen={onOpen} />
    </section>
  );
  if (id === 'har-waterfall' || id === 'log-analyze') return <LargeFileReport
    id={id} file={file} report={report} error={error} busy={busy} options={{...preset,...o}} option={option}
    run={run} cancel={reset} pick={pick}
  />;
  if (id === 'vision-sim') return <VisionDesk
    headingActions={headingActions} file={file} pick={pick} source={original} output={out} report={images}
    mode={o.mode} change={mode=>{
      options(old=>({...old,mode}));
      if (images || busy) void analyze(undefined,undefined,mode);
      else reset();
    }}
    run={run} cancel={reset} busy={busy} error={error}
  />;
  if (id === 'cert-inspect') return <CertificateDesk
    headingActions={headingActions} file={file} pick={pick} accept={accept[id]}
    report={report} options={{...preset,...o}} busy={busy} error={error} run={run} cancel={reset}
    option={(key,value)=>{
      if(key==='host'){
        clearReport(true);
        options(old=>({...old,host:value}));
      } else option(key,value);
    }}
    selectCertificate={certificateIndex=>{
      options(old=>({...old,certificateIndex}));
      void analyze(undefined,certificateIndex);
    }}
  />;
  if (id === 'encoding-repair'||id==='file-signature'||id==='binary-struct') return <InspectorDesk
    id={id} headingActions={headingActions} file={file} pick={pick} paste={pasted} text={pasteText}
    onText={value=>{reset();setText(value)}} options={o} option={(key,value)=>{
      if(key==='dest'&&report){
        options(current=>({...current,dest:value}));
        void analyze(value);
      }else option(key,value);
    }}
    busy={busy} cancel={reset} error={error} run={run} report={report}
  />;
  if (id === 'qr-code') return <QrReader file={file} pick={pick} busy={busy} run={run}
    cancel={reset} error={error} result={images?.text} onGenerate={onGenerateQr} />;
  if (id === 'zip-inventory') return <ZipDesk
    file={file} right={right} report={report} error={error} busy={busy}
    run={run} cancel={reset} pick={pick} headingActions={headingActions}
  />;
  return (
    <section
      className="analysis-file file-workbench"
      data-family={family}
      data-has-result={hasResult}
      data-file-tool={id}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        drop(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="devkit-bento file-layout">
        <section className="file-input-panel" ref={inputPanel} tabIndex={-1}>
          <div className="file-panel-title">
            <FileInput size={18} />
            <h2>{view?.title ?? spec?.inputLabel ?? '本地文件'}</h2>
          </div>
          {view?.hint && <small>{view.hint}</small>}
          <div className="file-sources">
            {field()}
            {hasSecond && field(true)}
          </div>
          <div className="analysis-fields file-options">
            {Fields && <Fields key={original} {...controls} />}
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
          </div>
          <div className="analysis-actions file-run-actions">
            <MotionButton
              className="run-button"
              busy={busy}
              disabled={
                busy || !file || (pair && !right)
              }
              onClick={() => void run()}
            >
              <Play size={15} />
              {busy ? '处理中…' : spec?.action ?? '处理文件'}
            </MotionButton>
            {busy && (
              <button className="secondary-button" onClick={reset}>
                取消
              </button>
            )}
          </div>
          <details className="file-guide"><summary>文件格式与使用说明</summary>
          <p className="file-description">
            {spec?.description}
          </p>
          </details>
        </section>
        <section className="file-output-panel" ref={outputPanel} tabIndex={-1}>
          {family && hasResult && <button type="button" className="text-button file-review-input" onClick={() => focusVisible(inputPanel.current, 'start')}>返回输入</button>}
          {Header ? (
            <Header {...controls} src={file && file.size <= 64 * 1024 * 1024 ? original : ''} hasFile={!!file} />
          ) : (
            <div className="file-panel-title">
              <FileSearch size={18} />
              <h2>{spec?.outputLabel ?? '识别结果'}</h2>
            </div>
          )}
          {ResultFields && file && <div className="analysis-fields file-options"><ResultFields {...controls}/></div>}
          {error && (
            <p className="file-error" role="alert">
              {error}
            </p>
          )}
          {!Header && !busy && !summary && !error && (
            <div className="file-result-empty">
              <FileSearch size={32} strokeWidth={1.4} />
              <strong>{file || pasteText ? '等待处理' : '等待输入'}</strong>
              <span>
                {view?.empty ?? '处理完成后可在此查看和导出结果。'}
              </span>
            </div>
          )}
          {busy && <Skeleton kind="list" label="正在分析本地文件" />}
          {Preview && <Preview {...controls}/>}
          {saveMessage && <p role="status">{saveMessage}</p>}
          {summary && <pre role="status">{summary}</pre>}
          {report?.rows && <ReportTable text={report.rows} />}
          {report?.data && view?.table && <section aria-label="行数据">
            <h3>行数据</h3><ReportTable text={report.data} />
          </section>}
          {report?.sourceText && <pre>{report.sourceText}</pre>}
          {report?.data && !view?.table && (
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
          {images && compareImage && (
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
                    src={pair ? second : out}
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
                <span>{pair ? view?.secondCaption + ' · ' + (right?.size ?? 0).toLocaleString() : '处理结果 · ' + (chosen?.blob.size ?? 0).toLocaleString()} 字节</span>
              </div>
              {view?.resultImage && <img className="analysis-heatmap" src={out} alt={view.resultImage} />}
            </>
          )}
          <div className="analysis-actions">
            {exportText !== undefined && (
              <MotionButton
                variant="copy"
                className="secondary-button"
                onClick={() => void copyResult()}
              >
                <ClipboardCopy size={15} />
                复制结果
              </MotionButton>
            )}
            {(report || chosen) && (
              <MotionButton
                className="secondary-button"
                onClick={() => void downloadResult()}
              >
                <Download size={15} />
                {view?.download ?? '下载结果'}
              </MotionButton>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}
