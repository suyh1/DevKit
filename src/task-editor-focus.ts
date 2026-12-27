import type { FocusEvent } from 'react';

// Keep the editor itself as the selection owner. A tab can be reclaimed
// without retaining any text, offsets, or DOM nodes in the task model.
const lastEditor = new WeakMap<HTMLElement, HTMLElement>();
const focusHandlers = new WeakMap<HTMLElement, () => void>();

export function bindEditorFocus(element: HTMLElement, focus: () => void) {
  focusHandlers.set(element, focus);
  return () => focusHandlers.delete(element);
}

export function rememberTaskEditor({ currentTarget, target }: FocusEvent<HTMLElement>) {
  if (target instanceof HTMLElement && target.matches('textarea, [contenteditable=true], input:is([type=text], :not([type]))')) {
    lastEditor.set(currentTarget, target);
  }
}

// Only explicit resume actions on the overview opt in. Tab-list navigation
// and command search keep focus on the selected tab for arrow-key traversal.
export function resumeTaskEditor(id: string) {
  const pane = document.getElementById('task-' + id);
  if (!pane || pane.closest('[inert],[hidden]')) return;
  const active = document.activeElement;
  if (active && active !== document.body && !active.closest('[inert],[hidden]')) return;
  const editor = lastEditor.get(pane);
  if (editor && pane.contains(editor) && editor.getClientRects().length &&
      !editor.closest('[inert],[hidden]') && !editor.matches(':disabled')) {
    const restore = focusHandlers.get(editor);
    if (restore) restore();
    else editor.focus({ preventScroll: true });
    if (document.activeElement === editor) return;
  }
  document.getElementById('tab-' + id)?.focus({ preventScroll: true });
}
