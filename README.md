# Markr

Review Git changes, comment on Markdown plans, and annotate agent replies in [Herdr](https://herdr.dev/).

> **Work in progress.** Open for testing.

[Install](#install) · [Annotate a response](#annotate-a-response) · [Review code and plans](#review-code-and-plans) · [Herdr recipe](RECIPE.md)

## Install

Paste this into your coding agent:

```text
Read https://github.com/momo-gg/herdr-markr/blob/main/RECIPE.md and install Markr in Herdr.
```

In a local Space, choose **Open Markr** from the Herdr command palette. To see **Annotate** beside selected text, ask your agent to add the Markr button.

## Annotate a response

Select text in an agent session and choose **Annotate**. Check the quote and recipient.

| 1. Select the passage | 2. Write your comment |
| --- | --- |
| [![Annotate next to selected terminal text, with a custom shortcut](annotate.png)](annotate.png) | [![Comment box with the quote, recipient, and interruption warning](annotate-reply.png)](annotate-reply.png) |

Choose **Save locally** to keep the note in Markr. On macOS, `Cmd+Enter` sends it to the original agent. **Send now** can interrupt a running task.

Open **Session notes** to read replies. Choose **Reply** to continue the thread or **Resolve** to close it.

<details>
<summary>See a conversation in Session notes</summary>

![The original quote, agent replies, and an inline reply box](session-notes.png)

</details>

## Review code and plans

| Git changes | Markdown plans |
| --- | --- |
| [![Side-by-side diff with a comment on a changed line](diff-thread.png)](diff-thread.png) | [![Markdown plan with a highlighted passage and a Mermaid diagram](preview.png)](preview.png) |
| Open **Worktrees & Branches**. Review a branch without switching checkouts. Select a line or range to comment. | Choose **Open plan**. Select a passage or choose **Comment on diagram**. |

In a file, `Cmd+Enter` saves your comment locally. Open **File comments** to review it. Choose **Send to agent** to check the message and recipient before sending.

`Cmd+P` finds a file. `J` and `K` move between files. Press `?` for all shortcuts.

<details>
<summary>What gets shared?</summary>

Messages can include paths, selected text, and earlier replies. Agents need local access to the [reply helper](mods/markr/review.py). The [Markr skill](skills/markr/SKILL.md) is optional.

GitHub reviews require an authenticated GitHub CLI (`gh`). Posting comments to GitHub is a separate action.

</details>
