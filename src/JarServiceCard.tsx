import type { ReactNode, Ref } from 'react';
import { Blocks, Ellipsis, Layers, Play, Server, Square, SquareTerminal, Terminal } from 'lucide-react';
import FloatingDetails from './FloatingDetails';
import { runtimeLabels, serviceDuration, serviceStates, serviceExitTime, serviceMemoryReading } from './jar-presentation';
import type { JarCommand, JarInstance, JarStatus } from './jar-api';

const serviceIcons = { jar: Server, npm: Layers, program: Blocks, script: SquareTerminal };

function Readings({ status }: { status?: JarStatus }) {
  if (!status || status.state === 'unknown') return <div className="jar-summary-text">
    <span>{!status ? '正在获取进程状态…' : status.detail}</span>
  </div>;
  if (status.state !== 'running') {
    const time = serviceExitTime(status.exitedAt);
    const reason = status.exitCode != null
      ? '退出码 ' + status.exitCode + (status.exitCode === 0 ? ' · 正常结束' : '')
      : status.exitSignal ? '退出信号 ' + status.exitSignal : '未记录退出码';
    return <div className="jar-summary-text">
      <div>
        <span>上次退出</span>
        {time ? <time dateTime={status.exitedAt} title={new Date(status.exitedAt!).toLocaleString()}>{time}</time> : <span>时间未记录</span>}
      </div>
      <span>{reason}{status.fileMissing ? ' · 服务入口缺失' : status.state === 'exited' && status.exitCode !== 0 ? ' · 请查看输出' : ''}</span>
    </div>;
  }
  const { label, meter, hint } = serviceMemoryReading(status);
  return <div className="jar-readings">
    <div title="CPU 按采样间隔计算，多核进程可超过 100%">
      <span>CPU</span><b>{status.cpu == null ? '采样中' : Number(status.cpu.toFixed(1)) + '%'}</b>
      {status.cpu != null && <meter min={0} max={100} value={Math.min(100, status.cpu)} aria-label="CPU 占单核的比例"/>}
    </div>
    <div title={hint}>
      <span>内存</span>
      <b>{label}</b>
      {meter && <meter min={0} {...meter} aria-label="进程常驻内存与控制组共享硬上限对照" aria-valuetext={label}/>}
    </div>
  </div>;
}

export default function JarServiceCard({
  item, status, host, active, linked, cardRef, canStop, canStart, command, output, selection, outcome, children,
}: {
  item: JarInstance; status?: JarStatus; host: string; active: boolean; linked: boolean;
  cardRef?: Ref<HTMLElement>; canStop: boolean; canStart: boolean;
  command: (action: JarCommand) => void; output?: () => void; selection?: ReactNode; outcome?: ReactNode; children: ReactNode;
}) {
  const kind = item.kind || 'jar', Icon = serviceIcons[kind];
  const stop = status?.state === 'running' || status?.supervision?.active || status?.canStopGroup;
  const action = item.logMode === 'console' ? '控制台' : '日志';
  const warning = status?.fileMissing ? '入口缺失' : status?.supervision?.logError ? '日志异常'
    : status?.health?.state === 'unhealthy' ? '业务检查未通过' : '';
  return <article className="jar-instance" ref={cardRef} data-linked={linked || undefined} tabIndex={-1}
    data-service-id={item.id} aria-label={host + ' · ' + item.name}>
    <header className="jar-instance-title">
      {selection}
      <span className="jar-symbol" data-kind={kind}><Icon size={18} aria-hidden/></span>
      <h2 title={item.name}>{item.name}</h2>
      <span className={'jar-status ' + (warning ? 'unknown' : status?.state ?? '')} title={status?.detail}>
        {status ? serviceStates[status.state] : '待检测'}{warning && ' · ' + warning}
      </span>
    </header>
    {outcome || <Readings status={status}/>}
    <footer>
      <span className="jar-runtime-label">
        {runtimeLabels[kind]}<span aria-hidden> · </span>
        {status?.supervision?.state === 'backoff' ? '等待重试 ' + status.supervision.attempts + '/' + item.restart.maxRetries : status?.state === 'running'
          ? serviceDuration(status.uptime) : !status || status.state === 'unknown' ? '待检测' : '待启动'}
      </span>
      <div className="jar-row-actions">
        {output && <button className="text-button" disabled={!active} data-service-output={item.id}
          title={action} aria-label={'输出 · ' + item.name + ' · ' + action} aria-haspopup="dialog" onClick={output}>
          <Terminal size={15}/>输出
        </button>}
        {stop ? <button className="secondary-button" disabled={!canStop} onClick={() => command('stop')}>
          <Square size={13}/>停止
        </button> : <button className="secondary-button jar-primary" disabled={!canStart} onClick={() => command('start')}>
          <Play size={14}/>启动
        </button>}
        <FloatingDetails className="jar-advanced" panelTitle={item.name + ' · 更多操作与运行详情'}>
          <summary title="更多操作与运行详情" aria-label={item.name + ' · 更多操作与运行详情'}><Ellipsis size={17}/></summary>
          {children}
        </FloatingDetails>
      </div>
    </footer>
  </article>;
}
