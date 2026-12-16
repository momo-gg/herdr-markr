import {
  SPACE, RADIUS, PANE, ALPHA, fileRoles, clean, tint, fileStatusColor,
  locationName, savePaneWidths, centerWidth, formatCount, capCount, toneColor,
} from "./tokens.js";

export function createReviewView(env, ui, shell, diffView) {
  const { div, h_flex, v_flex, Input, fileName, markdown, stamps, read, palette } = env;

  /**
   * Build flat or grouped source-control display rows for the left sidebar.
   */
  function buildSourceControlRows(self, index) {
    const tree = self.tree;
    const isLocalWorktree = Boolean(
      self.canGitWrite() && !tree.layer && !tree.kind && !tree.plan && !tree.commit && !tree.ref
    );
    if (!isLocalWorktree || self.filter.flat === false) {
      return { grouped: false, rows: index.rows };
    }
    const visible = index.filtered || index.visible || [];
    const staged = [];
    const unstaged = [];
    const branchOnly = [];
    for (const f of visible) {
      if (f.staged) staged.push(f);
      if (f.unstaged) unstaged.push(f);
      if (!f.staged && !f.unstaged) branchOnly.push(f);
    }
    if (!staged.length && !unstaged.length) {
      return { grouped: false, rows: index.rows };
    }
    const rows = [];
    const pushSection = (key, title, items) => {
      if (!items.length) return;
      const closed = self.closedGroups?.has(key);
      rows.push({ group: key, title, count: items.length, closed });
      if (!closed) {
        for (const file of items) {
          const name = fileName(file.path);
          const dir = file.path.slice(0, Math.max(0, file.path.length - name.length - 1));
          rows.push({ file, group: key, name, dir, depth: 0 });
        }
      }
    };
    pushSection("staged", "STAGED", staged);
    pushSection("changes", "CHANGES", unstaged);
    pushSection("branch", "BRANCH", branchOnly);
    return { grouped: true, rows };
  }

  /**
   * Bounded collapsible Filter & Review Tools drawer tucked behind the filter button.
   */
  function filterDrawer(self, t, index) {
    if (!self.filtersOpen) return null;
    const tree = self.tree;
    const { sort, status, reverse, role, progress } = self.filter;
    const sorts = [["path", "Name"], ["lines", "Lines"], ["updated", "Updated"], ["created", "Created"]];
    const statuses = [["A", "Added"], ["M", "Modified"], ["D", "Deleted"], ["R", "Renamed"], ["!", "Ignored"]]
      .filter(([id]) => index.counts.has(id) || id === status);
    const types = Object.entries(fileRoles)
      .filter(([id]) => index.roles.has(id) || id === role)
      .map(([id, name]) => [id, name + " (" + (index.roles.get(id) || 0) + ")"]);
    const start = self.watch.get(self.watchKey());
    const collapsed = index.rows.some(r => r.children && r.closed);

    const row = (labelText, content) => h_flex().items_center().gap(SPACE.xs).flex_wrap()
      .child(ui.label(labelText, t.muted).text_size(ui.sz().xs).font_medium().min_w(50).flex_none())
      .child(h_flex().flex_1().min_w(0).gap(SPACE.xs).flex_wrap().items_center().child(content));

    const groupedMode = Boolean(self.filter.flat || (self.canGitWrite() && !tree.layer && !tree.kind && !tree.plan && !tree.commit && !tree.ref && self.filter.flat !== false));
    return v_flex().id("file-filter-drawer").flex_none().max_h(260).overflow_y_scrollbar()
      .p(SPACE.sm).gap(SPACE.sm).bg(t.surface).border_b(1).border_color(t.border)
      .child(row("View", h_flex().gap(SPACE.xs).items_center()
        .child(ui.segmented(t, "tree-mode", "File layout", [
          { id: "flat-on", label: "Grouped", active: groupedMode, onClick: () => self.fileOptions({ flat: true }) },
          { id: "flat-off", label: "Tree", active: !groupedMode, onClick: () => self.fileOptions({ flat: false }) },
        ]))
        .when(!groupedMode && index.folders.size > 0, e => e.child(
          ui.iconButton(t, "fold", collapsed ? "expand" : "collapse", collapsed ? "Expand folders" : "Collapse folders",
            () => self.fileOptions({ collapsed: !collapsed }))))))
      .child(row("Filter", h_flex().gap(SPACE.xs).flex_wrap()
        .child(ui.button(t, "progress-todo", "Unreviewed", () => self.fileOptions({ progress: progress === "todo" ? null : "todo" }),
          { compact: true, small: true, secondary: true, active: progress === "todo" }))
        .child(ui.button(t, "progress-open", "Unresolved", () => self.fileOptions({ progress: progress === "open" ? null : "open" }),
          { compact: true, small: true, secondary: true, active: progress === "open" }))))
      .when(statuses.length > 1, el => el.child(row("Status", h_flex().id("status-options").gap(SPACE.xs).flex_wrap()
        .child(ui.button(t, "any-status", "All", () => self.fileOptions({ status: null }), { compact: true, small: true, secondary: true, active: !status }))
        .children(statuses.map(([id, name]) =>
          ui.button(t, "status-" + id, name + " " + (index.counts.get(id) || 0),
            () => self.fileOptions({ status: status === id ? null : id }),
            { compact: true, small: true, secondary: true, active: status === id }))))))
      .child(row("Sort", h_flex().gap(SPACE.xs).flex_wrap()
        .children(sorts.map(([field, name]) =>
          ui.button(t, "order-" + field, name, () => {
            self.fileOptions({ sort: field, reverse: field === sort && !reverse });
          }, {
            compact: true, small: true, secondary: true, active: sort === field,
            glyphRight: sort === field ? (reverse ? "down" : "up") : null,
          })))))
      .when(types.length > 1 || Boolean(role), el => el.child(row("Role",
        ui.selectOption(self, t, "file-role", "File type", [[null, "All types"], ...types], role || null,
          value => self.fileOptions({ role: value }), 156))))
      .child(h_flex().id("review-tools").role("toolbar").accessibility_label("Review tools")
        .pt(SPACE.xs).gap(SPACE.xs).flex_wrap().border_t(1).border_color(t.border)
        .when(!tree.commit && !tree.layer && !tree.patch, e => e.child(
          ui.button(t, "rounds", "Rounds", () => { self.filtersOpen = false; self.mode = "rounds"; },
            { compact: true, small: true, glyph: "clock", off: self.busy || Boolean(self.edit), tip: "Compare saved review checkpoints" })))
        .when(!tree.plan, e => e.child(
          ui.button(t, "continuous", "Continuous", c => { self.filtersOpen = false; self.continuous(c); },
            { compact: true, small: true, glyph: "layers", off: Boolean(self.edit) || self.busy || !index.count, tip: "Read all visible diffs in one stream" })))
        .when(!tree.plan && !tree.commit, e => e.child(
          ui.button(t, "watch", start ? "Since watch" : "Watch", () => {
            if (!start) self.watch.set(self.watchKey(), { files: stamps(tree.files), time: new Date().toTimeString().slice(0, 5) });
            self.since = !self.since;
            if (!self.files().some(f => f.path === self.file?.path)) self.resetFile();
          }, { compact: true, small: true, active: self.since, off: Boolean(self.edit) || self.busy, tip: start ? "Show only files edited since " + start.time : "Bookmark current state and highlight subsequent edits" })))
        .when(Boolean(self.filter.patterns), e => e.child(
          ui.button(t, "hidden", "Hidden", () => self.fileOptions({ showHidden: !self.filter.showHidden }),
            { compact: true, small: true, active: self.filter.showHidden }))));
  }

  /**
   * Left Pane: Lean Source Control + Files Sidebar.
   */
  function filesPane(self, t) {
    const tree = self.tree;
    const index = self.browser();
    const sz = ui.sz();
    const reviewTotal = index.total - (index.counts.get("!") || 0);
    const allReviewed = reviewTotal > 0 && index.done.size >= reviewTotal;
    const noteCounts = new Map();
    for (const n of self.notes) if (!n.resolved) noteCounts.set(n.path, (noteCounts.get(n.path) || 0) + 1);

    const canWrite = self.canGitWrite();
    const stagedCount = tree.stagedCount ?? (tree.layer === "staged" ? tree.files.length : tree.files.filter(f => f.staged).length);
    const trackedUnstagedCount = tree.trackedUnstagedCount ?? (tree.layer === "unstaged" ? tree.files.length : tree.files.filter(f => f.unstaged && !f.untracked).length);
    const stageableCount = tree.layer === "unstaged"
      ? (tree.trackedStageableCount ?? tree.files.filter(f => !f.protected).length)
      : (tree.stageableCount ?? tree.files.filter(f => f.unstaged && !f.protected).length);
    const visibleStagedCount = tree.layer === "staged" ? tree.files.length : tree.files.filter(f => f.staged).length;
    const hiddenStagedCount = !tree.layer ? Math.max(0, stagedCount - visibleStagedCount) : 0;
    const gitBusy = self.gitBusy || self.busy || Boolean(self.edit);
    const hasActiveFilter = Boolean(self.filter.status || self.filter.role || self.filter.progress || self.since);
    const openNoteTotal = self.notes.filter(n => !n.resolved).length;

    const { grouped, rows } = buildSourceControlRows(self, index);
    const rowHeight = Math.max(grouped ? 30 : (self.filter.flat ? 36 : 28), sz.ui + 17);

    // Pure handler-free row builder required by GPUI v_virtual_list.
    const renderRow = item => {
      if (item.group && !item.file) {
        return h_flex().role("list_item").h(rowHeight).px(SPACE.md).gap(SPACE.xs).items_center().bg(t.chrome).cursor_pointer()
          .hover(s => s.bg(t.hover))
          .child(ui.icon(item.closed ? "chevron-right" : "chevron-down", 12).text_color(t.muted))
          .child(ui.sectionLabel(item.title, t))
          .child(ui.badge(item.count, t.foreground, t.raised));
      }

      const f = item.file;
      const line = h_flex().role("list_item").h(rowHeight)
        .pl(SPACE.md + Math.min(item.depth || 0, 5) * SPACE.md)
        .pr(SPACE.md).gap(SPACE.xs).items_center().cursor_pointer()
        .hover(s => s.bg(t.hover));

      if (item.generated) {
        const { added, removed } = item.generated;
        return line
          .child(ui.icon(item.closed ? "chevron-right" : "chevron-down", 12).text_color(t.muted))
          .child(ui.label("Generated", t.muted).text_size(sz.sm).font_medium().min_w(0))
          .child(ui.badge(item.count, t.foreground, t.raised))
          .child(ui.gap())
          .child(ui.stat(t, added, removed));
      }

      if (!f) {
        return line
          .child(ui.icon(item.closed ? "chevron-right" : "chevron-down", 12).text_color(t.muted))
          .child(ui.icon("folder", 13).text_color(t.muted))
          .child(ui.label(clean(item.name), t.foreground).text_size(sz.sm).min_w(0))
          .child(ui.meta(String(item.count), t).flex_none());
      }

      const active = self.file?.path === f.path && (!grouped || !self.activeGroup || self.activeGroup === item.group);
      const statusColor = fileStatusColor(t, f.status);
      const openCount = noteCounts.get(f.path);
      const isReviewed = index.done.has(f.path);

      return line.aria_selected(active)
        .when(active, el => el.bg(t.selected))
        .child(div().w(12).flex_none().text_size(sz.xs).font_semibold().text_color(statusColor).child(f.status))
        .child(h_flex().flex_1().min_w(0).gap(SPACE.xs).items_center()
          .tooltip(clean(f.path))
          .child(ui.label(clean(item.name), t.foreground)
            .text_size(sz.sm).when(active, e => e.font_semibold()).min_w(0).text_ellipsis_middle())
          .when(Boolean(item.dir) && grouped, e => e.child(ui.label(clean(item.dir), t.muted).text_size(sz.xs).min_w(0).text_ellipsis_start())))
        .when(isReviewed, e => e.child(ui.icon("check", 12).text_color(toneColor(t, "ok"))))
        .when(!grouped && !tree.plan && !tree.layer && Boolean(f.staged), e => e.child(ui.badge(f.unstaged ? "Partial" : "Staged", toneColor(t, "ok"), tint(toneColor(t, "ok"), ALPHA.badge))))
        .when(Boolean(openCount), e => e.child(ui.badge(openCount, t.accent, tint(t.accent, ALPHA.strong))))
        .when(!tree.plan && f.status !== "!" && (f.add > 0 || f.delete > 0), e => e.child(ui.stat(t, f.add, f.delete)));
    };

    const progressRatio = reviewTotal > 0 ? Math.min(1, index.done.size / reviewTotal) : 0;
    const paneMeasuredW = self.filesPaneWidth || self.paneWidths?.files || PANE.filesDefault;

    return v_flex().id("files-pane").size_full().min_h(0).bg(t.chrome).border_r(1).border_color(t.border)
      .on_size_change(({ width }, c) => {
        if (width > 0 && Math.abs((self.filesPaneWidth || 0) - width) >= 2) {
          self.filesPaneWidth = Math.round(width);
          c.notify();
        }
      })
      // Clean pane header
      .child(h_flex().id("file-controls").role("toolbar").accessibility_label("Filter changed files")
        .h(ui.barH("sub")).flex_none().px(SPACE.md).gap(SPACE.xs).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().text_size(sz.sm).text_color(t.foreground).child(tree.plan ? "Document" : "Files"))
        .when(reviewTotal > 0 && !allReviewed, e => e.child(ui.meta(index.done.size + "/" + reviewTotal, t).tooltip(index.done.size + " of " + reviewTotal + " files reviewed")))
        .when(allReviewed, e => e.child(ui.badge(paneMeasuredW < 230 ? "Done" : "All reviewed", toneColor(t, "ok"), tint(toneColor(t, "ok"), ALPHA.badge))))
        .child(ui.gap())
        .child(ui.iconButton(t, "next-note", "down", "Next unresolved thread" + self.keyHint("thread"), c => self.nextThread(c), {
          off: Boolean(self.edit) || !openNoteTotal,
        }))
        .when(!tree.plan, e => e.child(ui.iconButton(t, "toggle-filters", "filter", "Filter, sort & review tools", () => {
          self.filtersOpen = !self.filtersOpen;
        }, { active: self.filtersOpen || hasActiveFilter })))
        .child(ui.iconButton(t, "hide-files", "panel-left", "Hide files sidebar", () => { self.setFilesOpen?.(false); })))
      // Hairline progress indicator (2px, turns green when all files reviewed)
      .when(reviewTotal > 0, e => e.child(
        div().role("progress_indicator").accessibility_label(index.done.size + " of " + reviewTotal + " files reviewed")
          .h(2).w_full().flex_none().overflow_hidden().bg(t.surface)
          .child(div().h(2).bg(allReviewed ? toneColor(t, "ok") : t.accent).w(Math.round(paneMeasuredW * progressRatio)))))
      // Special contextual bar: read-only branch/PR or commit
      .when(Boolean(tree.ref && !tree.pull), e => e.child(h_flex().p(SPACE.sm).gap(SPACE.xs).items_center().flex_wrap().border_b(1).border_color(t.border)
        .child(ui.button(t, "back-worktree", "Back to worktree",
          cx => self.scan(cx, true, false, tree.root),
          { compact: true, small: true, secondary: true, glyph: "chevron-left", off: Boolean(self.edit) || self.busy, tip: "Return to live worktree checkout" }))
        .child(ui.button(t, "ref-create-wt", "Worktree…",
          () => {
            const repoRoot = self.canonicalRepoFor?.(tree)?.root || tree.root;
            self.worktreePrompt(repoRoot, { ref: tree.ref, name: tree.branch, head: tree.head }, false);
            if (self.workJob) self.workJob.returnTo = null;
          },
          { compact: true, small: true, secondary: true, glyph: "plus", off: Boolean(self.edit) || self.busy, tip: "Create a linked worktree for " + clean(tree.branch) }))
        .child(ui.gap())
        .child(ui.iconButton(t, "back-branches", "branch", "Open Branches table for " + clean(fileName(tree.root)),
          cx => self.showBranches(cx, tree.root), { off: Boolean(self.edit) || self.busy }))))
      .when(Boolean(tree.pull), e => e.child(h_flex().p(SPACE.sm).gap(SPACE.xs).items_center().border_b(1).border_color(t.border)
        .child(ui.button(t, "back-branches", "Pull Requests",
          cx => self.listPulls(cx, tree.root),
          { compact: true, small: true, secondary: true, glyph: "chevron-left", tip: "Return to Pull Requests for " + clean(fileName(tree.root)) }))
        .child(ui.badge("Read only", t.muted, t.raised))))
      .when(Boolean(tree.commit && !tree.ref), e => e.child(div().p(SPACE.sm).border_b(1).border_color(t.border)
        .child(ui.button(t, "back-branch", "Commit " + tree.commit.slice(0, 8) + " · Back to branch", c => self.compare(c, null),
          { compact: true, small: true, secondary: true, glyph: "chevron-left", off: Boolean(self.edit) || self.busy }).w_full().justify_center())))
      // Clean Search + Scope toggle (content-fitted pills so 3-digit counts never truncate at 264px)
      .when(!tree.plan, el => el.child(v_flex().flex_none().p(SPACE.sm).gap(SPACE.xs).border_b(1).border_color(t.border)
        .child(ui.searchBox(t, "file-search-box", self.search, "Search files", {
          bg: t.surface,
          flex: false,
          value: self.filter.query,
          onClear: () => { self.search.set_value(""); self.fileOptions({ query: "" }); },
        }))
        .when(!tree.commit && !tree.ref, e => e.child(ui.segmented(t, "layer-options", "Compare changes", [
          { id: "layer-null", label: "All", active: !tree.layer, off: Boolean(self.edit) || self.busy, tip: "Show all branch changes", onClick: c => self.compare(c, null) },
          { id: "layer-staged", label: "Staged", badge: stagedCount ? capCount(stagedCount) : null, active: tree.layer === "staged", off: Boolean(self.edit) || self.busy, tip: "Inspect staged index vs HEAD (" + formatCount(stagedCount) + ")", onClick: c => self.command("staged", c) },
          { id: "layer-unstaged", label: "Unstaged", badge: trackedUnstagedCount ? capCount(trackedUnstagedCount) : null, grow: true, active: tree.layer === "unstaged", off: Boolean(self.edit) || self.busy, tip: "Inspect unstaged tracked edits (" + formatCount(trackedUnstagedCount) + ")", onClick: c => self.command("unstaged", c) },
        ], { fill: false, tight: true }).w_full()))
        .when(Boolean(tree.layer), e => e.child(
          h_flex().id("layer-mode-bar").px(SPACE.xs).py(SPACE.xxs).gap(SPACE.xs).items_center().rounded(RADIUS.sm)
            .bg(tint(t.accent, ALPHA.subtle)).border_1().border_color(tint(t.accent, ALPHA.border))
            .child(ui.label(tree.layer === "staged" ? "Index · Staged vs HEAD" : "Working tree · Unstaged tracked", t.foreground).text_size(sz.xs).font_medium().flex_1().min_w(0))
            .child(ui.button(t, "layer-back-all", "All changes", c => self.compare(c, null), { compact: true, small: true, off: Boolean(self.edit) || self.busy }))))
        .when(canWrite && (stagedCount > 0 || stageableCount > 0), e => e.child(
          h_flex().gap(SPACE.xs).items_center()
            .when(tree.layer !== "staged" && stageableCount > 0, b => b.child(
              ui.button(t, "stage-all", (tree.layer === "unstaged" ? "Stage tracked (" : "Stage all (") + capCount(stageableCount) + ")",
                c => self.gitStage(c, [], true, tree.layer === "unstaged"),
                { compact: true, small: true, secondary: true, glyph: "plus", off: gitBusy,
                  tip: tree.layer === "unstaged"
                    ? "Stage all " + formatCount(stageableCount) + " unprotected tracked unstaged changes"
                    : "Stage all " + formatCount(stageableCount) + " unprotected changes (including untracked files)" }).flex_1().justify_center()))
            .when(stagedCount > 0, b => b.child(
              ui.button(t, "unstage-all", "Unstage all (" + capCount(stagedCount) + ")", c => self.gitUnstage(c, [], true),
                { compact: true, small: true, secondary: true, glyph: "minus", off: gitBusy, tip: "Unstage all " + formatCount(stagedCount) + " staged changes" }).flex_1().justify_center()))))))
      .when(Boolean(self.filtersOpen), e => e.child(filterDrawer(self, t, index)))
      // Active filter indicator chip (if any filter is on while drawer is closed)
      .when(!self.filtersOpen && hasActiveFilter, e => e.child(
        h_flex().px(SPACE.md).py(SPACE.xs).gap(SPACE.xs).items_center().bg(t.surface).border_b(1).border_color(t.border)
          .child(ui.meta("Showing " + index.count + " of " + index.total, t).flex_1().min_w(0))
          .child(ui.button(t, "reset-files", "Clear", () => {
            self.since = false;
            self.search.set_value("");
            self.fileOptions({ query: "", status: null, role: null, progress: null });
          }, { compact: true, small: true }))))
      // File list
      .when(!rows.length, el => el.child(ui.emptyState(t, {
        glyph: index.total ? "search" : "circle-check",
        title: index.total ? "No matching files" : (tree.ref ? "No branch differences" : "Working tree clean"),
        description: index.total
          ? "Clear search or filters to view all changed files."
          : "No changes differ from " + clean(tree.baseRef || tree.base || "this base") + ".",
        actions: index.total
          ? [ui.button(t, "empty-clear-filters", "Clear filters", () => {
              self.since = false;
              self.search.set_value("");
              self.fileOptions({ query: "", status: null, role: null, progress: null });
            }, { secondary: true, compact: true })]
          : [],
      })))
      .when(rows.length > 0, el => el.child(ui.list("paths", rows, rowHeight,
        (item, i) => item.group && !item.file ? "g-" + item.group : String(i),
        renderRow, (key, c) => {
          const item = rows.find((r, i) => (r.group && !r.file ? "g-" + r.group : String(i)) === key) || rows[Number(key)];
          if (!item) return;
          if (item.group && !item.file) {
            if (!self.closedGroups) self.closedGroups = new Set();
            if (self.closedGroups.has(item.group)) self.closedGroups.delete(item.group);
            else self.closedGroups.add(item.group);
            c.notify();
            return;
          }
          if (item.generated) self.fileOptions({ generatedOpen: item.closed });
          else if (!item.file && !self.filter.query?.trim()) {
            const closed = new Set(self.filter.closed);
            if (closed.has(item.path)) closed.delete(item.path); else closed.add(item.path);
            self.filter = { ...self.filter, closed };
          } else if (item.file && !self.edit) {
            self.activeGroup = item.group || null;
            if ((self.width || 1100) < 580) self.narrowReviewPane = "viewer";
            self.open(item.file, c);
          }
          c.notify();
        }, self.fileScroll, { label: "Changed files" })))
      // Inline Commit Box anchored at bottom whenever staged files exist
      .when(canWrite && stagedCount > 0, el => el.child(
        v_flex().id("commit-box").flex_none().p(SPACE.sm).gap(SPACE.xs).bg(t.surface).border_t(1).border_color(t.border)
          .child(h_flex().items_center().gap(SPACE.xs)
            .child(ui.icon("commit", 12).text_color(t.accent))
            .child(ui.label("Commit to " + clean(tree.branch || "HEAD"), t.foreground).text_size(sz.xs).font_medium().flex_1().min_w(0))
            .child(ui.badge(stagedCount + " staged", toneColor(t, "ok"), tint(toneColor(t, "ok"), ALPHA.badge))))
          .when(hiddenStagedCount > 0, e => e.child(
            h_flex().gap(SPACE.xs).items_center()
              .child(ui.meta("+" + hiddenStagedCount + " staged outside diff", t).flex_1().min_w(0))
              .child(ui.button(t, "inspect-hidden-staged", "Inspect staged", c => self.command("staged", c), { compact: true, small: true, off: gitBusy }))))
          .child(Input.new(self.commitInput).w_full().h(ui.ctrlH("md")).px(SPACE.sm).rounded(RADIUS.md)
            .bg(t.background).border_1().border_color(t.border).text_color(t.foreground).accessibility_label("Commit message"))
          .child(h_flex().gap(SPACE.xs).items_center()
            .child(ui.meta("Press Enter to commit", t).flex_1().min_w(0))
            .child(ui.button(t, "commit-staged", self.gitBusy ? "Committing…" : "Commit", c => self.commitStaged(c), {
              compact: true, small: true, variant: "primary", glyph: "commit",
              off: gitBusy || !self.commitInput.value().trim(),
              tip: !self.commitInput.value().trim() ? "Enter a commit message first" : "Commit " + stagedCount + " staged file(s) to " + clean(tree.branch || "HEAD"),
            })))));
  }

  /**
   * Diff View Options bar (also hosts secondary Unstage and Open in Editor so File Header stays uncluttered).
   */
  function diffOptionsPopover(self, t, extras = {}) {
    if (!self.diffOptionsOpen) return null;
    const style = { compact: true, small: true, secondary: true, off: self.loading || Boolean(self.edit) };
    const toggle = (key, title, tip) => ui.button(t, "diff-" + key, title, c => {
      self.fileOptions({ [key]: !self.filter[key] });
      if (key === "whitespace") self.open(self.file, c, false);
      else if ((key === "split" || key === "fold") && self.cursor >= 0) self.jump(self.cursor);
    }, { ...style, active: Boolean(self.filter[key]), tip });
    const editorName = self.filter.editor === "zed" ? "Zed" : "VS Code";

    return h_flex().id("diff-options").role("toolbar").accessibility_label("Diff display")
      .flex_none().px(SPACE.md).py(SPACE.xs).gap(SPACE.xs).flex_wrap().items_center()
      .bg(t.surface).border_b(1).border_color(t.border)
      .child(toggle("syntax", "Syntax", "Toggle syntax highlighting"))
      .child(toggle("words", "Word diff", "Highlight changed words inside edited lines"))
      .when(!self.tree.checkpoint && !self.tree.patch, e => e.child(
        toggle("whitespace", "Ignore whitespace", "Ignore whitespace-only edits")))
      .child(toggle("fold", "Fold context", "Collapse unchanged blocks"))
      .when(!self.tree.plan, e => e.child(ui.button(t, "expand-diff", self.extended ? "Less context" : "More context", cx => {
        self.extended = !self.extended;
        self.open(self.file, cx, false);
      }, { ...style, tip: "Load " + (self.extended ? "3" : "20") + " unchanged lines around changes" + (self.filter.fold ? ". Groups stay folded." : "") })))
      .when(Boolean(extras.showSecondaryUnstage), e => e.child(
        ui.button(t, "unstage-file", "Unstage file", cx => self.gitUnstage(cx, [self.file.path]), {
          compact: true, small: true, secondary: true, off: extras.gitBusy, tip: "Unstage this file from Git index",
        })))
      .when(Boolean(extras.showSecondaryStage), e => e.child(
        ui.button(t, "stage-file-secondary", "Stage remaining", cx => self.gitStage(cx, [self.file.path]), {
          compact: true, small: true, secondary: true, off: extras.gitBusy, tip: "Stage remaining unstaged changes in this file",
        })))
      .when(Boolean(self.file && !self.response && !self.tree.patch), e => e.child(
        ui.button(t, "open-in-editor", "Open in " + editorName, cx => self.openEditor(cx), {
          compact: true, small: true, glyph: "open", off: Boolean(self.edit), tip: "Open file in " + editorName + self.keyHint("editor"),
        })))
      .child(ui.gap())
      .child(ui.iconButton(t, "close-diff-options", "x", "Close diff options (Esc)", () => { self.diffOptionsOpen = false; }));
  }

  /**
   * Center Pane: Center-width-aware File Header + Diff / Markdown / Image Canvas.
   */
  function viewerPane(self, t) {
    const file = self.file, data = self.preview;
    const findings = self.findings?.items || [];
    const notes = self.notes.filter(n => self.response ? n.response === self.response.id : n.path === file?.path);
    const plan = self.tree.plan;
    const md = !self.response && file && markdown(file.path) && (!plan || self.tree.checkpoint);
    const picture = !self.tree.checkpoint && !file?.protected && /\.(svg|png|jpe?g)$/i.test(file?.path);
    const openNotes = notes.filter(n => !n.resolved);
    const thread = openNotes.find(n => n.id === self.thread);
    const reviewed = file && !self.response && self.browser().done.has(file.path);
    const hasFiles = self.tree.files.length || self.ignored?.items?.length;
    const showDiff = !self.markdown && !self.pendingRender && !self.response && !self.images && !file?.untracked;
    const sz = ui.sz();

    const canStage = file && !self.response && self.canGitWrite() && file.status !== "!" && !file.protected;
    const gitBusy = self.gitBusy || self.busy || Boolean(self.edit);
    const primaryStageAction = canStage && self.stageActionForFile ? self.stageActionForFile(file) : "stage";
    const showStageBtn = Boolean(canStage && primaryStageAction === "stage");
    const showUnstageBtn = Boolean(canStage && primaryStageAction === "unstage");
    const showSecondaryUnstage = Boolean(showStageBtn && !self.tree.layer && file.staged);
    const showSecondaryStage = Boolean(showUnstageBtn && !self.tree.layer && file.unstaged);
    const allOpenCount = (self.notes || []).filter(n => !n.resolved).length;
    const findingBadge = self.findings ? findings.length : (self.tree?.findingCount || 0);
    const inspectorCount = allOpenCount + findingBadge;
    const canFindings = !self.response && !self.tree.plan && !self.tree.commit && !self.tree.layer && !self.tree.checkpoint;
    const isSinglePlan = Boolean(plan && !self.tree.patch && !self.tree.kind);
    const narrowSingle = (self.width || 1100) < 580;
    const filesVisible = !narrowSingle && (isSinglePlan ? self.filesOpen === "plan" : self.filesOpen !== false);
    const browserIdx = !self.response ? self.browser() : null;
    const remainingUnreviewed = browserIdx
      ? (browserIdx.filtered || browserIdx.visible || []).filter(f => f.status !== "!" && !browserIdx.done.has(f.path) && f.path !== file?.path).length
      : 0;

    const findingsBtn = () => ui.button(t, "findings", "Findings", c => {
      self.setInspectorOpen?.(true);
      self.inspectorTab = "findings";
      if (!self.findings) self.toggleFindings(c);
    }, {
      compact: true, small: true, glyph: "sparkles",
      active: self.inspectorOpen && self.inspectorTab === "findings",
      badgeText: findingBadge || null,
      off: Boolean(self.edit) || self.busy,
      tip: findingBadge ? findingBadge + " agent finding(s) in this review" : "Open agent findings in right Inspector",
    });

    const inspectorToggleBtn = () => ui.button(t, "toggle-inspector", "", () => { self.setInspectorOpen?.(!self.inspectorOpen); }, {
      compact: true, small: true, glyph: "panel-right",
      active: self.inspectorOpen,
      badgeText: inspectorCount > 0 ? inspectorCount : null,
      tip: self.inspectorOpen ? "Hide Threads & Findings pane" : "Show Threads & Findings pane",
    });

    if (!file) {
      self.inlineThreads = new Set();
      self.inlineEdit = false;
      const firstFile = hasFiles ? (self.browser().visible.find(x => !x.protected) || self.tree.files[0]) : null;
      return v_flex().size_full().min_w(0).min_h(0).bg(t.background)
        .child(h_flex().min_h(ui.barH("sub")).flex_none().px(SPACE.md).py(SPACE.xs).gap(SPACE.xs).items_center().flex_wrap()
          .bg(t.surface).border_b(1).border_color(t.border)
          .when(!filesVisible, el => el.child(
            ui.button(t, "show-files", "Show files", () => { self.setFilesOpen?.(isSinglePlan ? "plan" : true); }, { compact: true, small: true, glyph: "panel-left" })))
          .child(ui.meta(hasFiles ? formatCount(self.tree.files.length) + " changed files" : "No pending changes", t))
          .child(ui.gap())
          .when(canFindings, el => el.child(findingsBtn()))
          .when(!self.response, el => el.child(inspectorToggleBtn())))
        .child(ui.emptyState(t, {
          glyph: hasFiles ? "files" : "circle-check",
          title: hasFiles ? "Ready to review" : "No changes to review",
          description: hasFiles
            ? "Open the first changed file below, click any file in the sidebar, or press J / K to step through files."
            : "This checkout matches its base. Open a Markdown plan or compare another branch in Repos.",
          actions: firstFile
            ? [
                ui.button(t, "open-first-file", "Open " + clean(fileName(firstFile.path)), cx => self.open(firstFile, cx),
                  { variant: "primary", compact: true, glyph: "code" }),
              ]
            : self.tree.ref && !self.tree.pull
              ? [ui.button(t, "choose-branch", "Choose another branch", cx => self.showBranches(cx, self.tree.root), { secondary: true, glyph: "branch" })]
              : [
                  ui.button(t, "empty-open-plan", "Open Markdown plan…", cx => self.choose(cx, true), { secondary: true, compact: true, glyph: "file-text" }),
                ],
        }))
        .when(Boolean(self.edit && (!thread || !self.edit.replyTo)), el => el.child(diffView.composer(self, t)));
    }

    const title = fileName(file.path);
    const folder = file.path.slice(0, -title.length);
    const cw = centerWidth(self);
    const compact = cw < 640;
    const veryCompact = cw < 480;

    self.inlineThreads = new Set();
    self.inlineEdit = false;
    const previewBody = self.loading && !data
      ? (self.showLoading
        ? ui.emptyState(t, { glyph: "spinner", spinning: true, title: "Opening " + clean(title) + "…", description: "Loading diff and syntax highlights." })
        : ui.gap())
      : self.images ? diffView.imageView(self, t)
      : self.markdown ? diffView.document(self, t, notes)
      : diffView.diff(self, t, notes.concat(findings.filter(n => n.path === file.path)));

    const showDockedThread = Boolean(thread && !self.inlineThreads.has(thread.id) && (!self.edit || self.edit.replyTo === thread.id) && (Boolean(self.response) || !self.inspectorOpen));
    const showDockedComposer = Boolean(self.edit && !self.inlineEdit && (!thread || !self.edit.replyTo));
    const partialStaged = Boolean(self.activeGroup === "staged" && file.staged && file.unstaged && !self.tree.layer);

    return v_flex().size_full().min_w(0).min_h(0).bg(t.background)
      // Center-width-aware File Header (never clips controls on narrow split panes)
      .child(h_flex().id("file-heading").role("toolbar").accessibility_label("File review")
        .min_h(ui.barH("sub")).flex_none().px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).items_center().flex_wrap()
        .bg(t.surface).border_b(1).border_color(t.border)
        .when(!filesVisible && !self.response, e => e.child(
          ui.iconButton(t, "show-files", "panel-left", "Show files sidebar", () => { self.setFilesOpen?.(isSinglePlan ? "plan" : true); })))
        .when(Boolean(self.response), e => e.child(
          ui.button(t, "back-response", "Inbox", c => self.showInbox(c), { compact: true, small: true, glyph: "chevron-left", off: Boolean(self.edit) }))
          .child(ui.confirmDangerButton(t, "forget-open-response", "Forget", self.forgetResponse === self.response.id, c => {
            if (self.forgetResponse !== self.response.id) { self.forgetResponse = self.response.id; return; }
            self.forgetCapturedResponse(self.response.id, c);
          }, { off: Boolean(self.edit), confirmText: "Confirm forget", tip: "Remove this captured response" })))
        .child(h_flex().flex_1().min_w(100).items_center().gap(SPACE.xs).tooltip(clean(file.path))
          .child(ui.icon(md || plan ? "file-text" : "code", 14).text_color(t.muted))
          .child(ui.label(clean(title), t.foreground).font_semibold().text_size(sz.ui).min_w(0))
          .when(Boolean(folder) && !compact, e => e.child(ui.label(clean(folder), t.muted).text_size(sz.xs).min_w(0).text_ellipsis_start()))
          .when(partialStaged, e => e
            .child(ui.badge("Partially staged", toneColor(t, "warn"), tint(toneColor(t, "warn"), ALPHA.badge))
              .tooltip("Has both staged and unstaged edits. Showing full diff — click Index diff to inspect staged only."))
            .child(ui.button(t, "view-staged-diff", "Index diff", c => self.command("staged", c), {
              compact: true, small: true, off: gitBusy, tip: "Switch to Staged layer to view only indexed changes",
            })))
          .when(Boolean(self.activeGroup === "staged" && file.staged && !file.unstaged && !self.tree.layer), e => e.child(
            ui.badge("Staged", toneColor(t, "ok"), tint(toneColor(t, "ok"), ALPHA.badge))))
          .when(!self.response && !plan && (file.add > 0 || file.delete > 0), e => e.child(ui.stat(t, file.add || 0, file.delete || 0))))
        // View mode switcher (Diff/Preview or Unified/Split)
        .when(Boolean(picture), e => e.child(ui.segmented(t, "img-mode", "Image mode", [
          { id: "img-diff", label: "Diff", active: !self.images, off: Boolean(self.edit) || self.loading, onClick: () => { self.images = null; } },
          { id: "compare-images", label: "Images", active: Boolean(self.images), off: Boolean(self.edit) || self.loading, onClick: c => self.loadImages(c) },
        ])))
        .when(Boolean(md), e => e.child(ui.segmented(t, "md-mode", "Markdown mode", [
          { id: "diff", label: "Diff", active: !self.markdown, off: Boolean(self.edit), onClick: () => { self.markdown = false; self.selection = null; } },
          { id: "preview", label: "Preview", active: Boolean(self.markdown), off: Boolean(self.edit) || typeof data?.text !== "string", onClick: cx => {
            if (data?.palette === palette(t).join("")) self.markdown = true;
            else self.open(file, cx, true);
          } },
        ])))
        .when(showDiff, e => e.child(ui.segmented(t, "diff-layout-mode", "Diff layout", [
          { id: "diff-unified", glyph: "unified", tip: "Unified diff", active: !self.filter.split, off: self.loading || Boolean(self.edit), onClick: () => { self.fileOptions({ split: false }); if (self.cursor >= 0) self.jump(self.cursor); } },
          { id: "diff-split", glyph: "split", tip: "Side by side diff", active: Boolean(self.filter.split), off: self.loading || Boolean(self.edit), onClick: () => { self.fileOptions({ split: true }); if (self.cursor >= 0) self.jump(self.cursor); } },
        ]))
          .child(ui.button(t, "toggle-diff-options", compact ? "" : "Options", () => { self.diffOptionsOpen = !self.diffOptionsOpen; },
            { compact: true, small: true, glyph: compact ? "more" : "chevron-down", active: self.diffOptionsOpen, tip: "Diff display, whitespace, unstage & editor options" })))
        // Single primary Git stage/unstage control in header (matches active group/layer and S shortcut)
        .when(showStageBtn, e => e.child(ui.button(t, "stage-file", "Stage", cx => self.gitStage(cx, [file.path]), { compact: true, small: true, secondary: true, off: gitBusy, tip: "Stage this file in Git" + self.keyHint("stage") })))
        .when(showUnstageBtn, e => e.child(ui.button(t, "unstage-file", "Unstage", cx => self.gitUnstage(cx, [file.path]), { compact: true, small: true, secondary: true, off: gitBusy, tip: "Unstage this file from Git index" + self.keyHint("stage") })))
        .when(!self.response && !isSinglePlan && file.status !== "!", e => e.child(ui.button(t, "reviewed", veryCompact ? "" : reviewed ? "Reviewed" : "Mark reviewed",
          cx => self.toggleReviewed(cx), {
            compact: true, small: true, active: reviewed,
            glyph: reviewed ? "circle-check" : "square",
            off: self.loading || Boolean(self.edit) || !file.stamp,
            tip: (reviewed ? "Mark as unreviewed" : "Mark as reviewed") + self.keyHint("review"),
          }).when(reviewed, b => b.text_color(toneColor(t, "ok")))))
        .when(!self.response && !isSinglePlan && reviewed && remainingUnreviewed > 0, e => e.child(
          ui.button(t, "next-unreviewed", compact ? "Next" : "Next unreviewed", cx => self.nextUnreviewed(cx), {
            compact: true, small: true, secondary: true, glyphRight: "chevron-right",
            off: Boolean(self.edit) || self.loading,
            tip: "Jump to next unreviewed file (" + remainingUnreviewed + " left)",
          })))
        .child(ui.button(t, "whole", compact ? "" : "Comment", cx => self.compose(env.fileNote(), cx), {
          compact: true, small: true, glyph: "square-pen",
          off: Boolean(self.edit) || self.loading,
          tip: "Comment on whole file" + self.keyHint("whole"),
        }))
        .when(canFindings && !compact, e => e.child(findingsBtn()))
        .when(!self.response, e => e.child(inspectorToggleBtn())))
      .when(Boolean(self.diffOptionsOpen && showDiff), e => e.child(diffOptionsPopover(self, t, { showSecondaryUnstage, showSecondaryStage, gitBusy })))
      .when(Boolean(self.findOpen), e => e.child(diffView.findBar(self, t)))
      // Selection action strip (only when a Markdown passage is actively selected)
      .when(Boolean(self.selection && !self.edit), e => e.child(
        h_flex().id("file-actions").role("toolbar").accessibility_label("File actions")
          .px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).items_center().bg(tint(t.accent, "12")).border_b(1).border_color(t.border)
          .child(ui.label("Selected: " + locationName(self.selection), t.foreground).text_size(sz.sm).flex_1().min_w(0))
          .child(ui.button(t, "clear", "Clear", () => { self.selection = null; }, { compact: true, small: true }))
          .child(ui.button(t, "selection", "Add comment", cx => self.compose(self.selection, cx), { compact: true, small: true, variant: "primary" }))))
      // Code / Markdown / Image canvas
      .child(v_flex().id("preview-area").flex_1().min_w(0).min_h(0).overflow_hidden().child(previewBody))
      .when(showDockedThread, e => e.child(diffView.threadView(self, t, thread)))
      .when(showDockedComposer, e => e.child(diffView.composer(self, t)));
  }

  /**
   * Right Pane: Contextual Threads & Findings Inspector.
   */
  function inspectorPane(self, t) {
    const tab = self.inspectorTab || "threads";
    const file = self.file;
    const allNotes = self.notes || [];
    const allOpen = allNotes.filter(n => !n.resolved);
    const fileNotes = file ? allNotes.filter(n => n.path === file.path) : [];
    const scopedNotes = self.inspectorScope === "all" ? allNotes : fileNotes;
    const showResolved = Boolean(self.inspectorShowResolved);
    const shownNotes = showResolved ? scopedNotes : scopedNotes.filter(n => !n.resolved);
    const findings = self.findings?.items || [];
    const sz = ui.sz();

    const findingsSupported = !self.tree?.plan && !self.tree?.commit && !self.tree?.layer && !self.tree?.checkpoint;
    const header = h_flex().id("inspector-header").min_h(ui.barH("sub")).flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs)
      .items_center().flex_wrap().bg(t.chrome).border_b(1).border_color(t.border)
      .child(ui.segmented(t, "inspector-tabs", "Inspector tabs", [
        { id: "ins-threads", label: "Threads", badge: allOpen.length || null, active: tab === "threads", onClick: () => { self.inspectorTab = "threads"; } },
        { id: "ins-findings", label: "Findings", badge: findings.length || null, active: tab === "findings", off: !findingsSupported,
          tip: findingsSupported ? "Agent findings for this branch" : "Agent findings are available on branch worktrees",
          onClick: c => {
            self.inspectorTab = "findings";
            if (!self.findings && findingsSupported) self.toggleFindings(c);
          } },
      ], { tight: true }))
      .child(ui.gap())
      .when(tab === "findings" && Boolean(self.findings), e => e.child(
        ui.iconButton(t, "reload-findings", self.findings?.loading ? "spinner" : "refresh", "Reload findings", c => self.loadFindings(c), {
          off: self.findings?.loading,
          spinning: Boolean(self.findings?.loading),
        })))
      .child(ui.iconButton(t, "hide-findings", "x", "Close inspector", () => {
        self.inspectorOpen = false;
      }));

    if (tab === "findings") {
      const state = self.findings || { items: [], loading: false, error: null };
      const activeFinding = state.items.find(n => n.id === self.thread) || state.items[0] || null;
      const off = Boolean(self.edit) || self.busy;

      return v_flex().id("inspector-pane").size_full().min_h(0).bg(t.chrome).border_l(1).border_color(t.border)
        .child(header)
        .when(Boolean(state.error), e => e.child(div().p(SPACE.sm).child(
          ui.inlineError(t, state.error, ui.button(t, "retry-findings", "Retry", c => self.loadFindings(c), { compact: true, small: true, secondary: true })))))
        .when(!state.items.length && !state.error, e => e.child(ui.emptyState(t, {
          glyph: state.loading ? "spinner" : "sparkles",
          spinning: Boolean(state.loading),
          title: state.loading ? "Loading findings…" : "No agent findings",
          description: "Findings filed by coding agents via `markr finding` appear here for triage.",
        })))
        .when(state.items.length > 0, e => e
          .child(v_flex().id("findings-list").role("list").accessibility_label("Agent findings")
            .flex_1().min_h(0).overflow_y_scrollbar()
            .when(Boolean(self.findingScroll), el => el.track_scroll(self.findingScroll))
            .children(state.items.map((n, i) => {
              const selected = activeFinding?.id === n.id;
              const at = self.linePosition(n.anchor);
              const stale = selected && !at && !self.loading;
              return v_flex().id("finding-row-" + i).role("list_item").aria_selected(selected).tab_index(0)
                .accessibility_label("Finding " + (i + 1) + " in " + clean(fileName(n.path)))
                .flex_none().px(SPACE.md).py(SPACE.sm).gap(SPACE.xs)
                .border_b(1).border_color(t.border).cursor_pointer()
                .when(selected, el => el.bg(t.selected))
                .hover(s => s.bg(selected ? t.selected : t.hover))
                .focus(s => s.border_color(t.accent))
                .on_click((_, c) => self.visitFinding(n.id, c))
                .on_key_down(ui.keyActivate(c => self.visitFinding(n.id, c)))
                .child(h_flex().gap(SPACE.xs).items_center()
                  .child(ui.badge("#" + (i + 1), t.accent, tint(t.accent, ALPHA.strong)))
                  .child(ui.label(clean(fileName(n.path)), t.foreground).text_size(sz.sm).font_medium().min_w(0))
                  .child(ui.meta(locationName(at || n.anchor), t).flex_none()))
                .when(stale, el => el.child(v_flex().gap(SPACE.xxs)
                  .child(ui.label(self.file ? "Original line changed" : "File outside this diff", toneColor(t, "warn")).text_size(sz.xs))
                  .when(Boolean(n.anchor?.quote), q => q.child(ui.label(clean(n.anchor.quote), t.muted).text_size(sz.xs).font_family(sz.mono)))))
                .child(div().text_size(sz.sm).text_color(selected ? t.foreground : t.muted).child(clean(n.body)))
                .when(selected, el => el.child(h_flex().pt(SPACE.xs).gap(SPACE.xs).items_center()
                  .child(ui.button(t, "finding-prev", "Prev", c => self.visitFinding(state.items[i - 1].id, c), { compact: true, small: true, secondary: true, off: off || i === 0 }))
                  .child(ui.button(t, "finding-next", "Next", c => self.visitFinding(state.items[i + 1].id, c), { compact: true, small: true, secondary: true, off: off || i === state.items.length - 1 }))
                  .child(ui.gap())
                  .child(ui.button(t, "dismiss-finding", "Dismiss", c => self.loadFindings(c, n.id), { compact: true, small: true, off: state.loading || off }))));
            }))));
    }

    // Threads tab
    const resolvedHidden = scopedNotes.length - shownNotes.length;
    return v_flex().id("inspector-pane").size_full().min_h(0).bg(t.chrome).border_l(1).border_color(t.border)
      .child(header)
      .child(h_flex().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center().flex_wrap().border_b(1).border_color(t.border)
        .child(ui.segmented(t, "inspector-scope", "Thread scope", [
          { id: "scope-file", label: "This file (" + fileNotes.filter(n => !n.resolved).length + ")", active: self.inspectorScope !== "all", onClick: () => { self.inspectorScope = "file"; } },
          { id: "scope-all", label: "All (" + allOpen.length + ")", active: self.inspectorScope === "all", onClick: () => { self.inspectorScope = "all"; } },
        ], { fill: true, tight: true }))
        .when(scopedNotes.some(n => n.resolved), e => e.child(
          ui.button(t, "ins-toggle-resolved", showResolved ? "Hide resolved" : "+" + resolvedHidden + " resolved", () => {
            self.inspectorShowResolved = !showResolved;
          }, { compact: true, small: true, active: showResolved, tip: showResolved ? "Hide resolved threads" : "Show resolved threads" }))))
      .when(!shownNotes.length, e => e.child(ui.emptyState(t, {
        glyph: "square-pen",
        title: resolvedHidden > 0 ? "All threads resolved" : "No open comments",
        description: resolvedHidden > 0
          ? resolvedHidden + " resolved thread(s) hidden. Click above to view them."
          : "Click any diff line or press C to leave anchored review feedback.",
      })))
      .when(shownNotes.length > 0, e => e.child(
        v_flex().id("inspector-threads").role("list").accessibility_label("Review threads")
          .flex_1().min_h(0).overflow_y_scrollbar()
          .children(shownNotes.map(n => {
            const active = self.thread === n.id;
            const status = self.threadStatus(n);
            const tone = n.resolved ? t.muted : status.startsWith("Addressed") ? toneColor(t, "ok") : toneColor(t, "warn");
            const writing = (self.edit?.replyTo === n.id || self.edit?.id === n.id) && (self.editOrigin === "inspector" || !self.inlineThreads?.has(n.id));
            const off = Boolean(self.edit || self.updating || self.sending);
            const jumpToThread = cx => {
              const targetFile = self.tree.files.find(f => f.path === n.path);
              if (targetFile && self.file?.path !== n.path) self.open(targetFile, cx, n.anchor.kind === "selection");
              self.openThread(n.id);
              self.revealThread();
            };
            return v_flex().id("ins-note-" + n.id).role("list_item").aria_selected(active)
              .flex_none().px(SPACE.md).py(SPACE.sm).gap(SPACE.xs)
              .border_b(1).border_color(t.border)
              .when(active, el => el.bg(t.surface))
              .child(h_flex().id("ins-jump-" + n.id).role("button").tab_index(0)
                .min_h(ui.ctrlH("xs")).px(SPACE.xs).rounded(RADIUS.sm)
                .border_1().border_color(tint(t.foreground, ALPHA.clear))
                .accessibility_label("Jump to " + clean(fileName(n.path)) + " " + locationName(n.anchor))
                .gap(SPACE.xs).items_center().cursor_pointer().tooltip("Jump to " + clean(n.path) + " · " + locationName(n.anchor))
                .hover(s => s.bg(t.hover))
                .focus(s => s.border_color(t.accent))
                .on_click((_, cx) => { jumpToThread(cx); cx.notify(); })
                .on_key_down(ui.keyActivate(jumpToThread))
                .child(ui.statusDot(tone, 6))
                .child(ui.label(clean(fileName(n.path)), t.foreground).text_size(sz.sm).font_medium().min_w(0))
                .child(ui.meta(locationName(n.anchor), t).flex_none())
                .child(ui.gap())
                .child(ui.badge(status, tone, tint(tone, ALPHA.badge))))
              .child(diffView.messages(self, t, n, false))
              .child(writing ? diffView.composer(self, t, true) :
                diffView.threadActions(self, h_flex().gap(SPACE.xs).items_center().flex_wrap(), t, n, "ins-", "inspector")
                  .child(ui.button(t, "ins-edit-" + n.id, "Edit", cx => self.compose(n.anchor, cx, n, null, { origin: "inspector" }), { off, compact: true, small: true }))
                  .child(ui.gap())
                  .child(ui.confirmDangerButton(t, "ins-del-" + n.id, "Delete", self.deleting === n.id, cx => {
                    if (self.deleting === n.id) { self.change(n, null, cx); self.deleting = null; }
                    else self.deleting = n.id;
                  }, { off })));
          }))));
  }

  /**
   * Complete Review Workspace: 3-zone resizable split (Files+Git | Diff/Markdown Canvas | Threads/Findings Inspector).
   */
  function render(self, t) {
    if (self.response) return viewerPane(self, t);
    const totalW = self.width || 1100;
    const isSinglePlan = Boolean(self.tree?.plan && !self.tree.patch && !self.tree.kind);
    const filesOpenPref = isSinglePlan ? self.filesOpen === "plan" : self.filesOpen !== false;
    const inspectorOpenPref = Boolean(self.inspectorOpen);

    // Narrow single-pane navigation (<580px): zero horizontal clipping or impossible split minimums.
    if (totalW < 580) {
      if (inspectorOpenPref) return inspectorPane(self, t);
      if (filesOpenPref && (!self.file || self.narrowReviewPane === "files")) return filesPane(self, t);
      return viewerPane(self, t);
    }

    const filesVisible = filesOpenPref;
    // Below 860px, never keep 3 panes open simultaneously (Files + Viewer + Inspector would exceed width).
    const inspectorVisible = inspectorOpenPref && !(filesVisible && totalW < 860);
    const savedFilesW = self.paneWidths?.files ?? PANE.filesDefault;
    const savedInspW = self.paneWidths?.inspector ?? PANE.inspectorDefault;
    const filesMin = totalW < 760 ? Math.min(PANE.filesMin, Math.max(160, Math.round(totalW * 0.28))) : PANE.filesMin;
    const inspMin = totalW < 760 ? Math.min(PANE.inspectorMin, Math.max(200, Math.round(totalW * 0.34))) : PANE.inspectorMin;
    const centerMin = Math.min(320, Math.max(220, totalW - (filesVisible ? filesMin : 0) - (inspectorVisible ? inspMin : 0) - 16));
    const filesW = totalW < 760 ? Math.min(savedFilesW, Math.max(filesMin, Math.round(totalW * 0.32))) : savedFilesW;
    const inspectorW = totalW < 760 ? Math.min(savedInspW, Math.max(inspMin, Math.round(totalW * 0.38))) : savedInspW;
    const centerContent = viewerPane(self, t);

    return shell.splitPanes("markr-review-panes", [
      {
        size: filesW,
        min: filesMin,
        max: PANE.filesMax,
        visible: filesVisible,
        content: filesVisible ? filesPane(self, t) : div(),
      },
      {
        flex: true,
        min: centerMin,
        content: centerContent,
      },
      {
        size: inspectorW,
        min: inspMin,
        max: PANE.inspectorMax,
        visible: inspectorVisible,
        content: inspectorVisible ? inspectorPane(self, t) : div(),
      },
    ], (sizesArr, c) => {
      if (Array.isArray(sizesArr) && sizesArr.length >= 2) {
        const nextFiles = filesVisible && sizesArr[0] >= filesMin ? Math.round(sizesArr[0]) : savedFilesW;
        const nextInspector = inspectorVisible && sizesArr[2] >= inspMin ? Math.round(sizesArr[2]) : savedInspW;
        savePaneWidths(self, { files: nextFiles, inspector: nextInspector });
      }
      c.notify();
    });
  }

  return { render, filesPane, buildSourceControlRows };
}
