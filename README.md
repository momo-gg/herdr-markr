# Markr

Review Git changes, Markdown plans, and agent responses in [Herdr](https://herdr.dev/). Select a line or passage, ask a question, and read the reply beside the original text.

![A Markdown plan with a highlighted passage, a local comment, and a Mermaid diagram in Markr](preview.png)

## Install

You need Herdr App, Git, and Python 3.9 or later with SQLite support. Use a local Herdr Space. For GitHub pull requests, you also need an authenticated GitHub CLI (`gh`).

Paste this prompt into your coding agent:

```text
Install Markr from https://github.com/momo-gg/herdr-markr as a Herdr mod.
Read ~/.config/herdr-app/AGENTS.md, RECIPE.md, and the mod files first.
Explain what the mod reads, runs, writes, and sends before you install it.
Make sure that Herdr can run git and python3 with sqlite3.
If ~/.config/herdr-app/mods/markr/ already exists, stop and ask me.
Copy the contents of mods/markr/ to ~/.config/herdr-app/mods/markr/.
Add the Markr button from the README to my existing tab row for Annotate.
Preserve every other button and shortcut. Ask if the layout needs other changes.
Run herdr-app check ~/.config/herdr-app/mods/markr and inspect herdr-app status.
Do not install the optional agent skill, send messages, or post anything.
```

For a manual install, inspect [the mod](mods/markr/) first. If the destination is free, copy `mods/markr/` to `~/.config/herdr-app/mods/markr/`. Run `herdr-app check ~/.config/herdr-app/mods/markr`. Choose `Open Markr` in the Herdr command palette.

The palette opens the review without a layout change. To annotate terminal selections, add this button to the tab row of your own layout. Keep the existing buttons.

```json
{
  "id": "review-toggle",
  "type": "block",
  "size": { "px": 92 },
  "content": { "mod": "markr", "props": { "role": "toggle" } }
}
```

## Review a change

Open `Worktrees & Branches` to choose a checkout. Markr looks for Git in the terminal folder and its parents. If you start in a parent folder, Markr can suggest repositories that match the Space or tab name. Use `Add repository` to remember a project or `Open once` for one review.

- Choose `Branches` to compare local or remote-tracking branches without switching your checkout. Remote-tracking branches use Git's local records.
- In a worktree, select `vs` to change the comparison target. Enter `HEAD` for uncommitted changes. Use `Staged` or `Unstaged` to narrow the review.
- Search the tree or filter it by change type, review status, or unresolved threads. Mark a file as reviewed. If its revision changes, it returns to the unreviewed list.
- Open a diff and select a line, or select both ends of a range on the same side of one change. Choose `File comment` for the whole file.

![Side-by-side code changes and a discussion about a highlighted line](diff-thread.png)

Choose `Open plan` to review a Markdown document. Select a passage or choose `Comment on diagram`. The preview supports local static SVGs and a subset of Mermaid flowcharts and sequence diagrams. Unsupported Mermaid stays visible as source.

With Markr focused, press `Cmd+P` to find a file, `J` or `K` to move between files, and `?` for shortcuts. Use `Review settings` to change the shortcuts.

## Annotate an agent response

Select text in a local agent session and choose `Annotate`. The shortcut in the screenshot is a custom binding.

![Annotate appears beside selected terminal text with the configured shortcut](annotate.png)

Read the quote and recipient before sending. Choose `Save locally` to keep the note in `Session notes`. On macOS, `Cmd+Enter` sends the note directly to the original agent. If the agent is working, `Send now` can interrupt it.

![The annotation editor shows the selected text, original session, and a warning that sending can interrupt the task](annotate-reply.png)

## Follow up

`Session notes` keeps discussions about agent responses. `File comments` lists discussions about files in the selected review. `Agents` shows the sessions in this Space and their linked worktrees.

Choose `Reply` to write below the last message. The conversation stays visible. Choose `Resolve` when you accept the change.

![A session thread with the original quote, replies, and an inline reply box](session-notes.png)

The plan, diff, and thread screenshots use a sample repository and example conversations. The two Annotate screenshots show a live selection.

## What leaves your machine

Saving a note does not contact an agent or GitHub. For file comments, `Cmd+Enter` saves locally. Choose `Send to agent` in the toolbar to review the message and select a recipient. You can also copy the message. It can contain paths, selected text, and earlier replies.

An agent needs local access to Markr to reply in the thread. Markr includes a Python helper. The [optional agent skill](skills/markr/SKILL.md) explains how to answer with the `markr` command.

Opening GitHub pull requests uses `gh`. Posting a GitHub review comment is a separate action. Preview the selected comments before you post them.

See the [Herdr recipe](RECIPE.md) for the layout, local storage, and limits. To run the tests from this repository, use `node --test review.test.mjs`.
