import { useNarrowWorkspace } from './useNarrowWorkspace';
import FloatingDetails from './FloatingDetails';
import { TextArea } from './TextControl';
import FileWorkbench from './analysis/FileWorkbench';
import LocalFilePicker from './LocalFilePicker';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { saveBlob, readText } from './files';
import { copyText } from './motion-primitives';
import { MotionButton } from './Motion';
import { Code2, Copy, Download, PanelsTopLeft, QrCode, SlidersHorizontal } from 'lucide-react';
import ToolOptions from './ToolOptions';
import { flexDeclarations, flexStyle, makeQr } from './visual-tools';
import type { Task } from './workbench';
import type { Notify } from './ToastStack';
import './visual-workbench.css';

type Props = { task: Task; onEdit: (patch: Partial<Task>) => void; onNotice: Notify };

function QrPanel({ task, onEdit, onNotice }: Props) {
  const narrow = useNarrowWorkspace();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loading, setLoading] = useState(false);
  const size = Number(task.options.size);
  const [settled, setSettled] = useState(task.input);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(task.input), 140);
    return () => clearTimeout(timer);
  }, [task.input]);
  const result = useMemo(() => {
    if (!settled) return {};
    try { return { qr: makeQr(settled, task.options), bytes: new TextEncoder().encode(settled).length }; }
    catch (error) { return { error: error instanceof Error ? error.message : '无法生成二维码。' }; }
  }, [settled, task.options.level]);
  const moduleSize = result.qr ? Math.floor(size / (result.qr.getModuleCount() + 8)) : 0;
  const validSize = [256, 384, 512, 1024].includes(size);
  useEffect(() => {
    const qr = result.qr, ctx = canvas.current?.getContext('2d');
    if (!qr || !ctx || !validSize) return;
    const count = qr.getModuleCount(), cell = Math.floor(size / (count + 8));
    const origin = Math.floor((size - count * cell) / 2);
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = 'black';
    for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) {
      if (qr.isDark(y, x)) ctx.fillRect(origin + x * cell, origin + y * cell, cell, cell);
    }
  }, [result, size, validSize, task.input]);
  async function importFile(file?: File) {
    if (!file || loading) return;
    setLoading(true);
    try { onEdit({ input: (await readText(file)).text, fileName: file.name }); }
    catch (error) { onNotice(String(error), 'error'); }
    finally { setLoading(false); }
  }
  return <>
    <section className="editor-card visual-controls" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void importFile(e.dataTransfer.files[0]); }}>
      <h2 className="visual-title"><SlidersHorizontal size={17} />二维码内容与尺寸</h2>
      <label>文本或链接<TextArea maxLength={2_000_000} value={task.input} disabled={loading} onChange={e => onEdit({ input: e.target.value })} /></label>
      <details className="qr-settings" open={!narrow || undefined}><summary>导入与二维码设置</summary><LocalFilePicker label="导入文本文件" disabled={loading} onFiles={files => void importFile(files[0])} />
      <ToolOptions toolId="qr-code" options={task.options} busy={loading} onChange={(key, value) => onEdit({ options: { ...task.options, [key]: value } })} />
      </details>
    </section>
    <section className="editor-card visual-preview">
      <h2 className="visual-title"><QrCode size={17} />二维码预览</h2>
      {settled !== task.input ? <p role="status">正在更新预览…</p> : result.qr && validSize ? <><div className="qr-proof"><canvas ref={canvas} width={size} height={size} aria-label="二维码预览" /></div>
        <small>UTF-8 · {result.bytes} 字节 · 每模块 {moduleSize} px{moduleSize < 3 ? ' · 建议增大图片尺寸以便扫码' : ''}</small>
        <div className="visual-export"><code>{size} × {size} px</code>
        <MotionButton className="secondary-button" onClick={() => canvas.current?.toBlob(blob => {
          if (blob) void saveBlob(blob, 'devkit-qr.png').then(onNotice, error => onNotice(error.message, 'error'));
          else onNotice('PNG 编码失败', 'error');
        }, 'image/png')}><Download size={15} />保存 PNG</MotionButton></div></> : <p className="visual-empty" role="status">{result.error || (!validSize ? '请选择图片尺寸。' : '输入内容后预览二维码。')}</p>}
    </section>
  </>;
}

function FlexPanel({ task, onEdit, onNotice }: Props) {
  const options = task.options;
  let style: CSSProperties = {}, css = '', error = '';
  try {
    const layout = flexStyle(options);
    style = layout as CSSProperties;
    css = flexDeclarations(layout);
  }
  catch (e) { error = e instanceof Error ? e.message : '参数无效'; }
  return <>
    <section className="editor-card visual-controls"><h2 className="visual-title"><SlidersHorizontal size={17} />布局参数</h2>{!error && <div className="flex-miniature" aria-hidden="true"><div className="flex-mini-stage" style={{ ...style, zoom: Math.min(.4, 240 / parseInt(String(style.width),10)) }}>{['A','B','C'].map(letter => <div key={letter}>{letter}</div>)}</div></div>}<ToolOptions toolId="css-flex" options={options} busy={false} onChange={(key, value) => onEdit({ options: { ...options, [key]: value } })} /></section>
    <section className="editor-card visual-preview"><h2 className="visual-title"><PanelsTopLeft size={17} />容器预览</h2>{error ? <p className="visual-empty" role="alert">{error}</p> : <>
      <div className="flex-axis" aria-label="主轴方向">{style.width} × {style.height} · 主轴 {({ row: '从左向右 →', 'row-reverse': '从右向左 ←', column: '从上向下 ↓', 'column-reverse': '从下向上 ↑' })[options.direction as 'row' | 'row-reverse' | 'column' | 'column-reverse']}</div>
      <div className="flex-scroll" tabIndex={0} role="region" aria-label="布局预览画布"><div className="flex-stage" style={style} aria-label="Flex 容器">{['A', 'B', 'C'].map(letter => <div key={letter}>{letter}</div>)}</div></div>
      <div className="visual-export"><h3 className="visual-title"><Code2 size={16} />CSS</h3><MotionButton className="secondary-button" variant="copy" onClick={async () => {
        try { await copyText(css); onNotice('已复制 CSS', 'success'); }
        catch { onNotice('复制失败，请选择代码手动复制。', 'error'); }
      }}><Copy size={14} />复制 CSS</MotionButton></div><pre>{css}</pre>
    </>}</section>
  </>;
}

export default function VisualWorkbench(props: Props) {
  if (props.task.toolId === 'qr-code' && props.task.options.view === 'scan') {
    return <div className="visual-workbench" data-live-tool="qr-code">
      <button className="secondary-button" type="button" onClick={() => props.onEdit({ options: { ...props.task.options, view: 'generate' } })}>生成二维码</button>
      <FileWorkbench id="qr-code" />
    </div>;
  }
  return <div className="visual-workbench" data-live-tool={props.task.toolId}><div className="visual-layout">{props.task.toolId === 'qr-code' ? <><QrPanel {...props} /><FloatingDetails className="workbench-disclosure"><summary>从图片或截图识别二维码</summary><FileWorkbench id="qr-code"/></FloatingDetails></> : <FlexPanel {...props} />}</div></div>;
}
