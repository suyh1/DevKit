import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkText, desktopTextLimit, gatewayTextLimit } from '../../src/clipboard-formats.ts';

const manifest = fileURLToPath(new URL('native/Cargo.toml', import.meta.url));
const build = spawnSync('cargo', ['build', '--locked', '--manifest-path', manifest, '--example', 'check_fixture', '--message-format=json'], { encoding: 'utf8' });
if (build.error || build.status !== 0) throw build.error ?? new Error(build.stderr);
const binary = build.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line))
  .find(item => item.target?.name === 'check_fixture' && item.executable)?.executable;
assert.ok(binary, 'cargo did not report the fixture executable');

let total = 0;
function compare(text, protocol) {
  const run = spawnSync(binary, [protocol], { input: Buffer.from(text, 'utf16le'), encoding: 'utf8' });
  if (run.error || run.status !== 0) throw run.error ?? new Error(run.stderr);
  assert.equal(run.stdout, checkText(text, protocol), `${protocol}, ${text.length} UTF-16 code units`);
  total++;
}
for (const [protocol, limit] of [['desktop-vnc', desktopTextLimit], ['web-vnc', gatewayTextLimit - 1], ['web-rdp', gatewayTextLimit / 2 - 1]]) {
  for (const count of [0, limit, limit + 1]) compare('a'.repeat(count), protocol);
}
const mixed = 'a'.repeat(gatewayTextLimit / 2 - 3) + '😀';
compare(mixed, 'web-rdp');
compare(mixed + '\0', 'web-rdp');
for (const character of ['界', '\ud800', '\udfff']) {
  const exact = character.repeat((gatewayTextLimit - 1) / 3);
  compare(exact, 'web-rdp');
  compare(exact + '\0', 'web-rdp');
}
compare('a'.repeat(gatewayTextLimit), 'web-rdp');
console.log(`${total}/${total} native clipboard boundary cases matched the TypeScript original`);
