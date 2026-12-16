# Markr

Review a branch, a local change, or a Markdown plan in a Herdr Space. Select code, a diagram, or an agent response. Keep the comment local or send it to an agent. Read replies below the original selection.

![Markr](preview.png)

## What you see

Open Markr over 90% of the window width and 86% of its height. An optional dock uses the terminal area. Follow Herdr's theme, UI size, and text size. Use the terminal font for code.

- Put the compound repo/branch/base switcher on the left of a shared top bar, **Review · Inbox · Repos** navigation in the center, and quick actions (Open plan, Command Palette, Refresh, Settings, Close) on the right.
- Keep resizable split panes across **Review** (Files + Source Control | Diff/Markdown Canvas | Threads & Findings Inspector), **Inbox** (Thread list | Conversation detail), and **Repos** (Repositories | Worktrees / Branches / Pull Requests). Scale panes responsively across widths: three panes at `>= 860 px`, mutually exclusive sidebars at `580–859 px`, and clean single-pane navigation below `580 px`.
- Show inline thread cards directly below anchored diff lines alongside a jumpable diff minimap and a passive agent **Findings** badge. Auto-collapse the file sidebar on single-file Markdown plans so prose stays centered with **Approve plan** and **Request changes** in the footer bar.

## How it behaves

Use the active local Space. Start at the terminal folder and walk up to the nearest Git checkout. Suggest matching child folders by Space or tab name. Support one-time choices and saved repository links. If there is no checkout, keep Open plan and Session notes available.

List linked worktrees and load branches on request. Show local and remote-tracking branches with their base, commit date, worktree, and change counts. Open a committed comparison without switching branches. Require confirmation to create or remove a linked worktree.

Hover over a control to read its tooltip. Opening a review auto-opens the first unreviewed text diff and reveals it in the file tree. Switch between unified and side-by-side views, stage or unstage files (`S`) and commit staged changes with index-drift verification, or compare staged, unstaged tracked, and commit-range layers. Select a line or range on one side of a change; for Markdown, select a passage or choose Comment on diagram. Use Comment (`whole`) for the whole file.

Open a thread inline or in the right Inspector. Keep earlier messages and timestamps visible while writing a reply. Track reviewed files by revision (`V`) and jump with **Next unreviewed**. Allow the reviewer to compare later edits with a saved snapshot or earlier feedback.

When the Markr button is visible, show Annotate beside a selection in an agent terminal. Open the popup anchored directly to the Annotate button (animating smoothly upward, downward, or clamped to the viewport). Show the cleaned quote, comment input, **Save locally**, **Add to prompt** (`Cmd+Shift+Enter` / `Ctrl+Shift+Enter` — appends to the agent's live terminal prompt without sending via Herdr's native command bus), and **Send to agent** (`Cmd+Enter` / `Ctrl+Enter`). Escape closes the current interaction. Press `?` in the review for shortcuts.

In **Inbox**, default to open threads across worktrees and sessions, show the latest message preview, allow direct replies (`R`) without silently redirecting away from an unavailable original agent, and include a collapsible live Space **Agents** strip showing status and linked worktrees. Allow sends to idle or working agents only, warn before interrupting work, and recheck the terminal before delivery.

## Built from

To install the [Markr source files](https://github.com/momo-gg/herdr-markr/tree/main/mods/markr), follow the [installation steps](#watch-out). The command palette works without a layout change.

`Open Markr` and `Markr: Annotate agent selection` come from `mod.json`. To show Annotate automatically beside selected text, keep this optional button visible in the tab row:

```json
{
  "id": "review-toggle",
  "type": "block",
  "size": { "px": 92 },
  "content": { "mod": "markr", "props": { "role": "toggle" } }
}
```

Only a docked layout needs this stack:

```text
review-body: stack, active = main
  main: existing terminal block
  review: markr block, props.role = panel
```

- The manifest sets `place` to `none`. Use `mod.open` with the name `markr` for the overlay. Use `layout.select` only with the matching stack.
- In `main.js`, read `theme()`, `settings()`, `props()`, `layout()`, and `window()`. Split UI views cleanly under `mods/markr/ui/` (`tokens.js`, `primitives.js`, `shell.js`, `review.js`, `diff.js`, `inbox.js`, `repos.js`, `overlays.js`, `index.js`). Use GPUI virtual lists and native `h_resizable` panes. Use selectable `TextView.markdown` blocks for plans. Use Herdr's bundled icons. Skip live work during `checking()`.
- Combine `spaces()`, `focused()`, `panes()`, `agents()`, and `terminals()` in `model.js`. Use `pickFolder` and `pickFiles` for manual choices. Use `watchFolder` to detect local changes.
- Read the selected terminal rows for an annotation. Use `openOverlay` for the prompt and editor. On macOS, query Reduce Motion with `osascript` before animating the transition.
- Run `python3 -I -B` with `mods/markr/review.py` under `appHome()`. Use Git for checkout discovery, merge bases, line counts, and patches. Use `figures.py` for local diagrams and image previews.
- Keep notes and drafts in `localStorage` by review. Use SQLite at `data/markr-threads/threads.db` for shared threads. Use the clipboard for Copy and `hc` for agent delivery. Use the bundled reply helper unless the optional `markr` setup is present.
- Allow explicit editor actions through `code` or `zed`. Save Herdr shortcut changes to `keys.json` only on request. For GitHub actions, use `gh pr list`, `gh pr view`, and `gh pr review --comment`. Recheck both commits before posting selected comments.

## Watch out

To install Markr for a local Space:

1. Find the app home on the host that runs the Herdr window. Use `HERDR_APP_HOME` if set, then `XDG_CONFIG_HOME/herdr-app`, otherwise `.config/herdr-app` in the host user's home folder. With WSL, use the Windows profile, not the Linux home folder.
2. Read `<app home>/AGENTS.md`. Run `herdr-app status` on that host. If either fails, make sure that you are using the right host and app home. If the guide or window is still unavailable, stop and ask the user to open Herdr.
3. If `<app home>/mods/markr` exists, stop and ask the user. Do not overwrite or rename it. Markr expects `mods/markr/review.py`.
4. Read this recipe and every file in `mods/markr/` from the same commit. Explain what Markr reads, runs, writes, and sends. Do not install the optional skill, send messages, or post to GitHub.
5. On Windows, look at Settings > Machines > This computer. If Herdr uses WSL, run `wslpath -u "<Windows app home>"` in the active distribution. If it fails, stop and report the failure. Use the resulting Linux path for the helper.
6. Make sure that Herdr can run Git and Python 3.9+ with SQLite. Run these commands in Herdr's command environment. With WSL, use the active distribution. If either command fails, stop and report the failure.

   ```sh
   git --version
   python3 -I -B -c "import sqlite3, sys; assert sys.version_info >= (3, 9)"
   ```

7. Copy only the reviewed `mods/markr/` folder to `<app home>/mods/markr/`. Run the [installation checks](#done-when) before you offer the button.

The button for Annotate is optional. Before editing a layout, show the proposed change and ask for approval. If the layout has a single tabs block, explain how you would wrap it in a row. Without approval, keep the palette installation.

For a shipped layout, use `layout.clone` to make a personal copy first. Preserve existing tabs, controls, row height, and shortcuts. After adding the button, try it and make sure that the original tabs still work. Inspect `herdr-app status` again.

Skip remote Spaces. Use local branch records without fetching. Worktree changes can include edits by other people or processes. A snapshot cannot identify the author.

Limit text reads to 1 MiB and patches to 3 MiB. Keep protected files out of the preview. Render up to 16 figures per document. Accept static local SVGs and simple Mermaid flowcharts or sequences. Show source for unsupported Mermaid. Disable raw HTML in the Markdown preview.

Review messages can include file paths, quoted selections, and earlier replies. Keep local saves separate from agent delivery and GitHub posting. Agents need access to the local helper and thread store to reply in Markr.

## Done when

For installation, run these checks:

1. On the host, run `herdr-app check "<app home>/mods/markr"`. Markr skips live helper calls during this check.
2. In Herdr's command environment, run the empty scan below. For WSL, substitute the Linux path from `wslpath` for `<app home>`. Pass the JSON as one argument. Expect an empty `trees` list and no `error` or `gitError`.

   ```sh
   python3 -I -B "<app home>/mods/markr/review.py" '{"action":"scan","folders":[],"bases":[]}'
   ```

3. Open Markr from the palette in a local Space. Inspect `herdr-app status` on the host for errors. Report any checks you could not run.

For manual testing after installation:

- Open a nested directory. Confirm that the nearest checkout appears and that branch review leaves the checkout unchanged.
- Switch from Session notes to Worktrees & Branches and back. The bars stay aligned at the same window width.
- Comment on a passage and a changed line. Reopen each discussion from its marker.
- Save a session note locally. Reply in place without losing the quote or previous messages. Confirm the recipient before sending.
