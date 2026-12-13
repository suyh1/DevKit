// A development-only bridge for the external provider's regression suite.
const path = require('node:path');
module.exports = async window => {
  const repo = process.env.DEVKIT_PLUGINS_REPO || path.resolve(__dirname,'../../DevKit-Plugins');
  const suite = require(path.resolve(repo,'scripts/search-smoke.cjs'));
  await suite(window,require('electron').dialog,process.env.DEVKIT_TEST_PACKAGES || path.resolve(__dirname,'../artifacts/test-plugins'));
};
