import {
  SPACE, RADIUS, ALPHA, clean, tint, toneColor, agentName, sessionName, sendable,
  agentStatusColor, agentStatusLabel,
} from "./tokens.js";

export function createShell(env, ui) {
  const { div, h_flex, v_flex, h_resizable, resizable_panel, props, run, fileName, totals, sameAgent, agentRef, settings, read } = env;

  /**
   * Resizable horizontal pane layout backed by GPUI's native h_resizable / resizable_panel.
   * Falls back cleanly to a standard h_flex split when running inside minimal unit-test mocks.
   */
  function splitPanes(id, panes, onResize) {
    if (typeof h_resizable === "function" && typeof resizable_panel === "function") {
      const group = h_resizable(id).flex_1().min_h(0).w_full();
      if (onResize) group.on_resize(onResize);
      for (const pane of panes) {
        const panel = resizable_panel();
        if (pane.size != null) panel.size(pane.size);
        if (pane.min != null && pane.max != null) panel.size_range(pane.min, pane.max);
        else if (pane.min != null) panel.size_range(pane.min);
        if (pane.visible !== undefined) panel.visible(Boolean(pane.visible));
        panel.child(pane.content);
        group.child(panel);
      }
      return group;
    }
    const row = h_flex().id(id).flex_1().min_h(0).w_full().items_stretch();
    for (const pane of panes) {
      if (pane.visible === false) continue;
      if (pane.flex) row.child(v_flex().flex_1().min_w(0).min_h(0).h_full().child(pane.content));
      else row.child(v_flex().w(pane.size || 264).flex_none().min_h(0).h_full().child(pane.content));
    }
    return row;
  }

  /**
   * Determine the active primary workspace tab: "review" | "inbox" | "repos".
   */
  function activeWorkspace(self) {
    if (self.mode === "inbox" || self.mode === "notes" || (self.tree?.session && !self.mode && !self.response)) return "inbox";
    if (["worktrees", "branches", "pulls", "manage", "post"].includes(self.mode) || (!self.tree && !self.mode)) return "repos";
    return "review";
  }

  /**
   * Compute total open threads count across active review + Space session notes for the Inbox badge.
   */
  function inboxOpenCount(self) {
    let count = 0;
    const seen = new Set();
    for (const n of self.notes || []) {
      if (!n.resolved) { seen.add(n.id); count++; }
    }
    if (self.inbox?.reviews) {
      for (const [scope, { notes }] of self.inbox.reviews.entries()) {
        if (scope === self.scope) continue;
        for (const n of notes || []) {
          if (!n.resolved && !seen.has(n.id)) { seen.add(n.id); count++; }
        }
      }
    }
    return count;
  }

  /**
   * Single unified Top Bar shared across all routes.
   */
  function topBar(self, t, context) {
    const ws = activeWorkspace(self);
    const tree = self.tree && !self.tree.session ? self.tree : self.filesTarget();
    const width = self.width || 1100;
    const compact = width < 940;
    const narrow = width < 700;
    const modalMode = Boolean(self.mode && !["worktrees", "branches", "pulls", "inbox", "notes"].includes(self.mode));
    const locked = Boolean(self.edit || self.tool || self.sending || self.updating || self.busy || modalMode);
    const offTool = Boolean(self.edit || self.tool || self.sending || self.updating || modalMode);
    const openInbox = inboxOpenCount(self);
    const hasRepo = Boolean(tree);
    const repo = hasRepo && self.canonicalRepoFor ? self.canonicalRepoFor(tree) : null;
    const repoName = hasRepo && !tree.plan ? clean(fileName(repo?.root || tree.root)) : "";
    const primaryTitle = hasRepo
      ? clean(tree.plan ? tree.files?.[0]?.path || "Plan" : tree.branch || "detached")
      : clean(context?.spaceName || "Current Space");
    const diffTotals = hasRepo && !tree.plan && !tree.error ? totals(tree.files || []) : null;
    const sz = ui.sz();

    const jump = fn => cx => {
      self.openMenu = self.noteAgent = null;
      self.measuring = null;
      self.deleting = null;
      self.branchSearch?.blur?.();
      self.closeTopPopover?.(cx);
      fn(cx);
    };

    const goReview = jump(cx => {
      if (ws === "review" && !self.mode) return;
      self.mode = null;
      const target = self.filesTarget();
      if (target && self.tree?.session) self.selectTree(target, cx);
    });

    const goInbox = jump(cx => {
      if (ws === "inbox") return;
      self.showInbox(cx);
    });

    const goRepos = jump(() => {
      if (ws === "repos") return;
      self.mode = "worktrees";
      if (!self.selectedRepoRoot && self.repositories?.length) {
        self.selectedRepoRoot = self.tree?.root
          ? (self.repositories.find(r => r.worktrees.some(w => w.root === self.tree.root))?.root || self.repositories[0].root)
          : self.repositories[0].root;
      }
    });

    // Left: Unified Compound Context Pill (#context-bar = Target segment + Base segment)
    const contextOpen = self.topPopover === "context";
    const baseOpen = self.topPopover === "base" || self.mode === "base";
    const anyPopoverOpen = contextOpen || baseOpen;
    const contextInteractive = !locked;
    const showRepoPrefix = Boolean(hasRepo && !tree.plan && repoName && (width >= 1100 || ((self.repositories?.length || 0) > 1 && width >= 820)));
    const showBase = ws === "review" && Boolean(tree && !tree.plan) && width >= 680;
    const showStats = ws === "review" && Boolean(diffTotals && (diffTotals.added || diffTotals.removed)) && width >= 1180;
    const pullNum = tree?.pull?.url ? tree.pull.url.split("/").pop() : null;
    const targetGlyph = !hasRepo ? "folder" : tree.plan ? "file-text" : tree.ref ? "git-compare" : "branch";
    const targetGlyphColor = !hasRepo ? t.muted : tree.ref && !contextOpen ? t.muted : t.accent;
    const targetTip = !hasRepo
      ? "Switch worktree, branch, or open a repository"
      : (repoName ? repoName + " · " : "") + primaryTitle +
        (tree.pull && pullNum ? " (PR #" + pullNum + ")" : tree.ref ? " (read-only branch diff)" : tree.plan ? " (plan)" : " (live worktree)") +
        " · " + clean(tree.root) + " · Click to switch worktree or branch";

    const toggleContext = cx => self.openTopPopover("context", cx);
    const contextChip = h_flex().id("repo-context").role("button").disabled(!contextInteractive)
      .aria_selected(contextOpen)
      .accessibility_label((hasRepo ? "Review target: " : "Active Space: ") + (repoName ? repoName + " / " : "") + primaryTitle)
      .min_w(0).h_full().px(SPACE.sm).gap(SPACE.xs).items_center()
      .when(contextOpen, e => e.bg(t.selected))
      .when(contextInteractive, e => e.tab_index(0).cursor_pointer()
        .hover(s => s.bg(contextOpen ? t.selected : t.hover))
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .on_click((_, cx) => { toggleContext(cx); cx.notify(); })
        .on_key_down(ui.keyActivate(toggleContext)))
      .on_size_change(({ width: cw }) => {
        const zoom = Number(settings?.()?.zoom) || 1;
        const px = Math.round(cw / zoom);
        if (px > 0 && px !== self.contextChipWidth) self.contextChipWidth = px;
      })
      .tooltip(targetTip)
      .child(ui.icon(targetGlyph, 13).text_color(targetGlyphColor))
      .when(showRepoPrefix, e => e
        .child(ui.label(repoName, t.muted).text_size(sz.sm).flex_none().max_w(120))
        .child(div().flex_none().text_size(sz.sm).text_color(t.dim).child("/")))
      .child(ui.label(primaryTitle, t.foreground).font_semibold().text_size(sz.ui)
        .min_w(0).max_w(compact ? 156 : 240).text_ellipsis_middle())
      .when(Boolean(tree?.pull && pullNum), e => e.child(ui.badge("#" + pullNum, t.accent, tint(t.accent, ALPHA.badge))))
      .when(Boolean(tree?.ref && !tree?.pull && !narrow), e => e.child(ui.badge("Ref", t.muted, t.raised)))
      .child(ui.icon("chevron-down", 11).text_color(contextOpen ? t.accent : t.muted));

    let baseSegment = null;
    if (showBase) {
      const isError = Boolean(tree.error);
      const isPull = Boolean(tree.pull);
      const isStaged = tree.layer === "staged";
      const isUnstaged = tree.layer === "unstaged";
      const isKind = Boolean(tree.kind);
      const isCommitOnly = Boolean(tree.commit && !tree.ref);
      const baseDisabled = locked || isPull;
      const forkTip = tree.fork ? " (merge-base " + String(tree.fork).slice(0, 7) + ")" : "";
      const baseTip = isError
        ? "Base error: " + clean(tree.error) + " · Click to switch base or reset to Automatic"
        : isPull
          ? "Pull request base is fixed to " + clean(tree.base || "base")
          : isStaged
            ? "Viewing staged changes vs HEAD · Click to change view"
            : isUnstaged
              ? "Viewing unstaged changes vs Index · Click to change view"
              : isKind
                ? "Comparing changes since " + clean(tree.kind) + " · Click to change view"
                : isCommitOnly
                  ? "Viewing commit " + clean(String(tree.commit).slice(0, 7)) + " · Click to change view"
                  : (tree.ref ? "Change base branch for read-only diff" : "Change comparison base") + forkTip;
      const toggleBase = cx => self.openTopPopover("base", cx);
      const errColor = toneColor(t, "error");
      baseSegment = h_flex().id("base-chip").role("button").disabled(baseDisabled)
        .aria_selected(baseOpen)
        .accessibility_label(isError ? "Base error. Change comparison base" : "Comparison base: " + clean(tree.base || "base"))
        .flex_none().h_full().px(SPACE.sm).gap(SPACE.xs).items_center()
        .when(baseOpen, e => e.bg(t.selected))
        .when(!baseDisabled, e => e.tab_index(0).cursor_pointer()
          .hover(s => s.bg(baseOpen ? t.selected : t.hover))
          .on_mouse_down("left", (_, cx) => cx.stop_propagation())
          .on_click((_, cx) => { toggleBase(cx); cx.notify(); })
          .on_key_down(ui.keyActivate(toggleBase)))
        .tooltip(baseTip)
        .when(isError, e => e
          .child(ui.icon("alert", 12).text_color(errColor))
          .child(ui.label("Base error", errColor).text_size(sz.sm).font_medium()))
        .when(!isError && isStaged, e => e
          .child(ui.label("Staged", t.accent).text_size(sz.sm).font_medium())
          .child(ui.label("vs HEAD", t.muted).text_size(sz.xs)))
        .when(!isError && isUnstaged, e => e
          .child(ui.label("Unstaged", t.accent).text_size(sz.sm).font_medium())
          .child(ui.label("vs Index", t.muted).text_size(sz.xs)))
        .when(!isError && isKind, e => e
          .child(ui.label("Since " + clean(tree.kind), t.accent).text_size(sz.sm).font_medium()))
        .when(!isError && isCommitOnly, e => e
          .child(ui.label("Commit " + clean(String(tree.commit).slice(0, 7)), t.accent).text_size(sz.sm).font_medium()))
        .when(!isError && !isStaged && !isUnstaged && !isKind && !isCommitOnly, e => e
          .child(div().flex_none().text_size(sz.xs).text_color(t.dim).child("vs"))
          .child(ui.label(clean(tree.base || "base"), baseOpen ? t.foreground : t.muted)
            .text_size(sz.sm).font_medium().max_w(132).text_ellipsis_middle()))
        .when(!isPull, e => e.child(ui.icon("chevron-down", 11).text_color(isError ? errColor : baseOpen ? t.accent : t.muted)));
    }

    const contextBar = h_flex().id("context-bar").min_w(0).items_center()
      .h(ui.ctrlH("sm")).rounded(RADIUS.md).bg(t.surface)
      .border_1().border_color(anyPopoverOpen ? t.accent : t.border).overflow_hidden()
      .child(contextChip)
      .when(Boolean(baseSegment), e => e
        .child(div().flex_none().w(1).h(Math.max(14, ui.ctrlH("sm") - 8)).bg(t.border))
        .child(baseSegment));

    // Center: 3 primary workspaces
    const workspaceTabs = ui.segmented(t, "review-nav", "Markr workspaces", [
      {
        id: "nav-review",
        label: "Review",
        active: ws === "review",
        off: locked || (!tree && !self.response),
        tip: !tree ? "Add a repository in Repos or open a Markdown plan to review" : "Review diffs, source control, and plans",
        onClick: goReview,
      },
      {
        id: "inbox",
        label: "Inbox",
        badge: openInbox || null,
        active: ws === "inbox",
        off: locked || !self.space,
        tip: "Review threads, session notes, and active agents",
        onClick: goInbox,
      },
      {
        id: "folder",
        label: "Repos",
        active: ws === "repos",
        off: locked,
        tip: "Worktrees, branches, and GitHub pull requests",
        onClick: goRepos,
      },
    ], { compact: narrow });

    // Right: quiet utilities (always reachable across Review, Inbox, and Repos!)
    const refreshAction = cx => {
      if (self.mode === "inbox") return self.showInbox(cx);
      if (self.mode === "branches" && self.branches?.root) return self.showBranches(cx, self.branches.root, true);
      if (self.tree?.layer && !self.mode) return self.command(self.tree.layer, cx);
      if (self.tree?.pull && !self.mode) return self.listPulls(cx, self.tree.root);
      if (self.tree?.ref && !self.mode) return self.showBranches(cx, self.tree.root, true);
      if (self.mode === "pulls" && self.pulls?.root) return self.listPulls(cx, self.pulls.root);
      if (self.tree?.kind) return self.compare(cx, self.tree.kind, self.tree.round);
      return self.scan(cx, true);
    };

    const utilities = ui.toolbar("review-utilities", "Markr tools").gap(SPACE.xxs)
      .child(ui.iconButton(t, "plan", "file-text", "Open Markdown plan…", cx => self.choose(cx, true), { off: offTool }))
      .child(ui.iconButton(t, "commands", "command", "Commands" + self.keyHint("actions"), cx => self.command("actions", cx), { off: offTool }))
      .child(ui.iconButton(t, "refresh", self.busy ? "spinner" : "refresh", self.busy ? "Reading changes…" : "Refresh", refreshAction, {
        off: offTool || self.busy,
        spinning: Boolean(self.busy),
      }))
      .child(ui.iconButton(t, "settings", "settings", "Settings & shortcuts", cx => self.command("settings", cx), { off: offTool }))
      .when(Boolean(props()?.overlay || self.docked), el => el
        .child(ui.divider(t, 14))
        .child(ui.iconButton(t, "close", "x", "Close Markr (Esc)", () => self.leave())));

    const leftFlank = h_flex().flex_1().min_w(0).items_center().gap(SPACE.sm)
      .child(contextBar)
      .when(showStats, e => e.child(ui.stat(t, diffTotals.added, diffTotals.removed)));

    const rightFlank = h_flex().when(!compact, e => e.flex_1().min_w(0)).when(compact, e => e.flex_none()).items_center().justify_end()
      .child(utilities);

    return h_flex().id("review-toolbar").role("toolbar").accessibility_label("Markr")
      .h(ui.barH("top")).flex_none().px(SPACE.md).gap(SPACE.sm).items_center()
      .bg(t.chrome).border_b(1).border_color(t.border)
      .child(leftFlank)
      .child(workspaceTabs)
      .child(rightFlank);
  }

  /**
   * Review Footer Delivery Bar (scoped to Review workspace in live render).
   * Shows real target agent status, live keyboard hints from active bindings, in-place Copy, and Send review CTA.
   */
  function footerBar(self, t, context) {
    if (self.tool || self.mode === "handoff" || self.mode === "post" || self.mode === "manage") return null;
    const agents = context?.agents || [];
    const openNotes = (self.notes || []).filter(n => !n.resolved && (!self.response || n.response === self.response.id) &&
      (!self.noteAgent || sameAgent(self.noteAgent, n.source)));
    const unsent = openNotes.filter(n => n.delivery?.status !== "Sent");
    const target = agents.find(a => sameAgent(a, self.recipient)) || agents.find(a => sendable(a.status)) || agents[0] || null;
    const targetStatus = target?.status || "offline";
    const dotColor = agentStatusColor(t, targetStatus);
    const statusWord = agentStatusLabel(targetStatus);
    const targetLabel = target
      ? (sessionName(target) ? agentName(target) + " · " + sessionName(target) : agentName(target))
      : "No active agent";
    const narrow = self.width > 0 && self.width < 780;
    const veryNarrow = self.width > 0 && self.width < 560;
    const sendDisabled = Boolean(self.edit || self.tree?.error || self.sending || self.updating || !openNotes.length);
    const sendCount = unsent.length || openNotes.length;
    const sendText = unsent.length ? "Send review" : openNotes.length ? "Review sent" : "Send review";

    const cycleTarget = () => {
      if (agents.length < 2) {
        if (target) { self.leave(); run("agent.focus", { terminal: target.address }); }
        return;
      }
      const idx = agents.findIndex(a => sameAgent(a, target));
      const next = agents[(idx + 1) % agents.length];
      self.recipient = agentRef(next);
    };

    const keyHints = [];
    if (!narrow && self.shortcut) {
      if (self.file || self.response) {
        const cKey = self.shortcut("comment");
        const nKey = self.shortcut("thread");
        const vKey = self.shortcut("review");
        const sKey = self.shortcut("stage");
        if (cKey) keyHints.push([cKey, "comment"]);
        if (nKey && openNotes.length) keyHints.push([nKey, "next thread"]);
        if (vKey && self.file && !self.tree?.plan) keyHints.push([vKey, "reviewed"]);
        if (sKey && self.file && self.canGitWrite?.() && !self.file.protected && self.file.status !== "!" && !self.response && (self.width || 1100) >= 1040) {
          keyHints.push([sKey, self.stageActionForFile?.(self.file) || "stage"]);
        }
      } else {
        const nextKey = self.shortcut("next");
        const prevKey = self.shortcut("prev");
        const filesKey = self.shortcut("files");
        if (nextKey && prevKey) keyHints.push([nextKey + "/" + prevKey, "step files"]);
        else if (nextKey) keyHints.push([nextKey, "next file"]);
        if (filesKey) keyHints.push([filesKey, "find file"]);
      }
    }

    const isPlanDecision = Boolean(self.tree?.plan && !self.tree.patch && !self.tree.kind && self.preview?.stamp);
    const approvedStamp = isPlanDecision
      ? (self.planApprovedStamp !== undefined ? self.planApprovedStamp : (typeof read === "function" ? read("approved:" + self.scope, null) : null))
      : null;
    const planApproved = Boolean(isPlanDecision && approvedStamp === self.preview?.stamp);

    return h_flex().id("review-footer").min_h(ui.barH("footer")).flex_none().px(SPACE.md).py(SPACE.xs).gap(SPACE.sm)
      .items_center().flex_wrap().bg(t.chrome).border_t(1).border_color(t.border)
      .child(h_flex().id("footer-target").role("button").disabled(!target)
        .accessibility_label("Target agent: " + targetLabel + " (" + statusWord + ")")
        .h(ui.ctrlH("xs")).px(SPACE.sm).gap(SPACE.xs).rounded(RADIUS.sm)
        .border_1().border_color(tint(t.foreground, ALPHA.clear))
        .items_center().min_w(0).max_w(veryNarrow ? 180 : 290)
        .when(Boolean(target), e => e.tab_index(0).cursor_pointer().hover(s => s.bg(t.hover))
          .focus(s => s.border_color(t.accent))
          .on_mouse_down("left", (_, cx) => cx.stop_propagation())
          .on_click((_, cx) => { cycleTarget(); cx.notify(); })
          .on_key_down(ui.keyActivate(cycleTarget)))
        .tooltip(agents.length > 1
          ? "Click to cycle target agent (" + agents.length + " in Space) · preserved on Send review"
          : target ? "Click to focus " + targetLabel : "Open an agent terminal in this Space")
        .child(ui.statusDot(dotColor, 7, targetStatus === "working"))
        .child(ui.label(targetLabel, target ? t.foreground : t.muted).text_size(ui.sz().xs).font_medium().min_w(0))
        .when(Boolean(target), e => e.child(ui.label("· " + statusWord, t.muted).text_size(ui.sz().xs).flex_none()))
        .when(agents.length > 1, e => e.child(ui.icon("chevron-down", 11).text_color(t.muted))))
      .when(keyHints.length > 0, el => el
        .child(ui.divider(t, 12))
        .child(h_flex().gap(SPACE.sm).items_center().flex_none()
          .children(keyHints.map(([k, desc]) =>
            h_flex().gap(SPACE.xs).items_center().child(ui.keycap(k, t)).child(ui.meta(desc, t))))))
      .child(ui.gap())
      .when(isPlanDecision, el => el
        .child(ui.button(t, "request", "Request changes", cx => self.handoff(cx, "Request changes"), {
          compact: true, small: true, secondary: true,
          off: Boolean(self.edit) || !openNotes.length,
          tip: openNotes.length ? "Send requested plan revisions to an agent" : "Add at least one comment before requesting changes",
        }))
        .child(ui.button(t, "approve", planApproved ? "Approved" : "Approve plan", cx => self.handoff(cx, "Approve"), {
          compact: true, small: true, variant: "primary",
          off: Boolean(self.edit) || openNotes.length > 0,
          tip: openNotes.length > 0 ? "Resolve all open comments before approving this plan" : "Approve this exact plan revision (SHA-256 verified)",
        })))
      .when(Boolean(self.tree?.pull), el => el
        .child(ui.button(t, "preview-post", "Post to GitHub", () => self.previewPost(), {
          compact: true, small: true, secondary: true,
          off: !openNotes.length || self.sending || Boolean(self.edit),
          tip: "Preview and post selected comments to GitHub PR",
        })))
      .when(Boolean(openNotes.length), el => el
        .child(ui.button(t, "footer-copy", "Copy", cx => self.copyOpenNotes?.(cx), {
          compact: true, small: true, secondary: true, glyph: "copy",
          off: sendDisabled,
          tip: "Copy open review comments to clipboard without leaving this view",
        })))
      .when(!isPlanDecision, el => el.child(ui.button(t, "share", sendText, cx => self.handoff(cx), {
        compact: true,
        small: true,
        variant: unsent.length > 0 ? "primary" : "secondary",
        off: sendDisabled,
        badgeText: sendCount > 0 ? sendCount : null,
        tip: openNotes.length ? "Review and send comments to " + (target ? agentName(target) : "an agent") : "Add comments to send a review",
      })));
  }

  /**
   * Transient banners (errors, turn-watch, capturing snapshot, unsaved draft).
   */
  function bannerStack(self, t) {
    const items = [];
    if (self.turnWatch) {
      items.push(
        h_flex().id("banner-watch").role("status").px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).items_center()
          .bg(tint(t.accent, ALPHA.subtle)).border_b(1).border_color(t.border)
          .child(ui.spinner(13, t.accent))
          .child(ui.label("Waiting for " + (self.turnWatch?.agent?.address || "agent") + " to finish…", t.foreground).text_size(ui.sz().sm).flex_1().min_w(0))
          .child(ui.button(t, "watching", "Cancel watch", () => { self.turnWatch = null; }, { compact: true, small: true, secondary: true }))
      );
    }
    if (self.capturing) {
      items.push(
        h_flex().role("status").px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).items_center()
          .bg(t.surface).border_b(1).border_color(t.border)
          .child(ui.spinner(13, t.muted))
          .child(ui.meta("Saving local snapshot…", t))
      );
    }
    if (self.error) {
      const err = toneColor(t, "error");
      items.push(
        h_flex().id("banner-error").role("alert").px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).items_center()
          .bg(tint(err, ALPHA.subtle)).border_b(1).border_color(tint(err, ALPHA.border))
          .child(ui.icon("alert", 13).text_color(err))
          .child(ui.label(self.error, t.foreground).text_size(ui.sz().sm).flex_1().min_w(0))
          .child(ui.iconButton(t, "dismiss-error", "x", "Dismiss message", () => { self.error = null; }))
      );
    }
    if (!self.edit && !self.mode && !self.tool && self.drafts?.has(self.scope)) {
      const warn = toneColor(t, "warn");
      items.push(
        h_flex().id("banner-draft").role("status").px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).items_center()
          .bg(tint(warn, ALPHA.subtle)).border_b(1).border_color(t.border)
          .child(ui.label("You have an unsaved comment draft for this review.", t.foreground).text_size(ui.sz().sm).flex_1().min_w(0))
          .child(ui.button(t, "discard-draft", "Discard", () => {
            self.drafts.delete(self.scope);
            try { localStorage.removeItem("draft:" + self.scope); } catch {}
          }, { compact: true, small: true, tip: "Discard this saved draft" }))
          .child(ui.button(t, "draft", "Resume draft", cx => self.resumeDraft(cx), { compact: true, small: true, secondary: true }))
      );
    }
    if (!items.length) return null;
    return v_flex().flex_none().children(items);
  }

  return { splitPanes, activeWorkspace, topBar, footerBar, bannerStack };
}
