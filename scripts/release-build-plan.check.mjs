import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { findPreparedBuild, preparedArtifactIds } from './release-build-plan.mjs';

const sha = 'a'.repeat(40);
const run = { id: 42, head_sha: sha, head_branch: 'main', head_repository: { full_name: 'owner/repo' }, conclusion: 'success', event: 'push' };
const artifacts = ['frontend', 'windows-x64', 'linux-x64', 'linux-arm64', 'linux-x64-rpm', 'linux-arm64-rpm', 'macos-arm64', 'project-center-node24'].map((name, i) => ({
  name, id: i + 1, size_in_bytes: 256, expires_at: '2099-01-01T00:00:00Z', expired: false, workflow_run: { id: 42, head_sha: sha },
}));

test('selects only complete, unexpired build inputs from the same run and commit', () => {
  assert.deepEqual(preparedArtifactIds([...artifacts, { name: 'workspace-layouts' }], 42, sha), [1, 2, 3, 4, 5, 6, 7, 8]);
  for (const invalid of [artifacts.slice(0, -1), artifacts.filter(item => !item.name.endsWith('-rpm')), [...artifacts, artifacts[0]],
    ...[{ expired: true }, { expired: undefined }, { size_in_bytes: 0 }, { id: 2 }, { id: -1 },
      { expires_at: new Date(Date.now() + 10 * 60_000).toISOString() }, { expires_at: new Date().toISOString() },
      { workflow_run: { id: 43, head_sha: sha } }, { workflow_run: { id: 42, head_sha: 'wrong' } }]
      .map(patch => [{ ...artifacts[0], ...patch }, ...artifacts.slice(1)])]) {
    assert.equal(preparedArtifactIds(invalid, 42, sha), undefined);
  }
});

test('CI expiry leaves tag builds reproducible, with a separate short window for screenshots', async () => {
  const workflow = await readFile(new URL('../.github/workflows/build.yml', import.meta.url), 'utf8');
  assert.equal(workflow.match(/retention-days: \$\{\{ github.ref_type == 'tag' && 3 \|\| 14 \}\}/g)?.length, 4);
  assert.match(workflow, /name: workspace-layouts-[\s\S]*retention-days: 7/);
  assert.match(workflow, /  publish:\n[\s\S]*fetch-depth: 0[\s\S]*generate-release-notes.mjs "\$GITHUB_REF_NAME" --github/);
  assert.match(workflow, /node scripts\/publish-release.mjs/);
  assert.doesNotMatch(workflow, /gh api --paginate|gh release delete/);
  const expired = artifacts.map(file => ({...file, expired:true}));
  const lookup = endpoint => endpoint.includes('/artifacts?') ? { artifacts:expired } : { workflow_runs:[run] };
  assert.equal(findPreparedBuild('owner/repo', sha, lookup), undefined);
});

test('uses successful main builds, excludes other events, checkouts, repositories and failed runs', () => {
  const candidates = [{ event: 'pull_request' }, { head_branch: 'feature' }, { conclusion: 'failure' },
    { head_sha: 'wrong' }, { head_repository: { full_name: 'fork/repo' } }].map(patch => ({ ...run, ...patch }));
  function lookup(runs) {
    return findPreparedBuild('owner/repo', sha, url => {
      if (url.includes('/workflows/build.yml/')) return { workflow_runs: runs };
      assert.match(url, /\/runs\/42\/artifacts/);
      return { artifacts };
    });
  }
  assert.equal(lookup(candidates), undefined);
  for (const event of ['push', 'workflow_dispatch']) {
    assert.deepEqual(lookup([...candidates, { ...run, event }]), { run: 42, ids: [1, 2, 3, 4, 5, 6, 7, 8] });
  }
});
