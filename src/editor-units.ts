import {
  Decoration,
  MatchDecorator,
  ViewPlugin,
  type DecorationSet,
  type EditorView,
  type ViewUpdate,
} from '@codemirror/view';
import type { CodeEditorProps } from './CodeEditor';

// Mark only visible runs. A visual line break must never change selection
// offsets, text exported from CodeMirror, or the worker's input.
const units = {
  percent: /%[\da-f]{2}/gi,
  unicode: /\\u[Dd][89AaBb][\dA-Fa-f]{2}\\u[Dd][c-fC-F][\dA-Fa-f]{2}|\\u(?:\{[\dA-Fa-f]{1,6}\}|[\dA-Fa-f]{4})/g,
  entity: /&(?:#x[\da-f]{1,8}|#\d{1,9}|[a-z]{1,16});/gi,
};
export function protectUnits(unit: CodeEditorProps['unit']) {
  if (!unit) return [];
  const matcher = new MatchDecorator({
    regexp: units[unit],
    maxLength: 32,
    decoration: Decoration.mark({ class: 'cm-code-unit' }),
  });
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = matcher.createDeco(view);
      }
      update(update: ViewUpdate) {
        this.decorations = matcher.updateDeco(update, this.decorations);
      }
    },
    { decorations: (instance) => instance.decorations },
  );
}
