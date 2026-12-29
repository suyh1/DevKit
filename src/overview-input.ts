import { byAnalysis } from './analysis/catalog';
import { toolClient } from './tool-clients';
import { experienceFor } from './tool-experience';
import { defaultOptions, type ToolId } from './tools';

// The text editor is the fallback for ordinary tools. Custom panels own their
// input model and cannot be assumed to consume an arbitrary text draft.
export function acceptsOverviewText(id: ToolId, length = 0) {
  if (length > (toolClient(id)?.inputLimit ?? 2_000_000)) return false;
  if (byAnalysis.get(id)?.ext === 'file' || toolClient(id)?.Workbench) return false;
  if (id === 'css-flex' || id === 'css-motion-shadow') return false;
  const experience = experienceFor(id, { ...defaultOptions[id], ...toolClient(id)?.defaults });
  return !!experience && !['color', 'generate'].includes(experience.workflow);
}

// Only retain the two File handles explicitly selected for this task, in display order.
export function overviewFileDraft(files: readonly File[]) {
  return { file: files[0], right: files[1] };
}
