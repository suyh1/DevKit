import { transform } from './tools';
import type { ToolId, Options } from './tools';

self.onmessage = async (event: MessageEvent<{ id: ToolId; input: string; options: Options }>) => {
  try {
    let matchCount: number | undefined;
    const { id, input, options } = event.data;
    const output = id === 'base64' || id === 'url' || id === 'hash' || id === 'unicode'
      ? (await import('./wasm/workbench-text')).transformText(id, input, (id === 'hash' ? options.algorithm : options.mode) || '')
      : await transform(id, input, options, count => { matchCount = count; });
    if (output.length > 4_000_000) throw new Error('结果超过 4,000,000 字符，请缩小输入或生成数量。');
    self.postMessage({ output, matchCount });
  }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : '处理失败，请检查输入。' }); }
};
