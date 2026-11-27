'use strict';
const nameField = document.querySelector('#name');
const revision = document.querySelector('#revision');
const open = document.querySelector('#open');
const status = document.querySelector('#status');
const patch = document.querySelector('#patch');
let id;
let selected;
let generation = 0;

function span(className, text) {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}
function draw(item) {
  selected = item;
  patch.replaceChildren();
  open.hidden = !item;
  status.hidden = !!item?.patch;
  status.textContent = item ? 'No changes to display.' : 'Select a changed file in Source Control.';
  if (!item) { nameField.textContent = 'Git Changes'; revision.textContent = ''; return; }
  nameField.textContent = item.path;
  const comparison = item.hash ? 'Commit ' + item.hash.slice(0,8) : item.staged ? 'Staged changes' : 'Working tree changes';
  revision.textContent = item.repo.split('/').pop() + ' · ' + comparison;
  open.textContent = item.hash || item.staged ? 'Open revision' : 'Open file';
  const lines = document.createElement('div');
  lines.className = 'lines';
  let before, after;
  const rows = item.patch.trimEnd() ? item.patch.replace(/\n$/, '').split('\n') : [];
  if (rows.length > 4000) rows.splice(4000, rows.length - 4000, '[Showing the first 4,000 diff lines]');
  for (const line of rows) {
    const row = document.createElement('div');
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      before = Number(hunk[1]); after = Number(hunk[2]);
      row.className = 'line hunk'; row.textContent = line;
    } else if (before !== undefined && ['+', '-', ' '].includes(line[0])) {
      const added = line[0] === '+', deleted = line[0] === '-';
      row.className = 'line ' + (added ? 'add' : deleted ? 'del' : '');
      row.append(span('num', added ? '' : before++), span('num', deleted ? '' : after++), span('text',line));
    } else {
      row.className = 'line meta'; row.textContent = line;
    }
    lines.append(row);
  }
  patch.append(lines);
  window.scrollTo(0,0);
}
function report(error) { status.hidden = false; status.textContent = error.message || String(error); }
async function refresh() {
  const current = ++generation;
  const item = await window.orca.plugin.request('preview.read', {id});
  if (current === generation) draw(item);
}
open.onclick = () => {
  if (!selected) return;
  const {repo,path,hash,staged} = selected;
  window.orca.plugin.request('scm',{action:hash ? 'openCommitFile' : 'openFile',repo,path,hash,staged}).catch(report);
};
window.orca.plugin.on('preview.changed', event => {
  if (event.id === id) refresh().catch(report);
});
window.orca.document.onDidChange(doc => {
  id = doc.content.text;
  refresh().catch(report);
});
