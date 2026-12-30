import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { findPreparedBuild, packageMatrix, preparedArtifactIds } from './release-build-plan.mjs';

const sha = 'a'.repeat(40);
const run = { id: 42, head_sha: sha, head_branch: 'main', head_repository: { full_name: 'owner/repo' }, conclusion: 'success', event: 'push' };
const artifacts = ['frontend', 'windows-x64', 'linux-x64', 'linux-arm64', 'macos-arm64', 'linux-x64-rpm', 'linux-arm64-rpm', 'project-center-node24'].map((name, i) => ({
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

test('4.2.4 omits only the DMG from both scheduling and same-commit artifact reuse', () => {
  const required = artifacts.filter(file => file.name !== 'macos-arm64');
  const jobs = packageMatrix('4.2.4').include;
  assert.deepEqual(jobs.map(job => [job.os, job.artifact, job.format]), [
    ['windows-latest', 'windows-x64', 'nsis'],
    ['ubuntu-22.04', 'linux-x64', 'deb,rpm'],
    ['ubuntu-22.04-arm', 'linux-arm64', 'deb,rpm'],
  ]);
  const lookup = endpoint => endpoint.includes('/artifacts?') ? { artifacts: required } : { workflow_runs: [run] };
  assert.deepEqual(findPreparedBuild('owner/repo', sha, lookup, '4.2.4'), { run: 42, ids: required.map(file => file.id) });
  for (const item of required) {
    assert.equal(preparedArtifactIds(required.filter(file => file !== item), run.id, sha, '4.2.4'), undefined);
  }
  for (const version of ['4.2.3', '4.2.5']) {
    assert.equal(findPreparedBuild('owner/repo', sha, lookup, version), undefined);
    assert.equal(packageMatrix(version).include.find(job => job.platform === 'darwin').os, 'macos-15');
    assert.equal(packageMatrix(version, true).include.find(job => job.platform === 'darwin').os, 'macos-15-intel');
  }
});
