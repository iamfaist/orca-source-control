'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const ignoredDirectories = new Set(['.git', 'node_modules', '.next', 'dist', 'build', 'vendor', 'venv', '.venv']);
const maxDiffCharacters = 128_000;

async function run(repo, args, options = {}) {
  const { stdout } = await execFileAsync('git', args, {
    cwd: repo,
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(repo) },
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  return stdout;
}

async function discover(root) {
  const absoluteRoot = path.resolve(root);
  const found = [];
  const pending = [absoluteRoot];

  while (pending.length) {
    const directory = pending.pop();
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }

    if (entries.some(entry => entry.name === 'pyvenv.cfg')) continue;
    if (entries.some(entry => entry.name === '.git')) {
      try {
        const topLevel = (await run(directory, ['rev-parse', '--show-toplevel'])).trim();
        if (await fs.realpath(topLevel) === await fs.realpath(directory)) found.push(directory);
      } catch {
        // Stale .git markers occur in generated content and are not repositories.
      }
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) {
        pending.push(path.join(directory, entry.name));
      }
    }
  }
  return found.sort((a, b) => a.localeCompare(b));
}

function parseStatus(output) {
  const fields = output.split('\0');
  const staged = [];
  const unstaged = [];
  for (const field of fields) {
    if (!field) continue;
    const code = field.slice(0, 2);
    const filePath = field.slice(3);
    if (code[0] !== ' ' && code[0] !== '?') staged.push({ path: filePath, code: code[0] });
    if (code[1] !== ' ' && code[1] !== '?') unstaged.push({ path: filePath, code: code[1] });
    if (code === '??') unstaged.push({ path: filePath, code: '?' });
  }
  return { staged, unstaged };
}

async function status(repo) {
  const [branch, output] = await Promise.all([
    run(repo, ['branch', '--show-current']),
    run(repo, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all']),
  ]);
  return { branch: branch.trim() || `(detached at ${ (await run(repo, ['rev-parse', '--short', 'HEAD'])).trim() })`, ...parseStatus(output) };
}

async function branches(repo) {
  const output = await run(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  return output.split('\n').filter(Boolean);
}

async function switchBranch(repo, name) {
  if (!(await branches(repo)).includes(name)) throw new Error(`Unknown local branch: ${name}`);
  await run(repo, ['switch', '--', name]);
}

function pathspec(repo, filePath) {
  const relativePath = path.relative(repo, path.resolve(repo, filePath));
  if (!relativePath || relativePath === '..' || relativePath.startsWith('..' + path.sep) ||
      relativePath.split(path.sep).includes('.git')) {
    throw new Error('Path must be inside the repository');
  }
  return `:(literal)${relativePath}`;
}

async function stage(repo, filePath) {
  await run(repo, ['add', '--', pathspec(repo, filePath)]);
}

async function unstage(repo, filePath) {
  const spec = pathspec(repo, filePath);
  let hasHead = true;
  try {
    await run(repo, ['rev-parse', '--verify', 'HEAD']);
  } catch {
    hasHead = false;
  }
  await run(repo, hasHead ? ['reset', '-q', 'HEAD', '--', spec] : ['rm', '--cached', '-q', '--', spec]);
}

async function commit(repo, message) {
  if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message.');
  await run(repo, ['commit', '-m', message]);
}

async function commitAll(repo, message) {
  if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message.');
  await run(repo, ['add', '--all', '--', '.']);
  try { await commit(repo, message); }
  catch (error) {
    throw new Error('Commit failed. The staged changes are available for review.\n' + error.message);
  }
}

async function config(repo, name) {
  try { return (await run(repo, ['config', '--get', name])).trim(); }
  catch (error) { if (error.code === 1) return ''; throw error; }
}

async function remoteState(repo) {
  const branch = (await run(repo, ['branch', '--show-current'])).trim();
  const remotes = (await run(repo, ['remote'])).split('\n').filter(Boolean);
  let hasHead = true;
  try { await run(repo, ['rev-parse', '--verify', 'HEAD']); }
  catch { hasHead = false; }
  if (!branch || !hasHead) return {branch, remotes, hasHead};
  const [remote, merge, pushRemote, pushDefault, upstream] = await Promise.all([
    config(repo, 'branch.' + branch + '.remote'),
    config(repo, 'branch.' + branch + '.merge'),
    config(repo, 'branch.' + branch + '.pushRemote'),
    config(repo, 'remote.pushDefault'),
    run(repo, ['for-each-ref', '--format=%(upstream:short)', 'refs/heads/' + branch]),
  ]);
  return {branch, remotes, hasHead, remote, merge, upstream: upstream.trim(), pushRemote: pushRemote || pushDefault};
}

async function pushDestinationProblem(repo, state) {
  if (state.pushRemote && state.pushRemote !== state.remote) {
    return 'Push remote differs from the upstream remote. Configure matching destinations in Git.';
  }
  if (state.remote === '.') return '';
  const [fetchUrls, pushUrls] = await Promise.all([
    run(repo, ['remote', 'get-url', '--all', state.remote]),
    run(repo, ['remote', 'get-url', '--push', '--all', state.remote]),
  ]);
  const urls = pushUrls.trim().split('\n');
  if (urls.length !== 1 || urls[0] !== fetchUrls.trim().split('\n')[0]) {
    return 'The push destination differs from the tracked remote. Configure matching destinations in Git.';
  }
  return '';
}

async function tracking(repo) {
  const state = await remoteState(repo);
  const result = {
    upstream: state.upstream || null, ahead: 0, behind: 0,
    canPush: false, canPull: false, canPublish: false, canMergePull: false,
    canFetch: state.remotes.length > 0,
  };
  if (!state.branch || !state.hasHead) {
    result.reason = state.branch ? 'Create a commit before publishing this branch.' : 'Switch to a branch to pull or push.';
    return result;
  }
  if (!state.remote || !state.merge) {
    result.canPublish = state.remotes.length === 1;
    if (result.canPublish) {
      const problem = await pushDestinationProblem(repo, {...state, remote: state.remotes[0]});
      if (problem) { result.canPublish = false; result.reason = problem; return result; }
    }
    result.reason = result.canPublish ? 'Publish this branch to ' + state.remotes[0] + '.' : state.remotes.length ? 'Choose an upstream in Git before pushing this branch.' : 'Add a Git remote to pull or push.';
    return result;
  }
  if (!state.merge.startsWith('refs/heads/') || (state.remote !== '.' && !state.remotes.includes(state.remote))) {
    result.reason = 'The upstream configuration is unavailable. Configure a branch upstream in Git.';
    return result;
  }
  result.canPull = true;
  try {
    const counts = (await run(repo, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}'])).trim().split(/\s+/).map(Number);
    result.ahead = counts[0];
    result.behind = counts[1];
    result.canPush = true;
  } catch {
    result.pushReason = 'Fetch the upstream branch before pushing.';
  }
  const destinationProblem = await pushDestinationProblem(repo, state);
  if (destinationProblem) { result.canPush = false; result.pushReason = destinationProblem; }
  if (result.ahead && result.behind) {
    result.canMergePull = true;
    result.canPull = false;
    result.pullReason = 'The branches have diverged. Merge or rebase in Git before pulling.';
    result.canPush = false;
    result.pushReason = result.pullReason;
  }
  if (result.pushReason || result.pullReason) result.reason = result.pushReason || result.pullReason;
  return result;
}

async function networkRun(repo, args) {
  const ssh = process.env.GIT_SSH_COMMAND || await config(repo, 'core.sshCommand') || 'ssh';
  return run(repo, ['-c', 'credential.interactive=false', ...args], {
    timeout: 110_000,
    env: {...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never',
      GIT_SSH_COMMAND: ssh + ' -oBatchMode=yes', GIT_CEILING_DIRECTORIES: path.dirname(repo)},
  });
}

async function fetch(repo) {
  const state = await remoteState(repo);
  if (!state.remotes.length) throw new Error('Add a Git remote before fetching.');
  return networkRun(repo, ['fetch', '--all', '--prune', '--no-recurse-submodules']);
}

async function pull(repo) {
  const info = await tracking(repo);
  if (!info.canPull) throw new Error(info.pullReason || info.reason || 'Configure an upstream before pulling.');
  const state = await remoteState(repo);
  return networkRun(repo, ['pull', '--ff-only', '--no-rebase', '--no-recurse-submodules', '--', state.remote, state.merge]);
}

async function pullMerge(repo) {
  const info = await tracking(repo);
  if (!info.canMergePull) throw new Error('Merge pull is available for a diverged upstream branch.');
  const changes = await status(repo);
  if (changes.staged.length || changes.unstaged.length) throw new Error('Commit or stash working changes before merging the upstream branch.');
  const state = await remoteState(repo);
  return networkRun(repo, ['-c', 'core.editor=true', 'pull', '--no-rebase', '--no-ff', '--no-edit', '--no-recurse-submodules', '--', state.remote, state.merge]);
}

async function push(repo) {
  const info = await tracking(repo);
  if (!info.canPush) throw new Error(info.pushReason || info.reason || 'Configure an upstream before pushing.');
  const state = await remoteState(repo);
  return networkRun(repo, ['push', '--no-force', '--no-mirror', '--no-follow-tags', '--porcelain', '--no-recurse-submodules', '--', state.remote, 'refs/heads/' + state.branch + ':' + state.merge]);
}

async function publish(repo) {
  const info = await tracking(repo);
  if (!info.canPublish) throw new Error(info.reason || 'This branch already has an upstream.');
  const state = await remoteState(repo);
  return networkRun(repo, ['push', '--no-force', '--no-mirror', '--no-follow-tags', '--set-upstream', '--porcelain', '--no-recurse-submodules', '--', state.remotes[0], 'refs/heads/' + state.branch + ':refs/heads/' + state.branch]);
}

async function boundedDiff(repo, args, acceptDifferences = false) {
  let output;
  let truncated = false;
  try {
    output = await run(repo, args, { maxBuffer: 1024 * 1024 });
  } catch (error) {
    if (acceptDifferences && error.code === 1) {
      // `git diff --no-index` returns 1 when it finds differences.
      output = error.stdout || '';
    } else if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      output = error.stdout || '';
      truncated = true;
    } else {
      throw error;
    }
  }
  if (truncated || output.length > maxDiffCharacters) {
    return output.slice(0, maxDiffCharacters) + '\n[Diff truncated]';
  }
  return output;
}

async function diff(repo, filePath, staged = false) {
  const spec = pathspec(repo, filePath);
  const options = ['--no-ext-diff', '--no-textconv', '--no-color', '--find-renames'];
  let output = await boundedDiff(repo, ['diff', ...options, ...(staged ? ['--cached'] : []), '--', spec]);
  if (staged && /\n(?:new file mode|deleted file mode) /m.test(output)) {
    const changes = await run(repo, ['diff', '--cached', '--find-renames', '--name-status', '-z', '--']);
    const fields = changes.split('\0');
    let rename;
    for (let index = 0; index < fields.length && fields[index];) {
      const code = fields[index++];
      const oldPath = fields[index++];
      if (!code.startsWith('R') && !code.startsWith('C')) continue;
      const newPath = fields[index++];
      if (oldPath === filePath || newPath === filePath) {
        rename = [oldPath, newPath];
        break;
      }
    }
    if (rename) {
      output = await boundedDiff(repo, [
        'diff', ...options, '--cached', '--', ...rename.map(name => ':(literal)' + name),
      ]);
    }
  }
  if (!output && !staged) {
    const literalPath = spec.slice(':(literal)'.length);
    const untracked = await run(repo, ['ls-files', '--others', '--exclude-standard', '-z', '--', spec]);
    if (!untracked.split('\0').includes(literalPath)) return '';
    const file = path.resolve(repo, literalPath);
    const attributes = await fs.lstat(file);
    if (!attributes.isFile() && !attributes.isSymbolicLink()) return 'No file preview available.';
    if (attributes.size > maxDiffCharacters) return 'File is too large for a diff preview.';
    try {
      output = await boundedDiff(repo, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-index', '--', '/dev/null', literalPath], true);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return 'File is no longer available for preview.';
    }
  }
  return output;
}

async function history(repo, revisions) {
  if (!revisions) {
  const refs = await run(repo, ['for-each-ref', '--format=%(objectname)']);
  let hasHead = true;
  try { await run(repo, ['rev-parse', '--verify', 'HEAD']); }
  catch { hasHead = false; }
  if (!hasHead && !refs.trim()) return '[]';
    revisions = ['--all', ...(hasHead ? ['HEAD'] : [])];
  }
  const output = await run(repo, [
    'log', ...revisions, '--topo-order', '-n', '200',
    '--format=%H%x00%P%x00%h%x00%D%x00%s%x00%an%x00%aI%x00', '--',
  ]);
  const fields = output.split('\0');
  const commits = [];
  for (let i = 0; i + 6 < fields.length; i += 7) {
    commits.push({
      hash: fields[i].trim(), parents: fields[i + 1].split(' ').filter(Boolean),
      shortHash: fields[i + 2], refs: fields[i + 3].split(', ').filter(Boolean),
      subject: fields[i + 4], author: fields[i + 5], date: fields[i + 6],
    });
  }
  return JSON.stringify(commits);
}


async function commitComparison(repo, hash) {
  if (typeof hash !== 'string' || !/^[0-9a-f]{4,64}$/i.test(hash)) {
    throw new Error('Select a valid commit.');
  }
  const canonical = (await run(repo, ['rev-parse', '--verify', hash + '^{commit}'])).trim();
  const record = (await run(repo, ['rev-list', '--parents', '-n', '1', canonical])).trim().split(' ');
  return { hash: canonical, parent: record[1] };
}

async function commitFiles(repo, hash) {
  const comparison = await commitComparison(repo, hash);
  const output = await run(repo, [
    'diff-tree', '--root', '--no-commit-id', '-r', '--find-renames',
    '--name-status', '-z',
    ...(comparison.parent ? [comparison.parent, comparison.hash] : [comparison.hash]), '--',
  ]);
  const fields = output.split('\0');
  const files = [];
  for (let index = 0; index < fields.length && fields[index];) {
    const code = fields[index++][0];
    const firstPath = fields[index++];
    if (code === 'R' || code === 'C') {
      files.push({ code, oldPath: firstPath, path: fields[index++] });
    } else {
      files.push({ code, path: firstPath });
    }
  }
  if (Buffer.byteLength(JSON.stringify(files), 'utf8') > 750_000) {
    throw new Error('This commit has too many files for an inline preview.');
  }
  return files;
}

async function commitDiff(repo, hash, filePath) {
  const comparison = await commitComparison(repo, hash);
  const files = await commitFiles(repo, comparison.hash);
  const file = files.find(item => item.path === filePath);
  if (!file) throw new Error('This file is not part of the selected commit.');
  const specs = [file.oldPath, file.path].filter(Boolean).map(name => ':(literal)' + name);
  const args = comparison.parent
    ? ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', comparison.parent, comparison.hash, '--', ...specs]
    : ['show', '--format=', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', comparison.hash, '--', ...specs];
  return boundedDiff(repo, args);
}

async function revisionFile(repo, revision, filePath) {
  const listing = revision
    ? await run(repo, ['ls-tree', '-z', revision, '--', filePath])
    : await run(repo, ['ls-files', '--stage', '-z', '--', ':(literal)' + filePath]);
  const entry = listing.split('\0').find(row => row.slice(row.indexOf('\t') + 1) === filePath);
  if (!entry) throw new Error('The revision no longer contains this file.');
  const [mode, typeOrHash, hashOrStage] = entry.slice(0, entry.indexOf('\t')).split(' ');
  if (!revision && hashOrStage !== '0') throw new Error('Resolve the merge conflict before opening its staged revision.');
  const hash = revision ? hashOrStage : typeOrHash;
  const label = revision ? revision.slice(0, 8) : 'index';
  if (mode === '160000') {
    return { content: Buffer.from('Submodule ' + filePath + '\nCommit ' + hash + '\n'), suffix: '.txt', revision, label };
  }
  const content = await run(repo, ['cat-file', 'blob', hash], { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 });
  return { content, revision, label };
}

async function editorFile(repo, filePath, staged = false) {
  const spec = pathspec(repo, filePath);
  const name = spec.slice(':(literal)'.length);
  const changes = await status(repo);
  const files = staged ? changes.staged : changes.unstaged;
  const file = files.find(item => item.path === name);
  if (!file) throw new Error('The file changed. Refresh the repository.');
  if (!staged && file.code !== 'D') {
    const target = path.resolve(repo, name);
    const attributes = await fs.lstat(target);
    if (attributes.isSymbolicLink()) {
      return {content: Buffer.from(await fs.readlink(target)), suffix: '.txt', label: 'symlink-working'};
    }
    if (attributes.isDirectory()) {
      const [head, changes] = await Promise.all([
        run(target, ['rev-parse', 'HEAD']),
        run(target, ['status', '--short']),
      ]);
      return {content: Buffer.from('Submodule ' + name + '\nCommit ' + head.trim() + '\n\n' + (changes || 'Working tree clean\n')), suffix: '.txt', label: 'submodule-working'};
    }
    return { path: target };
  }
  const revision = staged && file.code === 'D' ? 'HEAD' : '';
  const snapshot = await revisionFile(repo, revision, name);
  snapshot.label = revision === 'HEAD' ? (await run(repo, ['rev-parse', '--short', 'HEAD'])).trim() : 'index';
  return snapshot;
}

async function commitEditorFile(repo, hash, filePath) {
  const comparison = await commitComparison(repo, hash);
  const files = await commitFiles(repo, comparison.hash);
  const file = files.find(item => item.path === filePath);
  if (!file) throw new Error('This file is not part of the selected commit.');
  const revision = file.code === 'D' ? comparison.parent : comparison.hash;
  return revisionFile(repo, revision, file.path);
}

async function excludeEditorCache(repo) {
  const exclude = (await run(repo, ['rev-parse', '--git-path', 'info/exclude'])).trim();
  const target = path.resolve(repo, exclude);
  try {
    const attributes = await fs.lstat(target);
    if (!attributes.isFile() || attributes.isSymbolicLink()) throw new Error('Git exclude file is unavailable.');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  let content = '';
  try { content = await fs.readFile(target, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (content.split('\n').includes('/.orca-source-control-cache/')) return;
  await fs.mkdir(path.dirname(target), {recursive: true});
  await fs.appendFile(target, '\n/.orca-source-control-cache/\n');
}

module.exports = { tracking, pullMerge, pull, push, fetch, publish, commitAll, discover, status, branches, switchBranch, stage, unstage, commit, diff, history, commitFiles, commitDiff, editorFile, commitEditorFile, excludeEditorCache };
