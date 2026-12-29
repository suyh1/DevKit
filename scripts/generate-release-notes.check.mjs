import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./generate-release-notes.mjs', import.meta.url));
const repository = 'example/DevKit';

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'devkit-release-notes-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  git('init', '--quiet');
  git('config', 'user.name', 'Release Notes Test');
  git('config', 'user.email', 'release-notes@example.com');
  git('config', 'commit.gpgSign', 'false');
  git('config', 'tag.gpgSign', 'false');
  return {
    git,
    writeNotes(version, content) {
      const folder = path.join(cwd, 'docs/releases');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, version + '.md'), content);
      git('add', 'docs/releases');
    },
    commit(subject) {
      git('commit', '--quiet', '--allow-empty', '-m', subject);
      return git('rev-parse', 'HEAD').trim();
    },
    notes(tag, publishedTags) {
      const file = path.join(cwd, 'published-tags.txt');
      writeFileSync(file, publishedTags.join('\n'));
      return execFileSync(process.execPath, [script, tag, file], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: repository },
      });
    },
    onlineNotes(tag, responses) {
      const mock = path.join(cwd, 'github.mjs');
      writeFileSync(mock, `
        const expected = ${JSON.stringify(responses)};
        globalThis.fetch = async (url, options) => {
          const [name, status, patch] = expected.shift() ?? [];
          if (url !== 'https://api.github.com/repos/${repository}/releases/tags/' + name ||
              options.headers.Authorization !== 'Bearer fake') throw Error('Unexpected release lookup ' + url);
          return Response.json({ tag_name:name, draft:false, prerelease:false, published_at:'2026-01-01T12:00:00Z', ...patch }, { status });
        };
        process.on('exit', code => { if (code === 0 && expected.length) throw Error('Skipped a release lookup'); });
      `);
      return execFileSync(process.execPath, ['--import', './github.mjs', script, tag, '--github'], {
        cwd, encoding: 'utf8', stdio: 'pipe',
        env: { ...process.env, GH_TOKEN: 'fake', GITHUB_API_URL: 'https://api.github.com',
          GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: repository },
      });
    },
  };
}

test('publishes the tagged Chinese notes and links to the latest reachable published stable version', t => {
  const { git, commit, notes, writeNotes } = fixture(t);
  commit('Initial workspace');
  git('tag', '1.9.0');
  git('switch', '--quiet', '--detach', '1.9.0');
  commit('Unrelated maintenance branch');
  git('tag', '1.11.9');
  git('switch', '--quiet', '--detach', '1.9.0');
  commit('Previously released change');
  git('tag', 'v1.10.0');
  commit('feat: improve SSH workspace');
  git('tag', '1.11.0');
  git('tag', '1.12.0-rc.1');
  const summary = '- 改进 SSH 工作区。\n- 支持删除共享待办清单。';
  writeNotes('1.12.0', summary);
  commit('fix: allow deleting shared todo lists');
  git('tag', '-a', 'v1.12.0', '-m', 'Release DevKit');
  writeNotes('1.12.0', '标签创建后的草稿。');

  const body = notes('v1.12.0', ['1.9.0', '1.11.9', '1.12.0-rc.1', 'v1.10.0']);
  assert.equal(body, `## 本次更新\n\n${summary}\n\n[查看完整变更 v1.10.0...v1.12.0](https://github.com/${repository}/compare/v1.10.0...v1.12.0)\n`);
  assert.equal(notes('v1.12.0', []), `## 本次更新\n\n${summary}\n`);
});

test('GitHub notes probe reachable stable tags in order and stop at the first public release', t => {
  const { git, commit, onlineNotes, writeNotes } = fixture(t);
  commit('Initial');
  git('tag', '3.0.0');
  git('switch', '--quiet', '--detach', '3.0.0');
  commit('Maintenance branch');
  git('tag', '4.1.8');
  git('switch', '--quiet', '--detach', '3.0.0');
  commit('Main branch');
  for (const tag of ['v4.0.9', '4.1.0', '4.1.1', '4.1.2', '4.1.9-rc.1', '5.0.0']) git('tag', tag);
  writeNotes('4.2.0', '## English\nA new tool.\n## 简体中文\n发布新工具。');
  commit('New version');
  git('tag', '-a', '4.2.0', '-m', 'Release');
  assert.match(onlineNotes('4.2.0', [['4.1.2', 200]]), /4\.1\.2\.\.\.4\.2\.0/);
  assert.match(onlineNotes('4.2.0', [
    ['4.1.2', 404], ['4.1.1', 200, { draft:true }], ['4.1.0', 200, { prerelease:true }], ['v4.0.9', 200],
  ]), /v4\.0\.9\.\.\.4\.2\.0/);
  for (const status of [403, 429, 502]) assert.throws(() => onlineNotes('4.2.0', [['4.1.2', status]]), /Cannot verify release/);
  assert.throws(() => onlineNotes('4.2.0', [['4.1.2', 200, { tag_name:'wrong' }]]), /Invalid GitHub release/);
  assert.throws(() => onlineNotes('4.2.0', [['4.1.2', 200, { published_at:null }]]), /Missing publication date/);
});

test('missing, empty and English-only release descriptions stop publication', t => {
  const { git, commit, notes, writeNotes } = fixture(t);
  for (const [version, content] of [['1.0.0', null], ['1.0.1', '  '], ['1.0.2', '## 本次更新\n\nEnglish commit title']]) {
    if (content !== null) writeNotes(version, content);
    commit('English commit title');
    git('tag', '-a', version, '-m', 'Release');
    assert.throws(() => notes(version, []), error => {
      assert.ok(error.stderr.includes(`docs/releases/${version}.md`));
      return true;
    });
  }
});

test('new releases publish both language sections and reject missing translations', t => {
  const { git, commit, notes, writeNotes } = fixture(t);
  commit('Previous release');
  git('tag', '3.3.3');
  const english = '## English\n\n- Compare two archives by dropping both files.';
  const chinese = '## 简体中文\n\n- 拖入两个压缩包即可对比。';
  const content = `${english}\n\n${chinese}`;
  for (const [index, body] of [english, chinese, english + '\n\n## 简体中文', '## English\n\n' + chinese, content].entries()) {
    const version = `3.4.${index}`;
    writeNotes(version, body);
    commit('Document archive comparison / 说明压缩包对比');
    git('tag', version);
    if (body !== content) assert.throws(() => notes(version, []), /需要依次/);
    else assert.equal(notes(version, ['3.3.3']), `${content}\n\n[Full changelog / 查看完整变更 3.3.3...${version}](https://github.com/${repository}/compare/3.3.3...${version})\n`);
  }
});
