import { ConfirmationProvider } from './Confirmation';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AnalysisTable from './analysis/AnalysisTable';
import HarChart from './analysis/HarChart';
import ResultView from './ResultView';
import ToolOptions from './ToolOptions';
import ToolWorkspace from './ToolWorkspace';
import { defaultOptions, transform } from './tools';
import { createTask, defaultPreferences } from './workbench';

const noop = () => {};

describe('tool presentation', () => {
  it('announces the failed document operation and its reason in the same alert', () => {
    const task = { ...createTask('json'), status: 'error' as const, error: '输入格式无效' };
    const html = render(<ConfirmationProvider><ToolWorkspace task={task} preferences={defaultPreferences}
      onEdit={noop} onRun={noop} onCancel={noop} onNotice={noop} onSend={noop} /></ConfirmationProvider>);
    expect(html).toMatch(/role="alert"><span class="sr-only">本次处理失败。<\/span><span>输入格式无效<\/span>/);
  });

  it.each(['csv-health', 'json', 'text'] as const)('keeps cancellation in the footer outside the scrollable %s document', (id) => {
    const task = { ...createTask(id), status: 'running' as const };
    const html = render(<ConfirmationProvider><ToolWorkspace task={task} preferences={defaultPreferences}
      onEdit={noop} onRun={noop} onCancel={noop} onNotice={noop} onSend={noop} /></ConfirmationProvider>);
    expect(html).toMatch(/class="rp-scroll( tool-document)?"/);
    expect(html.match(/class="rp-shortcuts"/g)).toHaveLength(1);
    expect(html).toMatch(/<\/div><nav class="rp-shortcuts"[^>]*>.*取消处理<\/button><\/nav>/);
      return;
  });

  it('keeps masking of generated credentials independent of count changes', () => {
    const html = render(<ResultView toolId="password" text={'hidden-item-1\nhidden-item-2'} source="" onCopy={noop} />);
    expect(html).not.toContain('hidden-item');
    expect(html).not.toContain('summary-number');
    expect(html).toContain('复制第 2 条');
    expect(html).toContain('行内复制单条');
  });

  it('keeps semantic versions literal and decorates only the match count', async () => {
    const text = await transform('semver', '1.2.0\n2.4.0\n1.10.3', { range: '^1' });
    const html = render(<ResultView toolId="semver" text={text} source="" onCopy={noop} />);
    expect(html).toContain('最高匹配版本 <code>1.10.3</code>');
    expect(html).toContain('<span class="summary-number">2</span>');
    expect(html.match(/summary-number/g)).toHaveLength(1);
  });

  it('renders 50 rows at a time and reports the entire CSV issue count', () => {
    const rows = Array.from({ length: 1001 }, (_, i) => `${i + 1},重复,字段,记录${i + 1}`);
    const html = render(<AnalysisTable tool="csv-health" text={'记录号,问题,字段或详情,原始记录\n' + rows.join('\n')} />);
    expect(html).toContain('class="summary-number">1001</span>');
    expect(html.match(/class="analysis-row-toggle"/g)).toHaveLength(50);
    expect(html).toContain('记录50');
    expect(html).not.toContain('记录51');
    expect(html).toContain('下一页');
  });

  it('presents the meaning of an interval endpoint and resource diagnostic alongside the original value', () => {
    const interval = render(<AnalysisTable tool="intervals" text={'类型,起始 UTC,结束 UTC,时长（秒）\n并集,2026-01-01,2026-01-02,86400'} />);
    expect(interval).toContain('包含起点');
    expect(interval).toContain('不含终点');
    const locale = render(<AnalysisTable tool="i18n-diff" text={'键路径,问题,原文,译文\n$.name,缺失键,a,'} />);
    expect(locale).toContain('analysis-diagnosis');
    expect(locale).toContain('缺失键');
    expect(locale).toContain('$.name');
  });

  it('describes the selected request and all six waterfall segments for keyboard users', () => {
    const output = 'URL,方法,状态,起点 ms,总计 ms,字节,阻塞,DNS,连接（含 TLS）,发送,等待首字节,下载,原序号\n'
      + 'https://example.test/users,GET,200,0,21,256,1,2,3,4,5,6,1\n'
      + 'https://example.test/favicon.ico,GET,200,24,2,128,0,0,0,0,1,1,2';
    const html = render(<HarChart text={output} active={{id:'1',open:true}} setActive={noop} copy={noop} />);
    expect(html).toContain('aria-valuetext="/users · 21 ms"');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('等待首字节 · 5 ms');
    expect(html.match(/class="har-key"/g)).toHaveLength(6);
  });

  it('keeps short parameter help collapsed without hiding the original options', () => {
    const html = render(<ToolOptions toolId="csv-json" area="input" options={defaultOptions['csv-json']} busy={false} onChange={noop} />);
    expect(html).toContain('如何保留前导零');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('分隔符');
    expect(html).not.toContain('编号、邮编');
  });
});
