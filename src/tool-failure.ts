export function toolFailure(error: unknown, fallback = '处理失败，请检查输入后重试。') {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/[\p{Script=Han}]/u.test(message)) return message;
  if (/atob|base64/i.test(message)) return 'Base64 文本含无效字符或填充。';
  if (/URI malformed|percent.encoding/i.test(message)) return 'URL 编码不完整或包含无效的百分号序列。';
  if (/invalid url|failed to parse url/i.test(message)) return '地址格式无效，请核对协议、主机和端口。';
  if (/SQLITE_|database disk image|not a database/i.test(message)) return '无法解析 SQLite 数据，请确认文件格式及完整性。';
  if (error instanceof SyntaxError || /unexpected token|unexpected end|invalid json/i.test(message)) return '输入格式无效，请检查引号、括号和数据格式。';
  if (error instanceof RangeError) return '输入数值、长度或嵌套层数超出支持范围。';
  return fallback;
}
