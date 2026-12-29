import { useSingleFile } from '../ToolFileAssignment';
import { useEffect, useRef, useState } from 'react';
import { Copy, Download, Play, X } from 'lucide-react';
import LocalFilePicker from '../LocalFilePicker';
import SegmentedControl from '../SegmentedControl';
import { MotionButton } from '../Motion';
import { saveBlob } from '../files';
import { useContentWidth } from '../surface-layout';
import { copyText } from '../motion-primitives';
import type { ImageReport } from './images';
import type { VisionMode } from './vision-sim';
import { simulations, simulationMode, type Dimensions } from './vision-view';
import VisionStage from './VisionStage';
import './reports.css';
import './vision.css';

type Props = {
  headingActions?: React.ReactNode;
  file?: File;
  source: string;
  output: string;
  report?: ImageReport;
  pick: (file?: File) => void;
  mode?: string;
  change: (mode: VisionMode) => void;
  error: string;
  busy: boolean;
  run: () => void;
  cancel: () => void;
};

type Preview = Dimensions & { file: File };
export default function VisionDesk({
  headingActions,
  file,
  source,
  output,
  report,
  pick,
  mode,
  change,
  error,
  busy,
  run,
  cancel,
}: Props) {
  const pickFile = useSingleFile(pick);
  const desk = useRef<HTMLElement>(null);
  const width = useContentWidth(desk);
  const [preview, setPreview] = useState<Preview>();
  const [readError, setReadError] = useState('');
  const [view, setView] = useState<{ boundary: number; scale?: number }>({ boundary: 50 });
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState('');
  const current = simulationMode(mode);
  const heatmap = current === 'heatmap';
  const [lastMode, setLastMode] = useState<VisionMode>(heatmap ? 'deuteranopia' : current);
  const size = preview && file === preview.file ? preview : undefined;
  const inspect = !!size && Math.max(size.width, size.height) > 512 && width >= 1100;
  const selected = report?.files[0];
  const ratio = report?.percentage;
  const sequence = useRef(0);
  useEffect(() => {
    setReadError('');
    setPreview(undefined);
    setView({ boundary: 50 });
    if (!file || !source) return;
    if (file.size > 64 * 1024 * 1024) {
      setReadError('图片不得超过 64 MiB');
      return;
    }
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth * img.naturalHeight > 24_000_000) {
        setReadError('单幅图片上限为 2400 万像素');
        return;
      }
      setPreview({ file, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => setReadError('无法解码图片，请确认文件格式和内容完整');
    img.src = source;
    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [file, source]);
  useEffect(() => {
    setNote('');
    setFailure('');
    sequence.current++;
  }, [file, report, current]);
  async function deliver(save: boolean) {
    if (!report || !selected) return;
    const ticket = ++sequence.current;
    setFailure('');
    setNote('');
    try {
      const message = save
        ? await saveBlob(selected.blob, selected.name)
        : await copyText(report.summary).then(() => '已复制分析结果');
      if (sequence.current === ticket) setNote(message);
    } catch (e) {
      if (sequence.current === ticket) setFailure(save ? String(e) : '复制失败，请展开统计明细后手动复制');
    }
  }
  const options = (
    <>
      <select
        aria-label="仿真模式"
        value={heatmap ? lastMode : current}
        onChange={(e) => {
          const target = simulationMode(e.target.value);
          setLastMode(target);
          change(target);
        }}
      >
        {simulations.map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
      <SegmentedControl
        label="比较图层"
        value={heatmap ? 'heatmap' : 'simulation'}
        options={[
          { value: 'simulation', label: '仿真图' },
          { value: 'heatmap', label: '风险热图' },
        ]}
        onChange={(v) => {
          if ((v === 'heatmap') !== heatmap) change(v === 'heatmap' ? 'heatmap' : lastMode);
        }}
      />
    </>
  );
  const metrics = report && (
    <>
      <span>分界 {view.boundary}%</span>
      {ratio && (
        <strong>
          {heatmap ? '风险像素' : '显著色偏像素'} {ratio}%
        </strong>
      )}
      <details className="vision-statistics">
        <summary>统计明细</summary>
        <p>{report.summary}</p>
        {heatmap && <p>热图基于绿色盲仿真。彩色区域标出红绿色度差异较大的像素。</p>}
      </details>
    </>
  );
  const layers = output && report ? output : '';
  return (
    <section
      className="report-desk vision-desk"
      data-file-tool="vision-sim"
      ref={desk}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        if (!busy) void pickFile(e.dataTransfer.files);
      }}
    >
      <div className="rp-line rp-commands">
        {file && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              pick();
              requestAnimationFrame(() =>
                desk.current?.querySelector<HTMLInputElement>('input[type=file]')?.focus(),
              );
            }}
          >
            <X size={15} />
            移除源图
          </button>
        )}
        {report && (
          <MotionButton variant="copy" className="text-button" onClick={() => void deliver(false)}>
            <Copy size={15} />
            复制分析结果
          </MotionButton>
        )}
        <div className="rp-end">{headingActions}</div>
      </div>
      <div className="rp-line vision-source file-run-actions">
        {file && (
          <>
            {size && <img src={source} alt="" width={36} height={36} />}
            <div className="vision-file">
              <strong>{file.name}</strong>
              <span>
                {size && `${size.width} × ${size.height} px · `}
                {file.size.toLocaleString()} 字节
              </span>
            </div>
          </>
        )}
        <LocalFilePicker
          label={file ? '更换源图' : '选择源图片'}
          showSelection={false}
          accept="image/*"
          hint={file ? undefined : '或拖入界面截图、设计图 · 图片 ≤ 64 MiB · 最多 2400 万像素'}
          onFiles={pickFile}
        />
        {file && (
          <div className="rp-line rp-end vision-actions">
            {selected && (
              <span>
                整张{heatmap ? '热图' : '仿真图'} · {selected.name} · {selected.blob.size.toLocaleString()} 字节
              </span>
            )}
            {busy ? (
              <button type="button" className="secondary-button" onClick={cancel}>
                取消处理
              </button>
            ) : selected ? (
              <MotionButton className="run-button" onClick={() => void deliver(true)}>
                <Download size={15} />
                导出{heatmap ? '热图' : '仿真图'} PNG
              </MotionButton>
            ) : (
              <MotionButton className="run-button" onClick={run} disabled={!!readError}>
                <Play size={15} />
                生成{heatmap ? '热图' : '仿真图'}
              </MotionButton>
            )}
          </div>
        )}
      </div>
      {(failure || error || readError) && (
        <div role="alert" className="task-error">
          {failure || error || readError}
        </div>
      )}
      {note && <p role="status">{note}</p>}
      {busy && <span role="status">正在处理图片…</span>}
      {!size && <div className="rp-line">{options}</div>}
      {size && (
        <div className="vision-comparison" data-inspect={inspect}>
          <VisionStage
            source={source}
            output={layers}
            size={size}
            view={view}
            onChange={setView}
            heatmap={heatmap}
            footer={!inspect && metrics}
          >
            {inspect ? <h2>{heatmap ? '风险热图对照' : '仿真图对照'}</h2> : options}
          </VisionStage>
          {inspect && (
            <aside className="report-card vision-inspector">
              <h2>仿真模式</h2>
              {options}
              {report && (
                <label>
                  原图与{heatmap ? '热图' : '仿真图'}
                  <input
                    type="range"
                    aria-label="调整原图占比"
                    value={view.boundary}
                    onChange={(e) => setView({ ...view, boundary: Number(e.target.value) })}
                  />
                </label>
              )}
              {metrics}
            </aside>
          )}
        </div>
      )}
    </section>
  );
}
