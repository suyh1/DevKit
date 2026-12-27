import { createContext, useContext, type ReactNode } from 'react';
import type { EditorView } from '@codemirror/view';
import type { EditorLanguage } from '../CodeEditor';
import type { ReportDeskProps } from '../analysis/ReportDesk';
import type { ToolId, Options } from '../tools';
import type { Notify } from '../ToastStack';
import type { Task } from '../workbench';

export const documentTools = new Set<string>(['css-unit','css-grid','tokens','chmod','ulid','uuid','jwt','password','hash','hmac','state-rbac-verify','otp-debug','cors-csp','snowflake','ipv4','cron','radix','timestamp','rrule','intervals','text-stats','text','regex','diff','trace-stitch','secret-scan','route-match','log-analyze','template-render','markdown-lint','invisible','query-string','url-inspect','base64','gzip','html','url','unicode','http-raw','semver','http-status','http-code','sql',
  'type-json',
  'json-code',
  'ast-search',
  'changelog',
  'git-ignore',
  'markdown-table',
  'json-lines',
  'properties',
  'env',
  'json-schema',
  'json-path',
  'json-csv',
  'csv-json',
  'xml',
  'yaml',
  'repro-anonymize',
  'json',
]);
export type DocumentRole = 'input' | 'target' | 'output';
export type DocumentProps = Omit<ReportDeskProps, 'spec' | 'asCsv'> & {
  onDebug?: (value:string)=>void;
  invalidDraft: boolean;
  onValidityChange:(invalid:boolean)=>void;
  bindInput: (view: EditorView | null) => void;
  inputLanguage: EditorLanguage;
  outputLanguage: EditorLanguage;
  onNotice: Notify;
  onSend: (id: ToolId, text: string, options: Options) => void;
  onMaximize?: (id: string, active: boolean) => void;
  errorOffset: number | null;
  layout: 'split' | 'stack';
  setLayout: (layout: 'split' | 'stack') => void;
  options: ReactNode;
  resultRouting: ReactNode;
  toolDescription?: string;
  renderOptions?: (fields: string[]) => ReactNode;
  routes?: import('../tool-clients').ResultRoute[];
};
export type DocumentState = DocumentProps & {
  narrow: boolean;
  ready: boolean;
  width: number;
  edit: (patch: Partial<Task>, run?: boolean) => void;
  option: (patch: Options, run?: boolean) => void;
  focusDocument: (side: DocumentRole, offset?: number) => void;
  maximized?: DocumentRole;
  maximize: (side: DocumentRole, offset?: number) => void;
  attach: (role: DocumentRole, view: EditorView | null) => void;
};
export const DocumentContext = createContext<DocumentState | null>(null);
export function useDocuments() {
  const data = useContext(DocumentContext);
  if (!data) throw Error('Missing DocumentContext');
  return data;
}
