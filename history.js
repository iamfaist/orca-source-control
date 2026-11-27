(function (scope) {
  'use strict';

  const colors = ['#69a9ff', '#c395ef', '#e6b964', '#65c6ae', '#ef8ea1', '#91bf76'];
  const rowHeight = 24;
  const laneWidth = 12;
  const laneX = lane => 12 + lane * laneWidth;

  function layoutHistory(commits) {
    let active = [];
    let nextColor = 0;
    let width = 1;
    const rows = [];
    for (const commit of commits) {
      let index = active.findIndex(lane => lane.hash === commit.hash);
      const hasIncoming = index !== -1;
      if (!hasIncoming) {
        index = active.length;
        active.push({ hash: commit.hash, color: colors[nextColor++ % colors.length] });
      }
      const before = active;
      const current = before[index];
      const after = before.slice();
      const parents = [...new Set(commit.parents)];
      const firstParentExists = parents.length && before.some(lane => lane.hash === parents[0]);
      if (parents.length && !firstParentExists) {
        after[index] = { hash: parents[0], color: current.color };
      } else {
        after.splice(index, 1);
      }
      for (const parent of parents.slice(1)) {
        if (!after.some(lane => lane.hash === parent)) {
          after.push({ hash: parent, color: colors[nextColor++ % colors.length] });
        }
      }
      const paths = [];
      before.forEach((lane, from) => {
        if (from === index) return;
        const to = after.findIndex(item => item.hash === lane.hash);
        paths.push({ x1: laneX(from), y1: 0, x2: laneX(to), y2: rowHeight, color: lane.color });
      });
      if (hasIncoming) {
        paths.push({ x1: laneX(index), y1: 0, x2: laneX(index), y2: rowHeight / 2, color: current.color });
      }
      parents.forEach(parent => {
        const to = after.findIndex(lane => lane.hash === parent);
        paths.push({ x1: laneX(index), y1: rowHeight / 2, x2: laneX(to), y2: rowHeight, color: after[to].color });
      });
      rows.push({ commit, paths, x: laneX(index), color: current.color, lanes: after, width: laneX(Math.max(before.length, after.length) - 1) + 12 });
      width = Math.max(width, before.length, after.length);
      active = after;
    }
    return { rows, width: laneX(width - 1) + 12 };
  }

  function renderHistory(container, history, options = {}) {
    container.replaceChildren();
    container.classList.add('commit-history');
    const commits = JSON.parse(history || '[]');
    if (!commits.length) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = 'No commits yet';
      container.append(empty);
      return;
    }
    const layout = layoutHistory(commits);
    container.style.setProperty('--graph-width', layout.width + 'px');
    const svgElement = (tag, attributes) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      return node;
    };
    for (const row of layout.rows) {
      const { commit } = row;
      const element = document.createElement('button');
      element.type = 'button';
      element.setAttribute('aria-expanded', 'false');
      element.className = 'commit-row';
      element.title = `${commit.subject}\n${commit.author} · ${new Date(commit.date).toLocaleString()}\n${commit.hash}`;
      const svg = svgElement('svg', { width: row.width, height: rowHeight, viewBox: `0 0 ${row.width} ${rowHeight}`, 'aria-hidden': 'true' });
      for (const path of row.paths) {
        const middle = (path.y1 + path.y2) / 2;
        svg.append(svgElement('path', {
          d: `M ${path.x1} ${path.y1} C ${path.x1} ${middle}, ${path.x2} ${middle}, ${path.x2} ${path.y2}`,
          stroke: path.color, fill: 'none', 'stroke-width': 1.5,
        }));
      }
      svg.append(svgElement('circle', {
        cx: row.x, cy: rowHeight / 2, r: commit.parents.length > 1 ? 3.7 : 3,
        fill: commit.parents.length > 1 ? 'var(--scm-bg, #191a1e)' : row.color,
        stroke: row.color, 'stroke-width': 1.5,
      }));
      const subject = document.createElement('span');
      subject.className = 'commit-subject';
      subject.textContent = commit.subject;
      const content = document.createElement('div');
      content.className = 'commit-content';
      content.append(subject);
      const author = document.createElement('span');
      author.className = 'commit-author';
      author.textContent = commit.author;
      content.append(author);
      const meaningfulRefs = commit.refs.filter(ref => ref !== 'HEAD');
      if (meaningfulRefs.length) {
        const refs = document.createElement('span');
        refs.className = 'commit-refs';
        for (const ref of meaningfulRefs.slice(0, 1)) {
          const badge = document.createElement('span');
          const isHead = ref.startsWith('HEAD -> ');
          badge.className = 'commit-ref' + (isHead ? ' is-head' : '') + (ref.startsWith('tag: ') ? ' is-tag' : '');
          badge.textContent = ref.replace(/^HEAD -> /, '').replace(/^tag: /, '');
          badge.title = ref;
          refs.append(badge);
        }
        if (meaningfulRefs.length > 1) {
          const more = document.createElement('span');
          more.className = 'ref-overflow';
          more.textContent = '+' + (meaningfulRefs.length - 1);
          more.title = meaningfulRefs.slice(1).join('\n');
          refs.append(more);
        }
        content.append(refs);
      }
      const hash = document.createElement('span');
      hash.className = 'commit-hash';
      hash.textContent = commit.shortHash;
      element.append(svg, content, hash);
      const group = document.createElement('div');
      group.className = 'commit-group';
      const details = document.createElement('div');
      details.className = 'commit-details';
      details.hidden = true;
      const lanes = document.createElement('div');
      lanes.className = 'detail-lanes';
      lanes.style.width = row.width + 'px';
      lanes.style.backgroundImage = row.lanes.map((lane, index) =>
        `linear-gradient(to right, transparent ${laneX(index) - 0.75}px, ${lane.color} ${laneX(index) - 0.75}px, ${lane.color} ${laneX(index) + 0.75}px, transparent ${laneX(index) + 0.75}px)`).join(',');
      const files = document.createElement('div');
      files.className = 'commit-files';
      details.append(lanes, files);
      let loaded = false;
      let loading = false;
      element.onclick = async () => {
        const opening = details.hidden;
        details.hidden = !opening;
        element.setAttribute('aria-expanded', String(opening));
        if (!opening || loaded || loading) return;
        loading = true;
        files.textContent = 'Loading files…';
        try {
          const items = await options.request('commitFiles', { repo: options.repo, hash: commit.hash });
          files.replaceChildren();
          loaded = true;
          if (!items.length) files.textContent = 'No changed files';
          for (const file of items) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'commit-file';
            button.title = file.oldPath ? file.oldPath + ' → ' + file.path : file.path;
            const fileName = document.createElement('span');
            fileName.className = 'commit-file-name';
            fileName.textContent = file.path.split('/').pop();
            const directory = document.createElement('span');
            directory.className = 'commit-file-dir';
            directory.textContent = file.path.slice(0, Math.max(0, file.path.lastIndexOf('/')));
            const status = document.createElement('span');
            status.className = 'commit-file-status';
            status.dataset.code = file.code;
            status.textContent = file.code;
            button.title = 'Open in editor · ' + button.title;
            button.setAttribute('aria-label', 'Open ' + file.path + ' at ' + commit.shortHash);
            button.append(fileIcon(file.path), fileName, directory, status);
            button.onclick = () => run(() => options.request('openCommitFile', {
              repo: options.repo, hash: commit.hash, path: file.path
            }));
            files.append(button);
          }
        } catch (error) {
          files.textContent = error.message || String(error);
        } finally {
          loading = false;
        }
      };
      element.addEventListener('contextmenu', event => {
        event.preventDefault();
        window.openCommitMenu?.(element, commit, options, {x:event.clientX, y:event.clientY});
      });
      element.addEventListener('keydown', event => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          window.openCommitMenu?.(element, commit, options);
        }
      });
      const tracking = options.tracking;
      if (tracking?.upstream) {
        const isHead = commit.refs.some(ref => ref === 'HEAD' || ref.startsWith('HEAD -> '));
        const isUpstream = commit.refs.includes(tracking.upstream);
        if ((isHead && tracking.ahead > 0) || (isUpstream && tracking.behind > 0)) {
          const label = document.createElement('div');
          label.className = 'graph-section-label';
          label.style.backgroundImage = row.paths.filter(path => path.y1 === 0).map(path =>
            `linear-gradient(to right, transparent ${path.x1 - 0.75}px, ${path.color} ${path.x1 - 0.75}px, ${path.color} ${path.x1 + 0.75}px, transparent ${path.x1 + 0.75}px)`).join(',');
          label.textContent = isHead && tracking.ahead > 0
            ? 'Outgoing Changes  ' + options.status.branch
            : 'Incoming Changes  ' + tracking.upstream;
          group.append(label);
        }
      }
      group.append(element, details);
      container.append(group);
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { layoutHistory, rowHeight };
  scope.renderHistory = renderHistory;
})(typeof window === 'undefined' ? globalThis : window);
