import { Prec, RangeSet, type Text, type Extension } from '@codemirror/state';
import { EditorView, Decoration, WidgetType, GutterMarker, gutterLineClass } from '@codemirror/view';

export type SourceAnnotation = { from: number; to: number; label: string; description: string; active: boolean };

class ControlTag extends WidgetType {
  constructor(readonly tag: SourceAnnotation) {
    super();
  }
  eq(other: ControlTag) {
    return (
      this.tag.active === other.tag.active &&
      this.tag.label === other.tag.label &&
      this.tag.description === other.tag.description
    );
  }
  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement('span');
    el.className = 'cm-control-tag' + (this.tag.active ? ' is-current' : '');
    el.textContent = this.tag.label;
    el.title = this.tag.description;
    return el;
  }
  ignoreEvent() {
    return false;
  }
}
export class EmptyMatch extends WidgetType {
  constructor(readonly current: boolean) { super(); }
  eq(other:EmptyMatch){return this.current===other.current;}
  toDOM(view:EditorView) {
    const el=view.dom.ownerDocument.createElement('span');
    el.className='cm-source-hit cm-empty-hit'+(this.current?' is-current':'');
    el.setAttribute('aria-label','空匹配');
    el.title='空匹配';
    el.textContent='∅';
    return el;
  }
}

const problem = new (class extends GutterMarker {
  elementClass = 'cm-line-problem';
})();

// These positions refer to the exact input used for analysis. Drop them during
// the document transaction, before a view can compare ranges beyond a shorter file.
export function documentMarks(doc: Text, ranges: ReturnType<typeof Decoration.set>) {
  return EditorView.decorations.compute(['doc'], (state) => (state.doc === doc ? ranges : Decoration.none));
}

export function sourceAnnotations(doc: Text, tags: SourceAnnotation[] = [], lines: number[] = []): Extension[] {
  const extensions: Extension[] = [];
  if (tags.length) {
    const spans = tags.flatMap((tag) => {
      const { from, to } = tag;
      if (from < 0 || to <= from || to > doc.length) return [];
      const widget = new ControlTag(tag);
      // Keep the actual line break, and never put the display label in the document.
      return doc.lineAt(from).to < to
        ? [Decoration.widget({ widget, side: -1 }).range(from)]
        : [Decoration.replace({ widget, inclusive: false }).range(from, to)];
    });
    // Prefer the named control over the generic dot from basicSetup.
    extensions.push(Prec.highest(documentMarks(doc, Decoration.set(spans, true))));
  }
  if (lines.length) {
    const positions = [...new Set(lines)].filter((n) => Number.isInteger(n) && n >= 1 && n <= doc.lines);
    const markers = RangeSet.of(
      positions.map((n) => problem.range(doc.line(n).from)),
      true,
    );
    extensions.push(gutterLineClass.compute(['doc'], (state) => (state.doc === doc ? markers : RangeSet.empty)));
  }
  return extensions;
}
