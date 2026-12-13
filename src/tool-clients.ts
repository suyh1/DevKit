import type { ComponentType } from 'react';
import type { Task } from './workbench';
import type { Options } from './tools';
import type { Notify } from './ToastStack';

type ToolClient = {
  defaults?: Options;
  Report?: ComponentType<{text:string;source:string;options:Options}>;
  destinations?:string[];
  formatSettings?:boolean;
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
  Workbench?: ComponentType<{ task: Task; onEdit(patch: Partial<Task>): void; onRun(): void; onCancel(): void; onNotice: Notify }>;
  Preview?: ComponentType<{ source: string }>;
  extra?: { operation: string; sourceLabel?: string; multiline?: boolean; title: string; sample: string;
    options: Options; labels: Record<string, string | string[]>; ext: string };
};
let active = new Map<string, ToolClient>();
export const toolClient = (id: string) => active.get(id);

export function setToolClients(clients: [string, { tools: Record<string, ToolClient> }][], providers: Record<string, string>) {
  const next = new Map<string, ToolClient>();
  for (const [provider, client] of clients) {
    for (const [id, tool] of Object.entries(client.tools)) {
      if (providers[id] === provider) next.set(id, tool);
    }
  }
  active = next;
}
