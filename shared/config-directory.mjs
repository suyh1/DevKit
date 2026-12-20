// The desktop panel and the README shipped inside configs use the same file guide.
export const configDirectory = [
  { path: 'configs/', title: '根目录说明与运行锁', files: {
    'README.txt': '目录用途、备份和迁移说明。',
    '.lock': '运行期间防止重复写入的锁，部分子目录也会生成。',
  } },
  { path: 'projects/', title: '项目、档案与快照', files: {
    'projects.json': '档案索引、修订号和最近 30 份快照的清单。',
    'profile-*.json': '每份档案的项目和变量。',
    'snapshot-v1-*.json': '每份项目快照的完整内容。',
    '.projects-pending.json': '恢复未完成的多文件保存。',
    'projects.v1.backup.json': '旧版项目数据转换前的备份。',
    'migration.json': '旧配置的迁移来源与时间。',
  } },
  { path: 'sharing/', title: '共享权限、链接与审计', files: {
    'sharing.json': '共享范围、访客授权、口令哈希及 HTTPS 设置。',
    'sharing-audit.jsonl': '近期访问和操作记录。',
    'sharing-audit.jsonl.previous': '上一轮归档的访问记录。',
    'file-shares.json': '共享文件及目录的发布设置。',
    'transfer-links.json': '快传链接及其访问令牌。',
  } },
  { path: 'jar/', title: '服务管理', files: {
    'instances.json': '各类服务的登记信息、运行环境与策略。',
    'config-backups/*.bak': '通过服务配置编辑器保存前的上一版内容。',
    'autostart/*.json': '各服务的系统自启登记。',
  } },
  { path: 'nginx/', title: 'Nginx 实例与配置备份', files: {
    'instances.json': '实例登记、程序和配置文件路径。',
    'backups/*/manifest.json': '一次备份的原路径、校验值及恢复信息。',
    'backups/*/*.conf': '本次修改前的配置原文。',
    'draft-*/': '检查配置草稿时生成的临时目录。',
  } },
  { path: 'http/', title: 'API 工作区', files: {
    'api-workspace.json': 'API 项目、接口、环境和上次保存的备份。',
  } },
  { path: 'monitor/', title: '监控中心', files: {
    'monitors.json': '监控项、采样结果和故障事件。',
    'samples-v2-*.json': '监控历史分卷。',
    'samples-v3-*.json': '最近新增的监控样本，与历史分卷一起保留。',
  } },
  { path: 'lan-hosts/', title: '远程主机与终端凭据', files: {
    'connections.json': '主机连接、信任记录与加密凭据。',
    'credentials.key': '解密连接凭据的密钥，请与连接档案一起保管。',
  } },
  { path: 'collaboration/', title: '快传', files: {
    'transfer.json': '快传条目索引。',
    'transfer-text-*.json': '快传长文字内容，与条目索引一起备份和恢复。',
    'transfer-*.bin': '已存储的快传文件内容。',
  } },
  { path: 'ops-hub/', title: '运维工具', files: {
    'hosts-profiles.json': '系统 hosts 配置方案。',
    'hosts.backup.txt': '应用方案前的系统 hosts 文件。',
    'ops-audit.jsonl': '运维操作审计记录。',
  } },
];

// Descriptions only. No path or wildcard here is ever used for a file operation.
export function configGuide(plugins = []) {
  const groups = [...configDirectory];
  for (const plugin of plugins) for (const entry of plugin.installedGuide ?? []) {
    groups.push({ path: entry.folder + '/', title: entry.title, files: entry.files, provider: plugin.id });
  }
  return groups;
}
