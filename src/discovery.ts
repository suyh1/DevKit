import Fuse from 'fuse.js';
import { tools, type ToolId } from './tools';
import { aliases, workspaceModules } from './catalog';
import { findTaskAction } from './task-discovery';
import type { Suggestion } from './detection';

// Describe common tasks in the vocabulary users use across the whole catalog.
const equivalents = [
  ['比较', '对比', '比对', '差异', '区别', '差别', '不同', '不一样', '找不同', '改了什么', '改了', 'compare', 'comparison', 'diff'],
  ['压缩包', '归档文件', 'archive'],
  ['压缩', '压小', '缩小体积', 'compress', 'compression', 'minify'],
  ['解压', '解包', 'decompress', 'unzip'],
  ['图片', '图像', 'image'],
  ['截图', '屏幕截图', 'screenshot'],
  ['目录', '文件夹', 'folder', 'directory'],
  ['查看', '看看', '看一下', '看一看', '查', '浏览', '列出', '预览', 'view', 'inspect'],
  ['转换', '转', '转成', '转为', '变成', '换成', '转换成', 'to', 'convert'],
  ['识别', '扫码', '扫描', 'recognize'],
  ['生成', '创建', '制作', 'generate'],
  ['提取', '抽取', '取出', 'extract'],
  ['校验', '验证', '核对', 'validate', 'verify'],
  ['格式化', '美化', '排版', 'format', 'beautify'],
  ['表格', '电子表格', 'spreadsheet'],
  ['文件', 'file', 'files'],
  ['证书到期', '证书过期'],
];
const conceptOf = new Map(equivalents.flatMap(([first, ...rest]) => [first, ...rest].map(word => [word, first] as const)));
const filler = new Set([
  '我想', '我要', '我想要', '我需要', '帮我', '请问', '请帮我', '怎么', '怎样', '如何', '能不能', '能否',
  '两个', '两种', '两份', '两张', '一个', '一份', '一张', '有没有', '有什么', '有哪些', '是否', '哪些',
  '里面', '里边', '其中', '里面的', '中的', '一点', '一下', '什么', '为什么', '哪个', '属于', '想要',
  '的', '把', '将', '从', '里', '中', '有', '和', '与', '谁', '被', '了', '吗', '呢', '找', '能', '工具', '内容',
  'how', 'can', 'i', 'please', 'the', 'a', 'an', 'two', 'between', 'of', 'and', 'with', 'in', 'into', 'contents', 'inside',
]);
const protectedWords = [...new Set([
  ...conceptOf.keys(), ...filler, '对比度', '二维码', '数据库', '端口', '占用', '文件名',
])].filter(word => /^[\p{Script=Han}]{2,}$/u.test(word)).sort((a, b) => b.length - a.length);
const parts = new RegExp(`(${protectedWords.join('|')})|([a-z0-9]+(?:\\+\\+|#)?)|([\\p{Script=Han}])|.`, 'gsu');
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : undefined;

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().trim();
const compact = (value: string) => value.replace(/\s+/g, '');
const concept = (word: string) => conceptOf.get(word) ?? word;
const han = /\p{Script=Han}/u;

function words(text: string) {
  const result: string[] = [];
  let pending = '';
  function flush() {
    if (!pending) return;
    result.push(...(segmenter ? [...segmenter.segment(pending)].map(item => item.segment) : [pending]));
    pending = '';
  }
  for (const [, phrase, latin, character] of text.matchAll(parts)) {
    if (character) pending += character;
    else {
      flush();
      if (phrase || latin) result.push(phrase || latin);
    }
  }
  flush();
  return result;
}

function indexField(value: string, weight: number) {
  const text = compact(normalize(value));
  const terms = words(normalize(value));
  const concepts = terms.filter(word => !filler.has(word)).map(concept);
  return { text, terms: new Set(terms), concepts, meanings: new Set(concepts), weight };
}

function indexEntry<T extends { id: string; name: string; description: string }>(entry: T, english = '', keywords = '', category = '') {
  const description = entry.description.split(/[，。；;]/u)
    .filter(part => !/^(?:暂不支持|不支持|不处理|不能|无法)/u.test(part.trim())).join(' ');
  const names = [indexField(entry.name, 30), indexField(english, 26), indexField(entry.id, 24)];
  const alias = indexField(keywords, 22);
  const fields = [...names, alias, indexField(description, 16), indexField(category, 6)];
  return { entry, names, fields, alias };
}

let toolIndex = tools.map(tool => indexEntry(tool, tool.english, aliases[tool.id], tool.category));
const workspaceAliases: Record<string, string> = {
  'net-diag': '端口占用 监听进程 网络诊断 port ports listening process',
  'traffic-proxy': '抓包 混沌 故障注入 联调代理',
  'incident-blackbox': '黑匣子 现场快照 故障复盘',
  'fleet-radar': '多机巡检 环境漂移',
  'lan-hosts': 'FileZilla 远程文件 SFTP FTP',
  relay: '跨网互联 网段接入 隧道',
};
let workspaceIndex = workspaceModules.map(module => indexEntry(module, '', workspaceAliases[module.id]));

// Share spelling candidates across both scopes so a real technical term in one
// catalog cannot be "corrected" into an unrelated term in the other.
export function refreshDiscovery() {
  toolIndex = tools.map(tool => indexEntry(tool, tool.english, aliases[tool.id], tool.category));
  workspaceIndex = workspaceModules.map(module => indexEntry(module, '', workspaceAliases[module.id]));
  spellings = collectSpellings();
  spellingIndex.setCollection([...spellings]);
}
const collectSpellings = () => new Set([...toolIndex, ...workspaceIndex].flatMap(({ names, fields }) => [
  ...names.map(field => field.text),
  ...fields.flatMap(field => [...field.terms]),
]).filter(word => word.length >= 3));
let spellings = collectSpellings();
const spellingIndex = new Fuse([...spellings], { threshold: 0.5, includeScore: true, ignoreLocation: true });

function differsByOneTypo(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 1) return false;
  let at = 0;
  while (at < left.length && left[at] === right[at]) at++;
  if (left.length > right.length) return left.slice(at + 1) === right.slice(at);
  if (right.length > left.length) return left.slice(at) === right.slice(at + 1);
  return left.slice(at + 1) === right.slice(at + 1) ||
    (left[at] === right[at + 1] && left[at + 1] === right[at] && left.slice(at + 2) === right.slice(at + 2));
}

function correctedSpelling(word: string) {
  if (word.length < 4 || word.length > 40 || spellings.has(word)) return word;
  const digits = word.match(/\d+/g)?.join(' ');
  // Fuse can match a substring of a format or identifier. Require a whole-word
  // typo and preserve all digits (e.g. sha256 and sha512 are different).
  const candidates = spellingIndex.search(word).filter(({ item }) =>
    item.match(/\d+/g)?.join(' ') === digits && differsByOneTypo(word, item));
  if (!candidates.length || candidates[0].score === candidates[1]?.score) return word;
  return candidates[0].item;
}

function correctQuery(input: string) {
  if (input.length > 96 || !/^[\p{L}\d +#-]+$/u.test(input)) return input;
  const whole = compact(input);
  const name = correctedSpelling(whole);
  if (name !== whole) return name;
  return input.replace(/[a-z][a-z\d+#]{3,}/g, correctedSpelling);
}

export function findCatalogCorrection(query: string): Suggestion | undefined {
  if (query.length < 4 || query.length > 96) return;
  const input = normalize(query);
  const typed = compact(input);
  const corrected = compact(correctQuery(input));
  if (corrected === typed) return;
  // A short ordinary word such as "cash" can differ from a tool ID by one
  // letter. Only accept a transposition for short Latin names in content intake.
  if (typed.length <= 5 && !han.test(typed) &&
    (typed.length !== corrected.length || [...typed].filter((letter, index) => letter !== corrected[index]).length !== 2)) return;
  const matches: Suggestion[] = [];
  for (const { entry, names } of toolIndex) {
    if (names.some(name => name.text === corrected))
      matches.push({ kind: 'tool', id: entry.id, name: entry.name, reason: '按近似名称打开' + entry.name });
  }
  for (const { entry, names } of workspaceIndex) {
    if (names.some(name => name.text === corrected))
      matches.push({ kind: 'workspace', id: entry.id, name: entry.name, reason: '按近似名称打开' + entry.name });
  }
  return matches.length === 1 ? matches[0] : undefined;
}

function withoutPortNumber(input: string) {
  // Parameters are kept in the original query passed to findTaskAction.
  return input.replace(/(?<![\w.])(\d{1,5})\s*(?:号\s*)?(?=端口|ports?\b)|((?:端口(?:号)?|\bports?\b)\s*[:=#]?\s*)(\d{1,5})(?![\w.])/gu,
    (match, before: string | undefined, label: string | undefined, after: string | undefined) => {
      const port = Number(before ?? after);
      return port > 0 && port <= 65535 ? label ?? '' : match;
    });
}

function ordered(terms: string[], text: string[]) {
  let offset = 0;
  for (const term of terms) {
    const next = text.indexOf(term, offset);
    if (next < 0) return false;
    offset = next + 1;
  }
  return true;
}

function subsequence(term: string, text: string) {
  let offset = 0;
  for (const character of text) if (character === term[offset]) offset++;
  return offset === term.length;
}

function rankEntries<T extends { id: string; name: string; description: string }>(
  indexed: ReturnType<typeof indexEntry<T>>[],
  input: string,
  preference: (id: T['id']) => number = () => 0,
) {
  const literal = compact(input);
  const inputWords = words(withoutPortNumber(input)).filter(word => !filler.has(word));
  const significant = inputWords.length > 1
    ? inputWords.filter(word => concept(word) !== '查看')
    : inputWords;
  const terms = [...new Set(significant.length ? significant : [input])];
  const meanings = [...new Set(terms.map(concept))];
  return indexed.flatMap(({ entry, names, fields, alias }) => {
    const preferred = preference(entry.id);
    if (!input) return [{ entry, score: preferred }];
    if (names.some(field => field.text === literal)) return [{ entry, score: 10000 + preferred }];
    const literalScore = fields.reduce((best, field) =>
      field.text.includes(literal) && (han.test(input) || field.terms.has(input) || /\s/.test(input))
        ? Math.max(best, terms.length > 1 ? field.weight : Math.ceil(field.weight / 2)) : best, 0);
    const scores = terms.map(term => fields.reduce((best, field) => {
      if (field.terms.has(term)) return Math.max(best, field.weight + 8);
      if (field.meanings.has(concept(term))) return Math.max(best, field.weight + 4);
      if (han.test(term) && (terms.length === 1 || !conceptOf.has(term)) && field.text.includes(term))
        return Math.max(best, field.weight - 3);
      if (/^[a-z\d]{2,}$/.test(term) && [...field.terms].some(word => word.startsWith(term)))
        return Math.max(best, field.weight - 3);
      return best;
    }, 0));
    const complete = scores.every(Boolean);
    if (!complete && !literalScore) return [];
    const orderBonus = meanings.length > 1 ? fields.reduce((best, field) =>
      ordered(meanings, field.concepts) ? Math.max(best, field.weight) : best, 0) : 0;
    // A specific alias (such as POJO) is a strong signal. Shared verbs rank by visible usage.
    const aliasBonus = !conceptOf.has(input) && alias.terms.has(input) ? 24 : 0;
    const score = (scores.reduce((sum, score) => sum + score, 0) + literalScore + orderBonus + aliasBonus) * 10 + preferred;
    return [{ entry, score }];
  }).sort((left, right) => right.score - left.score).map(item => item.entry);
}

function findEntries<T extends { id: string; name: string; description: string }>(
  indexed: ReturnType<typeof indexEntry<T>>[], query: string, preference?: (id: T['id']) => number,
) {
  const input = normalize(query);
  const results = rankEntries(indexed, input, preference);
  if (results.length) return results;
  const corrected = correctQuery(input);
  if (corrected !== input) return rankEntries(indexed, corrected, preference);
  if (!/^(?:[a-z\d]{4,}|[a-z]\d{2})$/.test(input)) return results;
  return indexed.filter(({ names }) => names.some(field =>
    [...field.terms].some(word => word.startsWith(input[0]) && subsequence(input, word)))).map(item => item.entry);
}

function withAction<T extends { id: string; name: string; english?: string }>(
  entries: T[], catalog: readonly T[], query: string, action?: Suggestion,
): { item: T; action?: Suggestion }[] {
  const records: { item: T; action?: Suggestion }[] = entries.map(item => ({ item }));
  const selected = action && catalog.find(item => item.id === action.id);
  if (!selected) return records;
  const first = records[0]?.item;
  const firstIsExact = first && [first.name, first.id, first.english].some(name => name && compact(normalize(name)) === compact(normalize(query)));
  if (firstIsExact) return records;
  return [{ item: selected, action }, ...records.filter(record => record.item.id !== selected.id)];
}

export function searchToolResults(query: string, favorites: ToolId[] = [], recent: ToolId[] = [], action: Suggestion | null = findTaskAction(query) ?? null) {
  const entries = findEntries(toolIndex, query, id => {
    const position = recent.indexOf(id);
    return (favorites.includes(id) ? 5 : 0) + (position < 0 ? 0 : Math.max(0, 4 - position));
  });
  return withAction(entries, tools, query, action?.kind === 'tool' ? action : undefined);
}

export function searchWorkspaceResults(query: string, action: Suggestion | null = findTaskAction(query) ?? null) {
  return withAction(findEntries(workspaceIndex, query), workspaceModules, query, action?.kind === 'workspace' ? action : undefined);
}

export const searchTools = (query: string, favorites: ToolId[] = [], recent: ToolId[] = []) =>
  searchToolResults(query, favorites, recent).map(result => result.item);
export const searchWorkspaceModules = (query: string) => searchWorkspaceResults(query).map(result => result.item);
