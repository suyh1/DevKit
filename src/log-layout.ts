export type Split = { x: number; y: number };
export const equalSplit: Split = { x: 50, y: 50 };
export function logSplit(value: Split, width: number, height: number): Split {
  const constrain = (n: number, size: number, min: number) => {
    const limit = Math.min(50, Math.max(20, Math.ceil((min * 100) / Math.max(size, 1))));
    return Math.max(limit, Math.min(100 - limit, n));
  };
  return { x: constrain(value.x, width, 340), y: constrain(value.y, height, 215) };
}

// A split line is counted once, when its first character arrives.
export function addedLogLines(previous: string, chunk: string) {
  if (!chunk) return 0;
  return (chunk.match(/\n/g)?.length || 0) + Number(!chunk.endsWith('\n')) - Number(!!previous && !previous.endsWith('\n'));
}

export function logStem(value: string) {
  return value.replace(/\s*·\s*(文件日志|控制台输出)$/, '') || value;
}
