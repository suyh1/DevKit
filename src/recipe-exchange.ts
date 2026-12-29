import { defaultOptions, type Options, type ToolId } from './tools';
import { recipeOptionFields } from './ToolOptions';

export const allowed: ToolId[] = [
  'base64', 'json', 'json-path', 'url', 'unicode', 'gzip', 'yaml', 'json-lines',
  'markdown-table', 'csv-json', 'json-csv', 'text',
];
export type Step = { tool: ToolId; options: Options };
export type BatchItem = { index: number; filename: string; stage: number; output?: string; error?: string };
export const schema = 'devkit-tool-recipe-v1';
const isRecord = (value: unknown): value is Record<string,unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function validTextOption(tool: ToolId, key: string, value: string) {
  if (/[\x00-\x1f]/.test(value)) return false;
  if (tool === 'json-csv') return ['columns', 'missingMarker', 'nullMarker'].includes(key);
  if (tool === 'csv-json' && key === 'keepColumns') return value.split(/[,，\s]+/).every(part => !part || /^\d+$/.test(part) && +part > 0);
  return tool === 'json-path' && key === 'path' && value.startsWith('$');
}
export function decodeRecipe(text: string): Step[] {
  if (text.length > 65536) throw Error('流程文件超过 64 KiB。');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw Error('流程文件不是有效的 JSON。'); }
  if (!isRecord(raw) || raw.schema !== schema || !Array.isArray(raw.steps) || !raw.steps.length || raw.steps.length > 12 ||
      Object.keys(raw).some(key => !['schema', 'steps'].includes(key)))
    throw Error('流程版本或字段无效，只能包含 1 至 12 步。');
  return raw.steps.map((item, i) => {
    const invalid = () => Error('第 ' + (i + 1) + ' 步包含不可用的工具或参数。');
    if (!isRecord(item) || typeof item.tool !== 'string' || !allowed.includes(item.tool) ||
        !isRecord(item.options) || Object.keys(item).some(key => key !== 'tool' && key !== 'options')) throw invalid();
    const options = { ...defaultOptions[item.tool] };
    const fields = recipeOptionFields(item.tool);
    for (const [key, value] of Object.entries(item.options)) {
      const field = fields.find(f => f.key === key && !f.secret);
      if (!field || !Object.hasOwn(options, key) || typeof value !== 'string' || value.length > 512 ||
          (field.entries ? !field.entries.some(entry => entry[0] === value)
            : !validTextOption(item.tool, key, value))) throw invalid();
      options[key] = value;
    }
    return { tool: item.tool, options };
  });
}
export function encodeRecipe(steps: Step[]) {
  const data = { schema, steps: steps.map(({tool, options}) => ({
    tool, options: Object.fromEntries(recipeOptionFields(tool).filter(field => !field.secret && Object.hasOwn(options, field.key))
      .map(field => [field.key, options[field.key]])),
  })) };
  const text = JSON.stringify(data, null, 2);
  decodeRecipe(text);
  return text;
}
export function outputName(index: number, name: string) {
  const safe = Array.from(name.replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '_')).slice(0, 80).join('');
  return String(index + 1).padStart(3, '0') + '-' + safe + '.txt';
}
export async function runFileBatch(files: File[], steps: Step[], read: (file: File) => Promise<string>,
  execute: (step: Step, input: string) => Promise<string>, stopped: () => boolean, progress: (items: BatchItem[]) => void,
  control: { beforeFile?: () => Promise<void>; previous?: BatchItem[]; retryIndex?: number } = {}) {
  if (!files.length || files.length > 50 || files.reduce((n, file) => n + file.size, 0) > 16 * 1024 * 1024)
    throw Error('请选择 1 至 50 个文本文件，总计最多 16 MiB。');
  if (control.retryIndex !== undefined && !control.previous?.[control.retryIndex]?.error)
    throw Error('请选择之前失败的文件重试。');
  const result = control.previous?.slice() ?? [];
  const encoder = new TextEncoder();
  let bytes = result.reduce((sum, item) => sum + encoder.encode(item.output || '').length, 0);
  for (const [i, file] of files.entries()) {
    if (control.retryIndex !== undefined && i !== control.retryIndex) continue;
    if (stopped()) break;
    await control.beforeFile?.();
    if (stopped()) break;
    const item: BatchItem = { index: i, filename: file.name, stage: 0 };
    try {
      const text = await read(file);
      let value = text;
      for (const [j, step] of steps.entries()) {
        if (stopped()) break;
        item.stage = j + 1;
        value = await execute(step, value);
        if (typeof value !== 'string' || value.length > 2_000_000) throw Error('步骤结果过大');
      }
      if (stopped()) break;
      const size = new TextEncoder().encode(value).length;
      if (bytes + size > 32 * 1024 * 1024) item.error = '已超过 32 MiB 总输出上限';
      else { item.output = value; bytes += size; }
    } catch {
      if (stopped()) break;
      item.error = item.stage ? '步骤执行失败，请核对输入和选项' : '无法读取文本文件';
    }
    result[i] = item;
    progress(result.slice());
  }
  return result;
}
