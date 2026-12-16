// Installed launchers use Electron in Node mode. Route offline checks before
// loading the plugin store or resolving the user's desktop profile.
const command = process.argv[2];
if (command === 'offline') {
  process.argv.splice(2, 1);
  try {
    await import('./check-offline.mjs');
  } catch {
    console.log(JSON.stringify({ version: 1, code: 3, status: 'error', reason: 'runtime_error' }));
    process.exitCode = 3;
  }
} else {
  if (['-h', '--help', 'help'].includes(command)) {
    console.log('devkit offline list | example ID | check ID [FILE|-]');
  }
  await import('./server/desktop-plugin-cli.mjs');
}
