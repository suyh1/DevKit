import { useEffect, useLayoutEffect, useRef, useState, memo, type ReactNode } from 'react';
import {
  ArrowDown,
  Copy,
  Download,
  Ellipsis,
  Eraser,
  ExternalLink,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  WrapText,
  X,
  Grip,
} from 'lucide-react';
import { readLiveLog, canExportLogs, type LogSource, type LogRead, type LogCursor } from './logs-api';
import { logWindow, nextLogDelay, readLogBurst } from './live-log';
import { addedLogLines, logStem } from './log-layout';
import { copyText } from './motion-primitives';
import { RelatedLink } from './related-workspaces';
import { ResourceLink, workspaceHash } from './workspace-links';
import { LogHistory } from './LogHistory';
import ActionPopover from './ActionPopover';

type Stream = LogRead & { text: string; notice?: string; appended?: string; received?: number };
type LogView = { source: () => Promise<LogSource>; read: (cursor: LogCursor | null) => Promise<LogRead> };
declare global {
  interface Window {
    devkitLogView?: LogView;
  }
}

const LogText = memo(function LogText({ text }: { text: string }) {
  // Keep large files as text nodes. Highlight just the most recent 1200
  // rows without inserting markup in the text copied from the viewport.
  let start = text.length;
  for (let i = 0; i < 1201 && start > 0; i++) start = text.lastIndexOf('\n', start - 1);
  start = Math.max(0, start + Number(start >= 0 && text[start] === '\n'));
  const children: ReactNode[] = [text.slice(0, start)];
  const tail = text.slice(start);
  let end = 0;
  for (const match of tail.matchAll(
    /^(?:(?:\d{4}-\d{2}-\d{2}[T ])?\d\d:\d\d:\d\d(?:[.,]\d+)?|(?:\[[^\]\r\n]{1,30}\]))|\b(?:INFO|DEBUG|WARN(?:ING)?|ERROR|FATAL|CRIT|TRACE)\b/gm,
  )) {
    if (children.length > 6000) break;
    children.push(tail.slice(end, match.index));
    const value = match[0];
    children.push(
      <span key={match.index} data-level={/^[A-Z]/.test(value) ? value : 'time'}>
        {value}
      </span>,
    );
    end = match.index + value.length;
  }
  children.push(tail.slice(end));
  return <>{children}</>;
});

export default function LogPane({
  active,
  waiting,
  source,
  focused,
  tracking,
  refreshSeconds,
  query,
  regex,
  level,
  redact,
  exportLog,
  close,
  visible,
  maximize,
  maximized,
  onFocus,
  detached = false,
}: {
  active: boolean;
  waiting: boolean;
  source: LogSource;
  focused: boolean;
  tracking: boolean;
  refreshSeconds: number;
  query: string;
  regex: boolean;
  level: string;
  redact: boolean;
  exportLog?: (snapshot?: string) => void;
  close: () => void;
  visible: boolean;
  maximize?: () => void;
  maximized?: boolean;
  onFocus?: () => void;
  detached?: boolean;
}) {
  const [history, setHistory] = useState(false);
  const [readingAbove, setReadingAbove] = useState(false);
  const filter = useRef<{ worker: Worker; options?: string; input: string; busy?: boolean } | undefined>(undefined);
  const previousTop = useRef(0);
  const [wrap, setWrap] = useState(false);
  const [baseline, setBaseline] = useState(0);
  const [dimensions, setDimensions] = useState('');
  const anchor = useRef<{ node: Node; offset: number; top: number } | undefined>(undefined);
  const previousView = useRef(new Map<string, { top: number; left: number }>());
  const previousKey = useRef('');
  const previousLeft = useRef(0);
  const file = source.path.split(/[\\/]+/).at(-1);

  function stopFilter() {
    filter.current?.worker.terminate();
    filter.current = undefined;
  }
  useEffect(() => stopFilter, []);
  useEffect(() => {
    if (!active) setHistory(false);
  }, [active]);
  const [stream, setStream] = useState<Stream>();
  const [renderedOptions, setRenderedOptions] = useState('');
  const options = JSON.stringify([query, !!query && regex, level, redact]);
  const updating = waiting || renderedOptions !== options;
  const [filtered, setFiltered] = useState(''),
    [filterError, setFilterError] = useState(''),
    [follow, setFollow] = useState(true),
    [notice, setNotice] = useState('');
  const output = useRef<HTMLPreElement>(null);
  const cursor = useRef<LogCursor | null>(null);
  useEffect(() => {
    if (!tracking) return;
    const controller = new AbortController(),
      id = source.id;
    let timer: ReturnType<typeof setTimeout>;
    const active = () => !controller.signal.aborted && !document.hidden;
    async function read() {
      // Do not keep replacing a slow regexp worker before its timeout fires.
      if (active() && filter.current?.busy) {
        timer = setTimeout(read, 100);
        return;
      }
      const { item, error, catchUp } = await readLogBurst(
        cursor.current,
        (position) =>
          window.devkitLogView ? window.devkitLogView.read(position) : readLiveLog(id, position, !redact, controller.signal),
        active,
      );
      if (controller.signal.aborted) return;
      if (item) cursor.current = item.cursor ?? null;
      if (item || error)
        setStream((old) => {
          if (!item) return { ...old, id, error, text: old?.text || '' };
          const content = (item.reset ? '' : old?.text || '') + (item.text || ''),
            clipped = content.length > 262144;
          const received = (old?.received || 0) + addedLogLines(item.reset ? '' : old?.text || '', item.text || '');
          return {
            ...item,
            error,
            received,
            text: logWindow(content),
            appended: item.reset ? undefined : item.text,
            notice: clipped
              ? '本页最多保留 256 Ki 字符，较早内容已丢弃。'
              : item.reset && old?.cursor
                ? '文件被替换、截断或应用已重启，已开始新的输出段。'
                : item.truncated
                  ? '仅加载来源最近的有界日志，较早内容未载入。'
                  : item.available === false
                    ? '控制台尚未运行，等待主机输出。'
                    : old?.notice,
          };
        });
      timer = setTimeout(read, nextLogDelay(refreshSeconds, catchUp && active()));
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [tracking, source.id, redact, refreshSeconds]);
  function clear() {
    previousView.current.clear();
    setBaseline(stream?.received || 0);
    setFiltered('');
    setNotice('');
    setStream((old) => ({ id: source.id, ...old, text: '', notice: '仅清空此窗显示，接收游标保留。' }));
  }
  useEffect(() => {
    const text = stream?.text || '';
    if (!active || !text || (!query && level === 'all' && !redact)) {
      stopFilter();
      if (active) {
        setRenderedOptions(options);
        setFiltered(text);
        setFilterError('');
      }
      return;
    }
    const current = (filter.current ??= {
      worker: new Worker(new URL('./logs-filter.worker.ts', import.meta.url), { type: 'module' }),
      input: '',
    });
    const { worker, input } = current;
    current.busy = true;
    const addition = stream?.appended;
    const drop = input.length + (addition?.length ?? 0) - text.length;
    const delta =
      current.options === options &&
      addition !== undefined &&
      drop >= 0 &&
      drop <= input.length &&
      input.slice(drop) + addition === text;
    let pending = true;
    function fail(message: string) {
      if (!pending) return;
      pending = false;
      clearTimeout(timer);
      stopFilter();
      setFilterError(message);
      setRenderedOptions(options);
    }
    const timer = setTimeout(() => fail('筛选运行超时，请简化正则表达式。'), 750);
    worker.onmessage = ({ data }: MessageEvent<{ text: string; append: boolean; error?: string }>) => {
      if (!pending) return;
      if (data.error) {
        fail('筛选表达式无效：' + data.error);
        return;
      }
      pending = false;
      clearTimeout(timer);
      current.options = options;
      current.input = text;
      current.busy = false;
      setFilterError('');
      setRenderedOptions(options);
      setFiltered((previous) => (data.append ? previous + data.text : data.text));
    };
    worker.onerror = () => fail('筛选器未能启动，请刷新页面重试。');
    worker.postMessage({ text: delta ? addition : text, drop: delta ? drop : undefined, query, regex, level, redact });
    return () => {
      clearTimeout(timer);
      // Do not queue behind a superseded (potentially pathological) regexp.
      if (pending) {
        pending = false;
        stopFilter();
      }
    };
  }, [active, stream?.text, query, regex, level, redact]);
  const holding = readingAbove || !follow;
  const pending = holding ? Math.max(0, (stream?.received || 0) - baseline) : 0;
  const canHistory = source.mode === 'file' && !!source.path && !source.hostId && !detached;
  function pauseView() {
    if (!holding) setBaseline(stream?.received || 0);
    setFollow(false);
    setReadingAbove(false);
    remember();
  }
  function resume() {
    setFollow(true);
    setReadingAbove(false);
    setNotice('');
    if (output.current) {
      output.current.scrollTop = output.current.scrollHeight;
      previousTop.current = output.current.scrollTop;
    }
  }
  // Capture a point on the visible line before wrapping changes geometry.
  function remember() {
    const pre = output.current;
    if (!pre || !pre.clientWidth) return;
    previousTop.current = pre.scrollTop;
    previousLeft.current = pre.scrollLeft;
    const box = pre.getBoundingClientRect();
    const range = document.caretRangeFromPoint?.(box.left + 18, box.top + 15);
    if (range && pre.contains(range.startContainer)) {
      anchor.current = {
        node: range.startContainer,
        offset: range.startOffset,
        top: range.getBoundingClientRect().top - box.top,
      };
    }
  }
  useLayoutEffect(() => {
    const pre = output.current;
    if (!pre || !visible || !active) return;
    const observer = new ResizeObserver(() => {
      if (!pre.clientWidth) return;
      setDimensions(`${pre.clientWidth} × ${pre.clientHeight}`);
      const point = anchor.current;
      if (!holding) pre.scrollTop = pre.scrollHeight;
      else if (
        point &&
        pre.contains(point.node) &&
        point.node.nodeType === Node.TEXT_NODE &&
        point.offset <= (point.node.textContent?.length || 0)
      ) {
        const range = document.createRange();
        range.setStart(point.node, point.offset);
        range.collapse(true);
        pre.scrollTop += range.getBoundingClientRect().top - pre.getBoundingClientRect().top - point.top;
      } else pre.scrollTop = previousTop.current;
      previousTop.current = pre.scrollTop;
    });
    observer.observe(pre);
    return () => observer.disconnect();
  }, [active, holding, visible, wrap]);
  useLayoutEffect(() => {
    const pre = output.current;
    if (!pre || !visible || !active || updating || filterError) return;
    if (!holding) {
      pre.scrollTop = pre.scrollHeight;
    } else if (previousKey.current !== options) {
      const views = previousView.current;
      views.set(previousKey.current, { top: previousTop.current, left: previousLeft.current });
      if (views.size > 10) views.delete(views.keys().next().value!);
      const point = views.get(options);
      pre.scrollTop = point?.top || 0;
      pre.scrollLeft = point?.left || 0;
    } else if (holding && pre.scrollTop === 0 && previousTop.current > 0) pre.scrollTop = previousTop.current;
    previousTop.current = pre.scrollTop;
    previousKey.current = options;
  }, [filtered, holding, visible, active, options, updating, filterError]);
  async function separate() {
    try {
      if (window.devkitLogs) {
        const result = (await window.devkitLogs.request('open-window', { id: source.id })) as { error?: string };
        if (result.error) throw Error(result.error);
      } else window.open(workspaceHash('logs', source.id), '_blank', 'noopener,noreferrer');
    } catch (e) {
      setNotice((e as Error).message);
    }
  }
  const label = redact ? '已脱敏' : '原始内容';
  const title = holding ? '继续跟随此窗' : '暂停此窗滚动，仍接收日志';
  const lines = filtered ? filtered.split('\n').length - Number(filtered.endsWith('\n')) : 0;
  return (
    <section
      className="log-pane"
      aria-label={source.name}
      data-focused={focused}
      hidden={!visible}
      onFocus={onFocus}
      onPointerDown={onFocus}
    >
      <header>
        <div className="log-pane-title" title={[source.hostName, source.name, source.path].filter(Boolean).join(' · ')}>
          <Radio size={15} data-live={tracking && !holding && !stream?.error} />
          <strong>{source.hostName && source.hostName + ' · '}{logStem(source.name)}</strong>
          <small>{file || (source.mode === 'console' ? '控制台' : '来源不可用')}</small>
        </div>
        <button
          type="button"
          className="log-follow"
          aria-label={`${title} ${source.name}`}
          aria-pressed={!holding}
          title={title + ' · 只影响本窗滚动，仍可接收新行'}
          onClick={holding ? resume : pauseView}
        >
          {holding ? <Play size={14} /> : <Pause size={14} />}
          <span>{holding ? '暂停跟随' : '跟随'}</span>
        </button>
        {maximize && (
          <button
            type="button"
            aria-label={`${maximized ? '恢复分窗' : '放大'} ${source.name}`}
            onClick={maximize}
            title={maximized ? '恢复分窗' : '放大日志窗'}
          >
            {maximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        )}
        <ActionPopover
          label={`管理日志 ${source.name}`}
          className="log-pane-menu"
          triggerClassName="icon-button"
          trigger={<Ellipsis size={16} />}
        >
          <strong>{source.name}</strong>
          <small>
            {source.hostName || (window.devkitLogs ? '本机' : '共享主机')} · {stream?.checkedAt ? new Date(stream.checkedAt).toLocaleString() : '尚未读取'}
            {source.path && <code>{source.path}</code>}
          </small>
          {canHistory && (
            <button className="text-button log-history-open" onClick={() => setHistory(true)}>
              查历史
            </button>
          )}
          <button
            className="text-button"
            aria-pressed={wrap}
            onClick={() => {
              remember();
              setWrap(!wrap);
            }}
          >
            <WrapText size={14} />
            {wrap ? '取消折行' : '自动折行'}
          </button>
          <button className="text-button" title="回到底部" onClick={resume}>
            <ArrowDown size={14} />
            回到底部
          </button>
          <button className="text-button" title="清空此窗显示" onClick={clear}>
            <Eraser size={14} />
            清空此窗显示
          </button>
          <button
            className="text-button"
            title={updating ? '正在更新筛选…' : `复制筛选结果（${label}）`}
            aria-label={`复制筛选结果 ${source.name}（${label}）`}
            disabled={updating || !!filterError || !filtered}
            onClick={() => {
              void copyText(filtered)
                .then(() => setNotice('已复制当前筛选内容。'))
                .catch((error) => setNotice(error.message));
            }}
          >
            <Copy size={14} />
            复制筛选结果 · {label}
          </button>
          {exportLog && canExportLogs() && (
            <>
              <button
                type="button"
                className="text-button"
                aria-label={'另存当前筛选结果 ' + source.name + ' ' + lines + ' 行 ' + label}
                disabled={updating || !!filterError || !filtered}
                onClick={() => exportLog(filtered)}
              >
                <Download size={14} />
                另存当前筛选结果
                <small>
                  {updating ? '正在更新筛选…' : lines + ' 行'} · {label}
                </small>
              </button>
              <button
                className="text-button"
                title="导出近期内容（不应用筛选）"
                aria-label={`导出近期内容 ${source.name}（不应用筛选，${label}）`}
                onClick={() => exportLog()}
              >
                <Download size={14} />
                重新读取近期日志
                <small>
                  不应用筛选 · {source.mode === 'file' ? '最多 1 MiB' : '控制台近期输出'} · {label}
                </small>
              </button>
            </>
          )}
          {!detached && (
            <>
              <button className="text-button" onClick={() => void separate()}>
                <ExternalLink size={14} />
                独立日志窗 · 脱敏
              </button>
              {source.instanceId && (
                <RelatedLink page={source.kind} id={source.instanceId}>
                  {source.kind === 'jar' ? '查看应用服务' : '查看 Nginx 实例'}
                </RelatedLink>
              )}
              {source.hostId && (
                <RelatedLink page="lan-hosts" id={source.hostId}>
                  查看主机档案
                </RelatedLink>
              )}
            </>
          )}
          <button className="text-button" aria-label={`关闭 ${source.name}`} onClick={close}>
            <X size={14} />
            关闭此窗
          </button>
        </ActionPopover>
      </header>
      {active && history && canHistory && <LogHistory source={source} close={() => setHistory(false)} />}
      {(stream?.error || filterError) && (
        <p className="log-pane-error" role="alert">
          {stream?.error || filterError}
          {stream?.error && stream?.text && ' 当前保留上次内容，状态可能已过期。'}
        </p>
      )}
      <pre
        aria-busy={updating}
        ref={output}
        data-wrap={wrap}
        aria-label={`${source.name} 日志内容`}
        onScroll={(e) => {
          const pre = e.currentTarget;
          if (!pre.clientHeight || updating || filterError) return;
          if (follow && pre.scrollHeight - pre.clientHeight - pre.scrollTop < 4) setReadingAbove(false);
          else if (follow && pre.scrollTop < previousTop.current && !readingAbove) {
            setBaseline(stream?.received || 0);
            setReadingAbove(true);
          }
          remember();
        }}
        tabIndex={0}
      >
        <LogText
          text={
            filterError
              ? ''
              : filtered ||
                (stream ? '暂无匹配的日志行。' : !source.instanceId ? '来源不可用，请重新选择。' : !tracking ? '接收已暂停，继续接收后重新读取。' : '正在连接来源…')
          }
        />
      </pre>
      <footer>
        <span className="log-pane-status" role="status" title={notice || stream?.notice}>
          {!tracking ? '已暂停接收' : stream?.more && !stream.error ? '还有未读日志。' : notice || stream?.notice || label}
        </span>
        {holding && (
          <button className="log-return" onClick={resume} title="回到底部并继续跟随 · 新增数为接收到的行数">
            <ArrowDown size={13} />
            {pending ? `新增 ${pending} 行` : '回到底部'}
          </button>
        )}
        {!detached && <ResourceLink page="logs" id={source.id} compact />}
        <small title="日志视口尺寸">
          <Grip size={13} />
          {dimensions}
        </small>
      </footer>
    </section>
  );
}
