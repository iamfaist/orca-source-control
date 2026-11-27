# Source Control for Orca

Open the branch icon in Orca’s right sidebar to see repositories under the focused local workspace. Expand a repository to browse its changes and commit graph. Click a working file to open it in Orca’s editor. Staged files open at their indexed revision. Use **+** to stage it and **−** to unstage it. Write a message and choose **Commit** to commit the index. The branch selector switches to an existing local branch.

Drag the divider above **Commit graph** to resize the panes. Double-click to reset the split, or focus the divider and use the arrow keys. Select a commit to expand its changed files, then select a file to open its revision in an editor tab. A deleted file opens at its last available version. Merge commits show changes against their first parent.

Click the branch name to search and switch local branches. The down and up arrows show commits behind and ahead of the last fetched upstream. Use the arrows for Pull and Push, or the repository’s **…** menu for Fetch, branches, remotes, stashes, tags and Git output. With only unstaged changes, Commit asks before staging all files.

Click **Graph** to collapse or restore history. **Auto** shows the current branch and upstream. Choose **All** or select individual references to change the view for a repository. Right-click a commit for checkout, cherry-pick, branch, tag, comparison and copy actions.

Use the refresh button to rescan the workspace after external Git operations. Git uses the identity and hooks already configured for each repository. The plugin requires a local Git executable on Orca’s PATH.

## Install from GitHub

Requires Orca 1.4.248 or later and Git. Run the following command, review the requested access, and run the approval command Orca returns.

```sh
orca plugin install iamfaist/orca-source-control@v0.3.3 --json
```

Open the panel with `orca plugin open iamfaist.source-control --panel source-control`.

## Install from this folder

Run `orca plugin install . --json` here. Review the access Orca displays and run the approval command it returns. Then run `orca plugin open local.source-control --panel source-control`.

Orca runs the plugin’s Git commands in a trusted Node worker under your OS account. The worker uses workspace read access to locate repositories and workspace write access to open editor tabs. Revision snapshots are cached under the workspace’s Git directory when available. Folder and linked-worktree workspaces use a private .orca-source-control-cache directory. For a linked worktree the plugin adds this cache to the local Git exclude file.

## Verify

Run `node --test git.test.cjs git-operations.test.cjs` for real Git fixtures, `orca plugin test . --json` for the worker bridge, and `orca plugin validate . --json` for the manifest.
