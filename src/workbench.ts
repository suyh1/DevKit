import { themePreferences } from './themes';
import { resultSourceName, trackInput, type InputMeta } from './task-input';
import { byAnalysis } from './analysis/catalog';
import type { ThemeStyle, ThemePair } from './themes';
import { builtInToolIds, isEntryKey } from '../shared/workspace-plugins.mjs';
import { entryRoute, taskRoute, workspaceAddress, toolAddress } from './entry-routes';
import { defaultOptions, taskProvider, tools } from './tools';
import type { Options, ToolId } from './tools';
import { toolClient } from './tool-clients';
import type { DisplayMode } from './DisplayMode';
import { defaultPinnedSharedModules, normalizeSharedModuleOrder, workspaceModules } from './catalog';
import type { WorkspaceModuleId } from './catalog';

export type TaskStatus = 'idle' | 'running' | 'success' | 'error' | 'stale' | 'cancelled';
export type Task = {
  id: string; toolId: ToolId; provider?:string; input: string; output: string; options: Options;
  fileOnly?:boolean;
  /** Original text for comparing and restoring an edited document. */
  generatedOutput?: string;
  /** Older snapshots contain only the last displayed document, of unknown origin. */
  restoredDraft?: boolean;
  details?: import('./analysis/run').AnalysisDetails;
  revision?: number;
  source?: { id: string; revision: number; toolId: ToolId };
  originFile?: string;
  inputMeta?: InputMeta;
  outputOrigin?: string;
  sensitiveOrigin?: boolean;
  matchCount?: number; error: string; elapsed: number | null; status: TaskStatus; fileName?: string; encoding?: string;
  saved?: boolean;
};
export type Preferences = {
  themeStyle: ThemeStyle; themePair?:ThemePair; theme: 'system' | 'light' | 'dark'; fontSize: number; indent: '2' | '4'; wrap: boolean;
  layout: 'split' | 'stack'; density: 'comfortable' | 'compact'; library: 'grid' | 'list'; startup: ToolId | 'home'; displayMode: DisplayMode;
  sharedModuleOrder: WorkspaceModuleId[];
  pinnedSharedModules: WorkspaceModuleId[];
  sharedNavView: 'grouped' | 'custom';
};
const defaultSharedModuleOrder = workspaceModules.map(module => module.id);
export const defaultPreferences: Preferences = { themeStyle: 'default', theme: 'system', fontSize: 14, indent: '2', wrap: true, layout: 'split', density: 'comfortable', library: 'grid', startup: 'home', displayMode: 'normal', sharedModuleOrder: defaultSharedModuleOrder, pinnedSharedModules: [...defaultPinnedSharedModules], sharedNavView: 'grouped' };
export function isToolId(value: unknown): value is ToolId { return tools.some(tool => tool.id === value); }
export function normalizeToolId(value: unknown): ToolId | undefined {
  if (value === 'json-java' || value === 'json-ts') return 'json-code';
  if (typeof value==='string' && isEntryKey(value,'tools')) return entryRoute(value);
  return isToolId(value) ? value : undefined;
}
export function savedPreferences(value: Preferences) {
  return {...value,startup:toolAddress(value.startup),
    sharedModuleOrder:value.sharedModuleOrder.map(workspaceAddress),
    pinnedSharedModules:value.pinnedSharedModules.map(workspaceAddress)};
}
export function activePreferences(value: Preferences): Preferences {
  return {...value,startup:entryRoute(value.startup),
    sharedModuleOrder:value.sharedModuleOrder.map(entryRoute),
    pinnedSharedModules:value.pinnedSharedModules.map(entryRoute)};
}
export function normalizeFavorites(value: unknown): ToolId[] {
  return Array.isArray(value) ? [...new Set(value.map(normalizeToolId).filter((id): id is ToolId => !!id))] : [];
}
export function sameTaskProvider(task: Pick<Task,'toolId'|'provider'>) {
  return !task.provider || task.provider===taskProvider(task.toolId);
}
export function createTask(toolId: ToolId, indent = '2', input?: string): Task {
  const spec = byAnalysis.get(toolId);
  const options: Options = { ...defaultOptions[toolId], ...toolClient(toolId)?.defaults };
  if (Object.hasOwn(defaultOptions[toolId] ?? {}, 'indent')) options.indent = indent;
  if (toolId === 'diff') options.target = '';
  for (const key of spec?.sampleOnly ?? []) options[key] = '';
  return {
    id: crypto.randomUUID(), toolId, provider:taskProvider(toolId), fileOnly:spec?.ext==='file',
    input: input ?? (['uuid', 'ulid'].includes(toolId) ? '5' : ''), output: '', options,
    error: '', elapsed: null, status: 'idle',
  };
}
export function editTask(task: Task, patch: Partial<Task>): Task {
  if (typeof patch.output === 'string' && Object.keys(patch).length === 1 && task.status === 'success' &&
      byAnalysis.get(task.toolId)?.editableOutput) {
    const original = task.generatedOutput ?? task.output;
    return { ...task, output: patch.output, generatedOutput: patch.output === original ? undefined : original,
      revision: (task.revision ?? 0) + 1, saved: false };
  }
  return { ...task, ...(builtInToolIds.has(task.toolId) ? trackInput(task, patch) : patch), saved: false, revision: (task.revision ?? 0) + 1, error: '', status: task.elapsed !== null || task.output !== '' ? 'stale' : 'idle' };
}
export function patchTask(task: Task, values: Partial<Task>): Task {
  if (values.status !== 'success') return { ...task, ...values };
  const preserve = byAnalysis.get(task.toolId)?.editableOutput && (task.restoredDraft || task.generatedOutput !== undefined);
  const output = preserve ? task.output : values.output ?? task.output;
  const generatedOutput = preserve && output !== values.output ? values.output : undefined;
  const changed = output !== task.output || generatedOutput !== task.generatedOutput || !!task.restoredDraft;
  return { ...task, ...values, output, generatedOutput, restoredDraft: undefined,
    outputOrigin: preserve ? task.outputOrigin : resultSourceName(task),
    saved: changed ? false : task.saved, revision: changed ? (task.revision ?? 0) + 1 : task.revision };
}

const yamlDirections = ['yaml-json', 'json-yaml', 'yaml-toml', 'toml-yaml'];
export function yamlDraftModes(task: Task) {
  return task.toolId === 'yaml'
    ? yamlDirections.filter(mode => mode === task.options.mode || Object.hasOwn(task.options, 'draft-' + mode)) : [];
}
function workspaceOptions(task: Task) {
  if (task.toolId !== 'yaml') return task.options;
  const options: Options = { mode: task.options.mode };
  // Only the active input is authoritative. Do not write an older copy of it.
  for (const mode of yamlDraftModes(task)) {
    if (mode !== options.mode) options['draft-' + mode] = task.options['draft-' + mode];
  }
  return options;
}
// Populate both panes only when the user requests an example.
export function pairedAnalysisSample(task: Task): Partial<Task> | undefined {
  const analysis = byAnalysis.get(task.toolId);
  if (!analysis?.sampleTarget && !analysis?.sampleOnly?.length) return;
  const fields = Object.fromEntries((analysis.sampleOnly ?? []).map(key => [key, analysis.options[key]]));
  const sample = toolClient(task.toolId)?.reportOptions?.(task.options).sampleOptions;
  return {
    input: analysis.sample, fileName: undefined, encoding: undefined,
    options: { ...task.options, target:analysis.sampleTarget ?? '', ...fields, ...sample, targetFileName: '', targetEncoding: '' },
  };
}
export function changeToolOption(task: Task, key: string, value: string): Partial<Task> {
  const options = { ...task.options, [key]: value };
  const changes=toolClient(task.toolId)?.changeOption?.({...task.options},key,value,task.status==='success'?task.output:undefined);
  if(changes)return {options:{...options,...changes}};
  if (task.toolId === 'json-schema' && key === 'mode' && value === 'validate' && task.status === 'success' && task.options.mode !== 'validate' && !options.schema) options.schema = task.output;
  if (task.toolId === 'yaml' && key === 'mode' && task.options.mode !== value) {
    options['draft-' + task.options.mode] = task.input;
    const [oldSource, oldTarget] = task.options.mode.split('-');
    const source = value.split('-')[0];
    const compatible = oldSource === source ? task.input : task.status === 'success' && oldTarget === source ? task.output : '';
    const input = options['draft-' + value] ?? compatible;
    delete options['draft-' + value];
    return { input, options, fileName: undefined, encoding: undefined };
  }
  if (task.toolId !== 'ulid' || key !== 'mode' || value === task.options.mode) return { options };
  const from = task.options.mode === 'parse' ? 'parseInput' : 'generateInput';
  const to = value === 'parse' ? 'parseInput' : 'generateInput';
  options[from] = task.input;
  if (from === 'parseInput') options.parseVisited = 'on';
  // A first switch after generation uses the actual generated IDs, never an unrelated example.
  const input = to === 'generateInput' ? options[to] ?? '5' : options.parseVisited === 'on' ? options[to] ?? '' : task.status === 'success' ? task.output : options[to] ?? '';
  return { input, options, fileName: undefined, encoding: undefined };
}
export function validatePreferences(value: unknown): Preferences {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const choose = <Key extends keyof Preferences>(key: Key, values: readonly Preferences[Key][]): Preferences[Key] => values.includes(source[key] as Preferences[Key]) ? source[key] as Preferences[Key] : defaultPreferences[key];
  return {
    ...themePreferences(source), theme: choose('theme', ['system', 'light', 'dark']), fontSize: choose('fontSize', [12, 13, 14, 15, 16, 17, 18]),
    indent: choose('indent', ['2', '4']), wrap: choose('wrap', [true, false]), layout: choose('layout', ['split', 'stack']),
    density: choose('density', ['comfortable', 'compact']), library: choose('library', ['grid', 'list']),
    startup: normalizeToolId(source.startup) ?? 'home', displayMode: choose('displayMode', ['normal', 'performance']),
    sharedModuleOrder: normalizeSharedModuleOrder(Array.isArray(source.sharedModuleOrder) ? source.sharedModuleOrder.map(entryRoute) : []),
    pinnedSharedModules: Array.isArray(source.pinnedSharedModules)
      ? [...new Set(source.pinnedSharedModules.map(entryRoute).filter((id): id is WorkspaceModuleId =>
        workspaceModules.some(item => item.id === id) || isEntryKey(id,'workspaces')))].slice(0, 10)
      : [...defaultPinnedSharedModules],
    sharedNavView: choose('sharedNavView', ['grouped', 'custom']),
  };
}
const sensitiveToolIds = ['password', 'jwt', 'hmac', 'otp-debug', 'repro-anonymize', 'secret-scan', 'pseudonym', 'env', 'http-raw', 'http-code', 'spring-config'] as const;
const sensitiveTools = new Set<ToolId>(sensitiveToolIds);
export function transferOrigin(task: Task): Pick<Task, 'source' | 'originFile' | 'sensitiveOrigin'> {
  return {
    source: { id: task.id, revision: task.revision ?? 0, toolId: task.toolId },
    originFile: task.fileName || task.originFile,
    sensitiveOrigin: task.sensitiveOrigin || sensitiveTools.has(task.toolId),
  };
}
function indexTasks(tasks: Task[]) {
  const byId = new Map<string, Task>(), children = new Map<string, Task[]>();
  const counts = new Map<string, number>(), position = new Map<string, number>();
  for (const task of tasks) {
    byId.set(task.id, task);
    const n = (counts.get(task.toolId) || 0) + 1;
    counts.set(task.toolId, n);
    position.set(task.id, n);
    if (task.source) {
      const list = children.get(task.source.id) || [];
      list.push(task);
      children.set(task.source.id, list);
    }
  }
  return { byId, children, counts, position };
}
const indexes = new WeakMap<Task[], ReturnType<typeof indexTasks>>();
export function taskIndex(tasks: Task[]) {
  let index = indexes.get(tasks);
  if (!index) { index = indexTasks(tasks); indexes.set(tasks, index); }
  return index;
}
export function taskAncestors(task: Task, tasks: Task[]) {
  const { byId } = taskIndex(tasks);
  const path = [task];
  const seen = new Set([task.id]);
  let current = task;
  while (current.source) {
    const parent = byId.get(current.source.id);
    if (!parent || seen.has(parent.id)) break;
    path.push(parent);
    seen.add(parent.id);
    current = parent;
  }
  return path.reverse();
}
export function sensitiveTaskSummary(tasks: Task[]) {
  const summary = sensitiveToolIds.flatMap(id => {
    const count = tasks.filter(task => task.toolId === id).length;
    return count ? [{ name: tools.find(tool => tool.id === id)!.name, count }] : [];
  });
  const derived = tasks.filter(task => task.sensitiveOrigin && !sensitiveTools.has(task.toolId)).length;
  if (derived) summary.push({ name: '敏感结果的后续任务', count: derived });
  return summary;
}
export function workspaceExclusion(task: Task) {
  if (task.toolId === 'screen-capture') return '图片与标注需单独另存 PNG';
  if (task.fileOnly || task.toolId.startsWith('color-') || byAnalysis.get(task.toolId)?.ext === 'file') return '文件或颜色内容需单独导出';
  return '';
}

export function workspaceSensitivity(task: Task) {
  if (task.toolId === 'repro-anonymize') return task.options.target ? '含原文或还原结果，以及导入的原值字典' : '可含脱敏前原文或还原结果';
  if (['secret-scan', 'pseudonym'].includes(task.toolId)) return '含处理前的原文';
  if (['env', 'spring-config'].includes(task.toolId)) return '含配置原值，可能包括密钥';
  if (['http-raw', 'http-code'].includes(task.toolId)) return '请求原文可能含身份凭据';
  if (sensitiveTools.has(task.toolId)) return '可能含口令、令牌或生成密钥';
  return task.sensitiveOrigin ? '由敏感任务派生' : '';
}

type WorkspaceSelection = boolean | ReadonlySet<string>;
export function snapshotTasks(tasks: Task[], selection: WorkspaceSelection) {
  return tasks.filter(task => !workspaceExclusion(task) &&
    (typeof selection === 'boolean' ? selection || !workspaceSensitivity(task) : selection.has(task.id)));
}
const workspaceCharacterLimit = 12_000_000;
// Each UTF-16 code unit needs at most three UTF-8 bytes. Also accept a UTF-8 BOM.
export const workspaceFileByteLimit = workspaceCharacterLimit * 3 + 3;
const taskInputLimit = 2_000_000;
const taskOutputLimit = 4_000_000;
const taskOptionLimit = 2_000_000;

export function hasUnsavedTask(task: Task) {
  const initialInput = task.toolId === 'uuid' || task.toolId === 'ulid' ? '5' : '';
  return task.status === 'running' ||
    (!task.saved && (task.input !== initialInput || !!task.output || !!task.fileName || !!task.revision));
}

export function workspaceSnapshot(tasks: Task[], activeId: string | null, includeSensitive: WorkspaceSelection = false): string {
  const saved = snapshotTasks(tasks, includeSensitive);
  const oversized = saved.find(task => task.input.length > ((sameTaskProvider(task) ? toolClient(task.toolId)?.inputLimit : undefined) ?? taskInputLimit) ||
    task.output.length > taskOutputLimit || (task.generatedOutput?.length ?? 0) > taskOutputLimit ||
    Object.values(workspaceOptions(task)).some(value => value.length > taskOptionLimit));
  if (oversized) {
    const name = oversized.fileName || tools.find(tool => tool.id === oversized.toolId)?.name || '文本任务';
    throw new Error('「' + name + '」的输入、参数或结果超过工作区恢复上限。请取消勾选并单独导出该任务。');
  }
  const indices = new Map(saved.map((task, index) => [task.id, index]));
  const snapshot = JSON.stringify({ format: 'devkit-workspace', version: 1, active: saved.findIndex(task => task.id === activeId), tasks: saved.map(task => {
    const { toolId, input, output, elapsed, fileName, encoding, originFile, revision, sensitiveOrigin, source } = task;
    const options = workspaceOptions(task);
    const document = byAnalysis.get(toolId)?.editableOutput
      ? { generatedOutput: task.generatedOutput, edited: !!task.restoredDraft || task.generatedOutput !== undefined } : {};
    const pluginEntry = !builtInToolIds.has(toolId) ? toolId : undefined;
    return { toolId, provider: task.provider, pluginEntry, input, output, ...document, options, elapsed, fileName, encoding, originFile, revision, sensitiveOrigin,
      inputMeta: task.inputMeta, outputOrigin: task.outputOrigin,
      source: source && { index: indices.get(source.id) ?? -1, toolId: source.toolId, revision: source.revision } };
  }) }, null, 2);
  if (snapshot.length > workspaceCharacterLimit) throw new Error('工作区超过 12,000,000 字符，请分别导出结果并关闭部分任务后再保存。');
  return snapshot;
}
export function importWorkspace(text: string): { tasks: Task[]; active: number } {
  if (text.length > workspaceCharacterLimit) throw new Error('工作区文件超过 12,000,000 字符。');
  const source = JSON.parse(text);
  if (source?.format === 'devkit-preferences') throw new Error('这是设置与收藏文件。请到「偏好设置」选择「导入设置」。');
  if (source?.format !== 'devkit-workspace' || source.version !== 1 || !Array.isArray(source.tasks)) throw new Error('不是受支持的 DevKit 工作区。');
  const tasks: Task[] = source.tasks.map((item: unknown) => {
    if (!item || typeof item !== 'object') throw new Error('工作区任务格式无效。');
    const entry = item as Record<string, unknown>;
    const id = entry.toolId;
    // Inactive contributions stay inert while their task and typed values round-trip.
    const archived = typeof id === 'string' && id === entry.pluginEntry && !builtInToolIds.has(id)
      && (isEntryKey(id,'tools') || typeof id==='string' && id.length <= 64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) && !Object.hasOwn(Object.prototype,id) && id!=='core');
    const toolId = archived && typeof entry.provider==='string' ? taskRoute(id,entry.provider)
      : isEntryKey(id,'tools') && !archived ? undefined : normalizeToolId(id) ?? (archived ? id : undefined);
    if (!toolId || toolId.startsWith('color-')) throw new Error('工作区包含不支持的工具。');
    if (typeof entry.input !== 'string' || typeof entry.output !== 'string' || entry.input.length > taskInputLimit || entry.output.length > taskOutputLimit) throw new Error('工作区输入或结果超出限制。');
    if (!entry.options || typeof entry.options !== 'object' || Array.isArray(entry.options)) throw new Error('工作区参数无效。');
    const provider = entry.provider;
    if (provider!==undefined && (!archived || typeof provider!=='string' || provider.length>129 ||
      (isEntryKey(id,'tools') && !String(id).startsWith(provider+'/tools/')) ||
      !/^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)?$/.test(provider))) throw new Error('工作区工具来源无效。');
    const task = createTask(toolId);
    if (provider) task.provider = provider;
    const inactive = archived && (!isToolId(toolId) || !sameTaskProvider(task));
    const options:Options = inactive ? {} : { ...task.options };
    const incoming = Object.fromEntries(Object.entries(entry.options));
    if (entry.toolId === 'json-java' || entry.toolId === 'json-ts') {
      incoming.language = entry.toolId === 'json-java' ? 'java' : 'ts';
      if (Object.hasOwn(incoming, 'style')) incoming[entry.toolId === 'json-java' ? 'javaStyle' : 'tsStyle'] = incoming.style;
    }
    for (const [key, value] of Object.entries(incoming)) {
      const inactiveField = inactive && /^[a-z][a-zA-Z0-9]{0,47}$/.test(key) && !Object.hasOwn(Object.prototype,key);
      const yamlDraft = toolId === 'yaml' && key.startsWith('draft-') && yamlDirections.includes(key.slice(6));
      if (!Object.hasOwn(options, key) && !inactiveField && !yamlDraft) continue;
      if (typeof value !== 'string' || value.length > taskOptionLimit) throw new Error('工作区参数超出限制。');
      options[key] = value;
    }
    if (toolId === 'yaml') {
      if (!yamlDirections.includes(options.mode)) throw new Error('工作区中的转换方向无效。');
      delete options['draft-' + options.mode];
    }
    if (toolId === 'json-csv' && (!Object.hasOwn(incoming, 'columns') || incoming.columnsReview === 'required')) {
      // A missing field cannot be distinguished from a lost selection. An explicit empty string means all.
      options.columnsReview = 'required';
    }
    if (byAnalysis.get(toolId)?.editableOutput) {
      if (entry.generatedOutput !== undefined) {
        if (typeof entry.generatedOutput !== 'string' || entry.generatedOutput.length > taskOutputLimit)
          throw new Error('工作区中的生成原稿无效或超出限制。');
        task.generatedOutput = entry.generatedOutput;
      } else if (entry.edited === true || (entry.edited !== false && entry.output)) task.restoredDraft = true;
    }
    if (builtInToolIds.has(toolId)) {
      for (const key of ['targetFileName', 'targetEncoding']) {
        if (typeof incoming[key] === 'string' && ('target' in options || 'schema' in options))
          options[key] = incoming[key].slice(0, key === 'targetEncoding' ? 32 : 200);
      }
      const meta = entry.inputMeta as Record<string, unknown> | undefined;
      if (meta && typeof meta === 'object') task.inputMeta = {
        kind: meta.kind === 'clipboard' || meta.kind === 'sample' ? meta.kind : undefined,
        targetKind: meta.targetKind === 'clipboard' || meta.targetKind === 'sample' ? meta.targetKind : undefined,
        modified: meta.modified === true, targetModified: meta.targetModified === true,
      };
      if (typeof entry.outputOrigin === 'string') task.outputOrigin = entry.outputOrigin.slice(0, 500);
    }
    const client = inactive ? undefined : toolClient(toolId);
    client?.validate?.(options);
    if (entry.input.length > (client?.inputLimit ?? taskInputLimit)) throw new Error('工作区输入超过工具限制。');
    return { ...task, originFile: typeof entry.originFile === 'string' ? entry.originFile.slice(0, 200) : undefined,
      revision: readRevision(entry.revision), sensitiveOrigin: entry.sensitiveOrigin === true, input: entry.input, output: entry.output, options, elapsed: null, status: 'stale' as const, encoding: typeof entry.encoding === 'string' ? entry.encoding.slice(0, 32) : undefined, fileName: typeof entry.fileName === 'string' ? entry.fileName.slice(0, 200) : undefined };
  });
  tasks.forEach((task, index) => {
    const link = source.tasks[index].source;
    if (link === undefined) return;
    if (!link || !Number.isInteger(link.index) || link.index < -1 || link.index >= tasks.length || (!isToolId(link.toolId) && (link.index < 0 || tasks[link.index].toolId !== link.toolId)))
      throw new Error('工作区任务来源无效。');
    const parent = tasks[link.index];
    if (parent && parent.toolId !== link.toolId) throw new Error('工作区任务来源不匹配。');
    task.source = { id: parent?.id ?? crypto.randomUUID(), revision: readRevision(link.revision), toolId: link.toolId };
  });
  const byId = new Map(tasks.map(task => [task.id, task]));
  const resolved = new Set<Task>();
  for (const task of tasks) {
    if (resolved.has(task)) continue;
    const path = new Set<Task>();
    let parent: Task | undefined = task;
    while (parent && !resolved.has(parent)) {
      if (path.has(parent)) throw new Error('工作区任务来源存在循环。');
      path.add(parent);
      parent = parent.source && byId.get(parent.source.id);
    }
    let sensitive = parent?.sensitiveOrigin === true;
    for (const step of [...path].reverse()) {
      sensitive ||= step.sensitiveOrigin === true || (step.source !== undefined && sensitiveTools.has(step.source.toolId));
      if (sensitive) step.sensitiveOrigin = true;
      resolved.add(step);
    }
  }
  return { tasks, active: Number.isInteger(source.active) && source.active >= 0 && source.active < tasks.length ? source.active : 0 };
}


function readRevision(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 1e12) throw new Error('工作区任务修订号无效。');
  return value;
}
