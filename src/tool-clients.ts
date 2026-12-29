import type { ComponentType } from 'react';
import type { Task } from './workbench';
import type { Options } from './tools';
import type { DocumentState } from './documents/document-context';
import type { DocumentFrame, DocumentPair } from './documents/DocumentFrame';
import type DocumentCode from './documents/DocumentCode';
import type { FileReport } from './analysis/file-analysis';
import type { ImageReport } from './analysis/images';
import type { Notify } from './ToastStack';

type FileControls = {
  file?: File; choices:string[]; columnNames:string[]; options:Options;
  option(key:string,value:string):void;
  text(key:string,label:string,example?:string):React.ReactNode;
  select(key:string,label:string,values:string[],fallback:string):React.ReactNode;
};
type DocumentPanel = Pick<DocumentState,
  'task' | 'ready' | 'busy' | 'width' | 'narrow' | 'maximized' | 'copy' | 'edit' | 'option' |
  'focusDocument' | 'options' | 'download' | 'onNotice' | 'run' | 'resultRouting' | 'routes' | 'renderOptions'
> & { status?: React.ReactNode; openInput?: () => void; onSample?: () => void; largeReport?: React.ReactNode; Frame: typeof DocumentFrame; Pair: typeof DocumentPair; Code: typeof DocumentCode };
type FilePanel = FileControls & {
  right?: File; report?: FileReport; images?: ImageReport; selected: number;
  busy:boolean; error:string; saveMessage:string; headingActions?:React.ReactNode;
  pick(file?:File, other?:boolean):void;
  run():void; cancel():void; download():void; copy():void;
  selectResult(index:number):void;
  onOpen?(localId:string):void;
};
type ToolClient = {
  /** Display hint within the registered category. The catalog owns membership and search. */
  directory?: { section: string; position?: number; purpose?: string };
  inlineControls?: boolean;
  Document?: ComponentType<DocumentPanel>;
  timeoutMs?: number;
  runClient?(args:{input:string;options:Options;assetUrl:(file:string)=>string;signal:AbortSignal}):Promise<string>;
  dispose?():void;
  file?:{
    Workbench?: ComponentType<FilePanel>;
    accept?:string; table?:boolean; image?:boolean; compare?:boolean; source?:string; second?:string; title?:string;
    hint?:string; empty?:string; secondCaption?:string; resultImage?:string; download?:string; live?:string[];
    onPick?(file?:File):Options; exportSuffix?(options:Options,choices:string[]):string|undefined;
    Fields?:ComponentType<FileControls>; ResultFields?:ComponentType<FileControls>; Preview?:ComponentType<FileControls>;
    Header?:ComponentType<FileControls & {src:string;hasFile:boolean}>;
  };
  defaults?: Options;
  Report?: ComponentType<{text:string;source:string;options:Options}>;
  destinations?:string[];
  formatSettings?:boolean;
  fileOptions?(fileName:string):Options|undefined;
  receive?(details:{source:string;language:string;options:Options}):Options;
  reportOptions?(options:Options): {input?:string; output?:string; hint?:string; action?:string;
    secondary?:string; secondaryLanguage?:import('./CodeEditor').EditorLanguage;
    extension?:string; preview?:boolean; swap?:boolean; sampleOptions?:Options};
  changeOption?(previous:Options,key:string,value:string,result?:string):Options | undefined;
  presentation?(options: Options): { input: import('./CodeEditor').EditorLanguage; output: import('./CodeEditor').EditorLanguage; extension: string; preview?: boolean; sample?: string };
  result?(options: Options): { table?: ',' | '\t'; note?: string };
  Result?: ComponentType<{ text:string; source:string; options:Options; onCopy(text:string):void }>;
  inputLimit?: number;
  validate?(options: Options): void;
  mergeOutput?(previous: string, next: string): string;
  imageAction?: string;
  Workbench?: ComponentType<{ relatedWorkspaces?: WorkspaceLink[]; headingActions?:React.ReactNode; initialImage?: File;
    initialDraft?: { file?: File; right?: File };
    onDraft?(draft: { file?: File; right?: File }): void;
    task: Task; onEdit(patch: Partial<Task>): void; onRun(): void; onCancel(): void; onNotice: Notify }>;
  Preview?: ComponentType<{ source: string }>;
  extra?: { operation: string; sourceLabel?: string; multiline?: boolean; title: string; sample: string;
    options: Options; labels: Record<string, string | string[]>; ext: string };
};
let active = new Map<string, ToolClient>();
export const toolClient = (id: string) => active.get(id);

// Links from plugin panels stay inside the current provider's authorized tool
// projection. A conflicting short name must never open a different provider.
export function siblingTool(providers: Record<string,string>, from: string, local: string) {
  if (!Object.hasOwn(providers,from) || typeof local !== 'string' || !local || local.includes('/')) return;
  const owner = providers[from];
  if (!owner) return;
  return Object.keys(providers).find(route => providers[route] === owner && route.split('/').at(-1) === local);
}
export type ResultRoute = { id: string; name: string; send(): void };
export type ResultSource = {
  task: Task;
  blocked: boolean;
  destinations: readonly { id: string; name: string }[];
  send: (id: string) => void;
};

// Shortcuts use the same whole-result handoff as the host menu. They never
// accept replacement payloads, filenames, destination IDs or run options.
export function resultRoutes(source: ResultSource, current: () => ResultSource | undefined): ResultRoute[] {
  const { toolId, id: taskId, revision, output } = source.task;
  const sender = toolClient(toolId);
  if (!sender?.destinations?.length || source.blocked || source.task.status !== 'success') return [];
  function allowed(id: string) {
    return sender?.destinations?.includes(id) &&
      output.length <= Math.min(2_000_000, toolClient(id)?.inputLimit ?? 2_000_000);
  }
  return source.destinations.filter(({ id }) => allowed(id)).map(({ id, name }) => {
    const receiver = toolClient(id);
    return {
      id, name,
      send() {
        const live = current();
        if (!live || live.blocked || live.task.status !== 'success' || live.task.id !== taskId ||
          live.task.toolId !== toolId || live.task.revision !== revision || live.task.output !== output ||
          toolClient(toolId) !== sender || toolClient(id) !== receiver || !allowed(id) ||
          !live.destinations.some(item => item.id === id)) return;
        live.send(id);
      },
    };
  });
}

type WorkspaceLink = { id: string; name: string; open(): void };
type WorkspaceRoutes = {
  modules: readonly { id: string; name: string }[];
  registry: { tools: Record<string, string>; workspaces: Record<string, string> };
  navigate: (id: string) => void;
};

// Offer navigation only. Never forward a task, a filesystem handle or a user-selected path.
// Re-check the active projection at invocation in case a panel holds an old callback.
export function siblingWorkspaces(
  routes: WorkspaceRoutes, from: string, current: () => WorkspaceRoutes,
): WorkspaceLink[] {
  const { tools } = routes.registry;
  if (!Object.hasOwn(tools, from) || !tools[from]) return [];
  const provider = tools[from];
  const matches = ({ registry }: WorkspaceRoutes, id: string) =>
    Object.hasOwn(registry.tools, from) && registry.tools[from] === provider &&
    Object.hasOwn(registry.workspaces, id) && registry.workspaces[id] === provider;
  return routes.modules.filter(({ id }) => matches(routes, id)).map(({ id, name }) => ({
    id: id.split('/').at(-1)!,
    name,
    open() {
      const live = current();
      if (matches(live, id) && live.modules.some(item => item.id === id)) live.navigate(id);
    },
  }));
}
export function clientHeading(id:string) {
  const client=toolClient(id);
  return !!(client?.Document || client?.file?.Workbench || (client?.Workbench && client.inlineControls === true));
}

export function imageReceivers(tools: ReadonlyArray<{ id: string; name: string }>) {
  return tools.flatMap(({id, name}) => {
    const client = toolClient(id);
    return client?.Workbench && client.imageAction?.trim() ? [{ id, name, client }] : [];
  });
}

export function setToolClients(clients: [string, { tools: Record<string, ToolClient> }][], providers: Record<string, string>) {
  const next = new Map<string, ToolClient>();
  for (const [provider, client] of clients) {
    for (const [route, owner] of Object.entries(providers)) {
      const local=route.split('/').at(-1)!;
      if (owner===provider && Object.hasOwn(client.tools,local)) next.set(route,client.tools[local]);
    }
  }
  for (const [id,tool] of active) if (next.get(id) !== tool) {
    try { tool.dispose?.(); } catch (error) { console.warn('插件清理失败',id,error); }
  }
  active = next;
}
