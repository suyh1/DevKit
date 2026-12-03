// A supervisor is relaunched by absolute path, including after login when PATH may
// differ. Never save an embedded runtime as the independent service's Node runner.
if (process.versions.electron !== undefined || process.release.name !== 'node') {
  throw new Error('独立服务必须使用系统 Node.js 启动。');
}
export const serviceNode = process.execPath;

export function serviceChildEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== 'ELECTRON_RUN_AS_NODE'));
}