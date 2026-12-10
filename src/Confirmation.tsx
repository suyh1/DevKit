import ManualCopy from './ManualCopy';
import { MotionPresence } from './Motion';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { FileWarning, X } from 'lucide-react';
import './confirmation.css';
import { CloseChoice } from './DesktopClose';

type Options = { title: string; detail: ReactNode; confirm: string; cancel?: string; slide?: boolean; context?: string };
type Request = (options: Options) => Promise<boolean>;
const ConfirmationContext = createContext<Request | null>(null);
const ResetOverlayContext = createContext(() => {});
export const useResetOverlays = () => useContext(ResetOverlayContext);

export function useConfirmation() {
  const request = useContext(ConfirmationContext);
  if (!request) throw new Error('确认弹窗需要位于工作台中。');
  return request;
}
export function useBeforeUnload(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);
}
function ConfirmationDialog({ options, settle }: { options: Options & { sequence: number }; settle: (allow: boolean) => void }) {
  const slideStart = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), cancel = useRef<HTMLButtonElement>(null);
  const heading = useId(), description = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal(); cancel.current?.focus();
    return () => element?.close();
  }, [options.sequence]);
  return <dialog ref={dialog} className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby={heading} aria-describedby={description} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); settle(false); } }} onCancel={event => { event.preventDefault(); settle(false); }}>
    <button className="icon-button confirm-close" aria-label={options.cancel || '继续编辑'} onClick={() => settle(false)}><X size={17} /></button>
    <div className="confirm-heading"><span className="confirm-icon"><FileWarning size={21} /></span><div>{options.context && <small>{options.context}</small>}<h2 id={heading}>{options.title}</h2></div></div>
    <p id={description}>{options.detail}</p>
    {options.slide && <label className="slide-confirm">拖到最右端并松开以确认<input aria-label="滑动确认强制终止" type="range" min={0} max={100} defaultValue={0} onPointerDown={e => { const bounds = e.currentTarget.getBoundingClientRect(); slideStart.current = e.clientX <= bounds.left + bounds.width * .2 ? e.pointerId : null; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerCancel={e => { slideStart.current = null; e.currentTarget.value = '0'; }} onPointerUp={e => { if (slideStart.current === e.pointerId && e.currentTarget.valueAsNumber === 100) settle(true); else e.currentTarget.value = '0'; slideStart.current = null; }} onKeyDown={e => { if (e.key === 'Enter' && e.currentTarget.valueAsNumber === 100) settle(true); }} /></label>}
    <footer><button ref={cancel} className="confirm-cancel" onClick={() => settle(false)}>{options.cancel || '继续编辑'}</button><button className="confirm-discard" onClick={() => settle(true)}>{options.confirm}</button></footer>
  </dialog>;
}

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [choosingClose, setChoosingClose] = useState(false);
  const [options, setOptions] = useState<(Options & { sequence: number }) | null>(null);
  const [copyEpoch, setCopyEpoch] = useState(0);
  const pending = useRef<((allow: boolean) => void) | null>(null), sequence = useRef(0);
  const request = useCallback<Request>(next => new Promise(resolve => {
    // A close-app request replaces a local discard request in the same layer.
    pending.current?.(false); pending.current = resolve;
    setOptions({ ...next, sequence: ++sequence.current });
  }), []);
  const settle = useCallback((allow: boolean) => {
    const resolve = pending.current; pending.current = null;
    setOptions(null); resolve?.(allow);
  }, []);
  const resetOverlays = useCallback(() => {
    settle(false);
    setCopyEpoch(value => value + 1);
  }, [settle]);
  useEffect(() => () => { pending.current?.(false); pending.current = null; }, []);
  useEffect(() => window.devkitDesktop?.onCloseRequest(intent => {
    if (intent === 'choose') { settle(false); setChoosingClose(true); return; }
    setChoosingClose(false);
    const reload = intent === 'reload';
    void request({ context: '未保存的更改', title: reload ? '重新加载工作台？' : '关闭 DevKit？', detail: reload ? '当前还有未保存的更改。重新加载会放弃这些更改，已保存的文件不会受到影响。' : '当前还有未保存的更改。关闭后这些更改将被放弃，已保存的文件不会受到影响。', confirm: reload ? '放弃并重新加载' : '放弃并关闭' }).then(allow => window.devkitDesktop?.answerClose(allow));
  }), [request, settle]);
  return <ResetOverlayContext.Provider value={resetOverlays}><ConfirmationContext.Provider value={request}>{children}<ManualCopy key={copyEpoch} />{choosingClose ? <CloseChoice onDone={() => setChoosingClose(false)} /> : <MotionPresence kind="dialog" present={!!(options)}>{options && <ConfirmationDialog options={options} settle={settle} />}</MotionPresence>}</ConfirmationContext.Provider></ResetOverlayContext.Provider>;
}
