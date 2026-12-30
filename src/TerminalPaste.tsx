import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Terminal } from '@xterm/xterm';
import { Modal, ModalCancel } from './project-components';
import { TextArea } from './TextControl';
import { readSessionClipboard } from './remote-clipboard';

export function pasteInfo(text: string, bracketed: boolean) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = 1 + (normalized.match(/\n/g)?.length ?? 0);
  // xterm frames bracketed paste with two six-byte control sequences.
  const bytes = new TextEncoder().encode(normalized).length + (bracketed ? 12 : 0);
  const problem = bytes > 524288 ? '每次发送最多 512 KiB，请分段粘贴。'
    : /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) ? '内容含不可见控制字符，请移除后再粘贴。' : '';
  return { normalized, lines, problem };
}

export async function readPaste() {
  try {
    if (!window.devkitDesktop?.lanHosts &&
      (window.isSecureContext === false || typeof navigator.clipboard?.readText !== 'function')) return '';
    return await readSessionClipboard();
  } catch {
    return '';
  }
}

export function TerminalPaste({ name, endpoint, initial, bracketed, close, send }: {
  name: string; endpoint: string; initial: string; bracketed: boolean;
  close: () => void; send: (text: string) => void;
}) {
  const [text, setText] = useState(initial);
  const { lines, problem, normalized } = pasteInfo(text, bracketed);
  const warning = lines > 1;
  return (
    <Modal title="粘贴到终端" description={name + ' · ' + endpoint}
      closeLabel="取消粘贴" close={close} className="lan-terminal-paste"
      footer={<footer>
        <ModalCancel />
        <button type="button" className="run-button" disabled={!text || !!problem}
          onClick={() => send(normalized)}>确认粘贴</button>
      </footer>}>
      {!initial && <p>无法自动读取剪贴板。请在下面按 Ctrl+V 或 ⌘V，或长按粘贴。</p>}
      <TextArea aria-label="待粘贴文本" data-modal-focus="" value={text} spellCheck={false} autoCorrect="off"
        autoCapitalize="off" autoComplete="off" rows={6} placeholder="在此粘贴或输入文本"
        onChange={event => setText(event.target.value)} />
      {problem ? <p role="alert" className="pc-error">{problem}</p>
        : warning ? <p role="alert">共 {lines} 行{normalized.endsWith('\n') && '，末尾有换行'}。换行可能立即执行命令，请核对内容和目标会话。</p>
          : <p>确认后才会发送到此会话。</p>}
    </Modal>
  );
}

type Draft = { epoch: number; terminal: Terminal; initial: string };
export function useTerminalPaste(controls: RefObject<Terminal | null>, connection: string, name: string, endpoint: string) {
  const epoch = useRef(0);
  const [draft, setDraft] = useState<Draft>();
  // Invalidate pending clipboard permission prompts even after A → B → A.
  useLayoutEffect(() => {
    setDraft(undefined);
    return () => { epoch.current++; };
  }, [connection]);
  function current(target: Draft) {
    return !!connection && target.epoch === epoch.current && target.terminal === controls.current;
  }
  function close() {
    epoch.current++;
    setDraft(undefined);
  }
  function send(target: Draft, text: string) {
    if (!text || !current(target)) return;
    close();
    target.terminal.paste(text);
    const ticket = epoch.current;
    requestAnimationFrame(() => {
      if (ticket === epoch.current && controls.current === target.terminal) target.terminal.focus();
    });
  }
  async function begin() {
    const terminal = controls.current;
    if (!terminal || !connection) return;
    const ticket = ++epoch.current;
    const initial = await readPaste();
    const target = { epoch: ticket, terminal, initial };
    if (!current(target)) return;
    const { lines, problem } = pasteInfo(initial, terminal.modes.bracketedPasteMode);
    if (initial && lines === 1 && !problem) send(target, initial);
    else setDraft(target);
  }
  const dialog = draft && connection && (
    <TerminalPaste name={name} endpoint={endpoint} initial={draft.initial}
      bracketed={draft.terminal.modes.bracketedPasteMode} close={close} send={text => send(draft, text)} />
  );
  return { begin, dialog };
}
