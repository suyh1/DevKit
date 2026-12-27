import { toolFailure } from './tool-failure';
import { transform } from './tools';
import type { ToolId, Options } from './tools';

self.onmessage = async (event: MessageEvent<{ id: ToolId; input: string; options: Options }>) => {
  try {
    let matchCount: number | undefined;
    const details: import('./analysis/run').AnalysisDetails = {};
    const output = await transform(event.data.id, event.data.input, event.data.options, count => { matchCount = count; }, details);
    if (output.length > 4_000_000) throw new Error('结果超过 4,000,000 字符，请缩小输入或生成数量。');
    self.postMessage({ output, matchCount, ...(Object.keys(details).length ? { details } : {}) });
  }
  catch (error) { self.postMessage({ error: toolFailure(error) }); }
};
