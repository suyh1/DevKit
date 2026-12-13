// Optional cross-repository tests only. No application entry point imports this path.
const path=require('node:path');
const repo=path.resolve(process.env.DEVKIT_PLUGINS_REPO || path.join(__dirname,'../../DevKit-Plugins'));
module.exports=process.env.DEVKIT_DEV_CATALOG || path.join(repo,'tests','fixtures','v1-signed.json');
