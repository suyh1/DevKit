// Test runners only. The checkout is selected by the cross-repository launcher.
const path = require('node:path');
const repo = path.resolve(process.env.DEVKIT_PLUGINS_REPO || path.join(__dirname, '../../DevKit-Plugins'));
module.exports = name => require(path.join(repo,'scripts',name+'.cjs'));

// Supply the real test harness path even for nested or relocated checkouts.
module.exports.desktop = name => {
  process.env.DEVKIT_TEST_HARNESS = __filename;
  return require(path.join(repo,'scripts','desktop',name+'.cjs'));
};
