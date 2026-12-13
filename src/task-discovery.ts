import type { DesktopEntry } from './desktop-entries';
import type { WorkspaceModuleId } from './catalog';
import type { Options, ToolId } from './tools';
import type { Suggestion } from './detection';
export { isTaskQuery } from './task-language';

type Destination =
  | { kind: 'tool'; id: ToolId; options?: Options }
  | { kind: 'workspace'; id: WorkspaceModuleId; resourceId?: string };

export type TaskAction = {
  title: string;
  destination: Destination;
  examples: readonly string[];
  accepts?: (query: string) => boolean;
  matches?: (query: string) => boolean;
  resolve?: (query: string) => Destination;
};

export function normalizeActionQuery(query: string) {
  return query.normalize('NFKC').toLowerCase().trim();
}

export type SemanticResult = readonly number[] | { selected: number };
type Ranked = { action: TaskAction; score: number }[];
export interface SearchProvider {
  samples?: { label: string; text: string; workspace?: string; icon: 'data' | 'color' | 'tasks' }[];
  inspectContent(input: string, fileName?: string): { suggestions: Suggestion[]; plainText?: boolean };
  matchFiles(files: readonly File[]): Suggestion | undefined;
  taskActions: readonly TaskAction[];
  setDesktopActions(entries: DesktopEntry[]): void;
  rankTaskActions(query: string, scores?: SemanticResult): Ranked;
  findTaskAction(query: string, scores?: SemanticResult): Suggestion | undefined;
  semanticActions(): { id: string; authored: boolean; alias?: string }[];
  isTaskQuery(query: string): boolean;
  requestedText(query: string): string;
}
export let searchProvider: SearchProvider | undefined;
export let taskActions: readonly TaskAction[] = [];
let declared: DesktopEntry[] = [];

export function setSearchProvider(next?: SearchProvider) {
  searchProvider = next;
  setDesktopActions(declared);
}
export function setDesktopActions(entries: DesktopEntry[]) {
  declared = entries;
  searchProvider?.setDesktopActions(entries);
  taskActions = searchProvider?.taskActions ?? entries.map(entry => ({
    title: entry.name, examples: entry.examples ?? [],
    destination: entry.group === 'tools'
      ? { kind: 'tool', id: entry.id as ToolId }
      : { kind: 'workspace', id: entry.id as WorkspaceModuleId },
  }));
}
export const semanticActions = () => searchProvider?.semanticActions() ?? [];
export const rankTaskActions = (query: string, scores?: SemanticResult) => searchProvider?.rankTaskActions(query, scores) ?? [];
export const matchFiles = (files: readonly File[]) => searchProvider?.matchFiles(files);

export function findTaskAction(query: string, scores?: SemanticResult): Suggestion | undefined {
  const declaredMatch = matchCommand(query);
  if (declaredMatch === null) return; // Ambiguous or unavailable explicit destination.
  return declaredMatch ?? searchProvider?.findTaskAction(query, scores);
}

// Phrases are data, never executable patterns. The selected plugin interprets
// its own command and parameters. Do not normalize path casing or punctuation.
export function desktopCommand(input: string): Suggestion | undefined {
  return matchCommand(input) ?? undefined;
}

function matchCommand(input: string): Suggestion | null | undefined {
  const text = input.trim();
  if (!text || text.length > 4224 || /[\r\n]/.test(text)) return;
  const first = text.split(/[ \t]/, 1)[0];
  const explicit = /^[a-z0-9-]+\/[a-z0-9-]+\/(tools|workspaces)\/[a-z0-9-]+$/.test(first);
  let result: Suggestion | null | undefined = explicit ? null : undefined;
  let length = 0;
  for (const entry of declared) {
    if (explicit && first !== entry.key) continue;
    const command = explicit ? first : entry.commands?.filter(prefix => text === prefix || text.startsWith(prefix + ' ') || text.startsWith(prefix + '\t'))
      .sort((a,b) => b.length-a.length)[0];
    if (!command && !entry.aliases?.includes(text) && !entry.examples?.includes(text)) continue;
    const score = command?.length ?? text.length;
    if (score < length) continue;
    if (score === length) { result = null; continue; }
    length = score;
    const reason = command || entry.name;
    result = entry.group === 'tools'
      ? { kind: 'tool', id: entry.id as ToolId, name: entry.name, reason, input: command && text.length > command.length ? text.slice(command.length).trim() : undefined }
      : { kind: 'workspace', id: entry.id as WorkspaceModuleId, name: entry.name, reason, workspaceInput: command ? text : undefined };
  }
  return result;
}
