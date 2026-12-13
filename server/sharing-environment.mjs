import { sharingServices, restoredServices } from "../shared/sharing.mjs";

// Explicit environment variables override saved choices, one service at a time.
export function sharingFromEnvironment(env, saved = {}, declarations) {
  const services = declarations ? restoredServices(saved,declarations) : sharingServices(saved);
  const read = (name, fallback) => {
    if (env[name] === undefined) return fallback;
    if (!["true", "false"].includes(env[name]))
      throw new Error(`${name} 只能为 true 或 false。`);
    return env[name] === "true";
  };
  for (const [id, variables] of Object.entries({
    git: { enabled: 'DEVKIT_SHARE_GIT', edit: 'DEVKIT_GIT_EDIT', sync: 'DEVKIT_GIT_SYNC' },
    'dev-docs': { enabled: 'DEVKIT_SHARE_DEV_DOCS', edit: 'DEVKIT_DEV_DOCS_EDIT' },
    knowledge: { enabled: 'DEVKIT_SHARE_KNOWLEDGE', edit: 'DEVKIT_KNOWLEDGE_EDIT' },
    'project-todos': { enabled: 'DEVKIT_SHARE_PROJECT_TODOS', edit: 'DEVKIT_PROJECT_TODOS_EDIT' },
    'project-archive': { enabled: 'DEVKIT_SHARE_PROJECT_ARCHIVE', create: 'DEVKIT_ARCHIVE_CREATE', download: 'DEVKIT_ARCHIVE_DOWNLOAD' },
    'file-shares': { enabled: 'DEVKIT_SHARE_FILE_SHARES' },
    transfer: { enabled: 'DEVKIT_SHARE_TRANSFER', edit: 'DEVKIT_TRANSFER_EDIT' },
    mock: { enabled: 'DEVKIT_SHARE_MOCK', edit: 'DEVKIT_MOCK_EDIT' },
    relay: { enabled: 'DEVKIT_SHARE_RELAY', edit: 'DEVKIT_RELAY_EDIT', control: 'DEVKIT_RELAY_CONTROL' },
    whiteboard: { enabled: 'DEVKIT_SHARE_WHITEBOARD', edit: 'DEVKIT_WHITEBOARD_EDIT' },
    projects: {
      enabled: "DEVKIT_SHARE_PROJECTS",
      edit: "DEVKIT_PROJECT_EDIT",
      probe: "DEVKIT_PROJECT_PROBE",
      configBackup: "DEVKIT_CONFIG_BACKUP",
    },
    nginx: {
      enabled: "DEVKIT_SHARE_NGINX",
      edit: "DEVKIT_NGINX_EDIT",
      control: "DEVKIT_NGINX_CONTROL",
    },
    http: {
      enabled: "DEVKIT_SHARE_HTTP",
      edit: "DEVKIT_HTTP_EDIT",
      send: "DEVKIT_HTTP_SEND",
    },
    jar: { enabled: 'DEVKIT_SHARE_JAR', edit: 'DEVKIT_JAR_EDIT', control: 'DEVKIT_JAR_CONTROL', backend: 'DEVKIT_JAR_BACKEND' },
    monitor: { enabled: 'DEVKIT_SHARE_MONITOR', edit: 'DEVKIT_MONITOR_EDIT', control: 'DEVKIT_MONITOR_CONTROL' },
    logs: { enabled: 'DEVKIT_SHARE_LOGS', jar: 'DEVKIT_LOGS_JAR', nginx: 'DEVKIT_LOGS_NGINX', export: 'DEVKIT_LOGS_EXPORT', raw: 'DEVKIT_LOGS_RAW' },
    'lan-hosts': {
      enabled: 'DEVKIT_SHARE_LAN_HOSTS', edit: 'DEVKIT_LAN_HOSTS_EDIT', diagnose: 'DEVKIT_LAN_HOSTS_DIAGNOSE', terminal: 'DEVKIT_LAN_HOSTS_TERMINAL',
      files: 'DEVKIT_LAN_HOSTS_FILES', discover: 'DEVKIT_LAN_HOSTS_DISCOVER', wake: 'DEVKIT_LAN_HOSTS_WAKE', rdp: 'DEVKIT_LAN_HOSTS_RDP',
    },
    'db-workbench': { enabled: 'DEVKIT_SHARE_DB_WORKBENCH', edit: 'DEVKIT_DB_WORKBENCH_EDIT', query: 'DEVKIT_DB_WORKBENCH_QUERY', write: 'DEVKIT_DB_WORKBENCH_WRITE' },
    containers: { enabled: 'DEVKIT_SHARE_CONTAINERS', edit: 'DEVKIT_CONTAINERS_EDIT', control: 'DEVKIT_CONTAINERS_CONTROL' },
    'cron-jobs': { enabled: 'DEVKIT_SHARE_CRON_JOBS', edit: 'DEVKIT_CRON_JOBS_EDIT', control: 'DEVKIT_CRON_JOBS_CONTROL' },
    'env-vault': { enabled: 'DEVKIT_SHARE_ENV_VAULT', edit: 'DEVKIT_ENV_VAULT_EDIT', reveal: 'DEVKIT_ENV_VAULT_REVEAL' },
    runbooks: { enabled: 'DEVKIT_SHARE_RUNBOOKS', edit: 'DEVKIT_RUNBOOKS_EDIT', run: 'DEVKIT_RUNBOOKS_RUN' },
    'audit-release': { enabled: 'DEVKIT_SHARE_AUDIT_RELEASE', edit: 'DEVKIT_AUDIT_RELEASE_EDIT' },
    'net-diag': { enabled: 'DEVKIT_SHARE_NET_DIAG', edit: 'DEVKIT_NET_DIAG_EDIT', control: 'DEVKIT_NET_DIAG_CONTROL' },
    'traffic-proxy': { enabled: 'DEVKIT_SHARE_TRAFFIC_PROXY', edit: 'DEVKIT_TRAFFIC_PROXY_EDIT', control: 'DEVKIT_TRAFFIC_PROXY_CONTROL' },
    'incident-blackbox': { enabled: 'DEVKIT_SHARE_INCIDENT_BLACKBOX', edit: 'DEVKIT_INCIDENT_BLACKBOX_EDIT', capture: 'DEVKIT_INCIDENT_BLACKBOX_CAPTURE' },
    'protocol-lab': { enabled: 'DEVKIT_SHARE_PROTOCOL_LAB', edit: 'DEVKIT_PROTOCOL_LAB_EDIT', connect: 'DEVKIT_PROTOCOL_LAB_CONNECT' },
    'fleet-radar': { enabled: 'DEVKIT_SHARE_FLEET_RADAR', edit: 'DEVKIT_FLEET_RADAR_EDIT', scan: 'DEVKIT_FLEET_RADAR_SCAN' },
  }))
    for (const [key, variable] of Object.entries(variables))
      services[id][key] = read(variable, services[id][key]);
  return sharingServices({ services }, declarations);
}
