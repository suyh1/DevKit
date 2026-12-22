import {toolClient} from './tool-clients';
import { tools, type ToolId, type Options } from './tools';
import { workspaceModules, type WorkspaceModuleId } from './catalog';
import { findTaskAction, normalizeActionQuery, searchProvider } from './task-discovery';
import { requestedText } from './task-language';
import type { HttpDraft } from './http-model';
import type { PluginIntent, PluginView } from './official-plugins';
import { normalizePluginLibraryAddress } from '../shared/plugin-library-address.mjs';
import { byAnalysis } from './analysis/catalog';

export type ServiceDraft = { kind: 'jar' | 'npm' | 'program' | 'script'; jar?: string; program?: string; script?: string; name?: string; jvm?: string; args?: string };

export type Suggestion = { taskAction?: true } & (
  | { kind: 'tool'; id: ToolId; name: string; reason: string; input?: string; options?: Options }
  | { kind: 'workspace'; feature?: string; protocol?: string; id: WorkspaceModuleId; name: string; reason: string; service?: ServiceDraft; hostDraft?: Partial<import('./lan-api').HostDraft>; resourceId?: string; payload?: Record<string, unknown>; httpDraft?: HttpDraft; workspaceInput?: string; options?: never });
export const DETECTION_LIMIT = 200_000;

// Desktop actions stay outside the tool and shared-workspace registries.
export type PluginSuggestion = { kind: 'plugin'; id: 'official-plugins'; view: PluginView; intent?: PluginIntent; name: string; reason: string };
export type ConfigSuggestion = { kind:'config'; id:'config-storage'; name:string; reason:string };
export function configSuggestion(input: string): ConfigSuggestion | undefined {
  if (input.length > 160 || /[\r\n]/.test(input)) return;
  const query = requestedText(normalizeActionQuery(input)).replace(/\s+/g, '').replace(/^(?:我想要?|我要|请?帮我|请|怎么|如何)/, '');
  if (/^(?:(?:把|将)?(?:devkit)?(?:configs(?:zip)?|工作台配置|配置备份)(?:保存|备份|导出)到(?:文件夹|目录)|保存(?:devkit)?(?:configszip|配置备份))$/i.test(query))
    return {kind:'config', id:'config-storage', name:'配置文件', reason:'选择「保存到文件夹」导出 configs ZIP'};
  if (/^(?:(?:恢复|导入|导出|备份|下载|迁移)(?:devkit)?(?:configs(?:zip)?|工作台配置|插件配置|配置备份)|(?:核对|查看|补齐)(?:恢复后|备份中|迁移后)(?:的)?(?:缺少的)?插件(?:清单)?)$/i.test(query))
    return {kind:'config', id:'config-storage', name:'配置文件', reason:'备份或恢复 configs ZIP，核对需要补齐的插件'};
}
export const offlinePlugins: PluginSuggestion = {
  kind: 'plugin', id: 'official-plugins', view: 'offline', name: '离线安装插件', reason: '选择插件包所在的文件夹，核对后安装',
};
const pluginRequest = /^(?:我想要?|我要|请?帮我|请|怎么|如何)\s*/;

function lanPluginSuggestion(text: string, query: string): PluginSuggestion | undefined {
  // Read the original address before text normalization can remove whitespace or URL punctuation.
  const action = text.replace(pluginRequest, '');
  const source = /^(?:从|通过|使用|用)\s*(?:(?:局域网|内网)?插件库\s*)?(\S+?)\s*(?:安装|下载)(?:官方)?插件(?:包)?$/.exec(action)
    ?? /^(?:连接到?|访问|打开|使用)?\s*(?:局域网|内网|LAN|HTTP|共享)?\s*(?:官方)?插件库(?:地址)?\s*[:：]?\s*(\S+)$/i.exec(action);
  const address = normalizePluginLibraryAddress(source?.[1]);
  const connect = /^(?:打开|连接到?|访问|使用|切换到)?(?:局域网|内网|lan|http)(?:官方)?插件库$|^(?:连接到?|访问|使用)共享插件库$/.test(query);
  const install = /^(?:从|通过|在)?(?:局域网|内网|lan)(?:插件库)?安装(?:官方)?插件$|^(?:官方)?插件局域网安装$/.test(query);
  if (address || connect || install) {
    return {
      kind: 'plugin', id: 'official-plugins', view: 'lan', name: '局域网安装插件',
      reason: address ? '带入插件库地址，确认后连接' : '填写插件库地址，确认后连接',
      ...(address && { intent: { address } }),
    };
  }
  if (/^(?:在?(?:局域网|内网))?(?:开启|开始|停止)?共享(?:本机)?(?:离线)?插件库$/.test(query)
    || /^(?:开启|开始|停止)?(?:局域网|离线)?插件库共享$|^(?:把|将)?(?:离线)?插件库共享到(?:局域网|内网)$/.test(query))
    return { ...offlinePlugins, intent: { share: true }, name: '共享离线插件库', reason: '在离线安装页查看共享设置' };
}

export function pluginSuggestion(input: string): PluginSuggestion | undefined {
  if (input.length > 2048 || /[\r\n]/.test(input)) return;
  const text = input.trim().replace(/^"(.+)"$/, '$1');
  if (/\.devkit-plugin$/i.test(text)) {
    if (/^(?:我?不|别|无需|do not\b|don't\b|git |npm |curl )/i.test(text)) return;
    if (/^(?:[a-z]:[\\/])?[^:=<>|"*?]+\.devkit-plugin$/i.test(text)) return offlinePlugins;
    return;
  }
  if (text.length > 160) return;
  const query = requestedText(normalizeActionQuery(text)).replace(/\s+/g, '').replace(pluginRequest, '');
  const lan = lanPluginSuggestion(text, query);
  if (lan) return lan;
  if (/^(?:一键|批量)?(?:下载(?:全部|所有)(?:官方)?插件(?:包)?|(?:下载|导出)(?:官方)?离线插件库)$/.test(query))
    return { kind: 'plugin', id: 'official-plugins', view: 'catalog', name: '下载离线插件库', reason: '进入官方插件在线库，选择保存位置后下载全部插件' };
  if (/^(?:离线安装(?:官方)?插件|(?:官方)?插件离线安装|从(?:本地)?文件夹安装插件|(?:设置|选择|指定|更换)?(?:离线)?插件(?:文件夹|目录)|(?:打开|查看|切换到|选择)?离线插件库)$/.test(query)) return offlinePlugins;
  if (/^(?:打开|管理|查看)?(?:devkit)?(?:官方插件(?:管理)?|插件管理)$/.test(query))
    return { kind: 'plugin', id: 'official-plugins', view: 'catalog', name: '官方插件', reason: '查找、安装和管理插件' };
}

export function matchingFileTools(name: string) {
  return detectTools(name).filter(match => match.kind === 'tool' && match.input === undefined && byAnalysis.get(match.id)?.ext === 'file');
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function suggestedRecordPath(data: unknown) {
  const isRows = (value: unknown) => Array.isArray(value) && value.length > 0 && value.every(record);
  if (isRows(data)) return '$[*]';
  if (!record(data)) return '$';
  const fields = Object.entries(data).filter(([, value]) => isRows(value));
  if (fields.length !== 1) return '$';
  const key = fields[0][0];
  const path = '$[' + JSON.stringify(key) + '][*]';
  return path.length <= 2000 ? path : '$';
}

// With no search provider only literal names and declared commands are resolved.
export function inspectContent(input: string, fileName?: string): { suggestions: Suggestion[]; plainText?: boolean } {
  if (input.length > DETECTION_LIMIT) throw new Error('内容识别最多支持 200,000 字符，请直接导入目标工具处理更大的内容。');
  if (!fileName && /^(?:屏幕截图|截图工具|截图|截屏|窗口截图|滚动截图|截长图|截图标注|贴图)$/.test(input.trim())) {
    const item = tools.find(t => t.id === 'screen-capture');
    const mode = /滚动|长图/.test(input) ? 'scroll' : 'region';
    if (item) return { suggestions: [{ kind: 'tool', id: item.id, name: item.name, reason: item.description, options: { mode } }] };
  }
  if (searchProvider) return searchProvider.inspectContent(input, fileName);
  if (fileName) {
    const suggestions: Suggestion[] = [];
    for (const item of tools) {
      const options=toolClient(item.id)?.fileOptions?.(fileName);
      if (options) suggestions.push({kind:'tool',id:item.id,name:item.name,reason:'按文件类型打开',input,options});
    }
    if (suggestions.length) return {suggestions};
  }
  const match = findTaskAction(input);
  if (match) return { suggestions: [match] };
  const name = normalizeActionQuery(input);
  const suggestions: Suggestion[] = [];
  for (const item of tools) if (normalizeActionQuery(item.name) === name)
    suggestions.push({ kind: 'tool', id: item.id, name: item.name, reason: item.description });
  for (const item of workspaceModules) if (normalizeActionQuery(item.name) === name)
    suggestions.push({ kind: 'workspace', id: item.id, name: item.name, reason: item.description });
  return { suggestions, plainText: !suggestions.length };
}

export function detectTools(input: string): Suggestion[] {
  return inspectContent(input).suggestions;
}
