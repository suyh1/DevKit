import { toolClient } from './tool-clients';

// These groups order built-in commands for browsing only. The registered
// catalog remains the authority for membership and for search ranking.
const sections: Record<string, [key: string, title: string, ids: string[]][]> = {
  data: [
    ['format', '整理格式', ['json', 'json-path', 'json-schema', 'yaml', 'xml', 'json-lines', 'env', 'properties']],
    ['check', '查询与校验', ['json-map', 'spring-config', 'i18n-diff', 'pseudonym', 'repro-anonymize']],
    ['tables', '表格处理', ['csv-json', 'json-csv', 'markdown-table', 'csv-health', 'pivot']],
    ['files', '对账与文件查看', ['reconcile', 'zip-inventory']],
  ],
  code: [
    ['code', '类型与请求代码', ['json-code', 'type-json', 'http-code', 'http-status', 'openapi-diff', 'ast-search']],
    ['sql', 'SQL', ['sql']],
    ['build', '依赖与构建', ['semver', 'npm-lock-diff', 'sbom-diff', 'git-ignore', 'changelog']],
    ['diagnostics', '性能与诊断', ['har-waterfall', 'http-cache', 'cookie-context']],
  ],
  encode: [
    ['inspect', '文件与报文识别', ['file-signature', 'http-raw', 'binary-struct', 'encoding-repair']],
    ['url', 'URL 与参数', ['url', 'url-inspect', 'query-string']],
    ['codec', '编解码', ['html', 'base64', 'gzip', 'unicode', 'qr-code']],
  ],
  text: [
    ['compare', '比较与匹配', ['diff', 'regex', 'route-match']],
    ['generate', '生成与清理', ['text', 'template-render', 'invisible', 'secret-scan', 'markdown-lint']],
    ['logs', '日志与统计', ['text-stats', 'log-analyze', 'trace-stitch']],
  ],
  utility: [
    ['time', '时间与区间', ['timestamp', 'intervals']],
    ['schedule', '日程预览', ['rrule', 'cron']],
    ['coordinates', '坐标与地图', []],
    ['numbers', '进制与网络', ['radix', 'ipv4']],
  ],
  security: [
    ['inspect', '查看', ['jwt', 'cert-inspect', 'snowflake']],
    ['generate', '生成', ['password', 'uuid', 'ulid', 'otp-debug']],
    ['verify', '核对', ['hash', 'hmac', 'chmod', 'cors-csp', 'state-rbac-verify']],
  ],
  color: [
    ['capture', '屏幕采集', ['screen-capture', 'color-picker']],
    ['colors', '颜色与配色', ['color-convert', 'color-palette', 'color-contrast', 'color-gradient', 'color-mix', 'vision-sim', 'tokens']],
    ['images', '图片与图标', []],
    ['layout', '布局与动效', ['css-unit', 'css-grid', 'css-flex', 'css-motion-shadow']],
  ],
};

const purposes: Record<string, string> = {
  json: '缩进、压缩与校验', 'json-path': '按 JSON 路径选取字段', 'json-schema': '生成规则或校验数据',
  'json-code': '生成 Java 或 TypeScript 类型', 'type-json': '从 Java 或 TypeScript 生成样例',
  'csv-json': '把 CSV 或 TSV 转为数组', 'json-csv': '导出对象数组为表格',
  'json-lines': '逐行记录与数组互转', 'markdown-table': '表格与分隔文本互转',
  'http-code': '从请求生成调用代码', 'http-raw': '拆解请求与响应文本', sql: '整理 SQL 缩进和关键字',
  'binary-struct': '按字段读取二进制文件', 'file-signature': '根据文件头辨别格式',
  'encoding-repair': '检查文件编码与乱码', base64: '转换文本或文件', gzip: '压缩或还原文本',
  url: '转换 URL 字符串', 'url-inspect': '拆分地址与参数', 'query-string': '参数与对象互转',
  diff: '对照两份文本或 JSON', regex: '表达式与样本匹配', 'text-stats': '统计字数与行数',
  timestamp: '秒、毫秒与时区转换', intervals: '合并与对照时间区间', rrule: '按规则展开日期',
  jwt: '查看 JWT 字段，不验证签名', password: '生成随机口令', uuid: '生成 v4 或 v7 标识符',
  ulid: '生成标识或读取时间', 'otp-debug': '核对时间或计数口令',
  cron: '按五字段表达式与时区预览',
  'cert-inspect': '查看证书有效期和域名', snowflake: '解析或组装雪花 ID',
  hash: '核对文本或文件摘要', hmac: '用密钥和原文计算签名', chmod: '数字与权限标记互转',
  'cors-csp': '核对跨域或内容安全策略', 'state-rbac-verify': '检查状态流转和角色权限',
  html: '文本与 HTML 实体互转', 'qr-code': '把文本或链接编码为二维码', unicode: '转义或还原 Unicode 字符',
  'screen-capture': '框选、单窗或滚动截取', 'color-picker': '从屏幕或图片取色',
  'color-contrast': '核对文字与背景的 WCAG 比值', 'css-motion-shadow': '编辑缓动曲线和多层阴影',
  'css-flex': '预览弹性布局', 'css-grid': '预览网格与间距',
};

export function toolPurpose(tool: { id: string; description: string }) {
  if (Object.hasOwn(purposes, tool.id)) return purposes[tool.id];
  const purpose = toolClient(tool.id)?.directory?.purpose;
  if (typeof purpose === 'string' && purpose.trim()) return purpose.trim();
  const [sentence] = tool.description.split(/[。；]/u);
  const [clause] = sentence.split('，');
  return sentence.length > 22 && clause.length >= 6 ? clause : sentence || tool.description;
}

// Native entries have positions 10, 20, … even when a filter hides their neighbours.
// Equal positions keep provider registration order. Unrecognised hints stay at the end.
export function directoryGroups<T extends { id: string }>(category: string, items: T[]) {
  const definitions = Object.hasOwn(sections, category) ? sections[category] : [];
  const groups = definitions.map(([key, title]) => ({ key, title, rows: [] as { item: T; position: number }[] }));
  const rest: T[] = [];
  for (const item of items) {
    const hint = toolClient(item.id)?.directory;
    const builtIn = definitions.findIndex(([, , ids]) => ids.includes(item.id));
    const group = groups[builtIn] ?? groups.find(({key}) => key === hint?.section);
    if (!group) {
      rest.push(item);
      continue;
    }
    const position = builtIn >= 0
      ? (definitions[builtIn][2].indexOf(item.id) + 1) * 10
      : typeof hint?.position === 'number' && Number.isFinite(hint.position) ? hint.position : Infinity;
    group.rows.push({ item, position });
  }
  const result = groups.filter(group => group.rows.length).map(({title, rows}) => ({
    title, entries: rows.sort((a, b) => a.position - b.position).map(row => row.item),
  }));
  if (rest.length) result.push({ title: '更多工具', entries: rest });
  return result;
}

export function encodingInput(id: string) {
  if (id === 'file-signature' || id === 'binary-struct' || id === 'encoding-repair') return '文件';
  if (id === 'base64') return '文本或文件';
  if (sections.encode.some(([, , ids]) => ids.includes(id))) return '文本';
}

// The compact panel presents direct name matches first. The full local match set
// stays available from the same field, including English labels and descriptions.
export function directoryMatches<T extends { id: string; name: string; english: string; description: string }>(
  category: string, tools: T[], query: string,
) {
  const text = query.trim().toLowerCase();
  if (!text) return { primary: tools, all: tools };
  const named = tools.filter(({ name }) => name.toLowerCase().includes(text));
  const all = tools.filter(tool =>
    `${tool.name} ${tool.english} ${tool.description} ${toolPurpose(tool)}`.toLowerCase().includes(text));
  if (!named.length) return { primary: all, all };
  const exactGroup = directoryGroups(category, named).find(group => group.title.toLowerCase() === text);
  return { primary: exactGroup?.entries ?? named, all };
}
