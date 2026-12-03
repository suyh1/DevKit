import { tools, type ToolId } from './tools';
import { aliases } from './catalog';
import { ToolSearchIndex } from './wasm/home-card';

let index: ToolSearchIndex | undefined;

function toolIndex() {
  if (!index) {
    index = new ToolSearchIndex();
    for (const tool of tools) {
      index.add(tool.id, tool.name, tool.english, tool.category, tool.description, aliases[tool.id] ?? '');
    }
  }
  return index;
}

function searchTerms(query: string) {
  const lower = query.toLowerCase();
  const units = new Uint16Array(lower.length);
  for (let i = 0; i < lower.length; i++) units[i] = lower.charCodeAt(i);
  return units;
}

export function searchTools(query: string, favorites: ToolId[] = [], recent: ToolId[] = []) {
  return Array.from(toolIndex().rank(searchTerms(query), favorites, recent), position => tools[position]);
}

export function libraryResults(query: string, favorites: ToolId[], history: ToolId[],
  scope: ToolId[] | null, category: string, categories: string[]) {
  const result = toolIndex().library(searchTerms(query), favorites, history, scope, category, categories);
  try {
    return { visible: Array.from(result.visible, position => tools[position]), counts: result.counts, grouped: result.grouped };
  } finally {
    result.free();
  }
}
