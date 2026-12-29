import { ConfirmationProvider } from './Confirmation';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DisplayModeProvider } from './DisplayMode';
import { MotionButton } from './Motion';
import SegmentedControl from './SegmentedControl';
import ToolWorkspace from './ToolWorkspace';
import { createTask, defaultPreferences } from './workbench';

describe('performance mode feedback', () => {
  it('keeps labels, selection and keyboard entry without glyphs or a moving indicator', () => {
    const controls = <>
      <MotionButton variant="copy">复制内容</MotionButton>
      <SegmentedControl label="视图" value="result" options={[
        { value: 'input', label: '编辑原文' }, { value: 'result', label: '查看结果' },
      ]} onChange={() => {}} />
    </>;
    const html = renderToStaticMarkup(<DisplayModeProvider mode="performance">{controls}</DisplayModeProvider>);
    expect(html).toContain('class="motion-text">复制内容</span>');
    expect(html).toContain('aria-label="复制内容"');
    expect(html).toContain('class="motion-label-measure"');
    expect(html).not.toMatch(/motion-pill|motion-text-current|motion-text-ghosts/);
    expect(html).toMatch(/<button[^>]+tabindex="0"[^>]+aria-label="查看结果"[^>]+aria-pressed="true"/);
    const animated = renderToStaticMarkup(<DisplayModeProvider mode="normal">{controls}</DisplayModeProvider>);
    expect(animated).toContain('motion-pill');
    expect(animated).toContain('motion-text-current');
  });

  it('does not turn an actionable cancellation into a waiting indicator', () => {
    const html = renderToStaticMarkup(<MotionButton trackBusy busy cancellable>取消请求</MotionButton>);
    expect(html).toContain('data-motion-feedback="cancel"');
    expect(html).toContain('aria-label="取消请求"');
    expect(html).not.toContain('disabled');
  });

  it.each(['uuid', 'ulid', 'password'] as const)('keeps a separate cancel slot for %s and labels only its current successful run with a duration', tool => {
    const previous = { ...createTask(tool), elapsed: 58 };
    for (const status of ['idle', 'running', 'success', 'stale', 'error', 'cancelled'] as const) {
      const html = renderToStaticMarkup(<ConfirmationProvider><ToolWorkspace task={{ ...previous, status }} preferences={defaultPreferences}
        onEdit={() => {}} onRun={() => {}} onCancel={() => {}} onNotice={() => {}} onSend={() => {}} /></ConfirmationProvider>);
      expect(html.includes('58 ms'), status).toBe(status === 'success');
      const cancel = html.match(/<button[^>]+class="secondary-button cancel-run"[^>]*>/)?.[0];
      expect(cancel, status).toBeDefined();
      expect(cancel?.includes('disabled'), status).toBe(status !== 'running');
    }
  });
});
