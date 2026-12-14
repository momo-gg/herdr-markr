# Markr

Review a branch, a local change, or a Markdown plan in a Herdr Space. Select code, a diagram, or an agent response. Keep the comment local or send it to an agent. Read replies below the original selection.

![Markr](preview.png)

## What you see

Open Markr over 90% of the window width and 86% of its height. An optional dock uses the terminal area. Follow Herdr's theme, UI size, and text size. Use the terminal font for code.

- Put the Space name and color in the top bar. Group Worktrees & Branches, Open plan, File comments, Session notes, and Agents beside the review actions. Keep the tools in place when the send status changes.
- Use the same height and insets for each breadcrumb row. Align the Back controls and page titles. On narrow windows, move the navigation below the tools.
- Show the checkout, branch, totals, and comparison target above the file list and preview. Use the theme's addition and deletion colors. Label missing line counts as uncounted.
- Give the file pane 312 px on wide windows. Reduce it to 288, 256, or 224 px as space decreases. Put the comparison scope, progress, search, sort, and filters above the tree.
- Put the diff or Markdown preview on the right. Show comments beside their selection. Place your messages on the right and agent replies on the left. Keep the thread and inline reply box within 780 px in Session notes.

## How it behaves

Use the active local Space. Start at the terminal folder and walk up to the nearest Git checkout. Suggest matching child folders by Space or tab name. Support one-time choices and saved repository links. If there is no checkout, keep Open plan and Session notes available.

List linked worktrees and load branches on request. Show local and remote-tracking branches with their base, commit date, worktree, and change counts. Open a committed comparison without switching branches. Require confirmation to create or remove a linked worktree.

Hover over a control to read its tooltip. Click a file to see its diff. Switch between unified and side-by-side views. Select a line or a range on one side of a change. For Markdown, select a passage or choose Comment on diagram. Use File comment for the whole file.

Open a thread from its marker. Keep earlier messages and timestamps visible while the reviewer writes a reply. Track reviewed files by revision. Allow the reviewer to compare later edits with a saved snapshot or earlier feedback.

When the Markr button is visible, show Annotate beside a selection in an agent terminal. Open the editor near the selection. Show the quote, recipient, local save action, and send action. On macOS, Cmd+Enter sends a session note but saves a file comment. Escape closes the current interaction. Press ? in the review for shortcuts.

In Agents, show the session name, status, and linked worktree. Highlight working agents with the theme's green. Use muted text for idle, blocked, done, and error states. Allow sends to idle or working agents only. Warn before interrupting work. Recheck the terminal before delivery. Keep a session note with its original agent.

## Built from

```text
tab row (optional)
  review-toggle: 92 px block, markr, props.role = toggle
review-body: optional stack, active = main
  main: existing terminal block
  review: markr block, props.role = panel
```

- Set `place` to `none` in `mods/markr/mod.json`. Register `Open Markr` with `mod.open` and name `markr`. Use `layout.select` only with the matching stack. Keep existing controls and shortcuts.
- In `main.js`, read `theme()`, `settings()`, `props()`, `layout()`, and `window()`. Use GPUI lists for files and diff rows. Use selectable `TextView.markdown` blocks for plans. Use Herdr's bundled icons. Skip live work during `checking()`.
- Combine `spaces()`, `focused()`, `panes()`, `agents()`, and `terminals()` in `model.js`. Use `pickFolder` and `pickFiles` for manual choices. Use `watchFolder` to detect local changes.
- Read the selected terminal rows for an annotation. Use `openOverlay` for the prompt and editor. On macOS, query Reduce Motion with `osascript` before animating the transition.
- Run `python3 -I -B` with `mods/markr/review.py` under `appHome()`. Use Git for checkout discovery, merge bases, line counts, and patches. Use `figures.py` for local diagrams and image previews.
- Keep notes and drafts in `localStorage` by review. Use SQLite at `data/markr-threads/threads.db` for shared threads. Use the clipboard for Copy and `hc` for agent delivery. Use the bundled reply helper unless the optional `markr` setup is present.
- Allow explicit editor actions through `code` or `zed`. Save Herdr shortcut changes to `keys.json` only on request. For GitHub actions, use `gh pr list`, `gh pr view`, and `gh pr review --comment`. Recheck both commits before posting selected comments.

## Watch out

The helper expects `mods/markr/review.py`. Do not overwrite another mod or assume a renamed folder works. Preserve the active layout. The palette alone does not provide the always-visible selection listener.

Skip remote Spaces. Use local branch records without fetching. Worktree changes can include edits by other people or processes. A snapshot cannot identify the author.

Limit text reads to 1 MiB and patches to 3 MiB. Keep protected files out of the preview. Render up to 16 figures per document. Accept static local SVGs and simple Mermaid flowcharts or sequences. Show source for unsupported Mermaid. Disable raw HTML in the Markdown preview.

Review messages can include file paths, quoted selections, and earlier replies. Keep local saves separate from agent delivery and GitHub posting. Agents need access to the local helper and thread store to reply in Markr.

## Done when

- Run `herdr-app check ~/.config/herdr-app/mods/markr`. Open the installed mod and inspect `herdr-app status` for errors.
- Open a nested directory. Confirm that the nearest checkout appears and that branch review leaves the checkout unchanged.
- Switch from Session notes to Worktrees & Branches and back. The bars stay aligned at the same window width.
- Comment on a passage and a changed line. Reopen each discussion from its marker.
- Save a session note locally. Reply in place without losing the quote or previous messages. Confirm the recipient before sending.
- Open Markr from the palette and the optional button. Close it and confirm that the original tabs remain available.
