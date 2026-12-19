import type { CSSProperties } from 'react';
import type { Palette } from './AppearanceExtensions';
import './theme-samples.css';

// The catalog and settings use the same host-rendered sample. No selectors,
// markup or resource URLs are supplied by the package.
export function ThemeSamples({preview}:{preview:{light:Palette;dark:Palette}}) {
  return <div className="theme-samples">
    {(['light','dark'] as const).map(mode=>{
      const t=preview[mode];
      const style={
        '--sample-muted':t.subtle || t.text, '--sample-gutter':t.soft || t.bg,
        '--sample-type':t['syntax-type'] || t.text, '--sample-radius':t['control-radius'] || '5px',
        '--sample-bg':t.bg, '--sample-surface':t.surface, '--sample-text':t.text, '--sample-line':t.line,
        '--sample-accent':t.accent, '--sample-ink':t['accent-ink'] || (mode==='dark'?'#161c24':'#ffffff'),
        '--sample-error':t.error || (mode==='dark'?'#ffadad':'#a32231'), '--sample-code':t['syntax-key'] || t.accent,
      } as CSSProperties;
      const title=mode==='dark'?'深色':'浅色';
      return <div key={mode} className="theme-sample" data-heading={t.heading} data-finish={t.finish} data-sample={mode} style={style}>
        <span>{title}</span>
        <strong>项目入口 · DevKit</strong>
        <label><input aria-label={title+'表单样例'} readOnly tabIndex={-1} value="项目名称" /></label>
        <table aria-label={title+'表格样例'}><tbody><tr><th>1</th><td><code>port: <b>8080</b></code></td></tr></tbody></table>
        <span className="theme-sample-error">示例错误 · 端口已占用</span>
      </div>;
    })}
  </div>;
}
