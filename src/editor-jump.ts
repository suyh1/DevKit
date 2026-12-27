import { EditorView, getDialog, showDialog } from '@codemirror/view';

export function lineTarget(text: string, current: number, lines: number) {
  const match = /^([+-])?(\d+)?(?::(\d+))?(%)?$/.exec(text.trim());
  if (!match || (!match[2] && !match[3]) || ((match[1] || match[4]) && !match[2])) return;
  const [, sign, amount, column, percent] = match;
  const count = Number(amount);
  let line = amount ? (percent ? Math.round((lines * count) / 100) : count) : current;
  if (sign) line = current + (sign === '-' ? -line : line);
  else if (percent && count === 0) line = 1;
  if (line < 1 || line > lines || !Number.isSafeInteger(line)) return;
  return { line, column: Number(column ?? 0) };
}

export function jumpToLine(view: EditorView) {
  const open = getDialog(view, 'cm-goto-line');
  if (open) {
    open.dom.querySelector('input')?.select();
    return true;
  }
  const { doc, selection } = view.state;
  const current = doc.lineAt(selection.main.head).number;
  const scroller = view.scrollDOM;
  const { scrollLeft, scrollTop } = scroller;
  const label = view.contentDOM.getAttribute('aria-label') || '当前文档';
  const gutter = view.dom.querySelector('.cm-gutters')?.clientWidth ?? 32;
  const input = document.createElement('input');
  input.name = 'line';
  input.type = 'text';
  input.value = String(current);
  input.autocomplete = 'off';
  input.setAttribute('aria-label', label + ' · 跳转行号');
  const error = document.createElement('span');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  function validate(event: Event) {
    if (lineTarget(input.value, current, view.state.doc.lines)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    input.setAttribute('aria-invalid', 'true');
    error.hidden = false;
    error.textContent = '请输入 1–' + view.state.doc.lines + ' 内的行号，可附列号或使用相对行号。';
    input.focus();
  }
  const { close, result } = showDialog(view, {
    class: 'cm-goto-line',
    focus: true,
    top: true,
    content() {
      const form = document.createElement('form');
      const title = document.createElement('label');
      title.textContent = label + ' · 跳转到行';
      title.append(input);
      const button = document.createElement('button');
      button.type = 'submit';
      button.className = 'cm-button';
      button.textContent = '跳转';
      form.style.setProperty('--gutter-width', gutter + 'px');
      const hint = document.createElement('small');
      hint.textContent = '1–' + doc.lines + ' 行，可用 行:列、+行数、百分比';
      form.append(title, button, error, hint);
      form.addEventListener('submit', validate);
      form.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') validate(event);
      });
      input.addEventListener('input', () => {
        error.hidden = true;
        input.removeAttribute('aria-invalid');
      });
      return form;
    },
  });
  void result.then((form) => {
    if (!view.dom.isConnected) return;
    const target = form && lineTarget(input.value, current, view.state.doc.lines);
    if (!target) {
      view.dispatch({ effects: close });
      requestAnimationFrame(() => {
        scroller.scrollTop = scrollTop;
        scroller.scrollLeft = scrollLeft;
      });
      return;
    }
    const row = view.state.doc.line(target.line);
    const anchor = row.from + Math.min(row.length, target.column);
    view.dispatch({ effects: [close, EditorView.scrollIntoView(anchor, { y: 'center' })], selection: { anchor } });
  });
  return true;
}
