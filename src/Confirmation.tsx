import { DraftContext } from './plugin-drafts';
import ManualCopy from './ManualCopy';
import { MotionPresence } from './Motion';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { FileWarning, X } from 'lucide-react';
import './confirmation.css';
import type { CloseChoice as DesktopCloseChoice } from './DesktopClose';

type Options = { title: string; detail: ReactNode; confirm: string; cancel?: string; primary?: boolean; slide?: boolean; context?: string; dismissOnly?: boolean; alternative?: { label: string; choose: () => void } };
type Request = (options: Options) => Promise<boolean>;
const ConfirmationContext = createContext<Request | null>(null);
const ResetOverlayContext = createContext(() => {});
type CloseImpact = { unsaved: string[]; running: number };
const UnsavedTabs = createContext<{ current: CloseImpact } | null>(null);

// The desktop close event can arrive while another dialog has focus.
// Only show the labels already visible in the tab strip.
export function useUnsavedTabLabels(tabs: { name: string; unsaved?: boolean; status?: string }[]) {
  const labels = useContext(UnsavedTabs);
  useLayoutEffect(() => {
    if (!labels) return;
    labels.current = {
      unsaved: tabs.filter(tab => tab.unsaved).map(tab => tab.name),
      running: tabs.filter(tab => tab.status === 'running').length,
    };
    return () => { labels.current = { unsaved: [], running: 0 }; };
  }, [labels, tabs]);
}
export const useResetOverlays = () => useContext(ResetOverlayContext);

export function useConfirmation() {
  const request = useContext(ConfirmationContext);
  if (!request) throw new Error('确认弹窗需要位于工作台中。');
  return request;
}
export function useBeforeUnload(dirty: boolean) {
  const session = useContext(DraftContext);
  useEffect(() => {
    if (!dirty) return;
    const token = Symbol();
    session?.guards.add(token);
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', guard);
    return () => {
      session?.guards.delete(token);
      window.removeEventListener('beforeunload', guard);
    };
  }, [dirty, session]);
}
export function ConfirmationDialog({ options, settle, sequence = 0 }: { options: Options; settle: (allow: boolean) => void; sequence?: number }) {
  const slideStart = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), cancel = useRef<HTMLButtonElement>(null);
  const heading = useId(), description = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal(); cancel.current?.focus();
    return () => element?.close();
  }, [sequence]);
  return <dialog ref={dialog} className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby={heading} aria-describedby={description} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); settle(false); } }} onCancel={event => { event.preventDefault(); settle(false); }}>
    <button className="icon-button confirm-close" aria-label={options.dismissOnly ? '关闭提示' : options.cancel || '继续编辑'} onClick={() => settle(false)}><X size={17} /></button>
    <div className="confirm-heading"><span className="confirm-icon"><FileWarning size={21} /></span><div>{options.context && <small>{options.context}</small>}<h2 id={heading}>{options.title}</h2></div></div>
    <div className="confirm-detail" id={description} data-text={typeof options.detail === 'string' || undefined}>{options.detail}</div>
    {options.slide && <label className="slide-confirm">拖到最右端并松开以确认<input aria-label="滑动确认强制终止" type="range" min={0} max={100} defaultValue={0} onPointerDown={e => { const bounds = e.currentTarget.getBoundingClientRect(); slideStart.current = e.clientX <= bounds.left + bounds.width * .2 ? e.pointerId : null; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerCancel={e => { slideStart.current = null; e.currentTarget.value = '0'; }} onPointerUp={e => { if (slideStart.current === e.pointerId && e.currentTarget.valueAsNumber === 100) settle(true); else e.currentTarget.value = '0'; slideStart.current = null; }} onKeyDown={e => { if (e.key === 'Enter' && e.currentTarget.valueAsNumber === 100) settle(true); }} /></label>}
    <footer className={options.alternative ? 'confirm-choices' : undefined}>{!options.dismissOnly && <button ref={cancel} className="confirm-cancel" onClick={() => settle(false)}>{options.cancel || '继续编辑'}</button>}
      {options.alternative && <button className="run-button" onClick={() => { options.alternative?.choose(); settle(true); }}>{options.alternative.label}</button>}
      <button ref={options.dismissOnly ? cancel : undefined} className={options.dismissOnly ? 'run-button' : options.primary ? 'confirm-discard confirm-primary' : 'confirm-discard'} onClick={() => settle(true)}>{options.confirm}</button></footer>
  </dialog>;
}

export function ConfirmationProvider({ children, CloseChoice }: { children: ReactNode; CloseChoice?: typeof DesktopCloseChoice }) {
  const affected = useRef<CloseImpact>({ unsaved: [], running: 0 });
  const [closeChoice, setCloseChoice] = useState<{ error?: string } | null>(null);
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
  useEffect(() => window.devkitDesktop?.onCloseRequest((intent, error) => {
    if (intent === 'choose') { settle(false); setCloseChoice({ error }); return; }
    setCloseChoice(null);
    const reload = intent === 'reload';
    const options = intent === 'restore'
      ? { title: '有未保存的更改', detail: '恢复配置需要重启 DevKit，未保存的编辑将丢失。已保存的工作区文件不受影响。', confirm: '放弃更改并恢复' }
      : reload
        ? { title: '重新加载工作台？', detail: '当前还有未保存的更改。重新加载会放弃这些更改，已保存的文件不会受到影响。', confirm: '放弃并重新加载' }
        : { title: '关闭 DevKit？', detail: '当前还有未保存的更改。关闭后这些更改将被放弃，已保存的文件不会受到影响。', confirm: '放弃并关闭' };
    const { unsaved: names, running } = affected.current;
    const detail = <>
      {!!names.length && <div className="confirm-affected">
        <strong>未保存的任务（{names.length}）</strong>
        <ul>{names.map((name, index) => <li key={index}>{name}</li>)}</ul>
      </div>}
      {running > 0 && <p>{running} 个工具任务正在处理，继续将中断。</p>}
      {!reload && <p>退出时，本机正在提供的共享服务将断开。</p>}
      {options.detail}
    </>;
    void request({ ...options, detail }).then(allow => window.devkitDesktop?.answerClose(allow));
  }), [request, settle]);
  return <ResetOverlayContext.Provider value={resetOverlays}><ConfirmationContext.Provider value={request}><UnsavedTabs.Provider value={affected}>{children}</UnsavedTabs.Provider><ManualCopy key={copyEpoch} />{closeChoice && CloseChoice ? <CloseChoice unsaved={affected.current.unsaved.length} running={affected.current.running} initialError={closeChoice.error} onDone={() => setCloseChoice(null)} /> : <MotionPresence kind="dialog" present={!!(options)}>{options && <ConfirmationDialog options={options} sequence={options.sequence} settle={settle} />}</MotionPresence>}</ConfirmationContext.Provider></ResetOverlayContext.Provider>;
}
