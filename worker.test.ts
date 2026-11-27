import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker.mjs'

test('rejects remote workspace paths before running Git on the local host', async () => {
  const host = mockHost({
    capabilities: ['workspace:read'],
    results: {
      'workspace.readContext': { workspaceId: 'remote', branch: 'main', displayName: 'remote', terminals: [] },
      'workspace.list': { truncated: false, workspaces: [{ kind: 'worktree', name: 'remote', branch: 'main', id: 'remote', hostId: 'ssh:test', path: '/' }] }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    await assert.rejects(worker.request('scm', { action: 'discover' }), /local workspace/)
  } finally {
    await worker.deactivate()
  }
})

test('reuses one highlighted preview and opens full files on explicit request', async () => {
  const {mkdtemp, readFile, rm, writeFile, stat, realpath} = await import('node:fs/promises')
  const {tmpdir} = await import('node:os')
  const {join} = await import('node:path')
  const {execFileSync} = await import('node:child_process')
  const root = await realpath(await mkdtemp(join(tmpdir(), 'scm-editor-')))
  let activeRoot = root
  const calls = []
  const handlers = new Map()
  const request = input => handlers.get('scm')(input)
  const events = []
  const orca = {
    host: {call: async (method, input) => {
      if (method === 'workspace.readContext') return {workspaceId: 'test'}
      if (method === 'workspace.list') return {workspaces: [{id:'test',path:activeRoot,hostId:'local'}]}
      calls.push({method, input})
      return {opened: true}
    }},
    panels: {handle: (name, handler) => handlers.set(name, handler), post:(name, payload) => events.push({name,payload})}
  }
  try {
    const git = (...args) => execFileSync('git', args, {cwd:root, stdio:'pipe'})
    git('init', '-qb', 'main')
    git('config', 'user.name', 'Test')
    git('config', 'user.email', 'test@example.invalid')
    await writeFile(join(root,'test.txt'), 'original\n')
    git('add', 'test.txt'); git('commit', '-qm', 'initial')
    const hash = git('rev-parse', 'HEAD').toString().trim()
    await writeFile(join(root,'test.txt'), 'working\n')
    main.default(orca)
    await request({action:'discover'})
    await request({action:'preview', repo:root, path:'test.txt'})
    const previewCall = calls.pop()
    const marker = await readFile(join(root,previewCall.input.path),'utf8')
    assert.equal(events.pop().payload.id, marker)
    const current = () => handlers.get('preview.read')({id:marker})
    assert.match(current().patch, /-original\n\+working/)
    await writeFile(join(root,'second.txt'), 'staged addition\n')
    git('add','second.txt')
    await request({action:'preview', repo:root, path:'second.txt', staged:true})
    assert.deepEqual(calls.pop(),previewCall)
    assert.equal(current().path, 'second.txt')
    assert.match(current().patch, /\+staged addition/)
    await request({action:'preview', repo:root, path:'test.txt', hash})
    assert.deepEqual(calls.pop(),previewCall)
    assert.equal(current().hash, hash)
    assert.match(current().patch, /\+original/)
    await request({action:'openFile', repo:root, path:'test.txt'})
    assert.deepEqual(calls.pop(), {method:'editor.open', input:{workspaceId:'test',path:'test.txt'}})
    await request({action:'openCommitFile', repo:root, hash, path:'test.txt'})
    const call = calls.pop()
    assert.equal(call.method, 'editor.open')
    assert.match(call.input.path, /^\.git\/orca-source-control\//)
    assert.equal(await readFile(join(root,call.input.path),'utf8'), 'original\n')
    assert.equal((await stat(join(root,call.input.path))).mode & 0o222, 0)
    assert.equal(await readFile(join(root,'test.txt'),'utf8'), 'working\n')
    const linked = join(root, 'linked')
    git('worktree', 'add', '--detach', linked)
    activeRoot = linked
    await request({action:'discover'})
    await request({action:'openCommitFile', repo:linked, hash, path:'test.txt'})
    const linkedCall = calls.pop()
    assert.match(linkedCall.input.path, /^\.orca-source-control-cache\//)
    assert.equal(await readFile(join(linked,linkedCall.input.path),'utf8'), 'original\n')
    assert.doesNotMatch(execFileSync('git', ['status','--porcelain'], {cwd:linked,encoding:'utf8'}), /orca-source-control-cache/)

  } finally { await rm(root,{recursive:true,force:true}) }
})
