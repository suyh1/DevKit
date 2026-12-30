import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { releaseTargets } from './release-targets.mjs';

export function packageMatrix(version, intelMac = false) {
  const runners = {
    'windows-x64': 'windows-latest',
    'linux-x64': 'ubuntu-22.04',
    'linux-arm64': 'ubuntu-22.04-arm',
    'macos-arm64': intelMac ? 'macos-15-intel' : 'macos-15',
  };
  // Debian and RPM for the same CPU share one native build job.
  const jobs = new Map();
  for (const { platform, arch, format, folder } of releaseTargets(version)) {
    const artifact = folder.replace(/-rpm$/, '');
    const os = runners[artifact];
    if (!os) throw Error('Missing release runner for ' + folder);
    const job = jobs.get(artifact);
    if (job) job.format += ',' + format;
    else jobs.set(artifact, { os, platform, arch, format, artifact });
  }
  return { include: [...jobs.values()] };
}

export function preparedArtifactIds(artifacts, runId, sha, version) {
  const artifactNames = ['frontend', ...releaseTargets(version).map(target => target.folder), 'project-center-node24'];
  const ids = [];
  for (const name of artifactNames) {
    const matches = artifacts.filter(artifact => artifact.name === name);
    if (matches.length !== 1) return;
    const [item] = matches;
    if (item.expired !== false || !(Date.parse(item.expires_at) > Date.now() + 15 * 60_000) ||
        !Number.isSafeInteger(item.size_in_bytes) || item.size_in_bytes <= 0 ||
        !Number.isSafeInteger(item.id) || item.id <= 0 || ids.includes(item.id) ||
        item.workflow_run?.id !== runId || item.workflow_run.head_sha !== sha) return;
    ids.push(item.id);
  }
  return ids;
}

export function findPreparedBuild(repo, sha, api, version) {
  const runs = api(`repos/${repo}/actions/workflows/build.yml/runs?branch=main&status=success&head_sha=${sha}&per_page=100`).workflow_runs;
  for (const run of runs) {
    if (!Number.isSafeInteger(run.id) || run.id <= 0 || run.head_branch !== 'main' || run.head_sha !== sha || run.head_repository?.full_name !== repo ||
        run.conclusion !== 'success' || !['push', 'workflow_dispatch'].includes(run.event)) continue;
    const { artifacts } = api(`repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100`);
    const ids = preparedArtifactIds(artifacts, run.id, sha, version);
    if (ids) return { run: run.id, ids };
  }
}

function plan() {
  const env = process.env;
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  let build = false, prepared;
  if (env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF_TYPE === 'tag') {
    if (env.GITHUB_REF_NAME.replace(/^v/, '') !== version) throw new Error('Tag differs from package.json');
    try {
      prepared = findPreparedBuild(env.GITHUB_REPOSITORY, git('rev-parse', 'HEAD'),
        endpoint => JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8' })), version);
    } catch (error) {
      console.warn('Could not look up prepared artifacts; building on the tag.', error.message);
    }
    build = !prepared;
  } else if (env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    build = true;
  } else if (env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF === 'refs/heads/main') {
    const { before } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    if (!/^0+$/.test(before)) {
      // The previous main tip can be several commits behind this push.
      try { git('cat-file', '-e', `${before}:package.json`); }
      catch { git('fetch', '--no-tags', '--depth=1', 'origin', before); }
      build = JSON.parse(git('show', `${before}:package.json`)).version !== version;
    }
  }
  const matrix = packageMatrix(version, env.MACOS_PACKAGING_ON_INTEL === 'true');
  console.log(prepared ? `Reusing verified artifacts from run ${prepared.run}` :
    build ? 'Building ' + releaseTargets(version).length + ' desktop packages and the standalone service' : 'Checking the frontend');
  appendFileSync(env.GITHUB_OUTPUT, `build=${build}\nmatrix=${JSON.stringify(matrix)}\nrun=${prepared?.run || ''}\nids=${prepared?.ids.join(',') || ''}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) plan();
