// Only a disposable desktop can use the ephemeral verification key.
const file = process.env.DEVKIT_DEV_CATALOG;
if (!file || !require('node:path').isAbsolute(file)) throw Error('Run a signed V2 desktop fixture first.');
module.exports = file;
