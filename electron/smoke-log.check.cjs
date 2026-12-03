const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('logging survives closed stdout and stderr and preserves a test failure', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'devkit-smoke-log-'));
  const log = path.join(dir, 'run.log');
  const child = spawn(process.execPath, ['-e', `
    require(process.argv[1])(process.argv[2]);
    process.on('message', () => {
      console.log('Checking workflow UI: radix');
      console.error(Error('fixture failure'));
      setImmediate(() => {
        console.log('finished');
        process.exitCode = 7;
        process.disconnect();
      });
    });
    process.send('ready');
  `, require.resolve('./smoke-log.cjs'), log], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const exited = once(child, 'exit');
  try {
    await once(child, 'message');
    child.stdout.destroy();
    child.stderr.destroy();
    child.send('run');
    assert.equal((await exited)[0], 7);
    const contents = await readFile(log, 'utf8');
    assert.match(contents, /Checking workflow UI: radix/);
    assert.match(contents, /Error: fixture failure/);
    assert.match(contents, /finished/);
  } finally {
    if (child.exitCode === null) child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});
