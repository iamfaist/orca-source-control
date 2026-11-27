'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const git = require('./git.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-git-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  await fs.mkdir(repo);
  const run = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'test@example.invalid');
  run('config', 'user.name', 'Test');
  await fs.writeFile(path.join(repo, 'file.txt'), 'initial\n');
  run('add', 'file.txt');
  run('commit', '-qm', 'initial');
  return { root, repo, run };
}

test('discovers repositories including nested repos and linked worktrees', async t => {
  const { root, repo } = await fixture(t);
  const nested = path.join(repo, 'nested');
  await fs.mkdir(nested);
  execFileSync('git', ['init', '-q', nested]);
  const worktree = path.join(root, 'linked');
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-qb', 'linked', worktree]);
  assert.deepEqual(await git.discover(root), [repo, nested, worktree].sort((a, b) => a.localeCompare(b)));
});

test('reports changes, stages paths safely, diffs, commits and lists history', async t => {
  const { repo, run } = await fixture(t);
  await fs.writeFile(path.join(repo, 'file.txt'), 'changed\n');
  await fs.writeFile(path.join(repo, 'new file.txt'), 'new\n');
  assert.deepEqual(await git.status(repo), {
    branch: 'main', staged: [],
    unstaged: [{ path: 'file.txt', code: 'M' }, { path: 'new file.txt', code: '?' }],
  });
  await git.stage(repo, 'new file.txt');
  await git.stage(repo, 'file.txt');
  assert.equal((await git.diff(repo, 'file.txt', true)).includes('+changed'), true);
  assert.deepEqual((await git.status(repo)).staged.map(item => item.path), ['file.txt', 'new file.txt']);
  await git.unstage(repo, 'new file.txt');
  await git.commit(repo, 'update files');
  assert.equal((await git.history(repo)).includes('update files'), true);
  assert.deepEqual(await git.branches(repo), ['main']);
  await git.switchBranch(repo, 'main');
  await assert.rejects(git.stage(repo, '../outside'));
  run('status', '--porcelain');
});

test('treats wildcard filenames literally and renders untracked diffs', async t => {
  const { repo } = await fixture(t);
  await fs.writeFile(path.join(repo, '*.txt'), 'literal wildcard\n');
  const output = await git.diff(repo, '*.txt');
  assert.match(output, /literal wildcard/);
  await git.stage(repo, '*.txt');
  assert.deepEqual((await git.status(repo)).staged.map(item => item.path), ['*.txt']);
});

test('working and staged previews describe additions and deletions', async t => {
  const {repo, run} = await fixture(t);
  await fs.writeFile(path.join(repo, 'new file.txt'), 'untracked line\n');
  const untracked = await git.diff(repo, 'new file.txt');
  assert.match(untracked, /^diff --git a\/new file\.txt b\/new file\.txt/m);
  assert.match(untracked, /^\+untracked line$/m);

  await fs.unlink(path.join(repo, 'file.txt'));
  assert.match(await git.diff(repo, 'file.txt'), /^-initial$/m);
  await git.stage(repo, 'file.txt');
  assert.match(await git.diff(repo, 'file.txt', true), /^-initial$/m);

  await fs.writeFile(path.join(repo, 'added.txt'), 'indexed line\n');
  await git.stage(repo, 'added.txt');
  const stagedAddition = await git.diff(repo, 'added.txt', true);
  assert.match(stagedAddition, /^\+indexed line$/m);
  assert.doesNotMatch(stagedAddition, /Diff truncated/);
});

test('bounds untracked file previews before exceeding the child output buffer', async t => {
  const {repo} = await fixture(t);
  const filePath = path.join(repo, 'large.txt');
  await fs.writeFile(filePath, 'x\n'.repeat(50_000));
  const preview = await git.diff(repo, 'large.txt');
  assert.ok(preview.length < 129_000);
  assert.match(preview, /Diff truncated/);
  assert.match(preview, /^\+x$/m);
});

test('commit previews preserve rename and literal-path metadata', async t => {
  const {repo, run} = await fixture(t);
  run('mv', 'file.txt', 'renamed *.txt');
  run('commit', '-qm', 'rename literal path');
  const hash = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repo, encoding: 'utf8'}).trim();
  const files = await git.commitFiles(repo, hash);
  assert.deepEqual(files, [{code: 'R', oldPath: 'file.txt', path: 'renamed *.txt'}]);
  const patch = await git.commitDiff(repo, hash, 'renamed *.txt');
  assert.match(patch, /rename from file\.txt/);
  assert.match(patch, /rename to renamed \*\.txt/);
});

test('staged rename previews include both paths for either changed-file row', async t => {
  const {repo, run} = await fixture(t);
  const renamed = 'renamed *.txt';
  run('mv', 'file.txt', renamed);
  const destinationPreview = await git.diff(repo, renamed, true);
  assert.match(destinationPreview, /rename from file\.txt/);
  assert.match(destinationPreview, /rename to renamed \*\.txt/);
  const sourcePreview = await git.diff(repo, 'file.txt', true);
  assert.match(sourcePreview, /rename from file\.txt/);
  assert.match(sourcePreview, /rename to renamed \*\.txt/);
});

test('handles unborn repositories and detached HEAD status', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-unborn-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root]);
  await fs.writeFile(path.join(root, 'first.txt'), 'first\n');
  await git.stage(root, 'first.txt');
  await git.unstage(root, 'first.txt');
  assert.deepEqual((await git.status(root)).unstaged, [{ path: 'first.txt', code: '?' }]);
  execFileSync('git', ['-C', root, 'add', 'first.txt']);
  execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'root']);
  execFileSync('git', ['-C', root, 'checkout', '--detach', '-q']);
  assert.match((await git.status(root)).branch, /^\(detached at [0-9a-f]+\)$/);
  assert.match(await git.history(root), /root/);
  await assert.rejects(git.switchBranch(root, '--help'));
});

test('history carries exact parents, refs and detached commits into connected graph lanes', async t => {
  const { repo, run } = await fixture(t);
  run('switch', '-qc', 'feature');
  await fs.writeFile(path.join(repo, 'feature.txt'), 'feature\n');
  run('add', 'feature.txt');
  run('commit', '-qm', 'feature subject with <markup>');
  run('switch', '-q', 'main');
  await fs.writeFile(path.join(repo, 'main.txt'), 'main\n');
  run('add', 'main.txt');
  run('commit', '-qm', 'main change');
  run('merge', '--no-ff', '-qm', 'merge feature', 'feature');
  const records = JSON.parse(await git.history(repo));
  assert.equal(records[0].parents.length, 2);
  assert.ok(records[0].refs.includes('HEAD -> main'));
  assert.ok(records.some(record => record.subject === 'feature subject with <markup>'));
  const { layoutHistory, rowHeight } = require('./history.js');
  const { rows } = layoutHistory(records);
  for (let i = 0; i < rows.length - 1; i++) {
    const outgoing = rows[i].paths.filter(edge => edge.y2 === rowHeight).map(edge => [edge.x2, edge.color]);
    const incoming = rows[i + 1].paths.filter(edge => edge.y1 === 0).map(edge => [edge.x1, edge.color]);
    const sort = items => items.map(JSON.stringify).sort();
    // Multiple child lines may converge on one continuing parent lane.
    assert.deepEqual([...new Set(sort(outgoing))], [...new Set(sort(incoming))]);
  }
  run('checkout', '--detach', '-q');
  await fs.writeFile(path.join(repo, 'detached.txt'), 'detached\n');
  run('add', 'detached.txt');
  run('commit', '-qm', 'detached commit');
  assert.ok(JSON.parse(await git.history(repo)).some(record => record.subject === 'detached commit'));
});

test('expands root commits, renamed paths, deleted files and merge changes against first parent', async t => {
  const { repo, run } = await fixture(t);
  const head = () => execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repo, encoding: 'utf8'}).trim();
  const root = head();
  assert.deepEqual(await git.commitFiles(repo, root), [{code: 'A', path: 'file.txt'}]);
  assert.match(await git.commitDiff(repo, root, 'file.txt'), /\+initial/);

  run('mv', 'file.txt', 'renamed\nfile.txt');
  run('commit', '-qm', 'rename');
  const renamed = head();
  assert.deepEqual(await git.commitFiles(repo, renamed), [
    {code: 'R', oldPath: 'file.txt', path: 'renamed\nfile.txt'},
  ]);
  assert.match(await git.commitDiff(repo, renamed, 'renamed\nfile.txt'), /rename from file.txt/);
  run('rm', 'renamed\nfile.txt');
  run('commit', '-qm', 'delete');
  assert.deepEqual(await git.commitFiles(repo, head()), [{code: 'D', path: 'renamed\nfile.txt'}]);
  assert.match(await git.commitDiff(repo, head(), 'renamed\nfile.txt'), /-initial/);

  run('switch', '-qc', 'feature');
  await fs.writeFile(path.join(repo, 'feature.txt'), 'feature\n');
  run('add', 'feature.txt');
  run('commit', '-qm', 'feature');
  run('switch', '-q', 'main');
  await fs.writeFile(path.join(repo, 'main.txt'), 'main\n');
  run('add', 'main.txt');
  run('commit', '-qm', 'main');
  run('merge', '--no-ff', '-qm', 'merge', 'feature');
  assert.deepEqual(await git.commitFiles(repo, head()), [{code: 'A', path: 'feature.txt'}]);
  assert.match(await git.commitDiff(repo, head(), 'feature.txt'), /\+feature/);
  await assert.rejects(git.commitDiff(repo, head(), '../outside'), /not part/);
  await assert.rejects(git.commitFiles(repo, '--all'), /valid commit/);
});

test('historical diff previews are bounded and wildcard filenames stay literal', async t => {
  const {repo, run} = await fixture(t);
  await fs.writeFile(path.join(repo, '*.txt'), 'literal\n');
  await fs.writeFile(path.join(repo, 'huge.txt'), 'long line '.repeat(100_000) + '\n');
  run('add', '*.txt', 'huge.txt');
  run('commit', '-qm', 'large files');
  const hash = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repo, encoding: 'utf8'}).trim();
  const preview = await git.commitDiff(repo, hash, '*.txt');
  assert.match(preview, /\+literal/);
  assert.doesNotMatch(preview, /long line/);
  const large = await git.commitDiff(repo, hash, 'huge.txt');
  assert.ok(large.length < 129_000);
  assert.match(large, /Diff truncated/);
});

test('editor files retain exact staged and historical content while working files use originals', async t => {
  const {repo, run} = await fixture(t);
  await fs.writeFile(path.join(repo, 'file.txt'), 'staged\n');
  run('add', 'file.txt');
  await fs.writeFile(path.join(repo, 'file.txt'), 'working\n');
  assert.deepEqual(await git.editorFile(repo, 'file.txt'), {path: path.join(repo, 'file.txt')});
  assert.equal((await git.editorFile(repo, 'file.txt', true)).content.toString(), 'staged\n');
  await fs.unlink(path.join(repo, 'file.txt'));
  assert.equal((await git.editorFile(repo, 'file.txt')).content.toString(), 'staged\n');
  run('add', 'file.txt');
  assert.equal((await git.editorFile(repo, 'file.txt', true)).content.toString(), 'initial\n');
  run('commit', '-qm', 'delete');
  const hash = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: repo, encoding: 'utf8'}).trim();
  assert.equal((await git.commitEditorFile(repo, hash, 'file.txt')).content.toString(), 'initial\n');
  await assert.rejects(git.editorFile(repo, '../outside'));
});

test('editor previews symlink text and changed nested repository directories', async t => {
  const {repo, run} = await fixture(t);
  await fs.symlink('/outside/workspace', path.join(repo, 'link'));
  const link = await git.editorFile(repo, 'link');
  assert.equal(link.content.toString(), '/outside/workspace');
  assert.equal(link.label, 'symlink-working');
  const nested = path.join(repo, 'nested');
  await fs.mkdir(nested);
  execFileSync('git', ['init', '-qb', 'main', nested]);
  execFileSync('git', ['-C', nested, 'config', 'user.name', 'Test']);
  execFileSync('git', ['-C', nested, 'config', 'user.email', 'test@example.invalid']);
  await fs.writeFile(path.join(nested,'nested.txt'), 'nested\n');
  execFileSync('git', ['-C', nested, 'add', 'nested.txt']);
  execFileSync('git', ['-C', nested, 'commit', '-qm', 'nested']);
  run('add', 'nested');
  run('commit', '-qm', 'nested gitlink');
  await fs.writeFile(path.join(nested,'nested.txt'), 'changed\n');
  const summary = await git.editorFile(repo, 'nested');
  assert.match(summary.content.toString(), /Submodule nested/);
  assert.match(summary.content.toString(), /nested.txt/);
});

test('historical and staged gitlinks open without fetching their missing commit objects', async t => {
  const {repo, run} = await fixture(t);
  const missing = '0123456789012345678901234567890123456789';
  run('update-index', '--add', '--cacheinfo', '160000,' + missing + ',nested');
  const index = await git.editorFile(repo, 'nested', true);
  assert.match(index.content.toString(), new RegExp(missing));
  run('commit', '-qm', 'missing gitlink');
  const hash = execFileSync('git', ['rev-parse', 'HEAD'], {cwd:repo, encoding:'utf8'}).trim();
  const historical = await git.commitEditorFile(repo, hash, 'nested');
  assert.match(historical.content.toString(), new RegExp(missing));
});

async function remoteFixture(t) {
  const fixtureData = await fixture(t);
  const {root, repo, run} = fixtureData;
  const bare = path.join(root, 'remote.git');
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', bare]);
  run('remote', 'add', 'origin', bare);
  await git.publish(repo);
  const other = path.join(root, 'other');
  execFileSync('git', ['clone', '-q', bare, other]);
  const elsewhere = (...args) => execFileSync('git', args, {cwd:other, stdio:'pipe'});
  elsewhere('config', 'user.name', 'Other');
  elsewhere('config', 'user.email', 'other@example.invalid');
  return {...fixtureData, bare, other, elsewhere};
}

test('publishes, counts fetched incoming/outgoing commits and pulls/pushes tracked branches', async t => {
  const {repo, other, run, elsewhere} = await remoteFixture(t);
  let tracking = await git.tracking(repo);
  assert.equal(tracking.upstream, 'origin/main');
  assert.equal(tracking.ahead, 0);
  assert.equal(tracking.behind, 0);
  await fs.writeFile(path.join(other, 'remote.txt'), 'remote\n');
  elsewhere('add', '.'); elsewhere('commit', '-qm', 'remote change'); elsewhere('push', '-q');
  await git.fetch(repo);
  tracking = await git.tracking(repo);
  assert.equal(tracking.behind, 1);
  await git.pull(repo);
  assert.equal(await fs.readFile(path.join(repo, 'remote.txt'),'utf8'), 'remote\n');
  await fs.writeFile(path.join(repo, 'local.txt'), 'local\n');
  run('add', '.'); run('commit', '-qm', 'local change');
  assert.equal((await git.tracking(repo)).ahead, 1);
  await git.push(repo);
  assert.equal((await git.tracking(repo)).ahead, 0);
});

test('divergence blocks remote mutations and mismatched push destinations cannot be used', async t => {
  const {repo, other, root, run, elsewhere} = await remoteFixture(t);
  await fs.writeFile(path.join(other, 'remote.txt'), 'remote\n');
  elsewhere('add', '.'); elsewhere('commit', '-qm', 'remote change'); elsewhere('push', '-q');
  await fs.writeFile(path.join(repo, 'local.txt'), 'local\n');
  run('add', '.'); run('commit', '-qm', 'local change');
  await git.fetch(repo);
  const tracking = await git.tracking(repo);
  assert.equal(tracking.ahead, 1);
  assert.equal(tracking.behind, 1);
  assert.equal(tracking.canPull, false);
  assert.equal(tracking.canPush, false);
  await assert.rejects(git.pull(repo), /diverged/);
  await assert.rejects(git.push(repo), /diverged/);
  run('reset', '--hard', 'origin/main');
  run('remote', 'add', 'elsewhere', path.join(root,'unused.git'));
  run('config', 'branch.main.pushRemote', 'elsewhere');
  assert.equal((await git.tracking(repo)).canPush, false);
  await assert.rejects(git.push(repo), /differs/);
});

test('unborn and detached states explain unavailable actions and publication requires one remote', async t => {
  const {root, repo, run} = await fixture(t);
  assert.equal((await git.tracking(repo)).canPublish, false);
  run('remote', 'add', 'origin', path.join(root,'remote.git'));
  assert.equal((await git.tracking(repo)).canPublish, true);
  run('remote', 'add', 'other', path.join(root,'other.git'));
  assert.equal((await git.tracking(repo)).canPublish, false);
  await assert.rejects(git.publish(repo), /Choose an upstream/);
  run('checkout', '--detach', '-q');
  const detached = await git.tracking(repo);
  assert.equal(detached.canPull, false);
  assert.equal(detached.canPush, false);
  assert.match(detached.reason, /Switch to a branch/);
  run('switch', '--orphan', 'new');
  assert.match((await git.tracking(repo)).reason, /Create a commit/);
});

test('remote failures surface and a stale tracking ref cannot force push over a newer remote', async t => {
  const {repo, other, root, run, elsewhere} = await remoteFixture(t);
  await fs.writeFile(path.join(other, 'remote.txt'), 'remote\n');
  elsewhere('add', '.'); elsewhere('commit', '-qm', 'remote change'); elsewhere('push', '-q');
  await fs.writeFile(path.join(repo, 'local.txt'), 'local\n');
  run('add', '.'); run('commit', '-qm', 'local change');
  await assert.rejects(git.push(repo), /rejected|fetch first/);
  run('remote', 'set-url', 'origin', path.join(root,'missing.git'));
  await assert.rejects(git.fetch(repo), /not appear to be a git repository/);
});

test('stage all and commit keeps normal commits index-only and validates message before staging', async t => {
  const {repo, run} = await fixture(t);
  await fs.writeFile(path.join(repo,'file.txt'), 'updated\n');
  await fs.writeFile(path.join(repo,'new.txt'), 'new\n');
  await assert.rejects(git.commitAll(repo, ' '), /message/);
  assert.equal((await git.status(repo)).staged.length, 0);
  await git.stage(repo, 'file.txt');
  await git.commit(repo, 'staged only');
  assert.equal((await git.status(repo)).unstaged[0].path, 'new.txt');
  await git.commitAll(repo, 'all files');
  assert.equal((await git.status(repo)).unstaged.length, 0);
  assert.match(execFileSync('git', ['log','-1','--format=%s'], {cwd:repo,encoding:'utf8'}), /all files/);
});

test('configured push URLs cannot route a tracking push to a different destination', async t => {
  const {repo, root, run} = await remoteFixture(t);
  run('remote', 'set-url', '--push', 'origin', path.join(root,'different.git'));
  const tracking = await git.tracking(repo);
  assert.equal(tracking.canPull, true);
  assert.equal(tracking.canPush, false);
  assert.match(tracking.pushReason, /destination differs/);
  await assert.rejects(git.push(repo), /destination differs/);
  run('branch', '--unset-upstream');
  assert.equal((await git.tracking(repo)).canPublish, false);
});

test('failed stage-all commit keeps staged files for inspection', async t => {
  const {repo} = await fixture(t);
  await fs.writeFile(path.join(repo,'new.txt'), 'new\n');
  const hook = path.join(repo,'.git','hooks','pre-commit');
  await fs.writeFile(hook, '#!/bin/sh\nexit 1\n', {mode: 0o755});
  await assert.rejects(git.commitAll(repo, 'blocked'), /staged changes are available/);
  assert.deepEqual((await git.status(repo)).staged, [{path:'new.txt',code:'A'}]);
});

test('explicit merge pull combines divergent commits and refuses dirty working trees', async t => {
  const {repo, other, run, elsewhere} = await remoteFixture(t);
  await fs.writeFile(path.join(other, 'remote.txt'), 'remote\n');
  elsewhere('add', '.'); elsewhere('commit', '-qm', 'remote change'); elsewhere('push', '-q');
  await fs.writeFile(path.join(repo, 'local.txt'), 'local\n');
  run('add', '.'); run('commit', '-qm', 'local change');
  await git.fetch(repo);
  assert.equal((await git.tracking(repo)).canMergePull, true);
  await fs.writeFile(path.join(repo, 'dirty.txt'), 'untracked\n');
  await assert.rejects(git.pullMerge(repo), /Commit or stash/);
  await fs.unlink(path.join(repo, 'dirty.txt'));
  await git.pullMerge(repo);
  assert.equal(await fs.readFile(path.join(repo, 'remote.txt'), 'utf8'), 'remote\n');
  assert.equal(await fs.readFile(path.join(repo, 'local.txt'), 'utf8'), 'local\n');
  const parents = execFileSync('git',['rev-list','--parents','-1','HEAD'],{cwd:repo,encoding:'utf8'}).trim().split(' ');
  assert.equal(parents.length,3);
  assert.equal((await git.tracking(repo)).behind,0);
});
