import { realpath, lstat, mkdir, readFile, writeFile, chmod } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { isAbsolute, relative, sep, join, basename, extname } from 'node:path'
import git from './git.cjs'
import ops from './git-operations.cjs'

async function ownedDirectory(directory) {
  try { await mkdir(directory, {mode: 0o700}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('The editor cache path is unavailable.');
}

async function cacheDirectory(root, repositories) {
  const marker = join(root, '.git');
  let internalGit = false;
  try { internalGit = (await lstat(marker)).isDirectory(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let directory;
  if (internalGit) {
    directory = join(marker, 'orca-source-control');
    await ownedDirectory(directory);
  } else {
    directory = join(root, '.orca-source-control-cache');
    let created = false;
    try { await mkdir(directory, {mode: 0o700}); created = true; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    await ownedDirectory(directory);
    const owner = join(directory, '.owner');
    const ownerText = 'Orca Source Control revision cache\n';
    if (created) await writeFile(owner, ownerText, {flag: 'wx', mode: 0o600});
    else if (await readFile(owner, 'utf8') !== ownerText) throw new Error('The editor cache folder belongs to another application.');
    if (repositories.has(root)) await git.excludeEditorCache(root);
  }
  return directory;
}

async function snapshotPath(root, repositories, repo, filePath, snapshot) {
  let directory = await cacheDirectory(root, repositories);
  const key = createHash('sha256').update(repo).update('\0').update(filePath).update('\0').update(snapshot.content).digest('hex');
  directory = join(directory, key.slice(0, 24));
  await ownedDirectory(directory);
  const base = basename(filePath).replace(/[\x00-\x1f]/g, '_');
  const extension = extname(base);
  const stem = extension ? base.slice(0, -extension.length) : base;
  const label = snapshot.label || 'revision';
  const safeName = stem + '@' + label + extension + (snapshot.suffix || '');
  const file = join(directory, safeName);
  try { await writeFile(file, snapshot.content, {flag: 'wx', mode: 0o444}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || !(await readFile(file)).equals(snapshot.content)) {
      throw new Error('The revision snapshot changed. Refresh the repository.');
    }
  }
  await chmod(file, 0o444);
  return relative(root, file);
}

export default function activate(orca) {
  let currentRoot
  let repositories = new Set()
  const busy = new Set()
  const previewFiles = new Map()
  const previews = new Map()
  let lastClick = 0

  async function previewFile(root, id) {
    const directory = await cacheDirectory(root, repositories)
    const file = join(directory, 'Git Changes.orcagitdiff')
    try {
      await writeFile(file, id, {flag:'wx', mode:0o444})
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const info = await lstat(file)
      if (!info.isFile() || info.size !== id.length || await readFile(file, 'utf8') !== id) {
        throw new Error('The Git Changes preview file has been replaced.')
      }
    }
    return relative(root, file)
  }
  orca.panels.handle('preview.read', ({id}) => previews.get(id) || null)


  orca.panels.handle('scm', async (input) => {
    const click = input.action === 'preview' ? ++lastClick : 0
    const context = await orca.host.call('workspace.readContext')
    if (!context?.workspaceId) throw new Error('Open a workspace to view its repositories.')
    const { workspaces } = await orca.host.call('workspace.list')
    const workspace = workspaces.find(row => row.id === context.workspaceId)
    if (!workspace || (workspace.hostId && workspace.hostId !== 'local')) {
      throw new Error('Open a local workspace to use Source Control.')
    }
    const root = await realpath(workspace.path)
    if (input.action === 'discover') {
      const paths = await git.discover(root)
      currentRoot = root
      repositories = new Set(paths)
      return paths
    }
    if (currentRoot !== root || !repositories.has(input.repo)) {
      throw new Error('The workspace changed. Refresh the repository list.')
    }
    const repo = await realpath(input.repo)
    const tail = relative(root, repo)
    if (repo !== input.repo || tail === '..' || tail.startsWith('..' + sep) || isAbsolute(tail)) {
      throw new Error('The repository moved. Refresh the repository list.')
    }
    async function openSnapshot(snapshot) {
      let file;
      if (snapshot.path) {
        const target = await realpath(snapshot.path);
        const local = relative(root, target);
        if (local === '..' || local.startsWith('..' + sep) || isAbsolute(local)) {
          throw new Error('The file points outside the workspace.');
        }
        file = relative(root, snapshot.path);
      } else {
        file = await snapshotPath(root, repositories, repo, input.path, snapshot);
      }
      await orca.host.call('editor.open', {workspaceId: context.workspaceId, path: file});
      return true;
    }
    const mutations = new Set(['pull', 'push', 'fetch', 'publish', 'commitAll', 'switchBranch', 'stage', 'unstage', 'commit', 'stageAll', 'unstageAll', 'createBranch', 'stashSave', 'stashApply', 'createTag', 'clone', 'addRemote', 'checkoutTag', 'pullMerge', 'detach', 'cherryPick', 'branchAt', 'tagAt']);
    const mutation = mutations.has(input.action);
    if (mutation && busy.has(repo)) throw new Error('A Git operation is already running for this repository.');
    if (mutation) busy.add(repo);
    try {
    switch (input.action) {
      case 'preview': {
        const patch = input.hash ? await git.commitDiff(repo, input.hash, input.path) : await git.diff(repo, input.path, input.staged === true)
        if (click !== lastClick) return false
        const id = createHash('sha256').update(root).digest('hex')
        if (!previewFiles.has(id)) {
          previewFiles.set(id, previewFile(root, id).finally(() => previewFiles.delete(id)))
        }
        const file = await previewFiles.get(id)
        if (click !== lastClick) return false
        const preview = { repo, path:input.path, hash:input.hash || '', staged:input.staged === true, patch }
        previews.set(id, preview)
        orca.panels.post('preview.changed', {id})
        await orca.host.call('editor.open', {workspaceId:context.workspaceId, path:file})
        return true
      }
      case 'openFile': return openSnapshot(await git.editorFile(repo, input.path, input.staged === true))
      case 'openCommitFile': return openSnapshot(await git.commitEditorFile(repo, input.hash, input.path))
      case 'addRemote': return (await ops.addRemote(repo, input.name, input.url)) || true
      case 'checkoutTag': return (await ops.checkoutTag(repo, input.name)) || true
      case 'pullMerge': return (await git.pullMerge(repo)) || true
      case 'graphRefs': return ops.graphRefs(repo)
      case 'graphHistory': return ops.graphHistory(repo, input.filter)
      case 'detach': return (await ops.detach(repo, input.hash)) || true
      case 'cherryPick': return (await ops.cherryPick(repo, input.hash)) || true
      case 'branchAt': return (await ops.branchAt(repo, input.name, input.hash)) || true
      case 'tagAt': return (await ops.tagAt(repo, input.name, input.hash)) || true
      case 'compare': return ops.compare(repo, input.hash, input.target)
      case 'commitMessage': return ops.commitMessage(repo, input.hash)
      case 'stageAll': return (await ops.stageAll(repo)) || true
      case 'unstageAll': return (await ops.unstageAll(repo)) || true
      case 'createBranch': return (await ops.createBranch(repo, input.name)) || true
      case 'stashSave': return (await ops.stashSave(repo, input.message)) || true
      case 'stashApply': return (await ops.stashApply(repo, input.ref)) || true
      case 'stashList': return ops.stashList(repo)
      case 'tags': return ops.tags(repo)
      case 'createTag': return (await ops.createTag(repo, input.name)) || true
      case 'remotes': return ops.remotes(repo)
      case 'clone': return await ops.clone(root, input.url, input.name)
      case 'tracking': return git.tracking(repo)
      case 'pull': return (await git.pull(repo)) || true
      case 'push': return (await git.push(repo)) || true
      case 'fetch': return (await git.fetch(repo)) || true
      case 'publish': return (await git.publish(repo)) || true
      case 'commitAll': return (await git.commitAll(repo, input.message)) || true
      case 'status': return git.status(repo)
      case 'history': return git.history(repo)
      case 'commitFiles': return git.commitFiles(repo, input.hash)
      case 'commitDiff': return git.commitDiff(repo, input.hash, input.path)
      case 'branches': return git.branches(repo)
      case 'diff': return git.diff(repo, input.path, input.staged === true)
      case 'switchBranch': return (await git.switchBranch(repo, input.name)) || true
      case 'stage': return (await git.stage(repo, input.path)) || true
      case 'unstage': return (await git.unstage(repo, input.path)) || true
      case 'commit': return (await git.commit(repo, input.message)) || true
      default: throw new Error('Unknown Source Control action.')
    }
    return true
    } finally {
      if (mutation) busy.delete(repo);
    }
  })
}
