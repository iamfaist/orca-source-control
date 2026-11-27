(function () {
  'use strict';

  let activeMenu;
  const menuItems = [
    {label: 'Pull', action: 'pull', enabled: context => context.tracking?.canPull || context.tracking?.canMergePull},
    {label: 'Push', action: 'push', enabled: context => context.tracking?.canPush},
    {label: 'Clone…', dialog: 'clone'},
    {label: 'Checkout to…', action: 'checkout'},
    {label: 'Fetch', action: 'fetch', enabled: context => context.tracking?.canFetch !== false},
    {separator: true},
    {label: 'Commit', children: [
      {label: 'Commit staged…', dialog: 'commit', enabled: context => !!context.status?.staged.length},
      {label: 'Stage all and commit…', dialog: 'commitAll'}
    ]},
    {label: 'Changes', children: [
      {label: 'Stage all changes', action: 'stageAll'},
      {label: 'Unstage all changes', action: 'unstageAll'}
    ]},
    {label: 'Pull, Push', children: [
      {label: 'Pull', action: 'pull', enabled: context => context.tracking?.canPull || context.tracking?.canMergePull},
      {label: 'Push', action: 'push', enabled: context => context.tracking?.canPush},
      {label: 'Fetch', action: 'fetch', enabled: context => context.tracking?.canFetch !== false}
    ]},
    {label: 'Branch', children: [
      {label: 'Create branch…', dialog: 'createBranch'},
      {label: 'Checkout branch…', action: 'checkout'}
    ]},
    {label: 'Remote', children: [
      {label: 'Publish branch', action: 'publish', enabled: context => context.tracking?.canPublish},
      {label: 'List remotes', dynamic: 'remotes'},
      {label: 'Add remote…', dialog: 'addRemote'}
    ]},
    {label: 'Stash', children: [
      {label: 'Stash changes…', dialog: 'stashSave'},
      {label: 'Apply stash', dynamic: 'stashes'}
    ]},
    {label: 'Tags', children: [
      {label: 'Create tag…', dialog: 'createTag'},
      {label: 'Checkout tag…', dynamic: 'tags'}
    ]},
    {separator: true},
    {label: 'Show Git Output', action: 'showOutput'}
  ];

  function button(label, className) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = className || '';
    node.textContent = label;
    return node;
  }

  function close(restoreFocus = true) {
    if (!activeMenu) return;
    const {root, anchor, outside} = activeMenu;
    document.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('blur', activeMenu.blur);
    root.remove();
    activeMenu = null;
    if (restoreFocus && anchor.isConnected) anchor.focus();
  }

  async function invoke(context, item, sourceAnchor) {
    if (item.action === 'showOutput') {
      const value = await context.output();
      showResult('Git output', typeof value === 'string' ? value : JSON.stringify(value, null, 2));
      return;
    }
    if (item.dialog) {
      showDialog(item.dialog, context);
      return;
    }
    if (item.action) {
      close(false);
      if (item.action === 'focusCommit') { context.focusCommit(); return; }
      if (item.action === 'checkout') { context.checkout(); return; }
      await context.action(item.action);
      return;
    }
    if (item.dynamic === 'stashes') {
      const stashes = await context.action('stashList');
      if (!stashes.length) return showResult('Stashes', 'No stashes found.');
      showDynamic(sourceAnchor, context, stashes.map(stash => ({
        label: stash.subject,
        action: async () => { close(false); await context.action('stashApply', {ref: stash.ref}); }
      })));
    }
    if (item.dynamic === 'remotes') {
      const remotes = await context.action('remotes');
      showResult('Remotes', remotes.length ? remotes.map(remote => remote.name + (remote.url ? '  ' + remote.url : '')).join('\n') : 'No remotes found.');
    }
    if (item.dynamic === 'tags') {
      const tags = await context.action('tags');
      if (!tags.length) return showResult('Tags', 'No tags found.');
      showDynamic(sourceAnchor, context, tags.map(name => ({
        label: name,
        action: async () => { close(false); await context.action('checkoutTag', {name}); }
      })));
    }
  }

  function createPopup(anchor, title, context) {
    const previous = activeMenu;
    const originalAnchor = previous?.anchor || anchor;

    const bounds = anchor.getBoundingClientRect();
    close(false);
    const root = document.createElement('div');
    root.className = 'git-menu-layer';
    root.innerHTML = '<div class="git-menu-backdrop"></div>';
    const panel = document.createElement('div');
    panel.className = 'git-menu';
    panel.setAttribute('role', 'menu');
    if (title) {
      const heading = document.createElement('div');
      heading.className = 'git-menu-title';
      heading.textContent = title;
      panel.append(heading);
    }
    root.append(panel);
    root.popover = 'manual';
    document.body.append(root);
    root.showPopover();
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
    }, true);
    panel.style.left = Math.max(8, Math.min(bounds.left, innerWidth - 232)) + 'px';
    panel.style.top = Math.max(8, bounds.bottom + 4) + 'px';
    requestAnimationFrame(() => {
      const rect = panel.getBoundingClientRect();
      if (rect.right > innerWidth - 8) panel.style.left = Math.max(8, innerWidth - rect.width - 8) + 'px';
      if (rect.bottom > innerHeight - 8) panel.style.top = Math.max(8, Math.min(bounds.top - rect.height - 4, innerHeight - rect.height - 8)) + 'px';
    });
    root.querySelector('.git-menu-backdrop').onclick = () => close();
    const outside = event => { if (!root.contains(event.target)) close(false); };
    document.addEventListener('pointerdown', outside, true);
    const blur = () => close(false);
    window.addEventListener('blur', blur);
    activeMenu = {root, anchor: originalAnchor, outside, blur, panel, context};
    return {root, panel};
  }

  function showMenu(anchor, context) {
    const {panel} = createPopup(anchor, undefined, context);
    for (const item of menuItems) {
      if (item.separator) {
        const separator = document.createElement('div');
        separator.className = 'git-menu-separator';
        panel.append(separator);
        continue;
      }
      const row = button(item.label, 'git-menu-item');
      row.setAttribute('role', 'menuitem');
      row.setAttribute('aria-label', item.label);
      if (item.children) {
        row.classList.add('has-submenu');

        row.onclick = () => showSubmenu(row, item.children, context);
      } else {
        const disabled = item.enabled && !item.enabled(context);
        row.disabled = !!disabled;
        if (disabled) row.title = context.tracking?.reason || 'Not available for this branch';
        row.onclick = () => invoke(context, item, row).catch(showError);
      }
      panel.append(row);
    }
    panel.querySelector('.git-menu-item:not(:disabled)')?.focus();
    panel.onkeydown = event => keyboardMenu(event, panel);
  }

  function showSubmenu(anchor, items, context) {
    const {panel} = createPopup(anchor, anchor.firstChild.textContent.trim(), context);
    for (const item of items) {
      const row = button(item.label, 'git-menu-item');
      row.setAttribute('role', 'menuitem');
      row.setAttribute('aria-label', item.label);
      if (item.dynamic) row.onclick = () => invoke(context, item, row).catch(showError);
      else {
        row.disabled = !!(item.enabled && !item.enabled(context));
        row.onclick = () => invoke(context, item, row).catch(showError);
      }
      panel.append(row);
    }
    panel.querySelector('.git-menu-item:not(:disabled)')?.focus();
    panel.onkeydown = event => keyboardMenu(event, panel);
  }

  function showDynamic(anchor, context, items) {
    if (!anchor) return;
    const {panel} = createPopup(anchor, 'Select item', context);
    for (const item of items) {
      const row = button(item.label, 'git-menu-item');
      row.setAttribute('role', 'menuitem');
      row.setAttribute('aria-label', item.label);
      row.onclick = () => item.action().catch(showError);
      panel.append(row);
    }
    panel.querySelector('.git-menu-item')?.focus();
    panel.onkeydown = event => keyboardMenu(event, panel);
  }

  function keyboardMenu(event, panel) {
    const rows = [...panel.querySelectorAll('.git-menu-item:not(:disabled)')];
    const index = rows.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      rows[(index + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowRight' && document.activeElement?.classList.contains('has-submenu')) {
      document.activeElement.click();
    } else if (event.key === 'ArrowLeft' && activeMenu?.context) {
      event.preventDefault();
      showMenu(activeMenu.anchor, activeMenu.context);
    }
  }

  function showDialog(kind, context) {
    const {root, panel} = createPopup(activeMenu.anchor, dialogTitle(kind));
    panel.classList.add('git-dialog');
    const form = document.createElement('form');
    const fields = dialogFields(kind);
    for (const field of fields) {
      const label = document.createElement('label');
      label.textContent = field.label;
      const input = document.createElement(field.multiline ? 'textarea' : 'input');
      input.name = field.name;
      input.placeholder = field.placeholder || '';
      input.autocomplete = 'off';
      input.required = field.required !== false;
      label.append(input);
      form.append(label);
    }
    const footer = document.createElement('div');
    footer.className = 'git-dialog-actions';
    const cancel = button('Cancel', 'git-dialog-cancel');
    cancel.onclick = () => close();
    const submit = button(dialogSubmit(kind), 'git-dialog-submit');
    submit.type = 'submit';
    footer.append(cancel, submit);
    form.append(footer);
    form.onsubmit = async event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      try {
        if (kind === 'commit') await context.action('commit', {message: data.message});
        else if (kind === 'commitAll') await context.action('commitAll', {message: data.message});
        else if (kind === 'createBranch') await context.action('createBranch', {name: data.name});
        else if (kind === 'stashSave') await context.action('stashSave', {message: data.message});
        else if (kind === 'createTag') await context.action('createTag', {name: data.name});
        else if (kind === 'addRemote') await context.action('addRemote', {name: data.name, url: data.url});
        else if (kind === 'clone') await context.action('clone', {url: data.url, name: data.name});
        else await context.action(kind, dialogPayload(kind, data));
        close(false);
      } catch (error) { showError(error); }
    };
    panel.append(form);
    form.querySelector('input,textarea')?.focus();
  }

  function dialogTitle(kind) {
    return ({clone: 'Clone repository into workspace', commit: 'Commit', commitAll: 'Stage all and commit',
      createBranch: 'Create branch', stashSave: 'Stash changes', createTag: 'Create tag', addRemote: 'Add remote'})[kind] || kind;
  }

  function dialogSubmit(kind) {
    return ({clone: 'Clone', commit: 'Commit', commitAll: 'Commit all',
      createBranch: 'Create', stashSave: 'Stash', createTag: 'Create tag', addRemote: 'Add remote'})[kind] || 'Continue';
  }

  function dialogFields(kind) {
    if (kind === 'clone') return [
      {name: 'url', label: 'Repository URL', placeholder: 'https://… or git@host:owner/repo.git'},
      {name: 'name', label: 'New folder in workspace', placeholder: 'Folder name'}
    ];
    if (kind === 'commit' || kind === 'commitAll') return [{name: 'message', label: 'Commit message', multiline: true}];
    if (kind === 'createBranch') return [{name: 'name', label: 'Branch name'}];
    if (kind === 'stashSave') return [{name: 'message', label: 'Message', required: false}];
    if (kind === 'createTag') return [{name: 'name', label: 'Tag name'}];
    if (kind === 'addRemote') return [
      {name: 'name', label: 'Remote name'},
      {name: 'url', label: 'Repository URL'}
    ];
    return [];
  }

  function dialogPayload(kind, data) {
    if (kind === 'createBranch') return {name: data.name};
    if (kind === 'stashSave') return {message: data.message};
    if (kind === 'createTag') return {name: data.name};
    if (kind === 'addRemote') return {name: data.name, url: data.url};
    if (kind === 'clone') return {url: data.url, name: data.name};
    return data;
  }

  function showResult(title, text) {
    const anchor = activeMenu?.anchor || document.body;
    const {panel} = createPopup(anchor, title, activeMenu?.context);
    const content = document.createElement('pre');
    content.className = 'git-menu-output';
    content.textContent = text || 'No Git output.';
    panel.append(content);
    const done = button('Close', 'git-dialog-submit');
    done.onclick = () => close();
    panel.append(done);
  }

  function showError(error) {
    const anchor = activeMenu?.anchor || document.body;
    const {panel} = createPopup(anchor, 'Git operation failed');
    const content = document.createElement('pre');
    content.className = 'git-menu-output';
    content.textContent = error?.message || String(error);
    panel.append(content);
    const done = button('Close', 'git-dialog-submit');
    done.onclick = () => close();
    panel.append(done);
  }

  window.openGitMenu = showMenu;
})();
