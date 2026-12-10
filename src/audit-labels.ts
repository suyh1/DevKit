import { workspaceModules } from './catalog';

const actions: Record<string, string> = {
  'session.login': '登录共享工作台',
  'session.logout': '退出共享工作台',
  'visitor.update': '更新访客权限',
  'configs.download': '下载工作台配置备份',
};
const operations: Record<string, string> = {
  save: '保存', create: '新建', upsert: '保存', remove: '删除', backup: '备份', restore: '恢复',
  start: '启动', stop: '停止', export: '导出', download: '下载', toggle: '切换启用状态',
  send: '发送请求', command: '运行命令', run: '执行脚本', 'run-now': '立即执行任务',
  reveal: '查看敏感值', 'export-secrets': '导出敏感值', 'restore-revision': '恢复历史版本',
  'save-to-knowledge': '写入团队知识库', 'save-to-mock': '转存为模拟接口',
  capture: '采集故障快照', scan: '采集环境基线', 'apply-hosts': '写入系统 Hosts',
  'kill-port': '终止端口进程', 'replace-finish': '替换服务文件', 'apply-draft': '应用配置草稿',
};

export function auditAction(code: string) {
  if (actions[code]) return actions[code];
  const [module, operation] = code.split('.');
  const section = workspaceModules.find(item => item.id === module)?.name;
  return [section, operations[operation] || '工作台操作'].filter(Boolean).join(' · ');
}

export const auditOutcome = (value: string) =>
  ({ ok: '成功', success: '成功', failed: '失败', denied: '已拒绝', revoked: '会话撤销' })[value] || '未知结果';
