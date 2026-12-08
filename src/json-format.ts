// Validate with the native parser, but format the original tokens so large numbers,
// exponent notation and duplicate keys are never silently rewritten.
export function formatJson(input: string, options: { mode?: string; indent?: string }, maxDepth = 100): string {
  JSON.parse(input);
  const tokens = input.match(/"(?:\\.|[^"\\])*"|[^\s]/g) || [];
  if (options.mode === 'compact') return tokens.join('');
  const indent = options.indent === '4' ? 4 : 2;
  let depth = 0;
  const chunks: string[] = [];
  const newline = () => '\n' + ' '.repeat(depth * indent);
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === '{' || token === '[') {
      chunks.push(token);
      if (tokens[index + 1] !== (token === '{' ? '}' : ']')) {
        if (++depth > maxDepth) throw new Error(`JSON 嵌套超过 ${maxDepth} 层，请缩小输入结构。`);
        chunks.push(newline());
      }
    } else if (token === '}' || token === ']') {
      if (tokens[index - 1] !== (token === '}' ? '{' : '[')) { depth--; chunks.push(newline()); }
      chunks.push(token);
    } else if (token === ',') chunks.push(',', newline());
    else if (token === ':') chunks.push(': ');
    else chunks.push(token);
  }
  return chunks.join('');
}
