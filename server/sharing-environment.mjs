import { sharingServices, restoredServices } from "../shared/sharing.mjs";

// A standalone password override must not inherit a desktop administrator grant.
export function passwordAdminFromEnvironment(env, saved = {}) {
  const value = env.DEVKIT_PASSWORD_REMOTE_ADMIN;
  if (value === undefined) return !env.DEVKIT_PROJECT_PASSWORD && saved.passwordRemoteAdmin === true;
  if (!['true', 'false'].includes(value)) throw Error('DEVKIT_PASSWORD_REMOTE_ADMIN 只能为 true 或 false。');
  return value === 'true';
}

// Explicit environment variables override saved choices, one service at a time.
export function sharingFromEnvironment(env, saved = {}, declarations) {
  const services = restoredServices(saved,declarations);
  const read = (name, fallback) => {
    if (env[name] === undefined) return fallback;
    if (!["true", "false"].includes(env[name]))
      throw new Error(`${name} 只能为 true 或 false。`);
    return env[name] === "true";
  };
  const bindings = {
    'file-shares': { enabled: 'DEVKIT_SHARE_FILE_SHARES' },
    transfer: { enabled: 'DEVKIT_SHARE_TRANSFER', edit: 'DEVKIT_TRANSFER_EDIT' },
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
      deploy: "DEVKIT_NGINX_DEPLOY",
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
      files: 'DEVKIT_LAN_HOSTS_FILES', discover: 'DEVKIT_LAN_HOSTS_DISCOVER', wake: 'DEVKIT_LAN_HOSTS_WAKE',
    },
    'net-diag': { enabled: 'DEVKIT_SHARE_NET_DIAG', edit: 'DEVKIT_NET_DIAG_EDIT', control: 'DEVKIT_NET_DIAG_CONTROL' },
  };
  // Generate names only for declared grants. Ambiguous variables may not grant either capability.
  const segment = key => key.replaceAll('-', '_').replaceAll('/','__').toUpperCase();
  for (const {id, permissions} of Object.values(declarations ?? {})) {
    const prefix = segment(id);
    bindings[id] = { ...bindings[id], enabled: 'DEVKIT_SHARE_' + prefix,
      ...Object.fromEntries(permissions.map(({key}) => [key, 'DEVKIT_' + prefix + '_' + segment(key)])) };
  }
  const used = new Set();
  for (const [id, variables] of Object.entries(bindings)) {
    for (const [key, variable] of Object.entries(variables)) {
      if (env[variable] === undefined) continue;
      if (used.has(variable)) throw Error('共享环境变量重复：' + variable);
      used.add(variable);
      services[id][key] = read(variable, services[id][key]);
    }
  }
  return sharingServices({ services }, declarations);
}
