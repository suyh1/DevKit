// The desktop panel and the README shipped inside configs use the same file guide.
export const configDirectory = [
  { path: 'configs/', title: '根目录说明与运行锁', files: {
    'README.txt': '目录用途、备份和迁移说明。',
    '.lock': '运行期间防止重复写入的锁，部分子目录也会生成。',
  } },
  { path: 'projects/', title: '项目、档案与快照', files: {
    'projects.json': '档案索引、修订号和最近 30 份快照。',
    'profile-*.json': '每份档案的项目和变量。',
    '.projects-pending.json': '恢复未完成的多文件保存。',
    'projects.v1.backup.json': '旧版项目数据转换前的备份。',
    'migration.json': '旧配置的迁移来源与时间。',
  } },
  { path: 'sharing/', title: '共享权限、链接与审计', files: {
    'sharing.json': '共享范围、访客授权、口令哈希及 HTTPS 设置。',
    'sharing-audit.jsonl': '近期访问和操作记录。',
    'sharing-audit.jsonl.previous': '上一轮归档的访问记录。',
    'git-repositories.json': '登记的 Git 仓库及其路径。',
    'file-shares.json': '共享文件及目录的发布设置。',
    'transfer-links.json': '快传链接及其访问令牌。',
  } },
  { path: 'planning/', title: '知识库、开发文档与待办', files: {
    'knowledge.json': '知识库的目录、文档和历史版本。',
    'dev-docs.json': '开发文档的目录、正文和历史版本。',
    'todo-lists.json': '待办清单及其发布状态。',
    'project-todos.json': '旧版项目待办，供升级迁移。',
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
  } },
  { path: 'lan-hosts/', title: '远程主机与终端凭据', files: {
    'connections.json': '主机连接、信任记录与加密凭据。',
    'credentials.key': '解密连接凭据的密钥，请与连接档案一起保管。',
  } },
  { path: 'collaboration/', title: '快传、白板、模拟服务与转发', files: {
    'transfer.json': '快传条目索引。',
    'transfer-*.bin': '已存储的快传文件内容。',
    'whiteboard.json': '白板条目及截图索引。',
    'board-*.png': '白板保存的截图。',
    'mock.json': '模拟服务的规则与数据集。',
    'relay.json': '已登记的转发规则。',
  } },
  { path: 'db-workbench/', title: '数据库工作台', files: {
    'state.json': '数据库连接与已保存的查询。',
  } },
  { path: 'containers/', title: '容器项目', files: {
    'projects.json': '已登记的 Compose 项目与路径。',
    '*.bak.yml': '编辑 Compose 配置前的备份。',
  } },
  { path: 'cron-jobs/', title: '定时任务', files: {
    'state.json': '任务定义、执行状态和运行历史。',
  } },
  { path: 'ops-hub/', title: '运维工具', files: {
    'env-vault.json': '环境变量集和敏感变量。',
    'runbooks.json': '运维手册与执行步骤。',
    'releases.json': '发布记录。',
    'hosts-profiles.json': '系统 hosts 配置方案。',
    'hosts.backup.txt': '应用方案前的系统 hosts 文件。',
    'ops-audit.jsonl': '运维操作审计记录。',
  } },
  { path: 'traffic-proxy/', title: 'HTTP 代理与故障注入', files: {
    'state.json': '反向代理监听设置与混沌故障注入规则。',
  } },
  { path: 'incident-blackbox/', title: '故障快照与复盘', files: {
    'index.json': '故障快照索引。',
    'snapshot-*.json': '按次采集的脱敏现场快照、时间线与协作批注。',
  } },
  { path: 'protocol-lab/', title: '网络与串口协议调试', files: {
    'state.json': 'WS/SSE/TCP/UDP/串口端点档案、二进制帧模板与自动应答规则。',
  } },
  { path: 'fleet-radar/', title: '多机环境基线比对', files: {
    'state.json': '多机巡检方案与历史漂移矩阵快照。',
  } },
];
