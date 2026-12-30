import type { ReactNode } from 'react';
import type { ConnectionState } from './host-tree';
import { Ellipsis } from 'lucide-react';
import ActionPopover from './ActionPopover';
import { SessionTools, SessionToolGroup, SessionToolTarget } from './SessionDock';
import { useEffect, useMemo, useRef, useState, useContext, type RefObject } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { lanRequest } from './lan-api';
import { copyText } from './motion-primitives';
import { readSessionClipboard } from './remote-clipboard';
import SftpWorkbench from './SftpWorkbench';
import '@xterm/xterm/css/xterm.css';

import { PluginPanel } from './WorkspacePlugin';
import { useOfficialPlugins } from './official-plugins';
import { terminalView } from './terminal-view';

function TerminalToolbar({
  provider,
  component,
  terminal,
  hint,
  notify,
}: {
  provider: string;
  component: string;
  terminal: RefObject<Terminal | null>;
  hint: (value: string) => void;
  notify: (text: string) => void;
}) {
  const layer = useMemo(() => terminalView(() => terminal.current, hint), [terminal, hint]);
  useEffect(
    () => () => {
      layer.dispose();
      hint('');
    },
    [layer, hint],
  );
  return <PluginPanel id={provider} component={component} props={{ view: layer.view, notify }} />;
}

export default function SshTerminal({
  id,
  tab,
  name,
  endpoint,
  protocol,
  parameters,
  navigation,
  sessionState,
  active,
  allowFiles,
  portal,
}: {
  id: string;
  tab: number;
  name: string;
  endpoint: string;
  protocol?: string;
  parameters?: string;
  navigation?: ReactNode;
  sessionState: (id: number, state: ConnectionState) => void;
  active: boolean;
  allowFiles: boolean;
  portal: boolean;
}) {
  const views = useOfficialPlugins().registry.featureViews?.filter((view) => view.mount === 'terminal.toolbar') ?? [];
  const shown = useRef(active),
    resume = useRef<(() => void) | undefined>(undefined);
  shown.current = active;
  const container = useRef<HTMLDivElement>(null);
  const controls = useRef<Terminal | null>(null);
  const fitView = useRef<(() => void) | null>(null);
  const [message, setMessage] = useState('正在连接…');
  const [connectionId, setConnectionId] = useState('');
  const [page, setPage] = useState<'terminal' | 'files' | 'queue'>('terminal');
  const [unread, setUnread] = useState(false);
  const filesOpen = page !== 'terminal' && allowFiles;
  const full = !!useContext(SessionToolTarget);
  const [running, setRunning] = useState(true);
  const [state, setState] = useState<ConnectionState>('connecting');
  useEffect(() => { sessionState(tab, state); }, [state, tab, sessionState]);
  const [generation, setGeneration] = useState(0);
  const [selection, setSelection] = useState(false),
    [feedback, setFeedback] = useState('');
  const [hint, setHint] = useState('');
  const position = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!running) return;
    const node = container.current!;
    function appearance() {
      const style = getComputedStyle(node);
      const token = (name: string) => style.getPropertyValue(name).trim();
      return {
        fontFamily: token('--font-mono'),
        fontSize: parseFloat(token('--code-size')) || 14,
        theme: {
          background: token('--terminal-bg') || token('--surface'),
          foreground: token('--terminal-text') || token('--text'),
          cursor: token('--accent'),
          cursorAccent: token('--surface'),
          selectionBackground: token('--selection'),
        },
      };
    }
    const terminal = new Terminal({
      allowProposedApi: true,
      cursorBlink: true,
      scrollback: 5000,
      minimumContrastRatio: 4.5,
      ...appearance(),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(node);
    controls.current = terminal;
    // Reflow can change physical line numbers. A marker follows the logical
    // line rather than forcing a user reading history back to the prompt.
    function fitVisible() {
      if (!node.offsetWidth || !node.offsetHeight) return;
      const buffer = terminal.buffer.active;
      const mark = buffer.type === 'normal' && buffer.viewportY < buffer.baseY ?
        terminal.registerMarker(buffer.viewportY - buffer.baseY - buffer.cursorY) : undefined;
      fit.fit();
      if (mark) {
        if (!mark.isDisposed) terminal.scrollToLine(mark.line);
        else { terminal.scrollToTop(); setFeedback('较早记录已超出回滚范围。'); }
        mark.dispose();
      }
    }
    fitView.current = fitVisible;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        fitVisible();
      });
    });
    observer.observe(node);
    const themeObserver = new MutationObserver((records) => {
      // Updating or rolling back a palette can replace its CSS without
      // changing the selected style or mode. Keep this session connected.
      if (
        !records.some(
          (record) =>
            record.type === 'attributes' ||
            [...record.addedNodes, ...record.removedNodes].some(
              (node) => node instanceof Element && node.id === 'installed-theme-tokens',
            ),
        )
      )
        return;
      terminal.options = appearance();
      fitVisible();
    });
    themeObserver.observe(document.head, { childList: true });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-style'] });
    const app = node.closest('.app');
    if (app) themeObserver.observe(app, { attributes: true, attributeFilter: ['style'] });
    fitVisible();
    let disposed = false,
      session = '',
      timer: ReturnType<typeof setTimeout> | undefined;
    let inputQueue: Promise<unknown> = Promise.resolve();
    const resize = terminal.onResize((size) => {
      if (session) void lanRequest('terminal-resize', { id: session, ...size }).catch(() => {});
    });
    const input = terminal.onData((text) => {
      const id = session;
      if (new TextEncoder().encode(text).length > 524288) {
        setFeedback('每次最多粘贴 512 KiB 文本');
        return;
      }
      if (id)
        inputQueue = inputQueue
          .then(() => {
            if (!disposed && session === id) return lanRequest('terminal-input', { id, text });
          })
          .catch(() => {});
    });
    const scroll = terminal.onScroll(() => {
      const buffer = terminal.buffer.active;
      if (buffer.viewportY >= buffer.baseY) setUnread(false);
    });
    const cursor = terminal.onCursorMove(() => {
      if (!position.current) return;
      const screen = terminal.buffer.active;
      position.current.textContent = `行 ${screen.baseY + screen.cursorY + 1} · 列 ${screen.cursorX + 1}`;
    });
    const selected = terminal.onSelectionChange(() => setSelection(terminal.hasSelection()));
    async function close() {
      if (session) {
        const id = session;
        session = '';
        await lanRequest('terminal-close', { id }).catch(() => {});
      }
    }
    const foreground = () => shown.current && !document.hidden;
    function wake() {
      if (!foreground() || !timer) return;
      clearTimeout(timer);
      void poll();
    }
    resume.current = wake;
    document.addEventListener('visibilitychange', wake);
    async function poll() {
      timer = undefined;
      try {
        // The desktop IPC promise wakes on stream data. Only the visible web
        // session holds an HTTP connection while idle.
        const waitMs = portal ? (foreground() ? 2000 : 0) : 10000;
        const result = await lanRequest<{ data: string; closed: boolean }>('terminal-read', { id: session, waitMs });
        if (disposed) return;
        const above = terminal.buffer.active.viewportY < terminal.buffer.active.baseY;
        if (result.data)
          await new Promise<void>((resolve) =>
            terminal.write(
              Uint8Array.from(atob(result.data), (char) => char.charCodeAt(0)),
              resolve,
            ),
          );
        if (disposed) return;
        if (result.data && above && terminal.buffer.active.viewportY < terminal.buffer.active.baseY) setUnread(true);
        if (result.closed) {
          setConnectionId('');
          setState('disconnected');
          setMessage('会话已断开');
          await close();
        } else {
          const delay = foreground() ? (result.data ? 10 : 60) : result.data ? 200 : 3000;
          timer = setTimeout(() => void poll(), delay);
        }
      } catch (error) {
        if (!disposed) {
          setConnectionId('');
          setState('failed');
          setMessage((error as Error).message);
          await close();
        }
      }
    }
    async function connect() {
      // A mount can be cleaned up in the same commit (e.g. StrictMode).
      await Promise.resolve();
      if (disposed) return;
      const connection = await lanRequest<{ id: string }>('terminal-open', { id, cols: terminal.cols, rows: terminal.rows });
      session = connection.id;
      if (disposed) {
        await close();
        return;
      }
      await lanRequest('terminal-resize', { id: session, cols: terminal.cols, rows: terminal.rows });
      // A late connection must not pull focus back from a control, another
      // session, or the host directory. Focus is handed off at mount below.
      if (!disposed) {
        setMessage('');
        setState('connected');
        setConnectionId(session);
        void poll();
      }
    }
    void connect().catch((error) => {
      if (!disposed) {
        setConnectionId('');
        setState('failed');
        setMessage(error.message);
      }
      void close();
    });
    return () => {
      disposed = true;
      resume.current = undefined;
      document.removeEventListener('visibilitychange', wake);
      clearTimeout(timer);
      void close();
      controls.current = null;
      fitView.current = null;
      observer.disconnect();
      cancelAnimationFrame(frame);
      themeObserver.disconnect();
      resize.dispose();
      input.dispose();
      selected.dispose();
      cursor.dispose();
      scroll.dispose();
      terminal.dispose();
    };
  }, [id, generation, running, portal]);
  useEffect(() => {
    if (active) {
      resume.current?.();
      if (!filesOpen) fitView.current?.();
      const panel = container.current?.closest('[data-session-panel]');
      if (document.activeElement === panel || document.activeElement === document.body) controls.current?.focus();
    }
  }, [active, generation, filesOpen]);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 4000);
    return () => clearTimeout(timer);
  }, [feedback]);
  const [filesOpened, setFilesOpened] = useState(false);
  function openPage(next: typeof page) {
    if (next !== 'terminal') setFilesOpened(true);
    setPage(next);
    if (next === 'terminal') requestAnimationFrame(() => controls.current?.focus());
  }
  const disconnect = (
    <>
      {(state === 'failed' || state === 'disconnected') && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setFeedback('');
            setSelection(false);
            setUnread(false);
            setState('connecting');
            setMessage('正在连接…');
            setGeneration((value) => value + 1);
            setRunning(true);
          }}
        >
          重新连接
        </button>
      )}
      {running && (connectionId || state === 'connecting') && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setRunning(false);
            setConnectionId('');
            setSelection(false);
            setState('disconnected');
            setMessage('会话已断开');
          }}
        >
          断开连接
        </button>
      )}
    </>
  );
  const controlsPanel = (
    <>
      <SessionToolGroup label="剪贴板">
        <button
          type="button"
          className="text-button"
          disabled={!selection}
          onClick={() =>
            void copyText(controls.current?.getSelection() || '').then(
              () => setFeedback('已复制选区'),
              () => setFeedback('复制失败'),
            )
          }
        >
          复制选区
        </button>
        <button
          type="button"
          className="text-button"
          disabled={!connectionId}
          onClick={async () => {
            const terminal = controls.current;
            try {
              const text = await readSessionClipboard();
              if (terminal && terminal === controls.current) {
                terminal.paste(text);
                terminal.focus();
              }
            } catch {
              setFeedback('请在终端内按 Ctrl+V 或 ⌘V 粘贴');
              controls.current?.focus();
            }
          }}
        >
          粘贴
        </button>
      </SessionToolGroup>
      <SessionToolGroup label="终端">
        <button
          type="button"
          className="text-button"
          onClick={() => {
            controls.current?.clear();
            controls.current?.focus();
          }}
        >
          清空显示
        </button>
      </SessionToolGroup>
    </>
  );
  return (
    <div className="lan-ssh-session" data-view={filesOpen ? page : 'terminal'}>
      <SessionTools>
        <div className="lan-terminal-message">
          {!full && navigation}
          {allowFiles && (
            <div className="lan-protocol-pages" role="group" aria-label="会话视图">
              <button className="text-button" aria-pressed={page === 'terminal'} onClick={() => openPage('terminal')}>
                终端
              </button>
              <button
                className="text-button"
                aria-pressed={page === 'files'}
                disabled={!connectionId && !filesOpened}
                onClick={() => openPage(page === 'files' ? 'terminal' : 'files')}
              >
                SFTP 文件
              </button>
              <button
                className="text-button"
                aria-pressed={page === 'queue'}
                disabled={!connectionId && !filesOpened}
                onClick={() => openPage('queue')}
              >
                传输队列
              </button>
            </div>
          )}
          {!filesOpen && protocol && (
            <small className="lan-terminal-profile">
              <strong>{protocol}</strong>
              {parameters && <code>{parameters}</code>}
            </small>
          )}
          <span role="status">
            {message || feedback || (
              <span className="lan-live-dot" title="已连接">
                <span className="sr-only">已连接</span>
              </span>
            )}
          </span>
          {!filesOpen &&
            (full ? (
              controlsPanel
            ) : (
              <ActionPopover
                label="终端工具"
                trigger={<Ellipsis size={17} />}
                className="lan-session-more"
                triggerClassName="icon-button"
                keepOpen
              >
                {controlsPanel}
              </ActionPopover>
            ))}
          {!filesOpen && running && views.length > 0 && (
            <div className="lan-terminal-extensions">
              {views.map((view) => (
                <TerminalToolbar
                  key={view.provider + '/' + view.slot + '/' + generation}
                  terminal={controls}
                  provider={view.provider}
                  component={view.component}
                  hint={setHint}
                  notify={setFeedback}
                />
              ))}
            </div>
          )}
          {full && <SessionToolGroup label="连接">{disconnect}</SessionToolGroup>}
        </div>
      </SessionTools>
      <div className="lan-terminal-content" hidden={filesOpen}>
        <div className="lan-xterm">
          {/* FitAddon reads the parent’s computed width and height, including any padding. */}
          <div className="lan-xterm-viewport" ref={container} />
        </div>
        {unread && (
          <button
            type="button"
            className="secondary-button lan-unread"
            onClick={() => {
              controls.current?.scrollToBottom();
              setUnread(false);
              controls.current?.focus();
            }}
          >
            有新输出 · 回到底部
          </button>
        )}
      </div>
      {allowFiles && filesOpened && (
        <div className="lan-ssh-files" hidden={!filesOpen}>
          <SftpWorkbench session={connectionId} portal={portal} name={name} queueOnly={page === 'queue'} />
        </div>
      )}
      {!full && (
        <footer className="lan-session-footer">
          <code title={endpoint}>{endpoint}</code>
          {!filesOpen && (
            <>
              <span>UTF-8</span>
              <span ref={position} className="lan-terminal-position" />
              {hint && <span className="lan-key-help">{hint}</span>}
            </>
          )}
          <span className="lan-stop-action">{disconnect}</span>
        </footer>
      )}
    </div>
  );
}
