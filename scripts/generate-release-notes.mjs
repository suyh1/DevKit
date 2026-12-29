import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

const [tag, publishedTagsFile] = process.argv.slice(2);
const stableTag = /^v?[0-9]+\.[0-9]+\.[0-9]+$/;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

if (!stableTag.test(tag)) {
  throw new Error('Usage: node scripts/generate-release-notes.mjs <version-tag> [--github | published-tags-file]');
}
if (git('rev-parse', '--is-shallow-repository').trim() === 'true') {
  throw new Error('Generating release notes requires full Git history and tags');
}

const version = name => name.replace(/^v/, '');
const numeric = new Intl.Collator('en', { numeric:true });
const compareVersions = (a, b) => numeric.compare(version(a), version(b));
const ref = name => `refs/tags/${name}`;
const online = publishedTagsFile === '--github';
const publishedTags = !online && publishedTagsFile
  ? new Set(readFileSync(publishedTagsFile, 'utf8').split(/\s+/))
  : null;
// Process tag names as a stream so a growing list cannot exhaust execFile's
// stdout buffer. Git checks ancestry locally, including maintenance branches.
const listing = spawn('git', ['tag', '--merged', `${ref(tag)}^{commit}`, '--list', '[0-9]*', 'v[0-9]*'],
  { stdio: ['ignore', 'pipe', 'inherit'] });
const closed = once(listing, 'close');
const candidates = [];
for await (const name of createInterface({ input: listing.stdout, crlfDelay: Infinity })) {
  if (stableTag.test(name) && compareVersions(name, tag) < 0 && (!publishedTags || publishedTags.has(name))) candidates.push(name);
}
if ((await closed)[0] !== 0) throw new Error('Cannot list reachable version tags');
candidates.sort((a, b) => compareVersions(b, a));

// Usually a single request. Never compare against an unpublished tag, nor
// silently fall back to a different version on an API or permission error.
async function previousRelease() {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GH_TOKEN } = process.env;
  if (!GH_TOKEN || !GITHUB_REPOSITORY) throw new Error('Missing release lookup credentials');
  for (const name of candidates) {
    const url = `${GITHUB_API_URL || 'https://api.github.com'}/repos/${GITHUB_REPOSITORY}/releases/tags/${name}`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json' },
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (response.status === 404) { await response.body?.cancel(); continue; }
    if (!response.ok) throw new Error(`Cannot verify release ${name} (HTTP ${response.status})`);
    const release = await response.json();
    if (release.tag_name !== name || typeof release.draft !== 'boolean' || typeof release.prerelease !== 'boolean')
      throw new Error(`Invalid GitHub release for ${name}`);
    if (release.draft || release.prerelease) continue;
    if (!Number.isFinite(Date.parse(release.published_at))) throw new Error(`Missing publication date for ${name}`);
    return name;
  }
}
const previousTag = online ? await previousRelease() : candidates[0];

const notesPath = `docs/releases/${version(tag)}.md`;
const notes = git('show', `${ref(tag)}:${notesPath}`).trim();
const bilingual = compareVersions(tag, '3.3.3') > 0; // Last tag whose source notes are Chinese-only.
const prose = section => section.split(/\r?\n/).filter(line => !/^\s*#/.test(line)).join('\n');
if (bilingual) {
  const sections = notes.split(/^## (English|简体中文)[ \t]*\r?$/m);
  if (sections.length !== 5 || sections[1] !== 'English' || sections[3] !== '简体中文' ||
      !/\b[A-Za-z]+(?:[ -]+[A-Za-z]+)+\b/.test(prose(sections[2])) || !/\p{Script=Han}/u.test(prose(sections[4]))) {
    throw new Error(`${notesPath} 需要依次在 ## English 和 ## 简体中文 下提供相应语言的更新正文。`);
  }
} else if (!/\p{Script=Han}/u.test(prose(notes))) {
  throw new Error(`${notesPath} 需要用中文介绍本版本的用户可见变化。`);
}

const { GITHUB_SERVER_URL, GITHUB_REPOSITORY } = process.env;
const repository = GITHUB_SERVER_URL && GITHUB_REPOSITORY
  ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}`
  : '';
const lines = bilingual ? [notes] : ['## 本次更新', '', notes];
if (previousTag) {
  const comparison = `${previousTag}...${tag}`;
  lines.push('', repository
    ? `[${bilingual ? 'Full changelog / ' : ''}查看完整变更 ${comparison}](${repository}/compare/${comparison})`
    : `${bilingual ? 'Version range / ' : ''}版本范围 \`${comparison}\``);
}
process.stdout.write(`${lines.join('\n')}\n`);
