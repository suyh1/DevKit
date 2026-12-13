// Test runners only. The checkout is selected by the cross-repository launcher.
const path = require('node:path');
const repo = path.resolve(process.env.DEVKIT_PLUGINS_REPO || path.join(__dirname, '../../DevKit-Plugins'));
module.exports = name => require(path.join(repo,'scripts',name+'.cjs'));
