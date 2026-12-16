import {
  SPACE, RADIUS, ALPHA, hostShortcuts, clean, tint, toneColor, localDate, compactTime,
  agentName, sessionLabel, agentWarning, sendable, agentStatusColor, agentStatusLabel,
} from "./tokens.js";

const shortcutGroups = [
  ["Navigation", ["files", "actions", "find", "next", "prev", "prevHunk", "nextHunk", "outline", "inbox", "help"]],
  ["Comments & Review", ["comment", "whole", "save", "review", "thread", "share", "rounds", "milestone", "sequence"]],
  ["Git & Workspace", ["staged", "unstaged", "worktree", "previous", "history", "range", "patch", "associate", "turn", "editor", "settings", "escape"]],
];

export function createOverlays(env, ui) {
  const {
    div, h_flex, v_flex, Input, Textarea, window: win, closeOverlay,
    current, sameAgent, agentRef, fileName, binding, keyLabel, shortcuts,
    sessionChoice, selectionKey, cleanQuote, run,
  } = env;

  /**
   * Focused Review & Send Handoff View.
   */
  function sendView(self, t, context) {
    const target = context.agents.find(a => sameAgent(a, self.recipient));
    const lock = Boolean(self.sending || self.queued);
    const enabled = (Boolean(self.included.size) || Boolean(self.approved)) && !lock;
    const required = self.groups().flatMap(g => g.selected).find(n => n.source)?.source;
    const ready = context.agents.filter(a => sendable(a.status) && (!required || sameAgent(a, required)));
    const working = target?.status === "working";
    const choices = self.approved ? [] : self.batch.flatMap(({ tree, notes }) => notes.filter(n => !n.resolved).map(n => ({ tree, n })));
    const allSelected = choices.length > 0 && choices.every(({ n }) => self.included.has(n.id));
    const sz = ui.sz();
    const goBack = () => { self.mode = null; self.queued = null; self.confirmInterrupt = false; };
    const sentComplete = Boolean(self.receipt && !self.message && !self.queued && !self.sending && !/cancel|changed|could not|check|not sent/i.test(self.receipt));

    return v_flex().flex_1().min_h(0).items_center().p(SPACE.lg).bg(t.background)
      .child(v_flex().w_full().max_w(840).flex_1().min_h(0).gap(SPACE.md)
        .child(ui.subPageHeader(t, "back", "Send review", goBack, [
          required ? ui.meta("for " + agentName(required), t) : null,
        ].filter(Boolean), {
          off: self.sending,
          badgeNode: ui.badge(self.included.size + " selected", t.accent, tint(t.accent, "18")),
        }))
        .when(sentComplete, e => e.child(
          h_flex().role("status").p(SPACE.md).gap(SPACE.sm).items_center().rounded(RADIUS.md)
            .bg(tint(t.ansi2, "14")).border_1().border_color(tint(t.ansi2, "40"))
            .child(ui.icon("circle-check", 16).text_color(t.ansi2))
            .child(ui.label(self.receipt, t.foreground).text_size(sz.sm).font_medium().flex_1().min_w(0))
            .when(Boolean(target), el => el.child(ui.button(t, "focus-sent-agent", "Focus " + agentName(target), () => {
              self.leave();
              run("agent.focus", { terminal: target.address });
            }, { compact: true, small: true, secondary: true, glyph: "terminal" })))
            .child(ui.button(t, "sent-done", "Back to review", goBack, { compact: true, small: true, variant: "primary" }))))
        .when(choices.length > 0 && !sentComplete, e => e.child(
          v_flex().id("batch").flex_none().rounded(RADIUS.md).bg(t.surface).border_1().border_color(t.border).overflow_hidden()
            .child(h_flex().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center().bg(t.chrome).border_b(1).border_color(t.border)
              .child(ui.sectionLabel("Comments in review", t))
              .child(ui.gap())
              .child(ui.button(t, "send-select-all", allSelected ? "Select none" : "Select all", () => {
                if (allSelected) self.included.clear();
                else for (const { n } of choices) {
                  if (!n.source || !required || sameAgent(n.source, required)) self.included.add(n.id);
                }
                self.prepare();
              }, { compact: true, small: true, off: lock })))
            .child(v_flex().when(choices.length > 5, b => b.h(176).overflow_y_scrollbar())
              .children(choices.map(({ tree, n }) => {
                const included = self.included.has(n.id);
                const title = (tree.session ? "" : fileName(tree.root) + " / ") + n.path;
                return h_flex().id("include-" + n.id).gap(SPACE.sm).items_center().px(SPACE.sm).min_h(ui.ctrlH("md") + SPACE.xs).py(SPACE.xxs).flex_none()
                  .border_b(1).border_color(t.border)
                  .child(ui.button(t, "choose-" + n.id, included ? "Included" : "Include", () => {
                    if (included) self.included.delete(n.id);
                    else { if (n.source) self.recipient = n.source; self.included.add(n.id); }
                    self.confirmInterrupt = false;
                    self.prepare();
                  }, { compact: true, small: true, secondary: true, active: included, off: lock || Boolean(n.source && required && !sameAgent(n.source, required)) }))
                  .child(ui.label(clean(title), t.foreground).text_size(sz.sm).font_medium().max_w_1_3().text_ellipsis_middle().tooltip(clean(title)))
                  .child(ui.label(clean(n.body), t.muted).text_size(sz.sm).flex_1().min_w(0))
                  .when(Boolean(n.delivery), el => el.child(ui.badge(n.delivery.status, t.muted, t.raised)));
              })))))
        .when(!sentComplete, e => e.child(div().id("message").flex_1().min_h(0).overflow_y_scrollbar().p(SPACE.md)
          .rounded(RADIUS.md).bg(t.surface).border_1().border_color(t.border)
          .font_family(sz.mono).text_size(sz.sm).text_color(self.message ? t.foreground : t.muted)
          .child(self.message || (choices.length > 0 && !self.included.size
            ? "All open comments were already sent. Select any above to resend."
            : "Select one or more comments above to preview the handoff message."))))
        .when(Boolean(self.receipt) && !sentComplete, e => e.child(
          /could not|changed|check|not sent/i.test(self.receipt)
            ? ui.inlineError(t, self.receipt)
            : ui.inlineWarning(t, self.receipt)))
        .when(Boolean(self.queued), e => e.child(
          h_flex().role("status").p(SPACE.sm).gap(SPACE.sm).items_center().rounded(RADIUS.md)
            .bg(tint(t.accent, "14")).border_1().border_color(tint(t.accent, "40"))
            .child(ui.spinner(13, t.accent))
            .child(ui.label("Queued for " + agentName(self.queued.agent) + " · will send automatically when idle.", t.foreground).text_size(sz.sm).flex_1().min_w(0))
            .child(ui.button(t, "cancel-queue", "Cancel queue", () => self.cancelQueue(), { compact: true, small: true, secondary: true }))))
        // Dedicated Target Agent selector row (separated from action buttons)
        .when(!sentComplete, e => e.child(
          h_flex().flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.sm).items_center().flex_wrap()
            .rounded(RADIUS.md).bg(t.surface).border_1().border_color(t.border)
            .child(ui.label("Target agent", t.muted).text_size(sz.xs).font_medium().flex_none())
            .when(ready.length === 0, el => el.child(ui.meta(required ? "Original agent is not ready. Copy instead." : "No active agents in this Space. Copy instead.", t)))
            .children(ready.map((a, i) => {
              const selected = sameAgent(a, target);
              return h_flex().gap(SPACE.xxs).items_center()
                .child(ui.statusDot(agentStatusColor(t, a.status), 6, a.status === "working"))
                .child(ui.button(t, "target" + i, agentName(a) + " · " + agentStatusLabel(a.status), () => {
                  self.recipient = agentRef(a);
                  self.confirmInterrupt = false;
                }, { active: selected, off: lock, compact: true, small: true, secondary: true, tip: sessionLabel(a) }));
            }))))
        .when(Boolean(working && enabled && !sentComplete), e => e.child(
          ui.inlineWarning(t, agentName(target) + " is currently working. Choose 'Send when idle' to wait safely, or confirm 'Send now' to interrupt.")))
        // Clean <=3 button commit footer
        .when(!sentComplete, e => e.child(h_flex().flex_none().gap(SPACE.sm).items_center().flex_wrap()
          .child(ui.button(t, "copy", self.sending ? "Copying…" : "Copy", cx => self.send(cx, true), { off: !enabled, secondary: true, glyph: "copy" }))
          .when(Boolean(target), el => el.child(ui.button(t, "copy-focus", "Copy & focus", cx => self.send(cx, "focus", target.status),
            { off: !enabled, secondary: true, glyph: "terminal", tip: "Copy review and focus " + agentName(target) + " without sending" })))
          .child(ui.gap())
          .when(Boolean(working), el => el.child(ui.button(t, "queue", "Send when idle", () => {
            self.confirmInterrupt = false;
            self.queued = { agent: agentRef(target), key: self.key, message: self.message, until: Date.now() + 600000 };
            self.receipt = null;
          }, { off: !enabled, variant: "primary" })))
          .child(ui.button(t, "confirm-send",
            self.sending ? "Sending…"
              : working ? (self.confirmInterrupt ? "Confirm interrupt & send" : "Send now")
              : self.approved ? "Send approval"
              : self.included.size === 0 ? "Select comments"
              : self.included.size === 1 ? "Send 1 comment"
              : "Send " + self.included.size + " to agent",
            cx => {
              if (working && !self.confirmInterrupt) {
                self.confirmInterrupt = true;
                cx.notify();
                return;
              }
              self.confirmInterrupt = false;
              self.send(cx, false, working ? "working" : "idle");
            },
            {
              off: !enabled || !target,
              variant: working ? (self.confirmInterrupt ? "danger" : "secondary") : "primary",
            })))));
  }

  function contextPopover(self, t, context) {
    const sz = ui.sz();
    const width = self.width || 1100;
    const popW = Math.min(440, Math.max(280, width - SPACE.md * 2));
    const topY = ui.barH("top") + SPACE.xs;
    const tab = self.contextTab === "branches" ? "branches" : "worktrees";
    const items = self.contextItems ? self.contextItems(context) : [];
    const activeTree = self.tree && !self.tree.session ? self.tree : self.filesTarget();
    const repos = self.repositories || [];
    const totalWorktrees = repos.reduce((n, r) => n + (r.worktrees?.length || 0), 0) ||
      (self.trees || []).filter(tr => !tr.session && !tr.plan).length;
    const activeRepoRoot = self.popoverRepoRoot || self.canonicalRepoFor?.(activeTree)?.root || repos[0]?.root || activeTree?.root;
    const cachedBranches = activeRepoRoot ? self.branchCache?.get(activeRepoRoot) : null;
    const branchCount = cachedBranches?.branches?.length || null;
    const branchState = self.popoverBranchState?.root === activeRepoRoot ? self.popoverBranchState : null;
    const queryVal = self.contextSearch?.value() || "";
    const rowH = 44;

    const switchTab = (nextTab, cx) => {
      if (self.contextTab === nextTab) return;
      self.contextTab = nextTab;
      self.contextIndex = 0;
      self.contextScroll?.scroll_to_item?.(0, "top");
      if (nextTab === "branches" && activeRepoRoot) self.loadPopoverBranches(cx, activeRepoRoot, false);
      self.contextSearch?.focus?.();
      cx.notify();
    };

    const cycleRepo = cx => {
      if (repos.length < 2) return;
      const idx = repos.findIndex(r => r.root === activeRepoRoot);
      const next = repos[(idx + 1) % repos.length];
      self.popoverRepoRoot = next.root;
      self.contextIndex = 0;
      self.contextScroll?.scroll_to_item?.(0, "top");
      self.loadPopoverBranches(cx, next.root, false);
      cx.notify();
    };

    const renderWorktreeBody = () => {
      if (!items.length) {
        const suggested = self.suggestions || [];
        return v_flex().max_h(320).overflow_y_scrollbar().p(SPACE.md).gap(SPACE.md)
          .when(suggested.length > 0, box => box.child(
            v_flex().gap(SPACE.xs)
              .child(ui.sectionLabel("Suggested in this Space", t))
              .children(suggested.slice(0, 4).map(({ root, count: n }, i) =>
                h_flex().id("ctx-suggest-" + i).px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center()
                  .rounded(RADIUS.md).bg(t.surface).border_1().border_color(t.border)
                  .child(ui.icon("folder", 13).text_color(t.accent))
                  .child(v_flex().flex_1().min_w(0)
                    .child(ui.label(clean(fileName(root)), t.foreground).text_size(sz.sm).font_medium().min_w(0))
                    .child(ui.label(n + (n === 1 ? " worktree" : " worktrees"), t.muted).text_size(sz.xs)))
                  .child(ui.button(t, "ctx-once-" + i, "Open", cx => {
                    self.closeTopPopover(cx);
                    self.attach(cx, root, false);
                  }, { compact: true, small: true, secondary: true, off: self.busy }))
                  .child(ui.button(t, "ctx-pin-" + i, "Pin", cx => {
                    self.closeTopPopover(cx);
                    self.attach(cx, root, true);
                  }, { compact: true, small: true, variant: "primary", off: self.busy }))))))
          .child(ui.emptyState(t, {
            glyph: "folder",
            title: suggested.length ? "Or open another folder" : "No repositories in this Space",
            description: suggested.length
              ? "Pin a suggested repository above, browse for a folder, or open a Markdown plan."
              : "Add a repository or open a Markdown plan to start reviewing.",
            actions: [
              ui.button(t, "ctx-empty-repo", "Open repository…", cx => {
                self.closeTopPopover(cx);
                self.choose(cx, false, true);
              }, { compact: true, small: true, variant: suggested.length ? "secondary" : "primary" }),
              ui.button(t, "ctx-empty-plan", "Open plan…", cx => {
                self.closeTopPopover(cx);
                self.choose(cx, true);
              }, { compact: true, small: true, secondary: true }),
            ],
          }));
      }
      const listEl = v_flex().id("context-worktrees").role("list_box").accessibility_label("Worktrees and plans")
        .max_h(320).overflow_y_scrollbar().p(SPACE.xs).gap(SPACE.xxs)
        .children(items.map((item, idx) => {
          if (item.header) {
            return h_flex().id(item.id).px(SPACE.sm).pt(idx > 0 ? SPACE.sm : SPACE.xs).pb(SPACE.xxs).items_center()
              .child(ui.sectionLabel(clean(item.title), t));
          }
          const highlighted = idx === self.contextIndex;
          if (item.kind === "search-branches") {
            return h_flex().id("ctx-jump-branches").role("list_box_option").aria_selected(highlighted)
              .h(40).px(SPACE.sm).gap(SPACE.sm).items_center().rounded(RADIUS.md).cursor_pointer()
              .when(highlighted, e => e.bg(t.selected))
              .hover(s => s.bg(t.hover))
              .on_click((_, cx) => { self.activateContextItem(cx, idx); cx.notify(); })
              .child(ui.icon("git-compare", 14).text_color(t.accent))
              .child(ui.label('Search branches for "' + clean(item.query) + '"', t.foreground).text_size(sz.sm).font_medium().flex_1().min_w(0))
              .child(ui.icon("chevron-right", 13).text_color(t.muted));
          }
          if (item.kind === "plan") {
            return h_flex().id("ctx-row-" + idx).role("list_box_option").aria_selected(item.isActive)
              .min_h(rowH).px(SPACE.sm).py(SPACE.xs).gap(SPACE.sm).items_center().rounded(RADIUS.md).cursor_pointer()
              .when(highlighted, e => e.bg(t.selected))
              .hover(s => s.bg(highlighted ? t.selected : t.hover))
              .on_click((_, cx) => { self.activateContextItem(cx, idx); cx.notify(); })
              .child(ui.icon("file-text", 14).text_color(item.isActive ? t.accent : t.muted))
              .child(v_flex().flex_1().min_w(0).gap(SPACE.xxs)
                .child(ui.label(clean(item.title), t.foreground).text_size(sz.sm).font_semibold().min_w(0))
                .child(ui.label("Markdown plan · " + clean(item.folder), t.muted).text_size(sz.xs).min_w(0)))
              .when(item.isActive, e => e.child(ui.icon("check", 13).text_color(t.accent)));
          }
          // Worktree row
          const primaryAgent = item.agents?.[0] || null;
          const hasChanges = Boolean(item.diffTotals && (item.diffTotals.added || item.diffTotals.removed));
          const isCleanScanned = Boolean(item.scanned && !item.scanned.error && !hasChanges && !(item.scanned.files?.length));
          const repoObj = repos.find(r => r.root === item.repoRoot);
          const showMainTag = Boolean(item.isMain && (repoObj?.worktrees?.length || 0) > 1);
          return h_flex().id("ctx-row-" + idx).role("list_box_option").aria_selected(item.isActive)
            .min_h(rowH).px(SPACE.sm).py(SPACE.xs).gap(SPACE.sm).items_center().rounded(RADIUS.md).cursor_pointer()
            .when(highlighted, e => e.bg(t.selected))
            .hover(s => s.bg(highlighted ? t.selected : t.hover))
            .on_click((_, cx) => { self.activateContextItem(cx, idx); cx.notify(); })
            .child(ui.icon("branch", 14).text_color(item.isActive ? t.accent : t.muted))
            .child(v_flex().flex_1().min_w(0).gap(SPACE.xxs)
              .child(h_flex().gap(SPACE.xs).items_center().min_w(0)
                .child(ui.label(clean(item.branch), t.foreground).text_size(sz.sm)
                  .when(item.isActive, e => e.font_semibold()).when(!item.isActive, e => e.font_medium())
                  .min_w(0).text_ellipsis_middle())
                .when(showMainTag, e => e.child(ui.badge("Main", t.muted, t.raised))))
              .child(h_flex().gap(SPACE.xs).items_center().min_w(0)
                .child(ui.label(clean(item.folder), t.muted).font_family(sz.mono).text_size(sz.xs).min_w(0).text_ellipsis_middle())
                .when(Boolean(primaryAgent), e => e
                  .child(div().flex_none().text_size(sz.xs).text_color(t.dim).child("·"))
                  .child(ui.statusDot(agentStatusColor(t, primaryAgent.status), 6, primaryAgent.status === "working"))
                  .child(ui.label(agentName(primaryAgent), t.muted).text_size(sz.xs).flex_none()))
                .when(!primaryAgent && item.updated != null, e => e
                  .child(ui.label("· " + compactTime(item.updated), t.dim).text_size(sz.xs).flex_none()))))
            .when(hasChanges, e => e.child(ui.stat(t, item.diffTotals.added, item.diffTotals.removed)))
            .when(isCleanScanned, e => e.child(ui.label("Clean", t.dim).text_size(sz.xs).flex_none()))
            .when(item.isActive, e => e.child(ui.icon("check", 13).text_color(t.accent)));
        }));
      return listEl;
    };

    const renderBranchBody = () => {
      if (branchState?.loading && !items.length) {
        return div().h(136).flex().items_center().justify_center()
          .child(ui.emptyState(t, { glyph: "spinner", spinning: true, title: "Loading branches…", description: "Reading local and remote refs from Git." }));
      }
      if (branchState?.error && !items.length) {
        return div().p(SPACE.md).child(ui.inlineError(t, branchState.error,
          ui.button(t, "ctx-retry-branches", "Retry", cx => self.loadPopoverBranches(cx, activeRepoRoot, true), { compact: true, small: true, secondary: true })));
      }
      if (!items.length) {
        return div().h(136).flex().items_center().justify_center()
          .child(ui.emptyState(t, {
            glyph: "search",
            title: queryVal ? "No matching branches" : "No branches found",
            description: queryVal ? "Try a shorter query or clear the filter." : "Open a Git repository to browse branches.",
            actions: queryVal ? [ui.button(t, "ctx-clear-branch-search", "Clear filter", cx => {
              self.contextSearch.set_value("");
              self.contextIndex = 0;
              self.contextSearch.focus();
              cx.notify();
            }, { compact: true, small: true, secondary: true })] : [],
          }));
      }
      const listH = Math.min(308, Math.max(88, Math.min(items.length, 7) * rowH + SPACE.xs));
      const wtShortcut = self.mac ? "⌘Enter" : "Ctrl+Enter";
      return div().h(listH).w_full().p(SPACE.xs).flex_none().flex().flex_col()
        .child(ui.list("context-branches", items, rowH, (_, i) => String(i), (item, i) => {
          const highlighted = i === self.contextIndex;
          const b = item.row;
          const hasWt = Boolean(b.worktree);
          const subtitle = hasWt
            ? "Checked out in " + clean(fileName(b.worktree)) + (b.updated != null ? " · " + compactTime(b.updated) : "")
            : "Read-only diff · " + wtShortcut + " for worktree" + (b.updated != null ? " · " + compactTime(b.updated) : "");
          return h_flex().role("list_box_option").aria_selected(item.isActive)
            .h(rowH).px(SPACE.sm).gap(SPACE.sm).items_center().rounded(RADIUS.md).cursor_pointer()
            .when(highlighted, e => e.aria_active_descendant().bg(t.selected))
            .hover(s => s.bg(highlighted ? t.selected : t.hover))
            .child(ui.icon(hasWt ? "branch" : "git-compare", 14).text_color(item.isActive || hasWt ? t.accent : t.muted))
            .child(v_flex().flex_1().min_w(0).gap(SPACE.xxs)
              .child(ui.label(clean(b.name), t.foreground).text_size(sz.sm)
                .when(item.isActive, e => e.font_semibold()).when(!item.isActive, e => e.font_medium())
                .min_w(0).text_ellipsis_middle())
              .child(ui.label(subtitle, t.muted).text_size(sz.xs).min_w(0)))
            .child(hasWt
              ? ui.badge("Worktree", t.accent, tint(t.accent, ALPHA.badge))
              : ui.badge(b.remote ? "Remote" : "Local", t.muted, t.raised))
            .when(item.isActive, e => e.child(ui.icon("check", 13).text_color(t.accent)));
        }, (i, cx) => { self.activateContextItem(cx, +i, false); cx.notify(); }, self.contextScroll, { role: "list_box", label: "Branches" }));
    };

    return div().id("context-popover-backdrop").absolute().inset_0()
      .on_mouse_down("left", (_, cx) => { self.closeTopPopover(cx); cx.stop_propagation(); })
      .child(v_flex().id("context-popover").role("dialog").accessibility_label("Switch worktree or branch")
        .absolute().top(topY).left(SPACE.md).w(popW)
        .rounded(RADIUS.lg).bg(t.popover).border_1().border_color(t.border).shadow_lg().overflow_hidden()
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .on_click((_, cx) => cx.stop_propagation())
        .child(h_flex().flex_none().px(SPACE.sm).py(SPACE.sm).gap(SPACE.xs).items_center()
          .bg(t.chrome).border_b(1).border_color(t.border)
          .child(ui.icon("search", 14).text_color(t.muted))
          .child(Input.new(self.contextSearch).flex_1().min_w(0).h(ui.ctrlH("sm"))
            .bg(t.chrome).text_color(t.foreground).text_size(sz.ui)
            .accessibility_label("Search worktrees, branches, and plans"))
          .when(Boolean(queryVal), e => e.child(ui.iconButton(t, "ctx-clear-search", "x", "Clear search", cx => {
            self.contextSearch.set_value("");
            self.contextIndex = 0;
            self.contextSearch.focus();
            cx.notify();
          })))
          .child(ui.iconButton(t, "close-context-popover", "x", "Close (Esc)", cx => self.closeTopPopover(cx))))
        .child(h_flex().flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center()
          .bg(t.surface).border_b(1).border_color(t.border)
          .child(ui.segmented(t, "context-tabs", "Review target kind", [
            {
              id: "ctx-tab-worktrees",
              label: "Worktrees",
              badge: totalWorktrees || null,
              active: tab === "worktrees",
              tip: "Live worktree checkouts and open plans",
              onClick: cx => switchTab("worktrees", cx),
            },
            {
              id: "ctx-tab-branches",
              label: "Branches",
              badge: branchCount,
              active: tab === "branches",
              off: !activeRepoRoot,
              tip: "Local and remote Git branches (checked-out switch, others read-only diff)",
              onClick: cx => switchTab("branches", cx),
            },
          ], { compact: true }))
          .child(ui.gap())
          .when(tab === "branches" && repos.length > 1 && Boolean(activeRepoRoot), e => e.child(
            ui.button(t, "ctx-repo-cycle", clean(fileName(activeRepoRoot)), cycleRepo, {
              compact: true, small: true, secondary: true, glyph: "folder", glyphRight: "chevron-down",
              tip: "Switch repository for branch list",
            })))
          .when(tab === "branches" && Boolean(activeRepoRoot), e => e.child(
            ui.iconButton(t, "ctx-refresh-branches", branchState?.loading ? "spinner" : "refresh",
              branchState?.loading ? "Refreshing branches…" : "Refresh branches",
              cx => self.loadPopoverBranches(cx, activeRepoRoot, true),
              { off: Boolean(branchState?.loading), spinning: Boolean(branchState?.loading) }))))
        .child(tab === "branches" ? renderBranchBody() : renderWorktreeBody())
        .when(width < 680 && Boolean(activeTree && !activeTree.plan && !activeTree.pull), e => e.child(
          h_flex().id("ctx-narrow-base").flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.sm).items_center()
            .bg(t.surface).border_t(1).border_color(t.border).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_, cx) => { self.openTopPopover("base", cx, { keepOpen: true }); cx.notify(); })
            .child(ui.icon("git-compare", 13).text_color(t.muted))
            .child(ui.label("Base: vs " + clean(activeTree.base || "base"), t.foreground).text_size(sz.xs).font_medium().flex_1().min_w(0))
            .child(ui.label("Change →", t.accent).text_size(sz.xs).font_medium().flex_none())))
        .child(h_flex().flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center().flex_wrap()
          .bg(t.chrome).border_t(1).border_color(t.border)
          .child(ui.meta(tab === "worktrees" ? "↑↓ Move · Enter Switch · Tab Branches" : "↑↓ Move · Enter Open · Tab Worktrees", t).flex_1().min_w(0))
          .child(ui.button(t, "ctx-open-plan", "Open plan…", cx => {
            self.closeTopPopover(cx);
            self.choose(cx, true);
          }, { compact: true, small: true, tip: "Open a Markdown plan to review" }))
          .child(ui.button(t, "ctx-manage-repos", "Manage repos →", cx => {
            self.closeTopPopover(cx);
            self.mode = "worktrees";
            if (!self.selectedRepoRoot && repos.length) self.selectedRepoRoot = activeRepoRoot || repos[0].root;
          }, { compact: true, small: true, tip: "Manage worktrees, branches, and GitHub PRs" }))));
  }

  function basePopover(self, t) {
    const sz = ui.sz();
    const width = self.width || 1100;
    const popW = Math.min(360, Math.max(260, width - SPACE.md * 2));
    const topY = ui.barH("top") + SPACE.xs;
    const rawLeft = SPACE.md + (self.contextChipWidth || 180);
    const leftX = Math.max(SPACE.md, Math.min(rawLeft, Math.max(SPACE.md, width - popW - SPACE.md)));
    const tr = self.tree && !self.tree.session ? self.tree : self.filesTarget();
    if (!tr) return null;
    const subView = Boolean(tr.layer || (tr.commit && !tr.ref) || tr.kind);
    const items = self.baseItems ? self.baseItems() : [];
    const repoRoot = self.canonicalRepoFor?.(tr)?.root || tr.root;
    const loadingBranches = Boolean(self.popoverBranchState?.root === repoRoot && self.popoverBranchState.loading);
    const rowH = 38;

    if (subView) {
      return div().id("base-popover-backdrop").absolute().inset_0()
        .on_mouse_down("left", (_, cx) => { self.closeTopPopover(cx); cx.stop_propagation(); })
        .child(v_flex().id("base-popover").role("dialog").accessibility_label("Diff comparison view")
          .absolute().top(topY).left(leftX).w(Math.min(300, popW))
          .rounded(RADIUS.lg).bg(t.popover).border_1().border_color(t.border).shadow_lg().overflow_hidden()
          .on_mouse_down("left", (_, cx) => cx.stop_propagation())
          .on_click((_, cx) => cx.stop_propagation())
          .child(h_flex().flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center()
            .bg(t.chrome).border_b(1).border_color(t.border)
            .child(ui.icon("layers", 13).text_color(t.accent))
            .child(ui.label("Diff view", t.foreground).text_size(sz.sm).font_semibold().flex_1().min_w(0))
            .child(ui.iconButton(t, "base-cancel", "x", "Close (Esc)", cx => self.closeTopPopover(cx))))
          .child(v_flex().p(SPACE.xs).gap(SPACE.xxs).role("list_box").accessibility_label("Diff view options")
            .children(items.map((item, idx) => {
              const highlighted = idx === self.baseIndex;
              return h_flex().id(item.id).role("list_box_option").aria_selected(Boolean(item.isActive))
                .h(rowH).px(SPACE.sm).gap(SPACE.sm).items_center().rounded(RADIUS.md).cursor_pointer()
                .when(highlighted, e => e.bg(t.selected))
                .hover(s => s.bg(highlighted ? t.selected : t.hover))
                .on_click((_, cx) => { self.activateBaseItem(cx, idx); cx.notify(); })
                .child(ui.icon(item.glyph || "layers", 13).text_color(item.isActive ? t.accent : t.muted))
                .child(v_flex().flex_1().min_w(0)
                  .child(ui.label(clean(item.label), t.foreground).text_size(sz.sm).font_medium().min_w(0))
                  .child(ui.label(clean(item.hint), t.muted).text_size(sz.xs).min_w(0)))
                .when(Boolean(item.isActive), e => e.child(ui.icon("check", 13).text_color(t.accent)));
            }))));
    }

    const listH = Math.min(280, Math.max(76, Math.min(items.length, 7) * rowH + SPACE.xs));
    return div().id("base-popover-backdrop").absolute().inset_0()
      .on_mouse_down("left", (_, cx) => { self.closeTopPopover(cx); cx.stop_propagation(); })
      .child(v_flex().id("base-popover").role("dialog").accessibility_label("Compare against base")
        .absolute().top(topY).left(leftX).w(popW)
        .rounded(RADIUS.lg).bg(t.popover).border_1().border_color(t.border).shadow_lg().overflow_hidden()
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .on_click((_, cx) => cx.stop_propagation())
        .child(h_flex().flex_none().px(SPACE.sm).py(SPACE.sm).gap(SPACE.xs).items_center()
          .bg(t.chrome).border_b(1).border_color(t.border)
          .child(ui.icon("git-compare", 14).text_color(t.accent))
          .child(Input.new(self.base).flex_1().min_w(0).h(ui.ctrlH("sm"))
            .bg(t.chrome).text_color(t.foreground).text_size(sz.ui)
            .accessibility_label("Filter base branches or enter a Git ref"))
          .child(ui.iconButton(t, "base-cancel", "x", "Close (Esc)", cx => self.closeTopPopover(cx))))
        .child(h_flex().flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center()
          .bg(t.surface).border_b(1).border_color(t.border)
          .child(ui.label("Compare " + clean(tr.branch || "branch") + " against:", t.muted).text_size(sz.xs).flex_1().min_w(0))
          .when(loadingBranches, e => e.child(ui.spinner(12, t.muted))))
        .when(Boolean(tr.error || self.error), e => e.child(div().px(SPACE.sm).pt(SPACE.xs).child(ui.inlineError(t, tr.error || self.error))))
        .when(!items.length, e => e.child(div().h(96).flex().items_center().justify_center()
          .child(ui.emptyState(t, { glyph: "search", title: "No matching base", description: "Type any Git branch name, tag, or commit SHA." }))))
        .when(items.length > 0, e => e.child(div().h(listH).w_full().p(SPACE.xs).flex_none().flex().flex_col()
          .child(ui.list("base-options", items, rowH, (_, i) => String(i), (item, i) => {
            const highlighted = i === self.baseIndex;
            return h_flex().role("list_box_option").aria_selected(Boolean(item.isActive))
              .h(rowH).px(SPACE.sm).gap(SPACE.sm).items_center().rounded(RADIUS.md).cursor_pointer()
              .when(highlighted, e => e.aria_active_descendant().bg(t.selected))
              .hover(s => s.bg(highlighted ? t.selected : t.hover))
              .child(ui.icon(item.custom ? "search" : item.value === "" ? "sparkles" : "branch", 13)
                .text_color(item.isActive ? t.accent : t.muted))
              .child(v_flex().flex_1().min_w(0)
                .child(ui.label(clean(item.label), t.foreground).text_size(sz.sm)
                  .when(Boolean(item.isActive), el => el.font_semibold())
                  .when(!item.isActive, el => el.font_medium())
                  .min_w(0).text_ellipsis_middle())
                .when(Boolean(item.hint), el => el.child(ui.label(clean(item.hint), t.muted).text_size(sz.xs).min_w(0))))
              .when(Boolean(item.isActive), el => el.child(ui.icon("check", 13).text_color(t.accent)));
          }, (i, cx) => { self.activateBaseItem(cx, +i); cx.notify(); }, self.baseScroll, { role: "list_box", label: "Comparison base" }))))
        .child(h_flex().flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center()
          .bg(t.chrome).border_t(1).border_color(t.border)
          .child(ui.meta("↑↓ Move · Enter Apply · Esc Close", t).flex_1().min_w(0))
          .when(Boolean(!tr.ref && !tr.plan && !tr.commit && !tr.patch && !tr.error), e => e.child(
            ui.button(t, "base-compare-commits", "Compare commits…", cx => {
              self.closeTopPopover(cx);
              self.command("range", cx);
            }, { compact: true, small: true, tip: "Compare any two commits in this repository" })))));
  }

  function roundsView(self, t) {
    const items = self.rounds();
    const open = new Map(self.notes.map(n => [n.id, n]));
    const sz = ui.sz();
    const kindTitle = kind => kind === "feedback" ? "Review sent" : kind === "turn" ? "Agent turn" : kind === "review" ? "Review snapshot" : clean(kind || "Snapshot");
    const goBack = () => { self.mode = null; };
    return v_flex().id("rounds-view").flex_1().min_h(0).items_center().p(SPACE.lg).bg(t.background)
      .child(v_flex().w_full().max_w(780).flex_1().min_h(0).gap(SPACE.md)
        .child(ui.subPageHeader(t, "rounds-back", "Review rounds", goBack, [
          ui.button(t, "round-save-now", "Save snapshot", cx => { self.mode = null; self.saveCheckpoint(cx, "review"); }, { compact: true, small: true, secondary: true, glyph: "plus", off: self.busy }),
        ]))
        .when(!items.length, e => e.child(ui.emptyState(t, {
          glyph: "clock",
          title: "No review rounds saved yet",
          description: "Markr captures a snapshot each time you send review feedback or watch an agent turn, so you can diff only what changed since last round.",
          actions: [ui.button(t, "round-empty-save", "Save first snapshot", cx => { self.mode = null; self.saveCheckpoint(cx, "review"); }, { variant: "primary", glyph: "plus", off: self.busy })],
        })))
        .when(items.length > 0, e => e.child(
          v_flex().flex_1().min_h(0).overflow_y_scrollbar().gap(SPACE.sm)
            .children(items.map((r, i) => {
              const related = (r.ids || r.notes || []).map(id => open.get(id)).filter(Boolean);
              return v_flex().id("round-" + i).flex_none().p(SPACE.md).gap(SPACE.sm)
                .rounded(RADIUS.md).bg(t.surface).border_1().border_color(t.border)
                .child(h_flex().gap(SPACE.sm).items_center().flex_wrap()
                  .child(ui.label(kindTitle(r.kind) + " · " + localDate(r.time), t.foreground).text_size(sz.ui).font_semibold().min_w(0))
                  .when(Boolean(r.agent), el => el.child(ui.meta(agentName(r.agent), t)))
                  .child(ui.gap())
                  .child(ui.button(t, "round-since-" + i, "Changes since", cx => self.compare(cx, r.kind || "review", r), { compact: true, small: true, secondary: true, off: self.busy })))
                .when(related.length > 0, el => el.child(v_flex().gap(SPACE.xs)
                  .children(related.map(n => h_flex().gap(SPACE.sm).items_center()
                    .child(ui.button(t, "round-note-" + i + "-" + n.id, clean(fileName(n.path)), cx => {
                      self.mode = null;
                      const file = self.tree.files.find(f => f.path === n.path);
                      if (file) self.open(file, cx, n.anchor.kind === "selection");
                      self.openThread(n.id);
                    }, { compact: true, small: true, secondary: true }))
                    .child(ui.badge(self.threadStatus(n), t.muted, t.raised))
                    .child(ui.label(clean(n.body), t.muted).text_size(sz.sm).flex_1().min_w(0))))));
            })))));
  }

  function sequenceView(self, t) {
    const job = self.stream;
    const height = Math.max(24, Math.ceil(ui.sz().text * 1.55));
    const sz = ui.sz();
    return v_flex().flex_1().min_h(0).bg(t.background)
      .child(h_flex().min_h(ui.barH("sub")).px(SPACE.md).py(SPACE.xs).bg(t.surface).border_b(1).border_color(t.border).items_center().flex_wrap().gap(SPACE.sm)
        .child(ui.button(t, "seq-back", "Back", () => { self.mode = null; self.stream = null; }, { compact: true, small: true, secondary: true, glyph: "chevron-left" }))
        .child(ui.divider(t))
        .child(ui.heading("Continuous review", t))
        .child(ui.meta((job.offset + 1) + "–" + Math.min(job.files.length, job.offset + 8) + " of " + job.files.length, t))
        .child(ui.gap())
        .child(ui.button(t, "seq-prev", "Prev", c => self.continuous(c, job.offset - 8, job.files), { off: job.loading || !job.offset, compact: true, small: true, secondary: true }))
        .child(ui.button(t, "seq-next", "Next", c => self.continuous(c, job.offset + 8, job.files), { off: job.loading || job.offset + 8 >= job.files.length, compact: true, small: true, secondary: true })))
      .when(Boolean(job.error), el => el.child(div().p(SPACE.md).child(ui.inlineError(t, job.error))))
      .when(job.loading && !job.rows.length, el => el.child(ui.emptyState(t, {
        glyph: "spinner", spinning: true, title: "Reading diffs…", description: "Loading files for continuous review.",
      })))
      .when(!job.loading && !job.error && !job.rows.length, el => el.child(ui.emptyState(t, {
        glyph: "layers", title: "No diffs in this batch", description: "Select another range or return to Review.",
      })))
      .when(job.rows.length > 0, el => el.child(ui.list("stream", job.rows, height, (_, i) => String(i), row => {
        const isAdd = row.kind === "+", isDel = row.kind === "-", isHunk = row.kind === "@";
        const rowBg = row.title ? t.surface : isAdd ? tint(toneColor(t, "ok"), ALPHA.subtle) : isDel ? tint(toneColor(t, "error"), ALPHA.subtle) : isHunk ? t.raised : null;
        return h_flex().h(height).px(SPACE.md).gap(SPACE.sm).items_center().cursor_pointer()
          .when(Boolean(rowBg), e => e.bg(rowBg))
          .when(Boolean(row.title), e => e.border_y(1).border_color(t.border))
          .hover(s => s.bg(t.hover))
          .child(ui.label(clean(row.text), row.title ? t.foreground : isAdd ? toneColor(t, "ok") : isDel ? toneColor(t, "error") : isHunk ? t.muted : t.foreground)
            .font_family(row.title ? sz.sans : sz.mono)
            .text_size(row.title ? sz.sm : sz.text)
            .when(Boolean(row.title), e => e.font_semibold())
            .flex_1().min_w(0));
      }, (i, cx) => {
        const row = job.rows[+i];
        if (!row) return;
        self.mode = null;
        self.pendingLine = row.index == null ? null : { file: row.file, index: row.index, text: row.text };
        self.open(row.file, cx, false);
        self.revealLine();
        cx.notify();
      }, null, { label: "Continuous diff stream" })));
  }

  function shortcutView(self, t) {
    const rec = self.recording, busy = Boolean(rec?.busy);
    const sz = ui.sz();
    const row = (id, name, currentKey, host = false) => {
      const listening = rec?.id === id;
      const fixed = !host && (id === "escape" || id === "save");
      const raw = host ? self.hostKeys?.[id] : self.bindings[id];
      const baseKey = host ? "" : binding(id, self.mac);
      const custom = !host && id in self.bindings && raw !== baseKey;
      const missingHost = host && (!self.hostKeys || raw == null);
      const shown = listening ? (rec.key === undefined ? "Press a shortcut" : rec.key ? keyLabel(rec.key) : "Cleared")
        : currentKey ? keyLabel(currentKey) : "Not set";
      return v_flex().id("key-" + id).flex_none().border_b(1).border_color(t.border)
        .child(h_flex().min_h(ui.ctrlH("md") + SPACE.xs).px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).items_center()
          .child(ui.label(name, t.foreground).text_size(sz.sm).flex_1().min_w(0))
          .child(listening
            ? ui.badge(shown, t.accent, tint(t.accent, ALPHA.badge))
            : currentKey ? ui.keycap(shown, t) : ui.meta(shown, t))
          .when(!fixed && !listening, el => el.child(
            ui.button(t, "record-" + id, currentKey ? "Change" : "Set", () => self.startRecording(id), {
              compact: true, small: true, secondary: true, off: busy || missingHost,
            })))
          .when(!fixed && !listening && custom, el => el.child(
            ui.button(t, "reset-" + id, "Reset", () => {
              const next = { ...self.bindings };
              delete next[id];
              localStorage.setItem(self.keyStore, JSON.stringify(next));
              self.bindings = next;
            }, { compact: true, small: true, off: busy })))
          .when(listening, el => el
            .child(ui.button(t, "clear-" + id, "Clear", () => self.startRecording(id, ""), { compact: true, small: true, off: busy }))
            .child(ui.button(t, "cancel-" + id, "Cancel", () => { self.recording = null; }, { compact: true, small: true, off: busy }))
            .child(ui.button(t, "save-" + id, busy ? "Saving…" : "Save", cx => self.saveRecording(cx), {
              compact: true, small: true, variant: "primary",
              off: busy || rec.key === undefined || Boolean(rec.error),
            }))))
        .when(listening && Boolean(rec.error), el => el.child(div().px(SPACE.md).pb(SPACE.sm).child(ui.inlineError(t, rec.error))));
    };

    const groupedMap = new Map(shortcuts.map(s => [s[0], s]));
    const assignedIds = new Set();
    const groupCards = shortcutGroups.map(([groupName, ids]) => {
      const items = ids.map(id => groupedMap.get(id)).filter(Boolean);
      for (const [id] of items) assignedIds.add(id);
      if (!items.length) return null;
      return v_flex().rounded(RADIUS.md).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
        .child(div().px(SPACE.md).py(SPACE.xs).bg(t.chrome).border_b(1).border_color(t.border)
          .child(ui.sectionLabel(groupName, t)))
        .children(items.map(([id, name]) => row(id, name, binding(id, self.mac, self.bindings, "all"), false)));
    }).filter(Boolean);
    const otherItems = shortcuts.filter(([id]) => !assignedIds.has(id));
    if (otherItems.length) {
      groupCards.push(
        v_flex().rounded(RADIUS.md).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
          .child(div().px(SPACE.md).py(SPACE.xs).bg(t.chrome).border_b(1).border_color(t.border)
            .child(ui.sectionLabel("Other", t)))
          .children(otherItems.map(([id, name]) => row(id, name, binding(id, self.mac, self.bindings, "all"), false)))
      );
    }

    return v_flex().flex_1().min_h(0).items_center().p(SPACE.lg).bg(t.background)
      .child(v_flex().w_full().max_w(700).flex_1().min_h(0).gap(SPACE.md)
        .child(ui.subPageHeader(t, "keys-done", "Keyboard shortcuts", () => self.closeShortcuts(), [], { off: busy }))
        .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().gap(SPACE.md)
          .child(v_flex().rounded(RADIUS.md).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
            .child(div().px(SPACE.md).py(SPACE.xs).bg(t.chrome).border_b(1).border_color(t.border)
              .child(ui.sectionLabel("Herdr", t)))
            .when(Boolean(self.keyError), el => el.child(div().p(SPACE.sm).child(ui.inlineError(t, self.keyError))))
            .children(Object.entries(hostShortcuts).map(([id, spec]) =>
              row(id, spec.name, self.hostKeys?.[id] || "", true))))
          .child(div().pt(SPACE.xs).px(SPACE.xs).child(ui.sectionLabel("Markr", t)))
          .children(groupCards)));
  }

  function settingsView(self, t) {
    if (self.keyPage) return shortcutView(self, t);
    const sz = ui.sz();
    const section = text => div().pt(SPACE.sm).child(ui.sectionLabel(text, t));
    const help = text => div().text_size(sz.xs).text_color(t.muted).child(text);
    const row = (name, control) => h_flex().min_h(36).gap(SPACE.md).items_center().flex_wrap()
      .child(ui.label(name, t.foreground).text_size(sz.ui).flex_1().min_w(140))
      .child(control);
    const toggle = (name, key, values, fallback = false) => {
      const currentVal = self.filter[key] ?? fallback;
      return row(name, ui.segmented(t, "pref-" + key, name, values.map(([val, label]) => ({
        id: "pref-" + key + "-" + String(val),
        label,
        active: currentVal === val,
        onClick: () => self.fileOptions({ [key]: val }),
      }))));
    };
    const option = (name, key, values, fallback = false) => row(name,
      h_flex().gap(SPACE.sm).items_center()
        .child(ui.selectOption(self, t, key, name, values, self.filter[key] ?? fallback,
          value => self.fileOptions({ [key]: value }), 164))
        .when(key === "shortcuts", el => el.child(ui.button(t, "edit-shortcuts", "Customize…",
          cx => self.openShortcuts(cx), { compact: true, small: true, secondary: true }))));

    const finishSettings = () => {
      self.fileOptions({ patterns: self.patterns.value().trim() });
      self.tool = null;
      self.handle?.focus();
    };

    return v_flex().flex_1().min_h(0).items_center().p(SPACE.lg).bg(t.background)
      .child(v_flex().w_full().max_w(600).flex_1().min_h(0).gap(SPACE.md)
        .child(ui.subPageHeader(t, "done", "Settings", finishSettings, [
          ui.button(t, "settings-shortcuts-btn", "Shortcuts", cx => self.openShortcuts(cx), { compact: true, small: true, secondary: true, glyph: "command" }),
        ]))
        .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().gap(SPACE.sm).p(SPACE.md)
          .rounded(RADIUS.lg).bg(t.surface).border_1().border_color(t.border)
          .child(section("Files & Source Control"))
          .child(toggle("File layout", "flat", [[true, "Grouped"], [false, "Tree"]], true))
          .child(toggle("Folders", "collapsed", [[false, "Expanded"], [true, "Collapsed"]]))
          .child(toggle("Git-ignored files", "showIgnored", [[false, "Hidden"], [true, "Show"]]))
          .child(div().pt(SPACE.xs).text_size(sz.sm).font_medium().text_color(t.foreground).child("Hidden file patterns"))
          .child(Input.new(self.patterns).w_full().h(ui.ctrlH("md")).px(SPACE.sm).rounded(RADIUS.md)
            .bg(t.background).border_1().border_color(t.border).text_color(t.foreground)
            .accessibility_label("Hidden file glob patterns"))
          .child(help("Comma-separated globs. Use * inside names or / after folders. Saved automatically."))
          .child(section("Review"))
          .child(toggle("Markdown files", "preview", [[false, "Diff"], [true, "Preview"]]))
          .child(toggle("Open file in", "editor", [["code", "VS Code"], ["zed", "Zed"]], "code"))
          .child(option("Shortcuts", "shortcuts", [["all", "All"], ["modifiers", "No single keys"], ["off", "Off"]], "all"))
          .child(section("Performance"))
          .child(option("Preview cache", "cache", [[0, "Off"], [4, "4 files"], [16, "16 files"], [32, "32 files"]], 16))
          .child(toggle("Refresh files", "manual", [[false, "Automatic"], [true, "Manual"]]))));
  }

  function pickerView(self, t) {
    const rows = self.choices(), help = self.tool === "help";
    const loadingHistory = Boolean(self.commitsLoading && ["history", "range"].includes(self.tool));
    const title = self.tool === "range"
      ? (self.rangeStart ? "Compare " + self.rangeStart.slice(0, 12) + " to…" : "Select base commit or paste a full hash")
      : shortcuts.find(([name]) => name === self.tool)?.[1] || "Commands";
    const sz = ui.sz();
    const rowH = Math.max(36, ui.ctrlH("md") + SPACE.xs);
    const listH = Math.min(360, Math.max(120, Math.min(rows.length, 9) * rowH + SPACE.sm));

    return v_flex().id("floating-picker-backdrop").absolute().inset_0()
      .items_center().pt(SPACE.xl * 2).px(SPACE.lg).bg(tint(t.background, ALPHA.backdrop))
      .on_mouse_down("left", (_, cx) => cx.stop_propagation())
      .on_click((_, cx) => { self.dismiss(cx); cx.notify(); })
      .child(v_flex().id("floating-picker-dialog").role("dialog").accessibility_label(title)
        .w_full().max_w(640).rounded(RADIUS.lg).bg(t.popover).border_1().border_color(t.border)
        .shadow_lg().overflow_hidden()
        .on_mouse_down("left", (_, cx) => cx.stop_propagation())
        .on_click((_, cx) => cx.stop_propagation())
        .child(h_flex().flex_none().px(SPACE.md).py(SPACE.sm).gap(SPACE.sm).items_center()
          .bg(t.chrome).border_b(1).border_color(t.border)
          .child(ui.icon(self.tool === "actions" || help ? "command" : "search", 15).text_color(t.accent))
          .child(Input.new(self.picker).flex_1().min_w(0).h(ui.ctrlH("sm"))
            .bg(t.chrome).text_color(t.foreground).text_size(sz.ui)
            .accessibility_label("Filter " + title))
          .child(ui.badge(title, t.muted, t.raised).max_w(200).truncate())
          .child(ui.iconButton(t, "done", "x", "Close (Esc)", cx => self.dismiss(cx))))
        .when(Boolean(self.error), box => box.child(div().px(SPACE.md).pt(SPACE.sm).child(ui.inlineError(t, self.error))))
        .when(!rows.length, box => box.child(div().h(140).flex().items_center().justify_center()
          .child(ui.emptyState(t, loadingHistory
            ? { glyph: "spinner", spinning: true, title: "Loading commit history…", description: "Reading recent commits from Git." }
            : { glyph: "search", title: "No matches", description: "Try a shorter query or press Esc to close." }))))
        .when(rows.length > 0, box => box.child(div().h(listH).w_full().p(SPACE.xs).flex_none().flex().flex_col()
          .child(ui.list("picker-list", rows, rowH, (_, i) => String(i), (row, i) => {
            const unavailable = Boolean(row.unavailable);
            return h_flex().role("list_box_option").aria_selected(i === self.pickIndex)
              .h(rowH).gap(SPACE.md).px(SPACE.md).items_center().rounded(RADIUS.md)
              .when(!help && !unavailable, el => el.cursor_pointer().hover(s => s.bg(t.hover)))
              .when(!help && i === self.pickIndex, el => el.aria_active_descendant().bg(t.selected))
              .child(ui.label(clean(row.name), unavailable ? t.muted : t.foreground).text_size(sz.ui).flex_1().min_w(0).text_ellipsis_middle())
              .when(Boolean(row.hint), el => el.child(ui.label(row.hint, t.muted).text_size(sz.xs).flex_none()))
              .when(Boolean(row.key), el => el.child(ui.keycap(row.key, t)));
          }, (i, cx) => self.pick(cx, +i), self.choiceScroll, { role: "list_box", label: title }))))
        .child(h_flex().flex_none().px(SPACE.md).py(SPACE.xs).gap(SPACE.md).items_center().flex_wrap()
          .bg(t.chrome).border_t(1).border_color(t.border)
          .child(ui.meta(help ? "Type to filter active shortcuts · Esc to close" : "↑↓ Navigate · Enter to run · Esc to close", t))
          .child(ui.gap())
          .when(help, el => el.child(ui.button(t, "help-customize", "Customize shortcuts…", cx => {
            self.tool = null;
            self.openShortcuts(cx);
          }, { compact: true, small: true, secondary: true })))
          .child(ui.meta(rows.length + (rows.length === 1 ? " item" : " items"), t))));
  }

  /**
   * Compact terminal selection quick-action popover.
   */
  function selectionTip(self, t, cx, MarkrClass) {
    if (MarkrClass.tip !== self.tip || !win()?.active || self.tip.key !== selectionKey(sessionChoice())) {
      cx.timer.after(1, () => self.dismissTip());
      return div();
    }
    const sz = ui.sz();
    const pillH = ui.ctrlH("sm");
    const quick = (id, text, preset, tip, color = t.muted) =>
      h_flex().id(id).role("button").tab_index(0).accessibility_label(text + ". " + tip)
        .h(pillH).px(SPACE.sm).rounded(RADIUS.sm).items_center()
        .border_1().border_color(tint(t.foreground, ALPHA.clear))
        .flex_none().text_size(sz.xs).font_medium().text_color(color).cursor_pointer()
        .hover(s => s.bg(t.hover).text_color(t.foreground))
        .focus(s => s.border_color(t.accent)).tooltip(tip)
        .on_mouse_down("left", (_, c) => c.stop_propagation())
        .on_click((_, c) => { c.stop_propagation(); self.annotate(c, self.tip, preset); })
        .on_key_down(ui.keyActivate(c => self.annotate(c, self.tip, preset)))
        .child(text);

    return h_flex().role("toolbar").accessibility_label("Selection quick actions")
      .size_full().items_center().justify_center().px(SPACE.xs).gap(SPACE.xxs)
      .bg(t.popover).text_color(t.foreground).text_size(sz.sm).font_medium()
      .on_mouse_down_out(() => self.dismissTip())
      .child(h_flex().id("annotate-selection").role("button").tab_index(0)
        .h(pillH).px(SPACE.sm).gap(SPACE.xs).rounded(RADIUS.sm).items_center().flex_none().cursor_pointer()
        .border_1().border_color(tint(t.foreground, ALPHA.clear))
        .accessibility_label("Annotate agent selection")
        .tooltip("Annotate selection or add to prompt" + (self.tip.hint ? " (" + self.tip.hint + ")" : ""))
        .hover(s => s.bg(t.hover))
        .focus(s => s.border_color(t.accent))
        .on_mouse_down("left", (_, c) => c.stop_propagation())
        .on_click((_, c) => self.annotate(c, self.tip))
        .on_key_down(ui.keyActivate(c => self.annotate(c, self.tip)))
        .child(ui.icon("square-pen", 13).text_color(t.accent))
        .child("Annotate")
        .when(Boolean(self.tip.hint), el => el.child(ui.label(self.tip.hint, t.muted).text_size(sz.xs))))
      .child(ui.divider(t, 14))
      .child(quick("quick-good", "Good", "Looks good.", "Annotate with 'Looks good.'", toneColor(t, "ok")))
      .child(quick("quick-fix", "Fix", "Please fix: ", "Annotate with 'Please fix: '", toneColor(t, "warn")))
      .child(quick("quick-read", "Read", "review", "Open selection in Markr Markdown reader", t.muted));
  }

  /**
   * Terminal annotation modal overlay with auto-sized quote card and direct literal-prompt append.
   */
  function annotationForm(self, t, MarkrClass) {
    const { source, anchor } = self.popup.note;
    const agent = current()?.agents.find(a => sameAgent(a, source));
    const working = agent?.status === "working";
    const warning = working
      ? "Agent is working — Add to prompt appends safely into your prompt input, or Send now interrupts."
      : agentWarning(agent);
    const bodyText = self.comment.value().trim();
    const empty = !bodyText || self.popup.long;
    const rawQuote = String(anchor?.quote ?? "");
    const quoteText = cleanQuote ? cleanQuote(rawQuote) : rawQuote.trim();
    const quoteLines = quoteText ? quoteText.split("\n").length : 0;
    const quoteStats = quoteLines === 1 ? "1 line · " + quoteText.length + " chars" : quoteLines + " lines";
    const promptReady = Boolean(self.promptTarget?.(source)) && !self.popup.long && !self.sending;
    const promptKeyHint = self.mac ? "⌘⇧Enter" : "Ctrl+Shift+Enter";
    const promptTip = (bodyText
      ? "Append quote and comment to your agent's prompt input without sending"
      : "Append quoted selection to your agent's prompt input without sending") + " (" + promptKeyHint + ")";
    const sz = ui.sz();

    const quoteBody = div().id("session-quote").min_h(0).overflow_y_scrollbar().px(SPACE.sm).py(SPACE.xs)
      .text_color(t.foreground).font_family(sz.mono).text_size(sz.sm)
      .when(quoteLines <= 1, e => e.h(32))
      .when(quoteLines >= 2 && quoteLines <= 3, e => e.h(62))
      .when(quoteLines > 3, e => e.h(108))
      .child(quoteText || rawQuote);

    const quoteCard = v_flex().id("session-quote-card")
      .flex_none()
      .rounded(RADIUS.md).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
      .child(h_flex().min_h(ui.ctrlH("xs")).flex_none().px(SPACE.sm).py(SPACE.xxs).gap(SPACE.xs).items_center()
        .bg(t.chrome).border_b(1).border_color(t.border)
        .child(ui.label("Selected passage", t.muted).text_size(sz.xs).font_medium())
        .child(ui.label("· " + quoteStats, t.muted).text_size(sz.xs))
        .when(Boolean(self.popup.long), el => el.child(ui.badge("Over 8,000 chars", toneColor(t, "warn"), tint(toneColor(t, "warn"), ALPHA.badge))))
        .child(ui.gap())
        .when(!self.popup.long, el => el.child(ui.button(t, "review-response", "Open in reader", () => self.saveSelection(true), {
          compact: true, small: true, glyph: "file-text", off: self.sending,
          tip: "Open this selection in Markr Markdown reader",
        })))
        .child(h_flex().id("copy-quote").role("button").tab_index(0).accessibility_label("Copy quoted text")
          .h(ui.ctrlH("xs")).px(SPACE.xs).gap(SPACE.xxs).rounded(RADIUS.sm).items_center().flex_none()
          .border_1().border_color(tint(t.foreground, ALPHA.clear))
          .text_size(sz.xs).font_medium().text_color(self.quoteCopied ? toneColor(t, "ok") : t.muted).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .focus(s => s.border_color(t.accent)).tooltip("Copy quoted text")
          .on_mouse_down("left", (_, c) => c.stop_propagation())
          .on_click((_, c) => self.copyQuote?.(c))
          .on_key_down(ui.keyActivate(c => self.copyQuote?.(c)))
          .child(ui.icon(self.quoteCopied ? "check" : "copy", 12))
          .child(self.quoteCopied ? "Copied" : "Copy")))
      .child(quoteBody);

    const form = v_flex().id("session-annotation").role("dialog").accessibility_label("Annotate terminal selection")
      .size_full().p(SPACE.md).gap(SPACE.sm).bg(t.popover)
      .text_size(sz.ui).text_color(t.foreground).overflow_hidden()
      .on_key_down(({ key }, c) => {
        if (key === "escape" && !self.sending) {
          closeOverlay(self.overlay);
          c.stop_propagation();
        }
      })
      .child(h_flex().gap(SPACE.sm).items_center().flex_none()
        .child(ui.icon("square-pen", 15).text_color(t.accent))
        .child(ui.heading("Annotate", t))
        .child(ui.label(sessionLabel(agent || source), t.muted).text_size(sz.sm).flex_1().min_w(0))
        .child(ui.iconButton(t, "close-annotation", "x", "Close (Esc)", () => closeOverlay(self.overlay), { off: self.sending })))
      .child(v_flex().id("annotation-body").flex_1().min_h(0).overflow_y_scrollbar().gap(SPACE.sm)
        .child(quoteCard)
        .when(Boolean(self.popup.long), el => el.child(
          ui.inlineWarning(t, "This passage exceeds 8,000 characters. Open it in Markr's Markdown reader to review and comment on specific excerpts.")))
        .when(!self.popup.long, el => el.child(
          Textarea.new(self.comment).w_full().flex_1().min_h(72).p(SPACE.sm).bg(t.background)
            .rounded(RADIUS.md).border_1().border_color(self.typing === "annotation" ? t.accent : t.border).text_color(t.foreground).text_size(sz.ui)
            .accessibility_label("Annotation comment")))
        .when(Boolean(warning) && !self.popup.long, el => el.child(ui.inlineWarning(t, warning))))
      .child(h_flex().flex_none().items_center().flex_wrap().gap(SPACE.xs)
        .child(ui.button(t, "cancel-annotation", "Cancel", () => closeOverlay(self.overlay), { compact: true, off: self.sending }))
        .when(!self.popup.long, el => el.child(
          ui.button(t, "save-annotation", "Save locally", () => self.saveSelection(),
            { compact: true, off: empty || self.sending, tip: "Save note in Markr Inbox without sending" })))
        .child(ui.gap())
        .when(Boolean(self.popup.long), el => el.child(
          ui.button(t, "review-response", "Open in Markdown Reader", () => self.saveSelection(true), {
            compact: true, glyph: "file-text", off: self.sending, variant: "primary",
            tip: "Open this selection in Markr Markdown reader",
          })))
        .when(!self.popup.long, el => el
          .child(ui.button(t, "append-prompt", "Add to prompt", c => self.appendToPrompt(c), {
            compact: true,
            variant: working ? "primary" : "secondary",
            glyph: "plus",
            off: !promptReady,
            tip: promptTip,
          }))
          .child(ui.sessionSend(t, "send-annotation", source, agent, empty, self.sending,
            (c, status) => self.submitSelection(c, status), true, true,
            { variant: working ? "danger" : "primary" }))));

    const reveal = self.popup.reveal;
    if (!reveal) return form;
    const bounds = self.revealed ? reveal.end : reveal.start;
    const timing = { duration: 190, easing: "ease-out" };
    return div().id("annotation-frame").relative().w(reveal.end.width).h(reveal.end.height)
      .on_size_change((_, cx) => {
        if (self.revealed || self.popup !== MarkrClass.popup) return;
        self.revealed = true;
        cx.notify();
      })
      .child(div().id("annotation-reveal").absolute().overflow_hidden().rounded(RADIUS.lg)
        .border_1().border_color(t.border).bg(t.popover).shadow_md()
        .left(bounds.x).top(bounds.y).w(bounds.width).h(bounds.height)
        .transition("width", timing).transition("height", timing).transition("left", timing).transition("top", timing)
        .child(form.absolute().left(-bounds.x).top(-bounds.y).w(reveal.end.width - 2).h(reveal.end.height - 2)
          .transition("left", timing).transition("top", timing)
          .opacity(self.revealed ? 1 : 0).transition("opacity", { duration: 130, delay: 15, easing: "ease-out" }))
        .child(h_flex().id("annotation-prompt").absolute().left(0).top(0).w(reveal.start.width - 2).h(33).px(SPACE.sm).gap(SPACE.xs).items_center()
          .text_color(t.foreground).text_size(sz.sm).font_medium()
          .child(ui.icon("square-pen", 13).text_color(t.accent))
          .child("Annotate")
          .when(Boolean(reveal.hint), el => el.child(ui.label(reveal.hint, t.muted).text_size(sz.xs)))
          .opacity(self.revealed ? 0 : 1).transition("opacity", 80)));
  }

  return {
    sendView, contextPopover, basePopover, roundsView, sequenceView,
    settingsView, pickerView, selectionTip, annotationForm,
  };
}
