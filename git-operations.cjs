'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const { resolve, basename } = require('node:path');
const { history } = require('./git.cjs');
const exec = promisify(execFile);

async function git(repo, args) {
  const { stdout } = await exec('git', args, {
    cwd: repo, maxBuffer: 12 * 1024 * 1024, timeout: 90000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' }
  });
  return stdout;
}
function hash(value) {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) throw new Error('Select a commit from the graph.');
  return value;
}
async function refName(repo, kind, value) {
  if (typeof value !== 'string' || !value || value.startsWith('-')) throw new Error('Enter a valid name.');
  await git(repo, ['check-ref-format', 'refs/' + kind + '/' + value]);
  return value;
}
async function optionalRef(repo, name) {
  try { return (await git(repo, ['rev-parse', '--verify', '--quiet', name + '^{commit}'])).trim(); }
  catch (err) { if (err.code === 1) return null; throw err; }
}
async function graphRefs(repo) {
  const output = await git(repo, ['for-each-ref','--format=%(refname)%09%(objectname:short)','refs/heads','refs/remotes','refs/tags']);
  return output.trimEnd().split('\n').filter(Boolean).map(line => {
    const [ref, short] = line.split('\t');
    return {ref, short, name:ref.replace(/^refs\/(heads|remotes|tags)\//,'')};
  });
}
async function graphHistory(repo, filter = {mode:'auto'}) {
  if (!filter || !['auto', 'all', 'refs'].includes(filter.mode) || (filter.mode === 'refs' && !Array.isArray(filter.refs))) throw new Error('Choose a graph reference filter.');
  if (filter.mode === 'all') return history(repo);
  if (filter.mode === 'auto') {
    const head = await optionalRef(repo,'HEAD');
    if (!head) return '[]';
    const upstream = (await git(repo,['for-each-ref','--format=%(HEAD)%09%(upstream)','refs/heads'])).split('\n').find(x=>x.startsWith('*\t'))?.slice(2);
    const tip = upstream && await optionalRef(repo,upstream);
    return history(repo, tip && tip !== head ? [head,tip] : [head]);
  }
  const available = new Set((await graphRefs(repo)).map(item=>item.ref));
  const refs = (filter.refs || []).filter(ref=>available.has(ref));
  return refs.length ? history(repo,refs) : '[]';
}
async function compare(repo, source, target) {
  let dest;
  if (target === 'upstream' || target === 'base') {
    const up = await git(repo,['rev-parse','--verify','@{upstream}^{commit}']);
    dest = target === 'base' ? (await git(repo,['merge-base',hash(source),up.trim()])).trim() : up.trim();
  } else {
    const allowed = (await graphRefs(repo)).some(item => item.ref === target);
    if (!allowed) throw new Error('Select a branch or tag to compare.');
    dest = await optionalRef(repo,target);
  }
  const output = await git(repo,['diff','--stat','--stat-width=72',hash(dest),hash(source),'--']);
  return dest.slice(0,8) + ' → ' + source.slice(0,8) + '\n\n' + (output || 'Identical trees.');
}
function repositoryUrl(value) {
  if (typeof value !== 'string' || /[\s\x00-\x1f]/.test(value)) {
    throw new Error('Enter an HTTPS or SSH repository URL.');
  }
  if (/^git@[a-zA-Z0-9][\w.-]*:[^\s]+$/.test(value)) return value;
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error('Enter an HTTPS or SSH repository URL.'); }
  if (!['https:', 'ssh:'].includes(parsed.protocol) || !parsed.hostname || parsed.hostname.startsWith('-') || !parsed.pathname || parsed.pathname === '/') {
    throw new Error('Enter an HTTPS or SSH repository URL.');
  }
  return value;
}
async function addRemote(repo, name, url) {
  await refName(repo, 'remotes', name);
  return git(repo, ['remote', 'add', '--', name, repositoryUrl(url)]);
}
async function checkoutTag(repo, name) {
  await refName(repo, 'tags', name);
  const ref = 'refs/tags/' + name;
  if (!await optionalRef(repo, ref)) throw new Error('Select an existing tag.');
  return git(repo, ['switch', '--detach', ref]);
}
async function clone(repo, url, name) {
  repositoryUrl(url);
  if (typeof name !== 'string' || !name.trim() || name.startsWith('.') || name.startsWith('-') || /[\\/\x00-\x1f]/.test(name) || name !== basename(name)) throw new Error('Choose a new folder name.');
  const target = resolve(repo, name);
  try { await fs.lstat(target); throw new Error('Choose a new folder name.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  await git(repo, ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always', 'clone', '--', url, target]);
  return target;
}
module.exports = {
  graphRefs, graphHistory, compare, clone, addRemote, checkoutTag,
  stageAll: repo=>git(repo,['add','-A','--','.']),
  unstageAll: async repo=>(await optionalRef(repo,'HEAD')) ? git(repo,['reset','-q','HEAD','--','.']) : git(repo,['rm','-r','--cached','-f','--ignore-unmatch','--','.']),
  createBranch: async (repo,name)=>git(repo,['switch','-c',await refName(repo,'heads',name)]),
  branchAt: async (repo,name,id)=>git(repo,['switch','-c',await refName(repo,'heads',name),hash(id)]),
  detach: (repo,id)=>git(repo,['switch','--detach',hash(id)]),
  cherryPick: (repo,id)=>git(repo,['cherry-pick',hash(id)]),
  stashSave: (repo,message)=>git(repo,['stash','push','--include-untracked',...(message?['-m',message]:[])]),
  stashList: async repo=>(await git(repo,['stash','list','--format=%gd%x09%gs'])).trimEnd().split('\n').filter(Boolean).map(s=>({ref:s.split('\t')[0],subject:s.slice(s.indexOf('\t')+1)})),
  stashApply: (repo,ref)=>{if (!/^stash@\{\d+\}$/.test(ref)) throw new Error('Select a stash.'); return git(repo,['stash','apply',ref]);},
  tags: async repo=>(await git(repo,['tag','--list'])).trimEnd().split('\n').filter(Boolean),
  createTag: async (repo,name)=>git(repo,['tag',await refName(repo,'tags',name)]),
  tagAt: async (repo,name,id)=>git(repo,['tag',await refName(repo,'tags',name),hash(id)]),
  remotes: async repo=>(await git(repo,['remote'])).trimEnd().split('\n').filter(Boolean).map(name=>({name})),
  commitMessage: (repo,id)=>git(repo,['log','-1','--format=%B',hash(id),'--'])
};
