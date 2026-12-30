import { workspaceModules } from './catalog';
import { entryRoute } from './entry-routes';
import { officialPluginStore } from './official-plugins';

const actions: Record<string, string> = {
  'session.login': '登录共享工作台',
  'session.logout': '退出共享工作台',
  'password.remote-admin': '通用口令完整远程管理',
  'visitor.remote-admin': '访客完整远程管理',
  'visitor.update': '更新访客权限',
  'projects.scope-migration': '保存原项目授权快照',
  'configs.download': '下载工作台配置备份',
};
const operations: Record<string, string> = {
  save: '保存', create: '新建', upsert: '保存', remove: '删除', backup: '备份', restore: '恢复',
  start: '启动', stop: '停止', export: '导出', download: '下载', toggle: '切换启用状态',
  send: '发送请求', command: '运行命令', 'apply-hosts': '写入系统 Hosts',
  'kill-port': '终止端口进程', 'replace-finish': '替换服务文件', 'apply-draft': '应用配置草稿',
};

export function auditAction(code: string, registry = officialPluginStore.getSnapshot().registry) {
  if (Object.hasOwn(actions, code)) return actions[code];
  const [module, operation] = code.split('.');
  const id = entryRoute(module);
  const shared = registry.sharing?.[id];
  const section = shared?.name ?? workspaceModules.find(item => item.id === id)?.name;
  const labels = shared?.auditLabels;
  const text = labels && Object.hasOwn(labels, operation) ? labels[operation]
    : Object.hasOwn(operations, operation) ? operations[operation] : '工作台操作';
  return [section, text].filter(Boolean).join(' · ');
}

export const auditOutcome = (value: string) =>
  ({ ok: '成功', success: '成功', failed: '失败', denied: '已拒绝', granted: '已授予', revoked: '已撤销' })[value] || '未知结果';
