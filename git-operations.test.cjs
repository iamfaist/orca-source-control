'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const ops = require('./git-operations.cjs');
const git = require('./git.cjs');
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'orca-ops-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const repo = path.join(root,'repo'); await fs.mkdir(repo);
  const run = (...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  run('init','-qb','main'); run('config','user.name','Test'); run('config','user.email','test@example.invalid');
  await fs.writeFile(path.join(repo,'file.txt'),'initial\n'); run('add','.'); run('commit','-qm','initial');
  return {root,repo,run};
}

test('branch and tag actions validate names and select exact commits',async t=>{
  const {repo,run}=await fixture(t);const initial=run('rev-parse','HEAD');
  await ops.createBranch(repo,'feature/work');assert.equal(run('branch','--show-current'),'feature/work');
  await ops.createTag(repo,'release/v1');await ops.checkoutTag(repo,'release/v1');
  assert.equal(run('branch','--show-current'),'');assert.equal(run('rev-parse','HEAD'),initial);
  await ops.branchAt(repo,'from-graph',initial);assert.equal(run('branch','--show-current'),'from-graph');
  await ops.tagAt(repo,'tag-at',initial);assert.ok((await ops.tags(repo)).includes('tag-at'));
  for(const name of ['--help','../escape','x..y','refs:main']) {
    await assert.rejects(ops.createBranch(repo,name));await assert.rejects(ops.createTag(repo,name));
  }
  await assert.rejects(ops.checkoutTag(repo,'absent'),/existing tag/);
  assert.throws(()=>ops.detach(repo,'--all'),/Select a commit/);
  await ops.detach(repo,initial);assert.equal(run('branch','--show-current'),'');
});

test('graph filters select branch ancestry and exclude unrelated branch commits',async t=>{
  const {repo,run}=await fixture(t);
  await ops.createBranch(repo,'feature');await fs.writeFile(path.join(repo,'feature.txt'),'feature\n');await git.commitAll(repo,'feature only');
  run('switch','main');await fs.writeFile(path.join(repo,'main.txt'),'main\n');await git.commitAll(repo,'main only');
  const auto=JSON.parse(await ops.graphHistory(repo,{mode:'auto'}));
  assert.ok(auto.some(c=>c.subject==='main only'));assert.ok(!auto.some(c=>c.subject==='feature only'));
  const selected=JSON.parse(await ops.graphHistory(repo,{mode:'refs',refs:['refs/heads/feature','--all']}));
  assert.ok(selected.some(c=>c.subject==='feature only'));assert.ok(!selected.some(c=>c.subject==='main only'));
  const all=JSON.parse(await ops.graphHistory(repo,{mode:'all'}));assert.ok(all.some(c=>c.subject==='feature only'));
  assert.deepEqual(JSON.parse(await ops.graphHistory(repo,{mode:'refs',refs:['refs/heads/missing']})),[]);
  await assert.rejects(ops.graphHistory(repo,{mode:'refs',refs:'--all'}),/filter/);
  assert.match(await ops.compare(repo,run('rev-parse','HEAD'),'refs/heads/feature'),/file|main/);
  await assert.rejects(ops.compare(repo,run('rev-parse','HEAD'),'--all'),/Select a branch/);
});

test('remote addition accepts transport URLs and rejects executable helpers and malformed names',async t=>{
  const {repo,run}=await fixture(t);
  await ops.addRemote(repo,'origin','https://example.invalid/project.git');
  await ops.addRemote(repo,'ssh','git@example.invalid:project.git');
  assert.equal(run('remote','get-url','origin'),'https://example.invalid/project.git');
  for(const url of ['ext::sh -c touch /tmp/pwn','file:///tmp/repo','ftp://example.invalid/repo','ssh://-oProxyCommand=foo/repo','https://','https://example.invalid/\nfoo']) {
    await assert.rejects(ops.addRemote(repo,'invalid',url),/repository URL/);
    await assert.rejects(ops.clone(repo,url,'child'),/repository URL/);
  }
  await assert.rejects(ops.addRemote(repo,'--upload-pack=evil','https://example.invalid/repo'));
  await assert.rejects(ops.addRemote(repo,'origin','https://example.invalid/duplicate'));
});

test('clone uses a new child folder and restricted transport with a disposable SSH helper',async t=>{
  const {root,repo,run}=await fixture(t);
  const bare=path.join(root,'remote.git');run('clone','--bare','-q',repo,bare);
  const ssh=path.join(root,'test-ssh');
  await fs.writeFile(ssh,'#!/bin/sh\nif [ "$1" = "-G" ]; then exit 1; fi\nexec git-upload-pack "$SCM_TEST_REMOTE"\n',{mode:0o755});
  const previous={ssh:process.env.GIT_SSH_COMMAND,remote:process.env.SCM_TEST_REMOTE};
  process.env.GIT_SSH_COMMAND=ssh;process.env.SCM_TEST_REMOTE=bare;
  try {
    const child=await ops.clone(repo,'ssh://fixture.invalid/project.git','cloned');
    assert.equal(child,path.join(repo,'cloned'));assert.equal(await fs.readFile(path.join(child,'file.txt'),'utf8'),'initial\n');
    await assert.rejects(ops.clone(repo,'ssh://fixture.invalid/project.git','cloned'),/folder/);
    await assert.rejects(ops.clone(repo,'ssh://fixture.invalid/project.git','../outside'),/folder/);
  } finally {
    for(const [key,value] of [['GIT_SSH_COMMAND',previous.ssh],['SCM_TEST_REMOTE',previous.remote]]) {
      if(value===undefined) delete process.env[key];else process.env[key]=value;
    }
  }
});

test('stashing includes untracked files and stage/unstage-all supports an unborn branch',async t=>{
  const {repo,run}=await fixture(t);await fs.writeFile(path.join(repo,'new.txt'),'untracked\n');
  await ops.stashSave(repo,'fixture');const list=await ops.stashList(repo);assert.match(list[0].subject,/fixture/);
  assert.equal((await git.status(repo)).unstaged.length,0);await ops.stashApply(repo,list[0].ref);
  assert.equal(await fs.readFile(path.join(repo,'new.txt'),'utf8'),'untracked\n');
  assert.throws(()=>ops.stashApply(repo,'--all'),/Select a stash/);
  run('switch','--orphan','unborn');await ops.stageAll(repo);await ops.unstageAll(repo);assert.equal((await git.status(repo)).staged.length,0);
});
