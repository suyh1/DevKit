import { CircleAlert } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Palette } from './AppearanceExtensions';
import './theme-samples.css';

// Catalog previews can contain a smaller palette than installed themes.
// Render both in the same host-owned markup, without applying a theme trial.
export function ThemeSamples({ preview }: { preview: { light: Palette; dark: Palette } }) {
  return <div className="theme-samples">
    {(['light', 'dark'] as const).map(mode => {
      const t = preview[mode];
      const title = mode === 'dark' ? '深色' : '浅色';
      const style = {
        '--sample-bg': t.bg,
        '--sample-surface': t.surface,
        '--sample-text': t.text,
        '--sample-muted': t.subtle || t.muted || t.text,
        '--sample-gutter': t.soft || t.bg,
        '--sample-line': t.line,
        '--sample-edge': t['line-strong'] || t.muted || t.text,
        '--sample-accent': t.accent,
        '--sample-ink': t['accent-ink'] || (mode === 'dark' ? '#161c24' : '#ffffff'),
        '--sample-error': t.error || (mode === 'dark' ? '#ffadad' : '#a32231'),
        '--sample-code': t['syntax-key'] || t.accent,
        '--sample-number': t['syntax-number'] || t['syntax-type'] || t.text,
        '--sample-radius': t['control-radius'] || '5px',
        '--sample-panel-radius': t['panel-radius'] || '10px',
      } as CSSProperties;
      return <div key={mode} className="theme-sample" data-heading={t.heading}
        data-finish={t.finish} data-sample={mode} style={style}>
        <span>{title}</span>
        <strong>项目入口 · DevKit</strong>
        <input aria-label={title + '表单样例'} readOnly tabIndex={-1} value="项目名称" />
        <table aria-label={title + '表格样例'}>
          <tbody><tr><th scope="row">1</th><td><code>port: <b>8080</b></code></td></tr></tbody>
        </table>
        <span className="theme-sample-error">
          <CircleAlert size={14} aria-hidden />示例错误 · 端口已占用
        </span>
      </div>;
    })}
  </div>;
}
