# Source Control for Orca

![Source Control with three repositories, staged files and a branching commit graph](images/cover.png)

Work with all the Git repositories in your Orca workspace from one sidebar. Expand repositories independently, stage files, write a commit, and follow changes back to the commit that introduced them.

## Install

In **Settings → Plugins → Add plugin → From a Git URL**, paste:

```text
https://github.com/iamfaist/orca-source-control#v0.3.6
```

Review the requested access, enable the plugin, and open the branch icon in the sidebar. Requires **Orca 1.4.248 or later** and Git on Orca’s PATH.

<details>
<summary>Install with the Orca CLI</summary>

```sh
orca plugin install iamfaist/orca-source-control@v0.3.6 --json
```

Review the access Orca displays and run the approval command it returns. Then run `orca plugin open iamfaist.source-control --panel source-control`.

</details>

## Working with changes

Use **+** and **−** to stage and unstage individual files. Click a file to see its added and removed lines in the **Git Changes** editor tab. Further clicks reuse that tab across repositories. Working changes compare the file to the index, and staged changes compare the index to HEAD. Use **Open file** or **Open revision** when you want the full file in a separate tab. **Commit** uses the staged changes. When only unstaged changes exist, it asks before staging everything.

The branch name opens the checkout picker. **↓** and **↑** show how many commits the branch is behind or ahead of its last fetched upstream. Use them to pull or push. The repository’s **…** menu also includes fetch, branches, remotes, stashes, tags and Git output.

<img src="images/repositories.png" alt="Repository menu with push, checkout, fetch, branch and stash actions" width="435">

## Exploring history

Click a commit to expand its changed files. Select a file to see its patch in the same **Git Changes** tab. Deleted lines stay visible, and merge commits show changes against their first parent. Right-click a commit for comparison, checkout, cherry-pick, branch and tag actions.

<img src="images/history.png" alt="A merge graph with a commit expanded to reveal two changed files" width="672">

Choose **Auto** to follow the current branch and its upstream, **All** for every reference, or pick individual branches and tags. Drag the divider to resize the graph, double-click it to reset the split, or click **Graph** to collapse it.

<img src="images/references.png" alt="Graph reference picker showing Auto, All, local branches, a remote branch and a tag" width="423">

## Workspace access

Orca runs the plugin’s Git commands in a trusted Node worker under your OS account. The worker uses workspace read access to locate repositories and workspace write access to open editor tabs. Revision snapshots are cached under the workspace’s Git directory when available. Folder and linked-worktree workspaces use a private .orca-source-control-cache directory. For a linked worktree the plugin adds this cache to the local Git exclude file.

The refresh button rescans the workspace after external Git operations. Git uses the identity and hooks configured for each repository.

## Local development

Run `orca plugin install . --json` here. Review the access Orca displays and run the approval command it returns. Then run `orca plugin open local.source-control --panel source-control`.

## Verify

Run `node --test git.test.cjs git-operations.test.cjs` for real Git fixtures, `orca plugin test . --json` for the worker bridge, and `orca plugin validate . --json` for the manifest.
