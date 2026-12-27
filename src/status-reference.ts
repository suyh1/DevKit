const statuses: [number, string, string][] = [
  [100, 'Continue', '继续发送请求体'],
  [101, 'Switching Protocols', '切换协议'],
  [103, 'Early Hints', '预先提示资源'],
  [200, 'OK', '请求成功'],
  [201, 'Created', '资源已创建'],
  [202, 'Accepted', '已接受，尚未完成'],
  [204, 'No Content', '成功，无响应内容'],
  [206, 'Partial Content', '部分资源内容'],
  [301, 'Moved Permanently', '永久重定向'],
  [302, 'Found', '临时重定向'],
  [303, 'See Other', '使用 GET 获取其他地址'],
  [304, 'Not Modified', '缓存仍有效'],
  [307, 'Temporary Redirect', '临时重定向，保留方法'],
  [308, 'Permanent Redirect', '永久重定向，保留方法'],
  [400, 'Bad Request', '请求无效'],
  [401, 'Unauthorized', '需要身份认证'],
  [403, 'Forbidden', '拒绝访问'],
  [404, 'Not Found', '资源不存在'],
  [405, 'Method Not Allowed', '不允许此请求方法'],
  [408, 'Request Timeout', '请求超时'],
  [409, 'Conflict', '资源状态冲突'],
  [410, 'Gone', '资源已移除'],
  [413, 'Content Too Large', '请求内容过大'],
  [415, 'Unsupported Media Type', '不支持此媒体类型'],
  [422, 'Unprocessable Content', '内容无法处理'],
  [429, 'Too Many Requests', '请求过于频繁'],
  [500, 'Internal Server Error', '服务器内部错误'],
  [501, 'Not Implemented', '功能未实现'],
  [502, 'Bad Gateway', '上游网关响应无效'],
  [503, 'Service Unavailable', '服务暂不可用'],
  [504, 'Gateway Timeout', '上游网关超时'],
];
export const statusIndex = statuses.map(([code, name, description]) => ({
  entry: { code, name, description },
  search: [code, name, description].join(' ').toLowerCase(),
}));

export type StatusEntry = (typeof statusIndex)[number]['entry'];
export const statusEntries = statusIndex.map((row) => row.entry);
export const families = ['全部', '信息响应', '成功', '重定向', '客户端错误', '服务器错误'];
export const common = [200, 201, 301, 400, 401, 403, 404, 500, 503];
export const familyOf = (code: number) => Math.floor(code / 100);
const hints: Record<number, string> = {
  100: '收到响应后，可以继续发送请求正文。',
  101: '检查 Upgrade 请求头和服务端支持的协议。',
  103: '最终响应还未到达，可按 Link 预先加载资源。',
  200: '请求已成功处理，正文含义取决于所用方法。',
  201: '新资源已经创建。可从 Location 确认新地址。',
  202: '请求已进入处理队列，最终状态需要另行查询。',
  204: '请求已处理完毕，响应不带正文。',
  206: '服务端只返回了 Range 指定的部分内容。',
  301: '更新原链接，后续请求使用新地址。',
  302: '本次可跟随 Location，原链接仍应保留。',
  303: '用 GET 获取 Location 指向的结果。',
  304: '本地副本仍可复用。响应不包含资源正文。',
  307: '暂时转到新地址，重试时保留原方法和正文。',
  308: '资源已迁移，使用新地址时保留原方法和正文。',
  400: '检查参数、请求格式和必填字段。',
  401: '确认是否已登录、凭据是否过期，并检查 WWW-Authenticate。',
  403: '服务器已理解请求，但拒绝执行。请确认当前身份的访问权限。',
  404: '检查路径、大小写和资源标识，确认资源是否存在。',
  405: '从 Allow 头核对资源支持的请求方法。',
  408: '服务器未及时收到完整请求，请检查网络与上传耗时。',
  409: '重新读取当前资源，核对版本与变更冲突。',
  410: '资源已被移除，原地址预计不会恢复。',
  413: '检查上传大小和服务端接收上限。',
  415: '确认 Content-Type 与正文编码均受支持。',
  422: '服务器能读取报文格式，但字段内容未通过处理。',
  429: '降低请求频率，按 Retry-After 提示重试。',
  500: '核对请求时间与服务端日志，定位异常。',
  501: '服务端尚不支持请求所需的功能。',
  502: '检查网关接收到的上游响应及协议。',
  503: '服务可能处于维护或过载状态，请稍后重试。',
  504: '检查网关与上游之间的连接和响应耗时。',
};
export function explanation(item: StatusEntry) {
  return [item.code + ' ' + item.name, item.description, hints[item.code]].filter(Boolean).join('\n');
}
export function exampleResponse(item: StatusEntry) {
  const { code, name, description } = item;
  const line = 'HTTP/1.1 ' + code + ' ' + name;
  const location = 'Location: /users/42';
  const headers: Record<number, string> = {
    101: 'Connection: Upgrade\r\nUpgrade: example/1',
    103: 'Link: </style.css>; rel=preload; as=style',
    201: location,
    301: location,
    302: location,
    303: location,
    307: location,
    308: location,
    304: 'ETag: "v2"',
    401: 'WWW-Authenticate: Bearer realm="example"',
    405: 'Allow: GET, HEAD',
    429: 'Retry-After: 60',
    503: 'Retry-After: 120',
  };
  const base = [line, headers[code]].filter(Boolean);
  if (code < 200 || code === 204 || code === 304) return [...base, '', ''].join('\r\n');
  if (code === 206) return [line, 'Content-Range: bytes 0-3/8', 'Content-Length: 4', '', 'ABCD'].join('\r\n');
  return [...base, 'Content-Type: application/json', '', JSON.stringify({ message: description })].join('\r\n');
}
export function relatedCodes(code: number) {
  const pairs: Record<number, number[]> = {
    401: [403, 404],
    403: [401, 404],
    404: [410, 403],
    410: [404, 301],
    502: [503, 504],
    504: [408, 502],
  };
  const related = pairs[code] ?? statusEntries.filter((e) => familyOf(e.code) === familyOf(code)).map((e) => e.code);
  return related.flatMap((n) => statusEntries.filter((e) => e.code === n && n !== code)).slice(0, 2);
}
