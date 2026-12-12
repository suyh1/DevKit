// Share one initialization attempt per workspace. A failed attempt can be
// retried by the next request without disturbing any other manager.
export function workspaceLoader(label, location, create) {
  let pending, instance;
  function load() {
    return pending ??= Promise.resolve().then(create).then(value => {
      instance = value;
      return value;
    }).catch(error => {
      pending = undefined;
      // A JSON parse error may quote secrets from the damaged file.
      console.error(`「${label}」初始化失败，请检查 ${location}（${error.code || error.name}），修复后刷新该栏目。`);
      throw Object.assign(new Error(`「${label}」暂不可用，请联系主机管理员检查配置，修复后刷新该栏目。`), { status: 503 });
    });
  }
  return { load, current: () => instance, settle: () => pending?.catch(() => {}) };
}
