import FloatingDetails from './FloatingDetails';
import type { NginxApply, NginxReloadState } from './nginx-api';

export type NginxOutput = { ok: boolean; conclusion?: string; command: string; output: string; reloadState?: NginxReloadState };

export function NginxCommandOutput({ output }: { output: NginxOutput }) {
  const conclusion =
    output.conclusion ||
    (output.reloadState === 'unconfirmed'
      ? '已发送重载信号 · 生效待确认'
      : !output.ok
        ? '命令未完成'
        : output.command === '检查草稿'
          ? '草稿检查通过 · 未应用'
          : output.command === '重载实例'
            ? '已核对重载结果'
            : output.command === '恢复磁盘文件'
              ? '磁盘已恢复 · 进程待核对'
              : '命令执行成功');
  return (
    <FloatingDetails className={`ng-output ${output.ok ? 'success' : 'failure'}`} panelTitle="查看执行详情">
      <summary>
        {conclusion}
        <small>查看执行详情</small>
      </summary>
      <div className="ng-output-body">
        <strong>{conclusion}</strong>
        <code>{output.command}</code>
        <pre>{output.output || '无输出'}</pre>
      </div>
    </FloatingDetails>
  );
}

export function NginxEffects({ items, restore }: { items: NginxApply['affected']; restore?: boolean }) {
  return (
    <div className="ng-effects">
      {[true, false].map((running) => {
        const group = items.filter((item) => (item.state === 'running') === running);
        if (!group.length) return null;
        return (
          <section key={String(running)}>
            <strong>{running ? '发送重载信号' : restore ? '已停止' : '仅更新文件'}</strong>
            {group.map((item) => (
              <div key={item.id}>
                {item.name} · {running ? (item.pid ? `PID ${item.pid} · ` : '') + '检查配置并重载' : '保持停止'}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
