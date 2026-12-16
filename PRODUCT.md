# Product

<!-- impeccable:product-schema 1 -->

## Platform

desktop (Herdr GPUI mod)

## Users

Software engineers using Herdr to run coding agents across local Git repositories, worktrees, branches, and pull requests. They review agent-generated code changes, plans, and markdown docs, leave anchored feedback, stage/commit ready changes, and iterate with agents inside their active Herdr workspace.

## Product Purpose

Markr is a high-precision local code review, source control, and agent-feedback workspace embedded in Herdr. It lets engineers inspect diffs and markdown documents, stage or commit changes, annotate code lines or agent terminal selections, manage review threads across agents and worktrees, and deliver structured review feedback directly back to the active coding agent without leaving Herdr.

## Positioning

Unlike standalone diff viewers or chat panels, Markr combines local Git source control (worktrees, branches, staging, commits, PRs), anchored line/markdown/terminal review threads backed by a local SQLite store, and direct round-trip handoff to live Herdr agents in a single keyboard-driven workspace.

## Operating Context

- Runs inside Herdr as a GPUI JavaScript mod (`mods/markr/main.js`, docked as a full workspace panel or opened as an overlay, plus lightweight `selection` quick-action pill and `annotation` capture overlay).
- Backed by a local Python engine (`mods/markr/review.py`, `figures.py`) and pure state/anchoring model (`mods/markr/model.js`) handling Git diffs, worktrees, branches, GitHub PRs via `gh`, SQLite thread/reply storage, and syntax highlighting.
- Keyboard-first desktop operation alongside live terminal panes across both narrow docked splits and full-width overlays.

## Capabilities and Constraints

- **Core workflows:**
  - **Review:** Inspect working tree, staged/unstaged, branch, commit, PR, and plan diffs or rendered markdown; stage/unstage/discard files and commit inline; create anchored line/range/file comments and triage agent findings; send batched review feedback to a chosen agent.
  - **Inbox:** Unified view of anchored review threads, session notes, and agent replies with status filtering (`Needs reply`, `Open`, `Resolved`), jump-to-code, focus-agent, and inline replies.
  - **Repos:** Browse and manage Space repositories, Git worktrees, branches, and GitHub PRs.
  - **Low-frequency tools (tucked into View Options / Command Palette, not main chrome):** Review rounds / continuous watching, ignored files, disk measurement, file role labels, keyboard shortcut customization, and review settings.
- **Technical constraints:**
  - Must render purely via Herdr's `gpui-kit` and `gpui-base` primitives (`h_resizable`, `resizable_panel`, `v_virtual_list`, `Input`, `Textarea`, `Select`, `Popup`, `Scrollbar`) and respect the active Herdr theme (`theme()`).
  - Must preserve Markr's runtime roles (`panel` / overlay, `button` statusbar trigger, `selection` terminal pill, `annotation` capture overlay) and existing `review.py` / `model.js` security, anchoring, and SQLite contracts.
- **Quality bar:** Visual restraint, spatial hierarchy, pane management, and interaction clarity matching top-tier Herdr review mods (`herdr-annotator`, `herdr-code-review`, `herdr-gitview`, `herdr-redline`, `cockpit/review`).
