import { createContext, useContext, type ReactNode } from 'react';
import type { Task } from '../workbench';

export const reportTools = new Set([
  'cookie-context',
  'http-cache',
  'openapi-diff',
  'har-waterfall',
  'sbom-diff',
  'npm-lock-diff',
  'spring-config',
  'i18n-diff',
  'pseudonym',
  'reconcile',
  'csv-health',
  'pivot',
  'json-map',
]);
export type Side = 'input' | 'target';
export type ReportContextValue = {
  task: Task;
  ready: boolean;
  report: string;
  narrow: boolean;
  disabled: boolean;
  header: (settings?: ReactNode, form?: (editor: ReactNode, actions: ReactNode) => ReactNode) => ReactNode;
  editing: boolean;
  onRun: () => void;
  editSource: (side?: Side, line?: number) => void;
  importFile: (side?: Side) => void;
  edit: (patch: Partial<Task>, run?: boolean) => void;
  option: (patch: Record<string, string>, run?: boolean) => void;
  asCsv: (text: string) => void;
  copy: (text: string) => void;
  download: () => void;
  save: (text: string, filename: string) => void;
  resultLabel: string;
  exportLabel: string;
};
export const ReportContext = createContext<ReportContextValue | null>(null);
export function useReport() {
  const report = useContext(ReportContext);
  if (!report) throw Error('Missing ReportContext');
  return report;
}
