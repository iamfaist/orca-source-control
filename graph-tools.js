'use strict';

const graphToggle = document.querySelector('#graph-toggle');
const filterButton = document.querySelector('#graph-filter');
graphToggle.prepend(icon('chevron'));
function finishGraphMotion(event) {
  if (event.target === repos && event.propertyName === 'flex-basis') {
    document.body.classList.remove('graph-moving');
  }
}
repos.addEventListener('transitionend', finishGraphMotion);
// Divider dragging follows the pointer directly, even mid-expansion.
document.querySelector('#splitter').addEventListener('pointerdown', () => document.body.classList.remove('graph-moving'));
graphToggle.onclick = () => {
  document.body.classList.toggle('graph-moving', !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const collapsed = document.body.classList.toggle('graph-collapsed');
  graph.inert = collapsed;
  document.querySelector('#splitter').inert = collapsed;
  graphToggle.setAttribute('aria-expanded', String(!collapsed));
  graphToggle.title = collapsed ? 'Expand commit graph' : 'Collapse commit graph';
};

function filterLabel(filter) {
  if (!filter || filter.mode === 'auto') return 'Auto';
  if (filter.mode === 'all') return 'All';
  if (filter.refs.length === 1) return filter.refs[0].replace(/^refs\/(heads|remotes|tags)\//,'');
  return filter.refs.length + ' refs';
}

window.syncGraphFilter = view => {
  const label = filterLabel(view?.filter);
  filterButton.disabled = !view;
  filterButton.replaceChildren(icon('branch'), element('span','',label));
  filterButton.setAttribute('aria-label','Graph references: ' + label);
};

async function pickGraphRefs(view) {
  if (!view) return;
  const refs = await request('graphRefs',{repo:view.repo});
  if (view.repo !== selected || document.querySelector('.graph-picker')) return;
  let mode = view.filter?.mode || 'auto';
  const choices = new Set(view.filter?.refs || []);
  const dialog = element('dialog','graph-picker');
  dialog.setAttribute('aria-label','Choose graph references');
  const bar = element('div','graph-picker-head');
  const search = element('input');
  search.type = 'search';
  search.placeholder = 'Filter branches and tags…';
  search.setAttribute('aria-label','Filter branches and tags');
  const ok = element('button','apply-refs','OK');
  const list = element('div','graph-ref-list');
  const options = [];
  function option(label, info, reference, group) {
    const row = element('label','graph-reference');
    const box = element('input');
    box.type = 'checkbox';
    row.append(box,element('span','ref-name',label),element('small','',info));
    options.push({row,box,reference,group,label});
    box.onchange = () => {
      if (group === 'mode') {
        mode = reference;
        choices.clear();
      } else {
        mode = 'refs';
        if (box.checked) choices.add(reference); else choices.delete(reference);
      }
      update();
    };
    list.append(row);
  }
  function update() {
    const text = search.value.toLowerCase();
    for (const opt of options) {
      opt.box.checked = opt.group === 'mode' ? opt.reference === mode : mode === 'refs' && choices.has(opt.reference);
      opt.row.hidden = opt.group !== 'mode' && !opt.label.toLowerCase().includes(text);
    }
    ok.disabled = mode === 'refs' && !choices.size;
  }
  option('Auto','Current branch + upstream','auto','mode');
  option('All','All references','all','mode');
  for (const item of refs) {
    const group = item.ref.startsWith('refs/remotes/') ? 'remote' : item.ref.startsWith('refs/tags/') ? 'tag' : 'branch';
    option(item.name, group + ' · ' + item.short,item.ref,group);
  }
  bar.append(search,ok); dialog.append(bar,list); document.body.append(dialog);
  dialog.onclose = () => {dialog.remove();filterButton.focus();};
  ok.onclick = () => {
    view.filter = mode === 'refs' ? {mode,refs:[...choices]} : {mode};
    dialog.close();
    window.syncGraphFilter(view);
    run(()=>loadHistory(view));
  };
  dialog.onclick = event => { if (event.target === dialog && !list.contains(event.target)) {
    const r = dialog.getBoundingClientRect();
    if(event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom) dialog.close();
  }};
  search.oninput = update;
  search.onkeydown = e => {
    if (e.key === 'Enter' && !ok.disabled) ok.click();
    if (e.key === 'ArrowDown') { e.preventDefault(); options.find(o=>!o.row.hidden)?.box.focus(); }
  };
  update(); dialog.showModal(); search.focus();
}
filterButton.onclick = () => run(()=>pickGraphRefs(views.get(selected)));
window.syncGraphFilter(views.get(selected));
