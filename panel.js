'use strict';

const pathsByIcon = {
  chevron: 'm6 4 4 4-4 4',
  repo: 'M3 3.5A1.5 1.5 0 0 1 4.5 2H13v12H4.5A1.5 1.5 0 0 1 3 12.5zm0 9A1.5 1.5 0 0 1 4.5 11H13M6 5h4',
  branch: 'M4.5 5v6m0-1c4.5 0 7-1 7-5m-5-1.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm0 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm7-9a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  refresh: 'M13.5 7a5.5 5.5 0 1 0-.8 4M13.5 2.5V7H9',
  file: 'M4 2h5l3 3v9H4zM9 2v4h3',
  markdown: 'M2 3.5h12v9H2zm2 6V6l2 2 2-2v3.5m3-4v4m-1.5-1.5L11 10l1.5-2',
  code: 'm5 4-4 4 4 4m6-8 4 4-4 4M9 3 7 13',
  config: 'M3 4h6m3 0h1M3 8h2m3 0h5M3 12h5m3 0h2M9 2.5v3M6 6.5v3m3 1v3',
  check: 'm3 8 3 3 7-7',
  down: 'M8 2v10m-4-4 4 4 4-4',
  up: 'M8 14V4m-4 4 4-4 4 4',
  more: 'M3 8h.01M8 8h.01M13 8h.01',
  plus: 'M3 8h10M8 3v10',
  minus: 'M3 8h10',
  graph: 'M4 2v3m0 4v5m7-12v3c0 3-2 4-7 6M6 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0z'
};

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('class', 'glyph glyph-' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.4');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('d', pathsByIcon[name]);
  svg.append(path);
  return svg;
}

function fileIcon(path) {
  const extension = path.split('.').pop().toLowerCase();
  if (extension === 'md') return icon('markdown');
  if (['js','ts','tsx','py','html','css'].includes(extension)) return icon('code');
  if (['yaml','yml','tf','json','toml'].includes(extension)) return icon('config');
  return icon('file');
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const request = (action, input = {}) => window.orca.plugin.request('scm', { action, ...input }, {timeoutMs: 120000});
const repos = document.querySelector('#repos');
const historyPane = document.querySelector('#history');
const graph = document.querySelector('#graph');
const error = document.querySelector('#error');
const refreshButton = document.querySelector('#refresh');
const basename = path => path.split('/').pop();
const graphRepository = document.querySelector('#history-repo');

const views = new Map();
const drafts = new Map();
const pending = new Set();
let epoch = 0;
let refreshSequence = 0;
let paths = [];
let selected;


function run(fn) {
  Promise.resolve().then(fn).catch(err => {
    error.textContent = err.message || String(err);
    error.hidden = false;
  });
}

function createView(repo) {
  const section = element('section', 'repo');
  const bar = element('div', 'repo-bar');
  const head = element('button', 'repo-head');
  head.title = repo;
  head.append(icon('chevron'), icon('repo'), element('strong', '', basename(repo)));
  const branch = element('span', 'branch-label');
  const count = element('span', 'repo-count');
  count.hidden = true;
  head.append(branch, count);
  bar.append(head);
  section.append(bar);
  const graphView = element('div', 'repo-graph');
  graphView.hidden = true;
  graph.append(graphView);
  const view = {repo, expanded: false, section, bar, head, branch, count, graphView, status: null, history: null, statusSeq: 0, historySeq: 0};
  head.onclick = () => {
    view.expanded = !view.expanded;
    selected = repo;
    showSelection();
  };
  views.set(repo, view);
  return view;
}

function showSelection() {
  if (historyPane.hidden !== !selected) historyPane.hidden = !selected;
  const splitter = document.querySelector('#splitter');
  if (splitter.hidden !== !selected) splitter.hidden = !selected;
  graphRepository.value = selected || '';
  window.syncGraphFilter?.(views.get(selected));
  for (const view of views.values()) {
    const open = view.expanded;
    view.head.setAttribute('aria-expanded', String(open));
    view.bar.classList.toggle('active', view.repo === selected);
    if (open && !view.body && view.status) renderBody(view, view.status, view.branches);
    if (view.body) view.body.hidden = !open;
    view.branch.hidden = true;
    view.graphView.hidden = view.repo !== selected;
    if (view.repo === selected && view.history === null && !view.loadingHistory) run(() => loadHistory(view));
  }
}

async function loadHistory(view) {
  const currentEpoch = epoch;
  const sequence = ++view.historySeq;
  view.loadingHistory = true;
  try {
    const history = await request('graphHistory', {repo: view.repo, filter:view.filter || {mode:'auto'}});
    if (epoch !== currentEpoch || views.get(view.repo) !== view || sequence !== view.historySeq) return;
    if (view.history !== history || view.historyTracking !== JSON.stringify(view.tracking)) {
      const scroll = view.graphView.scrollTop;
      window.renderHistory(view.graphView, history, {repo: view.repo, request, status:view.status, tracking:view.tracking});
      view.graphView.scrollTop = scroll;
      view.history = history;
      view.historyTracking = JSON.stringify(view.tracking);
    }
  } finally {
    if (sequence === view.historySeq) view.loadingHistory = false;
  }
}

async function loadStatus(view) {
  const currentEpoch = epoch;
  const sequence = ++view.statusSeq;
  const [status, branches, tracking] = await Promise.all([
    request('status', {repo: view.repo}),
    request('branches', {repo: view.repo}),
    request('tracking', {repo: view.repo})
  ]);
  if (epoch !== currentEpoch || views.get(view.repo) !== view || sequence !== view.statusSeq) return;
  const signature = JSON.stringify([status, branches, tracking]);
  if (signature === view.signature) return;
  view.signature = signature;
  view.status = status;
  view.branches = branches;
  const trackingChanged = JSON.stringify(view.tracking) !== JSON.stringify(tracking);
  view.tracking = tracking;
  if (trackingChanged && view.history !== null) run(() => loadHistory(view));
  view.branch.replaceChildren(icon('branch'), element('span', '', status.branch));
  const count = new Set([...status.staged, ...status.unstaged].map(file => file.path)).size;
  view.count.hidden = !count;
  view.count.textContent = count;
  view.count.title = count + ' changed files';
  renderToolbar(view);
  if (view.body) renderBody(view, status, branches);
  showSelection();
}

async function refresh(discover = true, changedRepo) {
  const currentEpoch = epoch;
  const sequence = ++refreshSequence;
  error.hidden = true;
  if (discover) {
    const found = await request('discover');
    if (epoch !== currentEpoch || sequence !== refreshSequence) return;
    const pathsChanged = paths.length !== found.length || paths.some((path, i) => path !== found[i]);
    paths = found;
    for (const [repo, view] of views) {
      if (!paths.includes(repo)) {
        view.section.remove();
        view.graphView.remove();
        views.delete(repo);
        drafts.delete(repo);
      }
    }
    for (const repo of paths) if (!views.has(repo)) createView(repo);
    // Existing elements keep their identity and scroll state on refresh.
    for (const repo of paths) {
      const section = views.get(repo).section;
      if (section.parentNode !== repos) repos.append(section);
    }
    if (!paths.includes(selected)) {
      selected = paths[0];
      if (selected) views.get(selected).expanded = true;
    }
    if (pathsChanged) graphRepository.replaceChildren(...paths.map(path => new Option(basename(path), path)));
    let empty = repos.querySelector(':scope > .empty');
    if (!paths.length) {
      if (!empty) { empty = element('div', 'empty'); repos.append(empty); }
      empty.textContent = 'No Git repositories found.';
    }
    if (paths.length && empty) empty.remove();
  }
  const cached = new Set([...views.values()].filter(view => view.history !== null));
  showSelection();
  const targets = changedRepo ? [views.get(changedRepo)].filter(Boolean) : discover ? [...views.values()] : [];
  await Promise.all(targets.map(async view => {
    await loadStatus(view);
    if (cached.has(view)) await loadHistory(view);
  }));
}


let activePopup;
function popup(anchor, build, point) {
  const sameTrigger = activePopup?.anchor === anchor;
  activePopup?.close();
  if (sameTrigger && !point) return;

  const box = element('div', 'scm-popup');
  box.popover = 'manual';
  document.body.append(box);
  const listeners = new AbortController();
  function close() {
    listeners.abort();
    if (box.matches(':popover-open')) box.hidePopover();
    box.remove();
    if (activePopup?.anchor === anchor) activePopup = undefined;
  }
  activePopup = {anchor, close};
  box.showPopover();
  build(box, close);
  function place() {
    const rect = anchor.getBoundingClientRect();
    const menu = box.getBoundingClientRect();
    const x = point?.x ?? rect.right - menu.width;
    const y = point?.y ?? rect.bottom + 3;
    const above = (point?.y ?? rect.top) - menu.height - 3;
    box.style.left = Math.max(4, Math.min(x, innerWidth - menu.width - 4)) + 'px';
    box.style.top = Math.max(4, Math.min(y + menu.height > innerHeight && above >= 4 ? above : y, innerHeight - menu.height - 4)) + 'px';
  }
  place();
  const {signal} = listeners;
  document.addEventListener('pointerdown', event => {
    if (!box.contains(event.target) && !anchor.contains(event.target)) close();
  }, {capture:true, signal});
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      close(); anchor.focus({preventScroll:true});
    }
  }, {capture:true, signal});
  window.addEventListener('blur', close, {signal});
  window.addEventListener('resize', close, {signal});
}

async function perform(view, action, input = {}) {
  if (['stashList', 'tags', 'remotes', 'graphRefs', 'compare', 'commitMessage'].includes(action)) return request(action, {repo: view.repo, ...input});
  if (pending.has(view.repo)) throw new Error('A Git operation is already running.');
  if (action === 'pull' && !view.tracking.canPull && view.tracking.canMergePull) {
    const accepted = await confirmOperation('Merge upstream into ' + view.status.branch + '?',
      'The branches have diverged. Pull will fetch ' + view.tracking.upstream + ' and merge it into your current branch.',
      'Pull and merge');
    if (!accepted) return;
    action = 'pullMerge';
  }
  pending.add(view.repo);
  view.bar.classList.add('busy');
  const log = message => {
    const line = new Date().toLocaleTimeString() + '  ' + action + '  ' + String(message).replace(/(https?:\/\/)[^\s/@]+@/gi,'$1…@');
    view.output = ((view.output || '') + line + '\n').slice(-24000);
  };
  try {
    const result = await request(action, {repo: view.repo, ...input});
    if (action === 'commit' || action === 'commitAll') drafts.delete(view.repo);
    log(typeof result === 'string' && result.trim() ? result.trim() : 'Completed');
    const success = {pullMerge:'Upstream merged', pull:'Pull complete', push:'Push complete', fetch:'Fetch complete', publish:'Branch published', commit:'Commit created', commitAll:'Commit created'};
    if (success[action]) {
      let notice = document.querySelector('#scm-notice');
      if (!notice) { notice = element('div', 'scm-notice'); notice.id = 'scm-notice'; notice.setAttribute('role', 'status'); document.body.append(notice); }
      notice.textContent = success[action];
      clearTimeout(window.scmNoticeTimer);
      window.scmNoticeTimer = setTimeout(() => notice.remove(), 4000);
    }
    return result;
  } catch (error) {
    const message = (error.message || String(error)).replace(/(https?:\/\/)[^\s/@]+@/gi,'$1…@');
    log(message);
    throw new Error(message);
  } finally {
    pending.delete(view.repo);
    view.bar.classList.remove('busy');
    view.signature = null;
    if (action === 'clone') await refresh(); else await refresh(false, view.repo);
  }
}

function checkout(view, anchor) {
  popup(anchor, (box, close) => {
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Switch branch');
    const search = element('input', 'scm-search');
    search.placeholder = 'Search branches';
    search.setAttribute('aria-label', 'Search branches');
    const list = element('div', 'scm-branch-list');
    function update() {
      list.replaceChildren();
      for (const name of view.branches.filter(branch => branch.toLowerCase().includes(search.value.toLowerCase()))) {
        const item = element('button', 'scm-menu-item', name);
        item.type = 'button';
        if (name === view.status.branch) item.prepend(icon('check'));
        item.onclick = () => { close(); if (name !== view.status.branch) run(() => perform(view, 'switchBranch', {name})); };
        list.append(item);
      }
      if (!list.children.length) list.append(element('div', 'scm-menu-empty', 'No matching branches'));
    }
    search.oninput = update;
    search.onkeydown = event => { if (event.key === 'ArrowDown') { event.preventDefault(); list.querySelector('button')?.focus(); } if (event.key === 'Enter') list.querySelector('button')?.click(); };
    box.append(search, list);
    update();
    search.focus();
  });
}

function renderToolbar(view) {
  const {status, tracking} = view;
  const toolbar = element('div', 'scm-toolbar');
  const branch = element('button', 'scm-branch');
  branch.title = 'Switch branch · ' + status.branch;
  branch.setAttribute('aria-label', branch.title);
  branch.append(icon('branch'), element('span', '', status.branch));
  branch.onclick = () => checkout(view, branch);
  const pull = element('button', 'scm-remote');
  pull.title = tracking.upstream ? 'Pull from ' + tracking.upstream : 'No upstream configured';
  pull.setAttribute('aria-label', pull.title);
  pull.disabled = !tracking.canPull && !tracking.canMergePull;
  if (pull.disabled) pull.title = tracking.pullReason || tracking.reason || pull.title;
  pull.append(icon('down'), document.createTextNode(String(tracking.behind)));
  pull.onclick = () => run(() => perform(view, 'pull'));
  const push = element('button', 'scm-remote');
  push.title = tracking.canPublish ? 'Publish branch' : tracking.upstream ? 'Push to ' + tracking.upstream : 'No upstream configured';
  push.setAttribute('aria-label', push.title);
  push.disabled = !tracking.canPush && !tracking.canPublish;
  if (push.disabled) push.title = tracking.pushReason || tracking.reason || push.title;
  push.append(icon('up'), document.createTextNode(String(tracking.ahead)));
  push.onclick = () => run(() => perform(view, tracking.canPublish ? 'publish' : 'push'));
  const more = element('button', 'scm-more');
  more.title = 'More Git actions';
  more.setAttribute('aria-label', more.title);
  more.append(icon('more'));
  more.onclick = () => window.openGitMenu(more, contextFor(view));
  toolbar.append(branch, pull, push, more);
  if (view.toolbar) view.toolbar.replaceWith(toolbar); else view.bar.append(toolbar);
  view.toolbar = toolbar;
}

function contextFor(view) {
  return {
    repo: view.repo, status: view.status, tracking: view.tracking, branches: view.branches,
    action: (name, input) => perform(view, name, input),
    checkout: () => checkout(view, view.toolbar.querySelector('.scm-branch')),
    focusCommit: () => { selected = view.repo; view.expanded = true; showSelection(); view.body?.querySelector('.commit-message')?.focus(); },
    refresh: () => refresh(false, view.repo),
    output: () => view.output || ''
  };
}

function confirmOperation(heading, detail, acceptLabel) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'scm-confirm';
    const title = element('h3', '', heading);
    const description = element('p', '', detail);
    const buttons = element('div', 'scm-confirm-actions');
    const cancel = element('button', '', 'Cancel');
    const accept = element('button', 'scm-confirm-primary', acceptLabel);
    cancel.onclick = () => dialog.close('cancel');
    accept.onclick = () => dialog.close('accept');
    buttons.append(cancel, accept); dialog.append(title, description, buttons); document.body.append(dialog);
    dialog.onclose = () => { const accepted = dialog.returnValue === 'accept'; dialog.remove(); resolve(accepted); };
    dialog.showModal();
    cancel.focus();
  });
}

function renderBody(view, status, branches) {
  const {repo, section, bar} = view;
  const previous = view.body;
  const openGroups = new Map();
  if (previous) {
    for (const group of previous.querySelectorAll('.change-group')) openGroups.set(group.dataset.group, group.open);
  }
  const body = element('div', 'body');
  const message = element('textarea', 'commit-message');
  message.rows = 1;
  message.placeholder = 'Message (' + (navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+') + 'Enter to commit on “' + status.branch + '”)';
  message.setAttribute('aria-label', 'Commit message');
  message.value = drafts.get(repo) || '';
  const commit = element('button', 'commit');
  commit.append(icon('check'), document.createTextNode('Commit'));
  commit.title = 'Commit staged changes';
  function updateCommit() { commit.disabled = pending.has(repo) || !(status.staged.length || status.unstaged.length); }
  message.oninput = () => { drafts.set(repo, message.value); updateCommit(); };
  updateCommit();
  async function mutate(action, input) { return perform(view, action, input); }
  async function submitCommit(all = false) {
    if (!message.value.trim()) { message.focus(); return; }
    if ((all || !status.staged.length) && !await confirmOperation('Stage all changes and commit?', 'All changes in this repository will be staged and included in the commit.', 'Stage All & Commit')) return;
    await perform(view, all || !status.staged.length ? 'commitAll' : 'commit', {message: message.value});
  }
  commit.onclick = () => run(() => submitCommit());
  const commitChoices = element('button', 'commit-choices');
  commitChoices.setAttribute('aria-label', 'Commit options');
  commitChoices.append(icon('chevron'));
  commitChoices.onclick = () => popup(commitChoices, (box, close) => {
    for (const [label, all] of [['Commit staged changes', false], ['Stage all changes and commit', true]]) {
      const item = element('button', 'scm-menu-item', label);
      item.disabled = all ? !status.unstaged.length : !status.staged.length;
      item.onclick = () => { close(); run(() => submitCommit(all)); };
      box.append(item);
    }
  });
  const commitGroup = element('div', 'commit-group-controls');
  commitGroup.append(commit, commitChoices);
  message.onkeydown = event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!commit.disabled) commit.click();
    }
  };
  body.append(message, commitGroup);
  for (const [title, files, staged] of [['Staged changes', status.staged, true], ['Changes', status.unstaged, false]]) {
    if (!files.length) continue;
    const group = element('details', 'change-group');
    group.dataset.group = title;
    group.open = openGroups.get(title) ?? true;
    const heading = element('summary', 'section');
    heading.append(icon('chevron'), document.createTextNode(title), element('span', 'count', files.length));
    group.append(heading);
    const list = element('div', 'file-list');
    group.append(list);
    body.append(group);
    for (const file of files) {
      const row = element('div', 'file');
      const name = element('button', 'file-name');
      name.title = file.path;
      const base = basename(file.path);
      row.dataset.code = file.code;
      name.append(fileIcon(file.path), element('span', 'basename', base), element('span', 'dirname', file.path.slice(0, -(base.length + 1))));
      name.onclick = () => run(() => request('openFile', {repo, path: file.path, staged}));
      const code = element('span', 'code', file.code);
      code.dataset.code = file.code;
      const action = element('button', 'file-action');
      action.title = staged ? 'Unstage' : 'Stage';
      action.setAttribute('aria-label', action.title + ' ' + file.path);
      action.append(icon(staged ? 'minus' : 'plus'));
      action.onclick = () => run(() => mutate(staged ? 'unstage' : 'stage', {path: file.path}));
      row.append(name, code, action);
      list.append(row);
    }
  }
  if (!status.staged.length && !status.unstaged.length) body.append(element('div', 'empty', 'Working tree clean'));
  if (previous) previous.replaceWith(body); else section.append(body);
  view.body = body;
}

graphRepository.onchange = () => {
  selected = graphRepository.value;
  showSelection();
};
refreshButton.append(icon('refresh'));
refreshButton.onclick = () => run(refresh);
document.querySelector('.history-head').prepend(icon('graph'));
let workspaceId;
window.orca.on('workspace.changed', event => {
  const id = event.context?.workspaceId || null;
  if (workspaceId === id) return;
  workspaceId = id;
  epoch++;
  refreshSequence++;
  selected = undefined;
  for (const view of views.values()) { view.section.remove(); view.graphView.remove(); }
  views.clear();
  drafts.clear();
  run(refresh);
});
run(refresh);
