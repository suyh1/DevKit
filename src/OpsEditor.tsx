import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, FormEvent, ReactNode } from 'react';
import { Modal, ModalCancel, ModalForm } from './project-components';
import { MotionButton } from './Motion';

type Failure = { message: string; field?: string };
type Operation = () => Promise<void>;
const EditorContext = createContext<{
  error: Failure | null; perform: (operation: Operation) => void;
} | null>(null);

type FieldProps = { name: string; label: ReactNode; full?: boolean; action?: ReactNode; placeholder?:string };
type FieldAttributes = { name: string; id: string; placeholder?:string; 'aria-invalid'?: boolean; 'aria-labelledby'?: string; 'aria-describedby'?: string };
function EditorField({ name, label, full, action, placeholder, children }: FieldProps & { children: (attrs: FieldAttributes) => ReactNode }) {
  const editor = useContext(EditorContext)!;
  const id = useId(), hint = id + '-hint';
  const message = editor.error?.field === name ? editor.error.message : undefined;
  const control = children({
    name, id, placeholder:message ? [message, placeholder].filter(Boolean).join(' ') : placeholder,
    'aria-invalid': message ? true : undefined,
    'aria-labelledby': message ? id + '-label ' + hint : undefined,
    'aria-describedby': message ? hint : undefined,
  });
  return <div className={full ? 'ops-field full' : 'ops-field'}>
    <label id={id + '-label'} htmlFor={id}>{label}</label>
    {action ? <div className="ops-row-actions">{control}{action}</div> : control}
    <small className="ops-field-error" id={hint}>{message}</small>
  </div>;
}
export function EditorInput({ label, name, full, action, placeholder, ...props }: ComponentProps<'input'> & FieldProps) {
  return <EditorField {...{ label, name, full, action, placeholder }}>{attrs => <input {...props} {...attrs} />}</EditorField>;
}
export function EditorTextArea({ label, name, full, placeholder, ...props }: ComponentProps<'textarea'> & FieldProps) {
  return <EditorField {...{ label, name, full, placeholder }}>{attrs => <textarea {...props} {...attrs} />}</EditorField>;
}
export function EditorAction({ run, children, ...props }: ComponentProps<'button'> & { run: Operation }) {
  const editor = useContext(EditorContext)!;
  return <button {...props} type="button" onClick={() => editor.perform(run)}>{children}</button>;
}

export function OpsEditor({ title, draft, close, wide, save, saveLabel, fieldForError, children }: {
  title: string; draft: unknown; close: () => void; wide?: boolean; save: Operation; saveLabel: string;
  fieldForError?: (message: string) => string | undefined; children: ReactNode;
}) {
  const [error, setError] = useState<Failure | null>(null);
  const [announced, setAnnounced] = useState<Failure | null>(null);
  const [pending, setPending] = useState<'save' | 'action' | null>(null);
  const locked = useRef(false);
  const summary = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!error) return;
    const form = summary.current?.closest('form');
    const field = error.field && form?.elements.namedItem(error.field);
    const target = field instanceof HTMLElement ? field : summary.current;
    let announce: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      if (target?.isConnected && target !== document.activeElement) target.focus();
      // Focus changes can interrupt a live message in the same accessibility update.
      if (field) announce = setTimeout(() => setAnnounced(error), 200);
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(announce); };
  }, [error]);

  async function perform(operation: Operation, kind: 'save' | 'action') {
    if (locked.current) return;
    locked.current = true;
    setPending(kind);
    setError(null);
    try { await operation(); }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError({ message, field: fieldForError?.(message) });
    } finally { locked.current = false; setPending(null); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    for (const element of event.currentTarget.elements) {
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) continue;
      if (element.required && !element.value.trim()) {
        setError({ field: element.name, message: element.dataset.required || '请填写此项。' });
        return;
      }
    }
    void perform(save, 'save');
  }
  return <Modal title={title} draft={draft} close={close} closeLabel="关闭" wide={wide} busy={!!pending}>
    <EditorContext.Provider value={{ error, perform: operation => void perform(operation, 'action') }}>
      <ModalForm aria-label={title} onSubmit={submit} noValidate onChange={() => setError(null)} footer={<footer className="pc-form-footer ops-editor-footer">
        <p ref={summary} role="alert" aria-atomic="true" tabIndex={-1} className="ops-field-error">{(!error?.field || announced === error) && error?.message}</p>
        <ModalCancel /><MotionButton type="submit" className="run-button" busy={!!pending}>{pending === 'save' ? '正在保存…' : saveLabel}</MotionButton>
      </footer>}>{children}</ModalForm>
    </EditorContext.Provider>
  </Modal>;
}
