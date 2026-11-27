(function () {
  'use strict';
  function showText(title, text) {
    const dialog = document.createElement('dialog');
    dialog.className = 'commit-dialog';
    const heading = document.createElement('h3');
    heading.textContent = title;
    const pre = document.createElement('pre');
    pre.textContent = text || 'No changes';
    const close = document.createElement('button');
    close.textContent = 'Close';
    close.onclick = () => dialog.close();
    dialog.append(heading, pre, close);
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
    close.focus();
  }
  function promptName(title, label, done) {
    const dialog = document.createElement('dialog');
    dialog.className = 'commit-dialog';
    const heading = document.createElement('h3');
    heading.textContent = title;
    const input = document.createElement('input');
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    const submit = document.createElement('button');
    submit.textContent = 'Create';
    cancel.onclick = () => dialog.close();
    submit.onclick = () => { if (input.value.trim()) { dialog.close(); done(input.value.trim()); } };
    input.onkeydown = event => { if (event.key === 'Enter') submit.click(); };
    dialog.append(heading, input, cancel, submit);
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
    input.focus();
  }
  async function copyText(title, text) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
    } catch {
      const dialog = document.createElement('dialog');
      dialog.className = 'commit-dialog';
      const heading = element('h3', '', title);
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.readOnly = true;
      textarea.setAttribute('aria-label', title);
      const close = element('button', '', 'Close');
      close.onclick = () => dialog.close();
      dialog.append(heading, textarea, close);
      document.body.append(dialog);
      dialog.onclose = () => dialog.remove();
      dialog.showModal();
      textarea.focus(); textarea.select();
    }
  }
  window.openCommitMenu = (anchor, commit, options, point) => {
    popup(anchor, (box, close) => {
      box.classList.add('commit-context');
      box.setAttribute('role', 'menu');
      const action = (name, params = {}) => contextFor(views.get(options.repo)).action(name, {hash: commit.hash, ...params});
      const item = (label, execute, disabled = false) => {
        const button = element('button', 'scm-menu-item', label);
        button.type = 'button';
        button.disabled = disabled;
        button.setAttribute('role', 'menuitem');
        button.onclick = () => { close(); run(execute); };
        box.append(button);
        return button;
      };
      item('Open Changes', () => { if (anchor.getAttribute('aria-expanded') !== 'true') anchor.click(); });
      item('Checkout Detached', () => action('detach'));
      item('Create Branch…', () => promptName('Create branch', 'Branch name', name => run(() => action('branchAt', {name}))));
      item('Create Tag…', () => promptName('Create tag', 'Tag name', name => run(() => action('tagAt', {name}))));
      item('Cherry Pick', () => action('cherryPick'), commit.parents.length > 1);
      item('Compare with Upstream', async () => showText('Compare with upstream', await action('compare', {target:'upstream'})), !options.tracking?.upstream);
      item('Compare with Base', async () => showText('Compare with base', await action('compare', {target:'base'})), !options.tracking?.upstream);
      item('Compare with Branch…', async () => {
        const refs = await action('graphRefs');
        const dialog = document.createElement('dialog');
        dialog.className = 'commit-dialog';
        const heading = element('h3', '', 'Compare with branch');
        const select = document.createElement('select');
        select.setAttribute('aria-label','Branch');
        for (const ref of refs) select.add(new Option(ref.name, ref.ref));
        const cancel = element('button', '', 'Cancel');
        const compare = element('button', '', 'Compare');
        cancel.onclick = () => dialog.close();
        compare.onclick = () => { const target = select.value; dialog.close(); run(async () => showText('Compare with branch', await action('compare', {target}))); };
        dialog.append(heading, select, cancel, compare); document.body.append(dialog);
        dialog.onclose = () => dialog.remove();
        dialog.showModal(); select.focus();
      });
      item('Copy Commit Hash', () => copyText('Copy commit hash', commit.hash));
      item('Copy Commit Message', async () => copyText('Copy commit message', await action('commitMessage')));
      item('Copy for Chat', async () => copyText('Copy for chat', commit.hash + '\n' + await action('commitMessage')));
      box.addEventListener('keydown', event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = [...box.querySelectorAll('button:not(:disabled)')];
        let index = items.indexOf(document.activeElement);
        if (event.key === 'Home') index = 0;
        else if (event.key === 'End') index = items.length - 1;
        else index = (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[index]?.focus();
      });
      box.querySelector('button')?.focus();
    }, point);
  };
})();
