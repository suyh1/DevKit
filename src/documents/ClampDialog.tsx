import { useRef, useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { Modal } from '../project-components';
import { TextInput } from '../TextControl';
import { copyText } from '../motion-primitives';
import { saveText } from '../files';
import { clampValues } from '../analysis/upgrades';

const sample = { fromWidth: '320', toWidth: '1280', fromSize: '14', toSize: '22' };
type Endpoints = typeof sample;

export function useClamp(base: string, viewport: string) {
  const [values, set] = useState<Endpoints>();
  const [width, resize] = useState<number>();
  const [open, show] = useState(false);
  const defaults = {
    ...sample,
    fromSize: Number(base) > 0 && Number.isFinite(Number(base)) ? base : sample.fromSize,
  };
  return {
    open,
    show,
    values: values ?? defaults,
    set,
    width: width ?? (Number(viewport) > 0 ? Number(viewport) : 800),
    resize,
  };
}

function preview(values: Endpoints) {
  try {
    if (Object.values(values).some((v) => !v.trim())) throw Error('请输入两组视口宽度和字号。');
    const data = clampValues(values);
    if (!Number.isFinite(data.slope * 100) || !Number.isFinite(data.intercept))
      throw Error('计算结果超出范围，请调整端点。');
    return { data };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
export default function ClampDialog({
  state,
  close,
}: {
  state: ReturnType<typeof useClamp>;
  close: () => void;
}) {
  const { values, set, resize, width } = state;
  const { data, error } = preview(values);
  const [feedback, tell] = useState('');
  const [saving, save] = useState(false);
  const revision = useRef(0);
  const min = data ? Math.min(200, data.w1) : 200;
  const max = data ? Math.max(2000, data.w2) : 2000;
  const viewport = Math.min(max, Math.max(min, width));
  const size = data
    ? viewport <= data.w1
      ? data.a
      : viewport >= data.w2
        ? data.b
        : data.intercept + data.slope * viewport
    : 0;
  function change(next: Endpoints) {
    revision.current++;
    tell('');
    set(next);
  }
  async function useResult(exportFile: boolean) {
    if (!data || saving) return;
    const current = revision.current;
    save(true);
    try {
      const message = exportFile
        ? await saveText(data.css, 'css-unit-result.css')
        : await copyText(data.css).then(() => '已复制响应字号 CSS');
      if (current === revision.current) tell(message);
    } catch (e) {
      if (current === revision.current) tell((e as Error).message);
    } finally {
      save(false);
    }
  }
  function endpoint(start: boolean) {
    const width = start ? 'fromWidth' : 'toWidth';
    const size = start ? 'fromSize' : 'toSize';
    function field(key: keyof Endpoints, label: string) {
      return (
        <label>
          {label}
          <TextInput
            data-modal-focus={key === 'fromWidth' ? true : undefined}
            aria-label={label + ' px'}
            inputMode="decimal"
            type="number"
            min={0}
            step="any"
            value={values[key]}
            onChange={(e) => change({ ...values, [key]: e.target.value })}
          />
          <span>px</span>
        </label>
      );
    }
    return (
      <fieldset>
        <legend>{start ? '起点' : '终点'}</legend>
        {field(width, start ? '最小视口' : '最大视口')}
        {field(size, start ? '起始字号' : '结束字号')}
      </fieldset>
    );
  }
  return (
    <Modal
      title="响应字号 clamp()"
      className="doc-patch report-detail clamp-dialog"
      close={close}
      closeLabel="关闭响应字号"
      footer={
        <footer>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              change(sample);
              resize(800);
            }}
          >
            填入示例
          </button>
          <span role="status">{feedback}</span>
          <button
            type="button"
            className="secondary-button"
            disabled={!data || saving}
            onClick={() => void useResult(false)}
          >
            <Copy size={14} />
            复制表达式
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!data || saving}
            onClick={() => void useResult(true)}
          >
            <Download size={14} />
            导出 CSS
          </button>
        </footer>
      }
    >
      <div className="clamp-endpoints">
        {endpoint(true)}
        {endpoint(false)}
      </div>
      {error && (
        <p className="rp-warn" role="alert">
          {error}
        </p>
      )}
      {data && (
        <section className="report-card clamp-preview">
          <header className="rp-line">
            <h2>预览视口</h2>
            <output>{viewport} px</output>
            <div className="rp-line rp-end">
              <button type="button" className="text-button" onClick={() => resize(data.w1)}>
                起始宽度
              </button>
              <button type="button" className="text-button" onClick={() => resize(data.w2)}>
                结束宽度
              </button>
            </div>
          </header>
          <input
            type="range"
            aria-label="预览视口宽度"
            aria-valuetext={viewport + ' px'}
            min={min}
            max={max}
            step="any"
            value={viewport}
            onChange={(e) => resize(Math.round(Number(e.target.value)))}
          />
          <div className="clamp-type" style={{ fontSize: Math.min(96, size) }}>
            响应字号 Aa
          </div>
          {size > 96 && <p>预览上限为 96 px，导出使用实际计算值。</p>}
          <div className="rp-line clamp-formula">
            <div>
              实际字号 <strong>{size.toFixed(2)} px</strong>
            </div>
            <pre>{data.css}</pre>
          </div>
        </section>
      )}
    </Modal>
  );
}
