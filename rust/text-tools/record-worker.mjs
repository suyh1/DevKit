import { transform } from '/src/tools.ts';

// Original Unicode implementation from 3.1.2, retained for differential tests.
function originalUnicode(input, options) {
  if (options.mode !== 'decode') return input.split('').map(char => /[\x20-\x7e]/.test(char) && char !== '\\' ? char : '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  let result = '';
  for (let index = 0; index < input.length; index++) {
    if (input[index] !== '\\' || input[index + 1] !== 'u') { result += input[index]; continue; }
    const match = /^\\u(?:\{([0-9a-f]{1,6})\}|([0-9a-f]{4}))/i.exec(input.slice(index));
    if (!match || parseInt(match[1] ?? match[2], 16) > 0x10ffff) throw new Error(`位置 ${index} 的 Unicode 转义无效。`);
    result += String.fromCodePoint(parseInt(match[1] ?? match[2], 16)); index += match[0].length - 1;
  }
  return result;
}
self.onmessage = async ({ data: { id, input, options, limit } }) => {
  try {
    if (id === 'unicode' && input.length > 2_000_000) throw Error('输入超过 2 MB，请缩小内容后重试。');
    const output = id === 'unicode' ? originalUnicode(input, options) : await transform(id, input, options);
    if (limit && output.length > 4_000_000) throw Error('结果超过 4,000,000 字符，请缩小输入或生成数量。');
    self.postMessage({ output });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
