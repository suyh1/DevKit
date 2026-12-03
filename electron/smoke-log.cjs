const { appendFileSync } = require('node:fs');
const { format } = require('node:util');

// A test terminal may disappear while the hidden Electron process is still running.
// Keep the complete per-run log even when the parent stops reading its pipe.
module.exports = function installSmokeLog(file) {
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', error => {
      if (error.code !== 'EPIPE') throw error;
    });
  }
  for (const method of ['log', 'info', 'debug', 'warn', 'error']) {
    const write = console[method].bind(console);
    const stream = method === 'error' || method === 'warn' ? process.stderr : process.stdout;
    console[method] = (...args) => {
      appendFileSync(file, format(...args) + '\n');
      if (!stream.destroyed) write(...args);
    };
  }
};
