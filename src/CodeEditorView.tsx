import { bindEditorFocus } from './task-editor-focus';
import { editOriginal } from './editor-positions';
import { documentMarks, EmptyMatch, sourceAnnotations } from './editor-annotations';
import { protectUnits } from './editor-units';
import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import {jumpToLine} from './editor-jump';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder, Decoration } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { HighlightStyle, syntaxHighlighting, StreamLanguage, indentUnit } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import type { EditorLanguage, CodeEditorProps } from './CodeEditor';
import './code-search.css';
import { replaceEditorText } from './editor-sync';
import { canFocusResult } from './surface-layout';

// CodeMirror scrolls ancestor containers too. Updating marks after a worker
// reply must not scroll a menu trigger out of view and dismiss its popover.
function canRevealMark(editor: EditorView) {
  if (editor.hasFocus) return false;
  const desk = editor.dom.closest<HTMLElement>('.document-desk, .inspector-desk');
  return !desk || canFocusResult(desk);
}

async function languageSupport(language: EditorLanguage,dialect?:string) {
  if (language === 'markdown') return (await import('./knowledge-language')).knowledgeLanguage();
  if (language === 'json') return (await import('@codemirror/lang-json')).json();
  if (language === 'javascript') return (await import('@codemirror/lang-javascript')).javascript({ jsx: true });
  if (language === 'html') return (await import('@codemirror/lang-html')).html();
  if (language === 'xml') return (await import('@codemirror/lang-xml')).xml();
  if (language === 'typescript') return (await import('@codemirror/lang-javascript')).javascript({ typescript: true, jsx: true });
  if (language === 'java') return (await import('@codemirror/lang-java')).java();
  if (language === 'css') return (await import('@codemirror/lang-css')).css();
  if (language === 'yaml') return (await import('@codemirror/lang-yaml')).yaml();
  if (language === 'toml') return StreamLanguage.define((await import('@codemirror/legacy-modes/mode/toml')).toml);
  if (language === 'properties') return StreamLanguage.define((await import('@codemirror/legacy-modes/mode/properties')).properties);
  if (language === 'shell') return StreamLanguage.define((await import('@codemirror/legacy-modes/mode/shell')).shell);
  if (language === 'sql') {
    const {dialectFor,sql}=await import('./documents/sql-links')
    return sql({dialect:dialectFor(dialect)})
  }
  if (language === 'nginx') return (await import('./nginx-language')).nginx();
  if (language === 'diff') return StreamLanguage.define({ token(stream) { const char = stream.peek(); stream.skipToEnd(); return char === '+' ? 'inserted' : char === '-' ? 'deleted' : char === '@' ? 'meta' : null; } });
  return [];
}
const highlighting = HighlightStyle.define([
  { tag: tags.inserted, color: 'var(--diff-added)', backgroundColor: 'var(--diff-added-bg)' },
  { tag: tags.deleted, color: 'var(--diff-deleted)', backgroundColor: 'var(--diff-deleted-bg)' },
  { tag: tags.meta, color: 'var(--syntax-keyword)' },
  { tag: [tags.propertyName, tags.definition(tags.variableName)], color: 'var(--syntax-key)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--syntax-string)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--syntax-number)' },
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: 'var(--syntax-keyword)' },
  { tag: tags.comment, color: 'var(--syntax-comment)' },
  { tag: [tags.typeName, tags.className], color: 'var(--syntax-type)' },
  { tag: tags.function(tags.variableName), color: 'var(--syntax-function)' },
]);

export default function CodeEditorView(props: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null), view = useRef<EditorView | null>(null);
  const currentText = useRef(props.value);
  const initial = useRef(props), change = useRef(props.onChange), syncing = useRef(false);
  const compartments = useRef({ editable: new Compartment(), wrapping: new Compartment(), language: new Compartment(), indent: new Compartment(), accessibleName: new Compartment() });
  const selectedLine = useRef(new Compartment());
  const notes=useRef(new Compartment());
  const annotated=useRef(false);
  const units=useRef(new Compartment());
  const separator=useRef(new Compartment());
  const hasHighlight = useRef(false);
  const markedSeparator=useRef(false);
  const cursor = useRef(props.onCursor);
  cursor.current = props.onCursor;
  change.current = props.onChange;
  useEffect(() => {
    if (!host.current) return;
    const values = initial.current, config = compartments.current;
    // Hiding a task can leave CodeMirror's last observed scroll offset at
    // zero until the next intersection callback. Save only a visible offset.
    let selectedTop = 0;
    function rememberSelectedTop(view: EditorView) {
      const { scrollDOM } = view;
      if (scrollDOM.clientHeight) selectedTop = view.state.selection.main.empty ? 0 : scrollDOM.scrollTop;
    }
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: values.value,
        extensions: [Prec.high(keymap.of([{key:"Mod-Alt-g",run:jumpToLine}])), basicSetup, selectedLine.current.of([]), separator.current.of([]),
          EditorState.phrases.of({
            Find: values.readOnly && !values.onChange ? '查找结果' : '查找',
            Replace: '替换为', next: '下一个', previous: '上一个', all: '全选',
            'match case': '区分大小写', regexp: '正则表达式', 'by word': '全词匹配',
            replace: '替换', 'replace all': '全部替换', close: '关闭查找',
            'Go to line': '跳转至行', go: '跳转', Diagnostics:'编辑器诊断', 'No diagnostics':'暂无诊断信息',
            'current match': '当前匹配', 'on line': '所在行',
            'replaced match on line $': '已替换第 $ 行的匹配内容', 'replaced $ matches': '已替换 $ 处匹配',
          }), syntaxHighlighting(highlighting), keymap.of([indentWithTab]),
          config.indent.of([EditorState.tabSize.of(values.tabSize || 2), indentUnit.of(' '.repeat(values.tabSize || 2))]),
          config.language.of([]), units.current.of([]), notes.current.of([]),
          config.editable.of([EditorState.readOnly.of(!!values.readOnly), EditorView.editable.of(!values.readOnly || !!values.onChange)]),
          config.wrapping.of(values.wrap !== false ? EditorView.lineWrapping : []),
          placeholder(values.placeholder || ''),
          EditorView.contentAttributes.of({ 'aria-multiline': 'true', 'aria-description': '按 Esc 再按 Tab 离开编辑区', role: 'textbox', spellcheck: 'false', tabindex: '0' }),
          EditorView.domEventObservers({
            blur(_event, editor) { rememberSelectedTop(editor); },
            scroll(event, editor) {
              if (event.target === editor.scrollDOM && !editor.hasFocus) rememberSelectedTop(editor);
            },
            focus(_event, editor) {
              // Tab from a search field can leave Chromium's caret on the
              // first spacer of a virtualized document. Sync the selection
              // before selectionchange can replace it with that caret.
              if (editor.hasFocus && !editor.state.selection.main.empty) {
                editor.focus();
                if (selectedTop && !editor.scrollDOM.scrollTop) editor.scrollDOM.scrollTop = selectedTop;
              }
              selectedTop = 0;
            },
          }),
          config.accessibleName.of(EditorView.contentAttributes.of({ 'aria-label': values.label, 'aria-readonly': String(!!values.readOnly) })),
          EditorView.updateListener.of(update => {
            if (update.docChanged || update.selectionSet) selectedTop = 0;
            if (syncing.current) return;
            if (update.selectionSet && cursor.current) {
              const { from, to } = update.state.selection.main;
              cursor.current(from, to, update.state.doc.lineAt(from).number);
            }
            if (!update.docChanged) return;
            currentText.current = values.preserveLineEndings && currentText.current.includes('\r')
              ? editOriginal(currentText.current, update.changes)
              : update.state.doc.toString();
            change.current?.(currentText.current);
          }),
        ],
      }),
    });
    currentText.current = values.value;
    view.current = editor;
    const releaseFocus = bindEditorFocus(editor.contentDOM, () => editor.focus());
    values.onReady?.(editor);
    return () => { releaseFocus(); values.onReady?.(null); view.current = null; editor.destroy(); };
  }, []);
  useEffect(() => {
    const editor = view.current;
    if (editor && currentText.current !== props.value) {
      syncing.current = true;
      try {
        editor.dispatch(replaceEditorText(editor.state.doc.length, props.value, !!props.readOnly && !change.current));
        currentText.current = props.value;
      } finally { syncing.current = false; }
    }
  }, [props.value]);
  useEffect(() => {
    const editor = view.current;
    const active = !!(props.annotations?.length || props.diagnosticLines?.length);
    if (!editor || (!active && !annotated.current)) return;
    annotated.current = active;
    const extensions = sourceAnnotations(editor.state.doc, props.annotations, props.diagnosticLines);
    const effects=[notes.current.reconfigure(extensions)];
    const target=props.annotations?.find(tag=>tag.active)?.from;
    if(target!==undefined && target>=0 && target<=editor.state.doc.length && canRevealMark(editor))
      effects.push(EditorView.scrollIntoView(target,{y:'nearest'}));
    editor.dispatch({effects});
  }, [props.annotations, props.diagnosticLines, props.value]);
  useEffect(()=>{
    const editor=view.current, line=props.separatorLine;
    if(!editor||(!line&&!markedSeparator.current))return;
    const anchor=line&&line>0&&line<=editor.state.doc.lines?editor.state.doc.line(line).from:undefined;
    markedSeparator.current=anchor!==undefined;
    const next=anchor===undefined?[]:documentMarks(editor.state.doc,Decoration.set([
      Decoration.line({class:'cm-document-separator'}).range(anchor)
    ]));
    editor.dispatch({effects:separator.current.reconfigure(next)});
  },[props.separatorLine,props.value]);
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const line = props.highlightLine;
    const position = line && line > 0 && line <= editor.state.doc.lines ? editor.state.doc.line(line).from : undefined;
    const active = position !== undefined || !!props.marks?.length;
    if (!active && !hasHighlight.current) return;
    hasHighlight.current = active;
    const end = line ? Math.min(editor.state.doc.lines, Math.max(line, props.highlightEnd ?? line)) : 0;
    const ranges = position === undefined || !line ? [] : Array.from({ length: end - line + 1 }, (_, i) =>
      Decoration.line({ class: 'cm-related-line' }).range(editor.state.doc.line(line + i).from));
    if (position !== undefined) {
      props.highlightCells?.forEach(({ from, to }, i) => {
        if (to > from && from >= 0 && position + to <= editor.state.doc.length)
          ranges.push(Decoration.mark({ class: 'cm-field-' + (i % 2) }).range(position + from, position + to));
      });
    }
    for (const { from, to, active, empty } of props.marks ?? []) {
      if(empty && from===to && from>=0 && from<=editor.state.doc.length)
        ranges.push(Decoration.widget({widget:new EmptyMatch(!!active),side:-1}).range(from));
      if (to > from && from >= 0 && to <= editor.state.doc.length)
        ranges.push(Decoration.mark({ class: active ? 'cm-source-hit is-current' : 'cm-source-hit' }).range(from, to));
    }
    const effects = [selectedLine.current.reconfigure(ranges.length ? documentMarks(editor.state.doc,Decoration.set(ranges, true)) : [])];
    const target = position ?? props.marks?.find(mark => mark.active)?.from;
    if (target !== undefined && target >= 0 && target <= editor.state.doc.length && canRevealMark(editor))
      effects.push(EditorView.scrollIntoView(target, { y: 'nearest' }));
    editor.dispatch({ effects });
  }, [props.highlightLine, props.highlightEnd, props.highlightCells, props.marks, props.value]);
  useEffect(() => {
    view.current?.dispatch({ effects: units.current.reconfigure(protectUnits(props.unit)) });
  }, [props.unit]);
  useEffect(() => {
    view.current?.dispatch({ effects: compartments.current.accessibleName.reconfigure(
      EditorView.contentAttributes.of({ 'aria-label': props.label, 'aria-readonly': String(!!props.readOnly) })
    ) });
  }, [props.label, props.readOnly]);
  useEffect(() => { view.current?.dispatch({ effects: compartments.current.editable.reconfigure([EditorState.readOnly.of(!!props.readOnly), EditorView.editable.of(!props.readOnly || !!change.current)]) }); }, [props.readOnly]);
  // Keep undo, selection and the mounted editor while suspending heavy parsers on large buffers.
  const language = props.value.length > 500_000 ? 'text' : props.language || 'text';
  useEffect(() => {
    let cancelled = false;
    languageSupport(language,props.dialect).then(extension => {
      if (!cancelled) view.current?.dispatch({ effects: compartments.current.language.reconfigure(extension) });
    }).catch(() => { /* Keep a usable plain-text editor when a language chunk is unavailable. */ });
    return () => { cancelled = true; };
  }, [language,props.dialect]);
  useEffect(() => { view.current?.dispatch({ effects: compartments.current.wrapping.reconfigure(props.wrap !== false ? EditorView.lineWrapping : []) }); }, [props.wrap]);
  useEffect(() => { view.current?.dispatch({ effects: compartments.current.indent.reconfigure([EditorState.tabSize.of(props.tabSize || 2), indentUnit.of(' '.repeat(props.tabSize || 2))]) }); }, [props.tabSize]);
  return <div className={`code-editor motion-skeleton-content ${props.readOnly ? 'is-readonly' : ''}`} ref={host} />;
}
