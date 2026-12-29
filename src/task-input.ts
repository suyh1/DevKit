import type { Task } from './workbench';

/** A file name remains usable for Save As only while it is actually the source. */
type InputKind = 'clipboard' | 'sample';
export type InputMeta = { kind?: InputKind; targetKind?: InputKind; modified?: boolean; targetModified?: boolean };

export function inputLabel(task: Task, right = false) {
  const file = right ? task.options.targetFileName : task.fileName || task.originFile;
  const meta = task.inputMeta;
  const kind = right ? meta?.targetKind : meta?.kind;
  const label = file || (kind === 'clipboard' ? '剪贴板' : kind === 'sample' ? '示例' : '');
  return label && (right ? meta?.targetModified : meta?.modified) ? '源自 ' + label + ' · 已修改' : label;
}

export function inputHistory(task: Task) {
  const { input, fileName, encoding, source, originFile, options, inputMeta } = task;
  return { input, fileName, encoding, source, originFile, options, inputMeta };
}

export function trackInput(task: Task, patch: Partial<Task>): Partial<Task> {
  if ('inputMeta' in patch && 'source' in patch) return patch;
  const replaced = 'fileName' in patch;
  const second = task.toolId === 'json-schema' ? 'schema' : 'target';
  const editedTarget = patch.options && patch.options[second] !== task.options[second];
  const swap = replaced && patch.options && patch.input === task.options.target && patch.options.target === task.input
    && patch.fileName === (task.options.targetFileName || undefined) && patch.options.targetFileName === (task.fileName ?? '');
  const meta: InputMeta = { ...task.inputMeta };
  if (swap) {
    meta.modified = task.inputMeta?.targetModified;
    meta.targetModified = task.inputMeta?.modified;
    meta.kind = task.inputMeta?.targetKind;
    meta.targetKind = task.inputMeta?.kind;
  } else {
    if (replaced) { delete meta.kind; delete meta.modified; }
    else if (patch.input !== undefined && patch.input !== task.input && inputLabel(task)) meta.modified = true;
    if (patch.options && (patch.options.targetFileName !== task.options.targetFileName ||
      (editedTarget && !patch.options[second] && !patch.options.targetFileName))) {
      delete meta.targetKind;
      delete meta.targetModified;
    } else if (editedTarget && inputLabel(task, true)) meta.targetModified = true;
  }
  return { ...patch, ...(replaced && { source: undefined, originFile: undefined }),
    inputMeta: { ...meta, ...patch.inputMeta } };
}

export function resultSourceName(task: Task) {
  return [inputLabel(task), inputLabel(task, true)].filter(Boolean).join(' → ') || undefined;
}

/** Only positions explicitly reported by a parser are actionable. */
export function reportedOffset(input: string, message: string) {
  const line = /第\s*(\d+)\s*行(?:[，,\s]*第?\s*(\d+)\s*列)?/.exec(message)
    ?? /\bline\s+(\d+)(?:[\s,]+column\s+(\d+))?/i.exec(message);
  if (line) {
    input = input.replace(/\r\n?/g, '\n');
    const row = Number(line[1]), column = Number(line[2] ?? 1);
    if (row < 1 || column < 1) return null;
    let start = 0;
    for (let i = 1; i < row; i++) {
      start = input.indexOf('\n', start) + 1;
      if (!start) return null;
    }
    const offset = start + column - 1;
    const end = input.indexOf('\n', start);
    return offset <= (end < 0 ? input.length : end) ? offset : null;
  }
  const position = /\bposition\s+(\d+)\b/i.exec(message);
  return position && Number(position[1]) <= input.length
    ? input.slice(0, Number(position[1])).replace(/\r\n/g, '\n').length : null;
}
