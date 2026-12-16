# Markr

Review Git changes, stage and commit work, comment on Markdown plans, and annotate agent replies in [Herdr](https://herdr.dev/).

[Install](#install) · [Annotate & Add to prompt](#annotate-a-response) · [Review code and plans](#review-code-and-plans) · [Herdr recipe](RECIPE.md)

https://github.com/user-attachments/assets/5fa3687f-fc4d-4830-b8e2-29e296aab99b

## Install

Paste this into your coding agent:

```text
Read https://github.com/momo-gg/herdr-markr/blob/main/RECIPE.md and install Markr in Herdr.
```

In a local Space, choose **Open Markr** from the Herdr command palette (or `Cmd+Shift+R` when docked). To see **Annotate** beside selected text, ask your agent to add the Markr toggle button.

## Annotate a response

Select text in an agent session and choose **Annotate** (or press `Cmd+Shift+A` / `Ctrl+Shift+A`). Check the cleaned quote and recipient.

| 1. Select the passage | 2. Write your comment |
| --- | --- |
| [![Annotate beside a selected sentence in the agent's reply](annotate.png)](annotate.png) | [![The selected quote, recipient, comment, and Send to agent button](annotate-reply.png)](annotate-reply.png) |

- **Add to prompt (`Cmd+Shift+Enter`):** Appends the quoted passage and optional comment straight into your active agent's terminal prompt input without sending, so you can stack multiple excerpts before pressing Enter.
- **Send to agent (`Cmd+Enter`):** Sends immediately as a tracked thread (**Send now** can interrupt a running task).
- **Save locally:** Keeps the note in Markr's **Inbox** without messaging the agent.

Open **Inbox** to filter open, replied, waiting, or resolved threads across worktrees and sessions, read agent replies in chronological order, and reply directly (`R`) without leaving Inbox.

[![The original quote, agent replies, and an inline reply box in Inbox](session-notes.png)](session-notes.png)

## Review code and plans

Markr uses a unified three-workspace shell (**Review**, **Inbox**, **Repos**) with a compound top switcher to jump across worktrees, branches, comparison bases, and commits without losing your place, plus responsive single-, two-, and three-pane layouts from narrow docked splits to wide monitors.

| Git changes | Markdown plans |
| --- | --- |
| [![Side-by-side diff with a comment on a changed line](diff-thread.png)](diff-thread.png) | [![Markdown plan with a highlighted passage and a Mermaid diagram](preview.png)](preview.png) |
| Inspect unified or split diffs with inline threads, diff minimap, and passive agent findings. Stage/unstage files (`S`) and commit directly from the sidebar. | Open standalone Markdown plans in full-bleed reading mode with **Approve plan** / **Request changes** in the footer, passage selection, and Mermaid/SVG diagram comments. |

In a file, click a line or range to comment inline (`Cmd+Enter` saves locally). Mark files reviewed (`V`), step to the **Next unreviewed** file, and choose **Send review** in the footer when ready to hand off to your target agent.

`Cmd+P` finds a file. `J` and `K` move between files. `S` stages or unstages the active file. Press `?` for all shortcuts.

| Worktrees | Branches |
| --- | --- |
| [![Two worktrees in the same Herdr Space](worktrees.png)](worktrees.png) | [![Branch list with the base branch and linked worktrees](branches.png)](branches.png) |

<details>
<summary>What gets shared?</summary>

Messages can include paths, selected text, and earlier replies. Agents need local access to the [reply helper](mods/markr/review.py). The [Markr skill](skills/markr/SKILL.md) is optional.

GitHub reviews require an authenticated GitHub CLI (`gh`). Posting comments to GitHub is a separate action.

</details>
