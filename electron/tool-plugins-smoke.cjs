module.exports = (...args) => require('./plugin-test-suite.cjs')('tool-plugins-smoke')(...args, {
  navigation:require('./navigation-helpers.cjs'), audit:require('./interaction-audit-smoke.cjs'),
  saveCase:require('./smoke-ipc.cjs').saveCase
});
