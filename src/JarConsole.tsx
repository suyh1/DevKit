import { TextInput } from './TextControl';
import { useEffect, useRef, useState } from 'react';
import { Copy, Search, Square } from 'lucide-react';
import { jarRequest, newJarClientId } from './jar-api';
import type { JarConsoleSnapshot } from './jar-api';
import { canOperateJar } from './workspace-remote';
import { copyText } from './motion-primitives';
import { useConfirmation } from './Confirmation';

export default function JarConsole({ id, name, active, stop, control = canOperateJar() }: { id: string; name: string; active: boolean; stop: () => void; control?: boolean }) {
  const clientId = useRef(newJarClientId()), position = useRef<{ cursor: number; generation?: string }>({ cursor: 0 });
  const [snapshot, setSnapshot] = useState<JarConsoleSnapshot | null>(null), [text, setText] = useState(''), [input, setInput] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [connectionError, setConnectionError] = useState(''), [notice, setNotice] = useState(''), [query, setQuery] = useState(''), [follow, setFollow] = useState(true);
  const [history, setHistory] = useState<string>();
  const visibleText = history ?? text;
  function toggleFollow(enabled: boolean) {
    setFollow(enabled);
    setHistory(enabled ? undefined : visibleText);
  }
  const output = useRef<HTMLPreElement>(null), confirm = useConfirmation();
  const payload = () => ({ id, clientId: clientId.current, ...position.current });
  async function task(action: () => Promise<void>) { setBusy(true); setError(''); try { await action(); } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); } }
  useEffect(() => {
    if (!active) return;
    let disposed = false, timer: ReturnType<typeof setTimeout>;
    async function read() {
      let next = 750;
      if (document.hidden) { if (!disposed) timer = setTimeout(() => void read(), 1000); return; }
      try {
        const result = await jarRequest<JarConsoleSnapshot>('console-read', payload());
        if (disposed) return;
        setConnectionError('');
        setSnapshot(result);
        if (result.available) {
          if (result.reset) { setText(result.text || ''); if (position.current.generation && position.current.generation !== result.generation) { setInput(''); setHistory(undefined); setNotice('应用已重新启动，输出与输入控制权已重置。'); } }
          else if (result.text) setText(current => (current + result.text).slice(-1024 * 1024));
          if (result.truncated) setNotice('部分旧输出已超出缓冲上限，当前显示仍保留的内容。');
          position.current = { cursor: result.cursor || 0, generation: result.generation };
          if ((result.cursor || 0) < (result.end || 0)) next = 40;
        }
      } catch (failure) { if (!disposed) setConnectionError((failure as Error).message); next = 3000; }
      finally { if (!disposed) timer = setTimeout(() => void read(), next); }
    }
    void read();
    return () => { disposed = true; clearTimeout(timer); void jarRequest('console-release', payload()).catch(() => {}); };
  }, [active, id, control]);
  useEffect(() => { if (follow && output.current) output.current.scrollTop = output.current.scrollHeight; }, [text, follow, query]);
  const matches = query ? visibleText.split('\n').filter(line => line.toLowerCase().includes(query.toLowerCase())).join('\n') : visibleText;
  return <section className="jar-log jar-console" aria-label={`${name} 应用控制台`}>
    <div className="jar-toolbar"><label className="jar-search"><Search size={14} /><TextInput embedded aria-label="搜索控制台输出" value={query} onChange={event => setQuery(event.target.value)} placeholder="筛选当前输出行" /></label><div className="jar-actions">
      <label className="jar-auto"><input role="switch" className="liquid-toggle" type="checkbox" checked={follow} onChange={event => toggleFollow(event.target.checked)} />自动滚动</label>
      {history !== undefined && <small className="jar-paused" role="status">{text === history ? '已暂停跟随' : '有新记录'}</small>}
      <button className="text-button" onClick={() => { toggleFollow(true); if (output.current) output.current.scrollTop = output.current.scrollHeight; }}>回到底部</button>
      <button className="text-button" onClick={() => { setText(''); setHistory(undefined); setNotice('仅清空本页显示，不影响其他查看者。'); }}>清空显示</button>
      <button className="text-button" onClick={() => void task(async () => { await copyText(matches); setNotice('已复制控制台输出。'); })}><Copy size={14} />复制输出</button>
    </div></div>
    {(error || connectionError) && <p className="jar-error" role="alert">{error || connectionError}</p>}{notice && <p className="jar-help" role="status">{notice}</p>}
    <pre ref={output} tabIndex={0} data-modal-focus aria-label="控制台输出" onScroll={event => {
      const el = event.currentTarget;
      if (follow && el.scrollHeight - el.clientHeight - el.scrollTop > 4) toggleFollow(false);
    }}>{matches || (!snapshot ? '正在连接控制台…' : snapshot.available ? '等待应用输出…' : '控制台尚未运行。请选择 console 模式启动应用。')}</pre>
    <div className="jar-console-control"><span>{snapshot?.lease ? snapshot.lease.mine ? '你持有输入控制权' : `输入控制者：${snapshot.lease.label}` : '当前无人控制输入'}</span>
      <button className="secondary-button" disabled={busy || !control || !snapshot?.inputOpen} onClick={() => void task(async () => {
        if (snapshot?.lease?.mine) { await jarRequest('console-release', payload()); setSnapshot(current => current && ({ ...current, lease: null })); }
        else { const result = await jarRequest<{ lease: JarConsoleSnapshot['lease'] }>('console-claim', payload()); setSnapshot(current => current && ({ ...current, lease: result.lease })); }
      })}>{snapshot?.lease?.mine ? '释放输入控制权' : '取得输入控制权'}</button>
      <button className="text-button jar-danger" disabled={busy || !control || !snapshot?.available} onClick={stop}><Square size={14} />停止应用</button>
    </div>
    <form className="jar-console-input" onSubmit={event => { event.preventDefault(); void task(async () => { await jarRequest('console-input', { ...payload(), text: input }); setInput(''); }); }}>
      <TextInput aria-label="发送给服务的输入" maxLength={4096} placeholder={control ? '应用输入，每次发送一行；不会执行系统 Shell' : '只读访问，未授予控制台输入权限'} value={input} disabled={busy || !control || !snapshot?.lease?.mine || !snapshot?.inputOpen} onChange={event => setInput(event.target.value)} />
      <button className="run-button" disabled={busy || !control || !snapshot?.lease?.mine || !snapshot?.inputOpen} type="submit">发送</button>
      <button className="text-button" disabled={busy || !control || !snapshot?.lease?.mine || !snapshot?.inputOpen} type="button" onClick={() => void (async () => { if (await confirm({ title: '结束此应用的标准输入？', detail: <><strong>{name}</strong><p>发送 EOF 只结束输入，应用可继续运行。应用本身也可能在读到 EOF 后退出。</p><p>重新启动应用后才能再次输入。</p></>, confirm: '结束输入' })) await task(async () => { await jarRequest('console-eof', payload()); setSnapshot(current => current && ({ ...current, inputOpen: false, lease: null })); }); })()}>结束输入</button>
    </form>
    <details className="jar-help"><summary>输入控制权与输出保留范围</summary><p>关闭控制台后服务继续运行，输入控制权随视图关闭释放。断线或停止查看 20 秒后也会释放。UTF-8 标准输入输出最多在内存中保留 1 Mi 字符。多人可同步查看，不提供 PTY 或全屏终端。</p></details>
  </section>;
}
