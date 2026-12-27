import { useState } from 'react';
import { ArrowLeftRight, Check, Heart, Star } from 'lucide-react';
import ContrastMatrix from '../analysis/ContrastMatrix';
import { contrastReport, contrastText, hexColor, parseColor } from '../colors';
import { ColorCommands } from './ColorLibrary';
import {
  Alpha,
  ColorField,
  ColorSample,
  Controls,
  CopyColor,
  Primary,
  RandomColor,
  SaveColor,
} from './ColorParts';
import { useColor } from './ColorSession';
import { readColor } from './color-view';
import './contrast.css';

function Verdict({ pass, label }: { pass: boolean; label: string }) {
  return (
    <span className="color-verdict" data-pass={pass}>
      {label} {pass ? '通过' : '未通过'}
    </span>
  );
}

export default function ContrastDesk() {
  const { color, primary, onPrimary, favorites } = useColor();
  const [end, setEnd] = useState('#FFFFFF');
  const [surface, setSurface] = useState('#FFFFFF');
  const [showBackgrounds, setShowBackgrounds] = useState(false);
  const background = readColor(end).color;
  const base = parseColor(surface);
  const report = color && background ? contrastReport(color, background, base) : null;
  const foreground = report ? hexColor(report.foreground) : '';
  const bg = report ? hexColor(report.background) : '';
  const result = report ? contrastText(report.ratio) + ' : 1' : '';
  const transparent = background && background.a < 1;
  return (
    <>
      <ColorCommands>
        <label className="rp-line color-surface" data-active={transparent}>
          透明背景底色
          <select aria-label="透明背景下的底色" value={surface} onChange={(e) => setSurface(e.target.value)}>
            <option value="#FFFFFF">白色</option>
            <option value="#000000">黑色</option>
          </select>
        </label>
        <SaveColor />
      </ColorCommands>
      <Controls>
        <Primary label="文字颜色" caption="文字" random={false} alpha={false} />
        <button
          type="button"
          className="color-secondary-button icon-button"
          aria-label="交换颜色"
          title="交换文字和背景颜色"
          onClick={() => {
            onPrimary(end);
            setEnd(primary);
          }}
        >
          <ArrowLeftRight size={16} />
          <span className="sr-only">交换颜色</span>
        </button>
        <ColorField label="背景颜色" caption="背景" value={end} onChange={setEnd} />
        <Alpha label="文字颜色" color={color} change={onPrimary} />
        <Alpha label="背景颜色" color={background} change={setEnd} />
        <RandomColor />
        {report && (
          <div className="rp-end">
            <CopyColor text={result} strong>
              复制比值
            </CopyColor>
          </div>
        )}
      </Controls>
      {report && (
        <div className="color-check-pair">
          <section className="report-card color-preview-card">
            <header className="rp-line">
              <h2>按钮与控件样本</h2>
              <span className="rp-end">
                实际文字 <code>{foreground}</code>
              </span>
            </header>
            <div className="color-contrast-preview" style={{ color: foreground, backgroundColor: bg }}>
              <span>Aa</span>
              <strong>让每一个字都清晰可读。</strong>
              <p>The quick brown fox jumps over the lazy dog.</p>
              <div className="rp-line">
                <span className="color-button-example" style={{ color: bg, backgroundColor: foreground }}>
                  <Check size={16} />
                  确认选项
                </span>
                <Star size={20} />
                <Heart size={20} />
              </div>
            </div>
          </section>
          <section className="report-card color-judgement">
            <header className="rp-line">
              <h2>对比度</h2>
              <span>WCAG 2.2</span>
            </header>
            <div className="color-ratio">
              <strong>{result}</strong>
              <div className="rp-line">
                <span>普通文字</span>
                <Verdict label="AA" pass={report.aa} />
                <Verdict label="AAA" pass={report.aaa} />
              </div>
              <div className="rp-line" title="常规字重至少 24 px，粗体至少 18.67 px">
                <span>大号文字</span>
                <Verdict label="AA" pass={report.aaLarge} />
                <Verdict label="AAA" pass={report.aaaLarge} />
              </div>
              <div className="rp-line">
                <span>图形与控件</span>
                <Verdict label="3 : 1" pass={report.ui} />
              </div>
            </div>
            <footer>
              <div className="rp-line">
                <span>
                  实际背景 <code>{bg}</code>
                </span>
                <button
                  className="text-button rp-end"
                  disabled={!favorites.length}
                  aria-expanded={showBackgrounds}
                  onClick={() => setShowBackgrounds(!showBackgrounds)}
                >
                  用作背景
                </button>
              </div>
              {showBackgrounds && color && (
                <div className="color-bg-options">
                  {favorites.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={'使用收藏背景 ' + hex}
                      aria-pressed={background && hexColor(background) === hex}
                      onClick={() => setEnd(hex)}
                    >
                      <ColorSample value={hex} />
                      <code>{hex}</code>
                      <strong>{contrastText(contrastReport(color, parseColor(hex), base).ratio)}</strong>
                    </button>
                  ))}
                </div>
              )}
            </footer>
          </section>
        </div>
      )}
      <ContrastMatrix
        colors={favorites}
        surface={surface}
        onChoose={(fg, bg) => {
          onPrimary(fg);
          setEnd(bg);
        }}
      />
    </>
  );
}
