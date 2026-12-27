import { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { clamp, hexColor, paletteExport, parseColor, type Color } from '../colors';
import { ColorCommands, ColorLibrary, CompactFavorites } from './ColorLibrary';
import { ColorSample, Controls, FormatList, Primary, SaveColor, ValueInput } from './ColorParts';
import { useColor } from './ColorSession';
import { editableColor, fromHsv, toHsv, type HSV } from './color-view';
import './converter.css';

function ColorPlane({ color }: { color: Color }) {
  const { primary, onPrimary } = useColor();
  const [drag, setDrag] = useState<{ value: string; point: HSV }>();
  const plane = useRef<HTMLDivElement>(null);
  // Retain the pointer's exact position and hue at black or zero saturation.
  // Editing the source, switching tools or selecting a saved color recomputes HSV.
  const point = drag?.value === primary ? drag.point : toHsv(color);
  const perc = (fraction: number) => Math.round(fraction * 10000) / 100;
  const saturation = perc(point.s),
    brightness = perc(point.v),
    hue = Math.round(point.h * 100) / 100;
  function update(next: HSV) {
    const value = editableColor(fromHsv(next, color.a));
    setDrag({ value, point: next });
    onPrimary(value);
  }
  function move(x: number, y: number) {
    if (!plane.current) return;
    const rect = plane.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    update({ ...point, s: clamp((x - rect.left) / rect.width), v: clamp(1 - (y - rect.top) / rect.height) });
  }
  return (
    <section className="report-card color-hsv">
      <header className="rp-line">
        <h2>饱和度与明度</h2>
        <span className="rp-end">
          HSV · {saturation}% · {brightness}%
        </span>
      </header>
      <div className="color-picker-plane">
        <div
          className="color-plane"
          ref={plane}
          tabIndex={0}
          role="slider"
          aria-label="饱和度与明度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={saturation}
          aria-valuetext={'饱和度 ' + saturation + '%，明度 ' + brightness + '%'}
          title="左右调整饱和度，上下调整明度，按住 Shift 每次调整 10%"
          style={{ backgroundColor: 'hsl(' + point.h + ' 100% 50%)' }}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            move(event.clientX, event.clientY);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.clientX, e.clientY);
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 0.1 : 0.01;
            const positions: Record<string, HSV> = {
              ArrowLeft: { ...point, s: clamp(point.s - step) },
              ArrowRight: { ...point, s: clamp(point.s + step) },
              ArrowUp: { ...point, v: clamp(point.v + step) },
              ArrowDown: { ...point, v: clamp(point.v - step) },
              Home: { ...point, s: 0 },
              End: { ...point, s: 1 },
            };
            if (!Object.hasOwn(positions, e.key)) return;
            e.preventDefault();
            update(positions[e.key]);
          }}
        >
          <i style={{ left: saturation + '%', top: 100 - brightness + '%' }} />
        </div>
        <input
          className="color-hue"
          type="range"
          aria-label="色相"
          min={0}
          max={360}
          step={0.01}
          value={hue}
          onChange={(e) => update({ ...point, h: e.target.valueAsNumber })}
          onKeyDown={(e) => {
            if (!['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight'].includes(e.key)) return;
            e.preventDefault();
            update({
              ...point,
              h: clamp(
                hue + (['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1) * (e.shiftKey ? 10 : 1),
                0,
                360,
              ),
            });
          }}
        />
        <div className="rp-line color-selected">
          <ColorSample value={hexColor(color)} />
          <strong>当前色</strong>
          <span className="rp-end">色相</span>
          <ValueInput
            label="色相角度"
            value={hue}
            max={360}
            step={0.01}
            unit="°"
            onChange={(h) => update({ ...point, h })}
          />
        </div>
      </div>
    </section>
  );
}

export default function ColorConverter() {
  const { favorites, color, library, setLibrary, libraryEntry, download, announce } = useColor();
  return (
    <>
      <ColorCommands>
        <button
          className="text-button"
          ref={libraryEntry}
          aria-expanded={library}
          onClick={() => setLibrary(!library)}
        >
          {library ? '返回色板' : '管理收藏色'}
        </button>
        {!library && favorites.length > 0 && (
          <button
            className="text-button"
            onClick={async () => {
              const result = await download(
                paletteExport(favorites.map(parseColor), undefined, 'json'),
                'devkit-colors.json',
              );
              announce(result);
            }}
          >
            <Download size={14} />
            导出收藏 JSON · {favorites.length} 色
          </button>
        )}
      </ColorCommands>
      <Controls>
        <Primary />
        <div className="rp-end">
          <SaveColor strong />
        </div>
      </Controls>
      <div className="color-layout color-convert" data-library={library}>
        {library ? <ColorLibrary /> : color && <ColorPlane color={color} />}
        <section className="report-card color-inspector">
          <header className="rp-line">
            <h2>颜色格式</h2>
            <span className="rp-end">逐项复制</span>
          </header>
          {color && (
            <>
              {library && (
                <div className="color-current">
                  <ColorSample value={hexColor(color)} />
                </div>
              )}
              <FormatList color={color} />
            </>
          )}
          {!library && <CompactFavorites />}
        </section>
      </div>
    </>
  );
}
