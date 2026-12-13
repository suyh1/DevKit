// Integration tests run only with the matching plugin checkout.
const path = require('node:path');
module.exports = (...args) => {
  const repo=path.resolve(process.env.DEVKIT_PLUGINS_REPO || path.join(__dirname,'../../DevKit-Plugins'));
  return require(path.join(repo,'scripts/offline-plugins-smoke.cjs'))(...args, require('electron'),
    require('../scripts/integration-catalog.cjs'),process.env.DEVKIT_TEST_PACKAGES || path.join(__dirname,'../artifacts/test-plugins'));
};
