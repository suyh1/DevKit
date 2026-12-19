// Validate with the native parser, but format the original tokens so large numbers,
// exponent notation and duplicate keys are never silently rewritten.
export function formatJson(input: string, options: { mode?: string; indent?: string }, maxDepth = 100): string {
  JSON.parse(input);
  if (options.mode === 'compact') return input.replace(/"(?:\\.|[^"\\])*"|\s+/g, token => token[0] === '"' ? token : '');
  const indent = options.indent === '4' ? 4 : 2;
  let depth = 0, length = 0, previous = '';
  const chunks: string[] = [], padding: string[] = [];
  const newline = () => padding[depth] ??= '\n' + ' '.repeat(depth * indent);
  const push = (text: string) => {
    if ((length += text.length) > 16_000_000) throw new Error('缩进后超过 1600 万字符，请切换到压缩模式或缩小输入。');
    chunks.push(text);
  };
  // Defer indentation until the next token so {} and [] require no look-ahead.
  for (const [token] of input.matchAll(/"(?:\\.|[^"\\])*"|[^\s{}[\],:"]+|[{}[\],:]/g)) {
    const closing = token === '}' || token === ']';
    if (previous === '{' || previous === '[') {
      if (!closing) {
        if (++depth > maxDepth) throw new Error('JSON 嵌套超过 ' + maxDepth + ' 层，请缩小输入结构。');
        push(newline());
      }
    } else if (closing) {
      depth--;
      push(newline());
    }
    push(token === ':' ? ': ' : token);
    if (token === ',') push(newline());
    previous = token;
  }
  return chunks.join('');
}
