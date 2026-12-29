import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { releaseAssets } from './release-integrity.mjs';

// Restrict repairs to the draft for this exact tag. Published releases and
// unrelated assets are never replaced, even on a retry after a lost response.
export function publishRelease({ tag, assets, repository, notes, notesFile, gh }) {
  const version = tag.replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid release tag');
  const title = 'DevKit ' + version;
  const view = () => gh('release', 'view', tag, '--json', 'databaseId', '--jq', '.databaseId').trim();
  let id;
  try { id = view(); }
  catch (error) {
    if (!/^release not found$/im.test(String(error.stderr).trim())) throw error;
    gh('release', 'create', tag, '--draft', '--verify-tag', '--title', title, '--notes-file', notesFile);
    id = view();
  }
  if (!/^[1-9]\d*$/.test(id)) throw Error('Invalid GitHub release ID');

  function inspect() {
    const release = JSON.parse(gh('api', `repos/${repository}/releases/${id}`));
    if (String(release.id) !== id || release.tag_name !== tag || release.prerelease !== false ||
        typeof release.draft !== 'boolean' || !Array.isArray(release.assets)) throw Error('Unexpected GitHub release');
    const known = new Map(assets.map(asset => [asset.name, asset]));
    const seen = new Set();
    for (const item of release.assets) {
      if (!known.has(item.name) || seen.has(item.name)) throw Error('Unexpected or duplicate release asset: ' + item.name);
      seen.add(item.name);
      const expected = known.get(item.name);
      if (item.state === 'uploaded' && item.size === expected.size && item.digest === expected.digest) known.delete(item.name);
    }
    if (!release.draft && (known.size || release.body?.trim() !== notes.trim() || release.name !== title))
      throw Error('Published release differs from verified build or notes. Leave it unchanged.');
    return { draft:release.draft, pending:[...known.keys()] };
  }

  const before = inspect();
  if (before.draft) {
    if (before.pending.length) gh('release', 'upload', tag, '--clobber', ...before.pending);
    const ready = inspect();
    if (ready.pending.length) throw Error('Draft failed digest verification: ' + ready.pending.join(', '));
    if (ready.draft) gh('release', 'edit', tag, '--draft=false', '--latest', '--title', title, '--notes-file', notesFile);
    if (inspect().draft) throw Error('Release is still a draft');
  }
  return { assets:assets.length, bytes:assets.reduce((sum, item) => sum + item.size, 0), uploaded:before.pending.length };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { GITHUB_REPOSITORY:repository, GITHUB_REF_NAME:tag, GITHUB_EVENT_NAME:event, GITHUB_REF_TYPE:type } = process.env;
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  if (event !== 'push' || type !== 'tag' || !repository || tag?.replace(/^v/, '') !== version)
    throw Error('Expected a release tag push matching package.json');
  const directory = path.resolve('artifacts', 'release-' + version);
  const assets = await releaseAssets(directory, version);
  const notesFile = path.resolve(process.argv[2]), notes = await readFile(notesFile, 'utf8');
  const gh = (...args) => execFileSync('gh', args, { cwd:directory, encoding:'utf8', stdio:'pipe' });
  console.log('Verified public release', tag, publishRelease({ tag, assets, repository, notes, notesFile, gh }));
}
