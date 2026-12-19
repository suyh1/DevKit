import type { ComponentType } from 'react';
import type { Task } from './workbench';
import type { Options } from './tools';
import type { Notify } from './ToastStack';

type FileControls = {
  file?: File; choices:string[]; columnNames:string[]; options:Options;
  option(key:string,value:string):void;
  text(key:string,label:string,example?:string):React.ReactNode;
  select(key:string,label:string,values:string[],fallback:string):React.ReactNode;
};
type ToolClient = {
  timeoutMs?: number;
  runClient?(args:{input:string;options:Options;assetUrl:(file:string)=>string;signal:AbortSignal}):Promise<string>;
  dispose?():void;
  file?:{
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
  Workbench?: ComponentType<{ initialImage?: File; task: Task; onEdit(patch: Partial<Task>): void; onRun(): void; onCancel(): void; onNotice: Notify }>;
  Preview?: ComponentType<{ source: string }>;
  extra?: { operation: string; sourceLabel?: string; multiline?: boolean; title: string; sample: string;
    options: Options; labels: Record<string, string | string[]>; ext: string };
};
let active = new Map<string, ToolClient>();
export const toolClient = (id: string) => active.get(id);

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
