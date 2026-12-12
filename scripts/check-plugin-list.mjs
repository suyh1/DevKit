// Verify a freshly installed desktop command against the same signed offline catalog as the build.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { supportedPlugin, validateCatalog } from '../server/plugin-catalog.mjs';

const expected = validateCatalog(JSON.parse(readFileSync(new URL('../official-plugins.json', import.meta.url)))).filter(supportedPlugin);
const actual = JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
const identity = ({ id, category, kind, platforms, version, sha256 }) => ({ id, category, kind, platforms, version, sha256 });
assert.deepEqual(actual.map(identity), expected.map(identity));
