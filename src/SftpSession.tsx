import { SessionTools, SessionToolGroup } from './SessionDock';
import { useContext, useEffect, useState } from 'react';
import { useConfirmation } from './Confirmation';
import { SessionTransfers } from './session-transfers';
import { lanRequest } from './lan-api';
import SftpWorkbench from './SftpWorkbench';
import SftpPanel from './SftpPanel';

export default function SftpSession({
  id,
  tab,
  sessionState,
  name,
  portal,
  label = 'SFTP',
}: {
  tab: number;
  sessionState: (id: number, connected: boolean) => void;
  name: string;
  label?: string;
  id: string;
  portal: boolean;
}) {
  const [session, setSession] = useState(''),
    [running, setRunning] = useState(true);
  useEffect(() => {
    sessionState(tab, !!session);
  }, [sessionState, tab, session]);
  const [workbench, setWorkbench] = useState<{ preview: boolean }>();
  const transfers = useContext(SessionTransfers);
  const confirm = useConfirmation();
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!running) return;
    let disposed = false,
      connection = '',
      timer: ReturnType<typeof setTimeout>;
    const close = () => {
      if (connection) void lanRequest('terminal-close', { id: connection }).catch(() => {});
    };
    function failed(error: Error) {
      if (!disposed) {
        setStatus(error.message);
        setSession('');
        setRunning(false);
      }
    }
    async function check() {
      try {
        const state = await lanRequest<{ closed: boolean }>('file-status', { id: connection });
        if (disposed) return;
        if (state.closed) throw new Error(label + ' 已断开');
        timer = setTimeout(check, 10000);
      } catch (error) {
        failed(error as Error);
      }
    }
    setSession('');
    setStatus('正在连接 ' + label + '…');
    async function connect() {
      // A mount can be cleaned up in the same commit (e.g. StrictMode).
      await Promise.resolve();
      if (disposed) return;
      const result = await lanRequest<{ id: string; workbench?: { preview: boolean } }>('file-open', { id });
      connection = result.id;
      if (disposed) {
        close();
        return;
      }
      setSession(connection);
      setWorkbench(result.workbench);
      setStatus(label + ' 已连接');
      void check();
    }
    void connect().catch(failed);
    return () => {
      disposed = true;
      clearTimeout(timer);
      close();
    };
  }, [id, running, label]);
  return (
    <div className="lan-file-session">
      <SessionTools>
        <div className="lan-terminal-message">
          <span role="status">{status}</span>
          <SessionToolGroup label="连接">
            <button
              className="text-button"
              onClick={async () => {
                if (running) {
                  const summary = transfers?.summaries.get(tab);
                  if (summary && !workbench && !(await confirm({
                    title: `断开 ${name} 的连接？`,
                    detail: `${summary}。断开会中止传输并清空当前队列。`,
                    confirm: '取消传输并断开',
                    cancel: '保留连接',
                  }))) return;
                  setStatus('已断开连接');
                  setSession('');
                }
                setRunning(!running);
              }}
            >
              {running ? '断开连接' : '重新连接'}
            </button>
          </SessionToolGroup>
        </div>
      </SessionTools>
      {workbench ? (
        <SftpWorkbench
          name={name}
          session={running ? session : ''}
          portal={portal}
          label={label}
          canPreview={workbench.preview}
        />
      ) : (
        running && session && <SftpPanel name={name} label={label} key={session} session={session} portal={portal} />
      )}
    </div>
  );
}
