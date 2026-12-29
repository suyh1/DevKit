import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Download } from 'lucide-react';
import { MotionButton } from '../Motion';
import CodeEditor from '../CodeEditor';
import SegmentedControl from '../SegmentedControl';
import { harmonyColors, hexColor, paletteExport, shadeColors, shadeLabels, toHsl, type Color } from '../colors';
import { ColorCommands } from './ColorLibrary';
import {
  Alpha,
  ColorSample,
  Controls,
  CopyColor,
  FormatList,
  Primary,
  RandomColor,
  SaveColor,
} from './ColorParts';
import { useColor } from './ColorSession';
import './palette.css';

function Swatches({ colors, labels, active }: { colors: Color[]; labels?: string[]; active?: number }) {
  const { copy } = useColor();
  return (
    <div className="color-swatches" data-count={colors.length} data-steps={!!labels}>
      {colors.map((color, index) => {
        const hex = hexColor(color);
        return (
          <MotionButton
            variant="copy"
            className="color-swatch"
            key={index}
            onClick={() => copy(hex)}
            title={'复制 ' + hex}
            aria-current={active === index ? 'true' : undefined}
            aria-label={(labels ? labels[index] + ' 档，' : '') + '复制颜色 ' + hex}
          >
            <ColorSample value={hex} />
            {active === index && <Check className="color-check" size={22} />}
            <code>{labels?.[index] ?? hex}</code>
          </MotionButton>
        );
      })}
    </div>
  );
}

export default function PaletteDesk() {
  const { color, onPrimary, download, announce } = useColor();
  const [rule, setRule] = useState('analogous');
  const [format, setFormat] = useState('css');
  const [scope, setScope] = useState('scheme');
  const [expanded, setExpanded] = useState(false);
  const [details, setDetails] = useState(false);
  const scheme = color ? harmonyColors(color, rule) : [];
  const shades = color ? shadeColors(color) : [];
  const schemeText = paletteExport(scheme, undefined, format);
  const shadeText = paletteExport(shades, shadeLabels, format);
  const palette = scope === 'scheme';
  const text = palette ? schemeText : shadeText;
  const target = (palette ? scheme.length + ' 色方案' : shades.length + ' 色阶') + ' ' + format.toUpperCase();
  const name = (palette ? 'devkit-palette.' : 'devkit-shades.') + format;
  const active =
    rule === 'analogous' ? 2 : scheme.findIndex((item) => color && hexColor(item) === hexColor(color));
  function expand() {
    if (expanded) setScope('scheme');
    setExpanded(!expanded);
  }
  return (
    <>
      <ColorCommands>
        <SaveColor />
        <button
          className="text-button"
          disabled={!color}
          aria-expanded={details}
          onClick={() => setDetails(!details)}
        >
          主色详情
        </button>
      </ColorCommands>
      <Controls>
        <Primary alpha={false} random={false} />
        <select aria-label="配色规则" value={rule} onChange={(e) => setRule(e.target.value)}>
          <option value="analogous">类似色</option>
          <option value="complementary">互补色</option>
          <option value="triadic">三角色</option>
          <option value="split">分裂互补色</option>
          <option value="tetradic">四角色</option>
          <option value="mono">单色系</option>
        </select>
        <RandomColor />
        {color && (
          <div className="rp-line rp-end color-palette-actions">
            <select
              aria-label="导出内容"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value);
                if (e.target.value === 'shades') setExpanded(true);
              }}
            >
              <option value="scheme">配色方案 · {scheme.length} 色</option>
              <option value="shades">明度阶梯 · 11 色</option>
            </select>
            <SegmentedControl
              label="调色板导出格式"
              value={format}
              options={[
                { value: 'css', label: 'CSS 变量' },
                { value: 'json', label: 'JSON' },
              ]}
              onChange={setFormat}
            />
            <div className="rp-line color-export">
              <CopyColor text={text}>复制 {target}</CopyColor>
              <button
                className="run-button"
                title={name}
                onClick={async () => announce(await download(text, name))}
              >
                <Download size={15} />
                导出 {target}
              </button>
            </div>
          </div>
        )}
      </Controls>
      {details && color && (
        <section className="report-card color-primary-detail">
          <header className="rp-line">
            <h2>主色详情</h2>
            <Alpha color={color} change={onPrimary} />
          </header>
          <FormatList color={color} />
        </section>
      )}
      {color && (
        <>
          <section className="report-card color-palette-main" data-expanded={expanded}>
            <header className="rp-line">
              <h2>配色方案 · {scheme.length} 色</h2>
              <div className="rp-end">
                <CopyColor text={schemeText}>复制 {scheme.length} 色</CopyColor>
              </div>
            </header>
            <Swatches colors={scheme} active={active} />
            <footer className="rp-line">
              <span>
                主色 <code>{hexColor(color)}</code>
                {toHsl(color).s === 0 ? ' · 无彩色可试用单色系。' : ''}
              </span>
              <button className="text-button rp-end" aria-expanded={expanded} onClick={expand}>
                {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}明度阶梯 · 11 色
              </button>
            </footer>
          </section>
          {expanded && (
            <section className="report-card color-palette-steps">
              <header className="rp-line">
                <h2>明度阶梯</h2>
                <span>固定 HSL 明度</span>
                <div className="rp-end">
                  <CopyColor text={shadeText}>复制 11 色</CopyColor>
                </div>
              </header>
              <Swatches colors={shades} labels={shadeLabels} />
            </section>
          )}
          <details className="color-source-code">
            <summary>预览 {name}</summary>
            <div className="color-code-editor">
              <CodeEditor
                label="颜色导出代码"
                value={text}
                language={format === 'json' ? 'json' : 'css'}
                wrap
                readOnly
              />
            </div>
          </details>
        </>
      )}
    </>
  );
}
