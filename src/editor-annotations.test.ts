import { expect, it } from 'vitest';
import { Compartment, EditorState } from '@codemirror/state';
import { Decoration, EditorView, gutterLineClass } from '@codemirror/view';
import { documentMarks, sourceAnnotations } from './editor-annotations';

it('discards old diagnostics in the same transaction as a shorter replacement', () => {
  const slot = new Compartment();
  let state = EditorState.create({ doc: 'x'.repeat(90) + '\nold\u200b row', extensions: slot.of([]) });
  const doc = state.doc;
  state = state.update({
    effects: slot.reconfigure([
      documentMarks(doc, Decoration.set([Decoration.line({ class: 'hit' }).range(91)])),
      sourceAnnotations(doc, [{ from: 94, to: 95, label: '零宽空格', description: 'U+200B', active: true }], [2]),
    ]),
  }).state;
  const sizes = (current: EditorState) =>
    current.facet(EditorView.decorations).map((set) => (typeof set === 'function' ? 0 : set.size));
  expect(sizes(state)).toEqual([1, 1]);
  expect(state.facet(gutterLineClass)[0].size).toBe(1);
  state = state.update({ changes: { from: 0, to: doc.length, insert: 'x' } }).state;
  expect(sizes(state)).toEqual([0, 0]);
  expect(state.facet(gutterLineClass)[0].size).toBe(0);
});
