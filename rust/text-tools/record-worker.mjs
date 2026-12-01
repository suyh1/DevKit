import { transform } from '/src/tools.ts';

self.onmessage = async ({ data: { id, input, options, limit } }) => {
  try {
    const output = await transform(id, input, options);
    if (limit && output.length > 4_000_000) throw Error('结果超过 4,000,000 字符，请缩小输入或生成数量。');
    self.postMessage({ output });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
