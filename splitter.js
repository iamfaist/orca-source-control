(function () {
  'use strict';

  const STORAGE_KEY = 'source-control.splitter.repos-height';
  const MIN_REPOS = 120;
  const MIN_HISTORY = 150;
  const DEFAULT_REPOS_SHARE = 0.57;

  function initSplitter() {
    const repos = document.querySelector('#repos');
    const history = document.querySelector('#history');
    if (!repos || !history) return;

    let separator = document.querySelector('#splitter');
    if (!separator) {
      separator = document.createElement('div');
      separator.id = 'splitter';
      history.before(separator);
    }
    separator.className = 'splitter';
    separator.setAttribute('role', 'separator');
    separator.setAttribute('aria-label', 'Resize repositories and commit graph');
    separator.setAttribute('aria-orientation', 'horizontal');
    separator.setAttribute('tabindex', '0');

    let savedHeight;
    try {
      const stored = Number(localStorage.getItem(STORAGE_KEY));
      if (Number.isFinite(stored) && stored > 0) savedHeight = stored;
    } catch {
      // Orca panels can run with storage disabled. The divider still works for this session.
    }

    function availableHeight() {
      return Math.max(0, document.body.getBoundingClientRect().bottom - repos.getBoundingClientRect().top - separator.offsetHeight);
    }

    function currentReposHeight() {
      return repos.getBoundingClientRect().height;
    }

    function apply(requested, persist = false) {
      const available = availableHeight();
      const scale = Math.min(1, available / (MIN_REPOS + MIN_HISTORY));
      const minimum = Math.ceil(MIN_REPOS * scale);
      const maximum = Math.max(minimum, Math.floor(available - MIN_HISTORY * scale));
      const height = Math.min(maximum, Math.max(minimum, requested));
      repos.style.setProperty('--expanded-repos-height', height + 'px');
      const headerHeight = history.querySelector('.history-head').getBoundingClientRect().height;
      repos.style.setProperty('--collapsed-repos-height', Math.max(0, available - headerHeight) + 'px');
      separator.setAttribute('aria-valuemin', String(minimum));
      separator.setAttribute('aria-valuemax', String(maximum));
      separator.setAttribute('aria-valuenow', String(Math.round(height)));
      separator.setAttribute('aria-valuetext', 'Repositories ' + Math.round(height) + ' pixels, commit graph ' + Math.max(0, Math.round(available - height)) + ' pixels');
      if (persist) {
        savedHeight = height;
        try {
          localStorage.setItem(STORAGE_KEY, String(height));
        } catch {
          // Keep the current size even when persistence is unavailable.
        }
      }
    }

    function reset() {
      apply(availableHeight() * DEFAULT_REPOS_SHARE, true);
    }

    separator.hidden = history.hidden;
    apply(savedHeight ?? availableHeight() * DEFAULT_REPOS_SHARE);

    let pointerId = null;
    separator.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      pointerId = event.pointerId;
      separator.setPointerCapture(pointerId);
      separator.classList.add('is-dragging');
      document.body.classList.add('is-resizing');
      event.preventDefault();
    });
    separator.addEventListener('pointermove', event => {
      if (pointerId !== event.pointerId) return;
      const bounds = repos.getBoundingClientRect();
      apply(event.clientY - bounds.top, true);
    });
    function endDrag(event) {
      if (pointerId !== event.pointerId) return;
      pointerId = null;
      separator.classList.remove('is-dragging');
      document.body.classList.remove('is-resizing');
      if (separator.hasPointerCapture(event.pointerId)) separator.releasePointerCapture(event.pointerId);
    }
    separator.addEventListener('pointerup', endDrag);
    separator.addEventListener('pointercancel', endDrag);
    separator.addEventListener('dblclick', reset);

    separator.addEventListener('keydown', event => {
      const step = event.shiftKey ? 80 : 24;
      const current = currentReposHeight();
      if (event.key === 'ArrowUp') apply(current - step, true);
      else if (event.key === 'ArrowDown') apply(current + step, true);
      else if (event.key === 'Home') apply(0, true);
      else if (event.key === 'End') apply(availableHeight(), true);
      else return;
      event.preventDefault();
    });

    const layout = () => apply(savedHeight ?? availableHeight() * DEFAULT_REPOS_SHARE);
    const observer = new ResizeObserver(layout);
    for (const node of [document.body, document.querySelector('header'), document.querySelector('#error'), history.querySelector('.history-head')]) observer.observe(node);
    new MutationObserver(() => {
      const hidden = history.hidden;
      separator.hidden = hidden;
      if (!hidden) apply(savedHeight ?? availableHeight() * DEFAULT_REPOS_SHARE);
    }).observe(history, { attributes: true, attributeFilter: ['hidden'] });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSplitter, { once: true });
  } else {
    initSplitter();
  }
})();
