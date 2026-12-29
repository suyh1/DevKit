import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import SegmentedControl from './SegmentedControl';
import { Monitor, X } from 'lucide-react';

export function CloseChoice({ onDone, initialError = '', unsaved, running }: { unsaved: number; running: number; onDone: () => void; initialError?: string }) {
  const dialog = useRef<HTMLDialogElement>(null),
    cancel = useRef<HTMLButtonElement>(null);
  const [remember, setRemember] = useState(false),
    [error, setError] = useState(initialError),
    [busy, setBusy] = useState(false);
  const heading = useId(),
    description = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    cancel.current?.focus();
    // Close before React removes the dialog so the browser can return focus.
    return () => element?.close();
  }, []);
  useLayoutEffect(() => {
    if (!busy && error && dialog.current?.open) cancel.current?.focus();
  }, [busy, error]);
  async function choose(action: 'cancel' | 'tray' | 'quit') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await window.devkitDesktop?.chooseClose(action, remember);
      window.dispatchEvent(new Event('devkit:close-setting-changed'));
      onDone();
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog close-choice"
      aria-labelledby={heading}
      aria-describedby={description}
      onCancel={(event) => {
        event.preventDefault();
        void choose('cancel');
      }}
    >
      <button className="icon-button confirm-close" aria-label="取消关闭" disabled={busy} onClick={() => void choose('cancel')}>
        <X size={17} />
      </button>
      <div className="confirm-heading">
        <span className="confirm-icon">
          <Monitor size={21} />
        </span>
        <h2 id={heading}>关闭 DevKit</h2>
      </div>
      <div id={description} className="confirm-detail close-description">
        <strong>最小化到托盘会保留当前草稿、请求和共享服务。</strong>
        {unsaved > 0 && <span>{unsaved} 个工具任务尚未保存。</span>}
        {running > 0 && <span>退出会中断 {running} 个正在处理的工具任务。</span>}
        <span>退出会停止本机正在提供的共享服务，已连接的访客会断开。</span>
        <span>如需下次继续编辑文本任务，请在退出前通过顶部「工作区」保存。</span>
      </div>
      <label className="close-remember">
        <input className="form-check" type="checkbox" checked={remember} disabled={busy} onChange={(event) => setRemember(event.target.checked)} />
        记住我的选择，可在“偏好设置”中修改
      </label>
      {error && (
        <p className="task-error" role="alert">
          {error}
        </p>
      )}
      <footer>
        <button ref={cancel} className="confirm-cancel" disabled={busy} onClick={() => void choose('cancel')}>
          取消
        </button>
        <button className="confirm-cancel" disabled={busy} onClick={() => void choose('quit')}>
          退出软件
        </button>
        <button className="run-button" disabled={busy} onClick={() => void choose('tray')}>
          最小化到托盘
        </button>
      </footer>
    </dialog>
  );
}

export function WindowCloseSetting() {
  const section = useRef<HTMLElement>(null);
  const restoreFocus = useRef(false);
  const [action, setAction] = useState<'ask' | 'tray' | 'quit'>('ask'),
    [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const load = () => {
      if (window.devkitDesktop)
        void window.devkitDesktop
          .closeSettings('get')
          .then((value) => {
            if (active) {
              setAction(value.closeAction);
              setError('');
            }
          })
          .catch((error) => {
            if (active) setError(String(error));
          })
          .finally(() => {
            if (active) setBusy(false);
          });
    };
    load();
    window.addEventListener('devkit:close-setting-changed', load);
    return () => {
      active = false;
      window.removeEventListener('devkit:close-setting-changed', load);
    };
  }, []);
  useLayoutEffect(() => {
    if (busy || !restoreFocus.current) return;
    restoreFocus.current = false;
    // Disabled buttons lose focus during an IPC write. Respect any subsequent
    // navigation and return to the persisted choice, even if saving failed.
    if (document.activeElement === document.body) {
      section.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus({ preventScroll: true });
    }
  }, [busy]);
  async function change(value: typeof action) {
    restoreFocus.current = !!section.current?.contains(document.activeElement);
    setBusy(true);
    setError('');
    try {
      const saved = await window.devkitDesktop!.closeSettings('set', value);
      setAction(saved.closeAction);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section ref={section} id="preference-window" tabIndex={-1} className="settings-section">
      <h2>
        <Monitor size={17} />
        窗口与托盘
      </h2>
      <div className="setting-row preference-group">
        <span>
          <strong>点击关闭按钮时</strong>
          <small>{window.devkitDesktop ? '最小化后 DevKit 继续运行，可以用托盘菜单重新打开或退出。退出时会提示处理未保存的草稿。' : '此设置仅支持桌面端'}</small>
        </span>
        <SegmentedControl label="窗口关闭行为" value={action} disabled={busy || !window.devkitDesktop}
          onChange={value => void change(value)} options={[
            { value: 'ask', label: '每次询问' }, { value: 'tray', label: '最小化到托盘' }, { value: 'quit', label: '退出软件' },
          ]} />
      </div>
      {error && (
        <p className="task-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
