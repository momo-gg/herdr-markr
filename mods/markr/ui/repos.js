import {
  SPACE, RADIUS, PANE, ALPHA, BRANCH_PAGE, countField, clean, tint, toneColor, localDate, compactTime,
  diskSize, agentName, agentStatusColor, agentStatusLabel, savePaneWidths,
} from "./tokens.js";

export function createReposView(env, ui, shell) {
  const {
    div, h_flex, v_flex, Input, current, run, fileName, scopeKey, revision,
    read, saveSort, associations, branchRows, sameAgent,
  } = env;

  function selectedRepo(self) {
    const repos = self.repositories || [];
    if (!repos.length) return null;
    if (self.mode === "branches" && self.branches?.root) {
      return repos.find(r => r.root === self.branches.root) || repos[0];
    }
    if (self.mode === "pulls" && self.pulls?.root) {
      return repos.find(r => r.root === self.pulls.root) || repos[0];
    }
    if (self.mode === "manage" && self.workJob?.root) {
      return repos.find(r => r.root === self.workJob.root) || repos[0];
    }
    if (self.selectedRepoRoot) {
      const hit = repos.find(r => r.root === self.selectedRepoRoot);
      if (hit) return hit;
    }
    if (self.tree?.root) {
      const hit = repos.find(r => r.worktrees.some(w => w.root === self.tree.root));
      if (hit) return hit;
    }
    return repos[0];
  }

  function worktreeRows(self, t, repo, repoIndex) {
    const { field, descending } = self.tableSort;
    const c = current();
    const owners = new Map();
    for (const { agent, checkout } of associations(c, self.repositories, self.assigned)) {
      const target = checkout?.root;
      if (!target) continue;
      if (!owners.has(target)) owners.set(target, []);
      owners.get(target).push(agent);
    }

    const items = self.tableRows(repo.worktrees.map(w => {
      const tree = self.trees.find(tr => tr.root === w.root && !tr.plan && !tr.error);
      const reviewed = tree && new Map(read("reviewed:" + scopeKey(self.space, tree), []));
      const done = tree?.files.filter(f => reviewed.get(f.path) === revision(tree, f)).length;
      return { ...w, agent: owners.get(w.root)?.map(agentName).join(", "), review: done, total: tree?.files.length };
    }));

    const sz = ui.sz();
    const sorts = [
      ["branch", "Branch"],
      ["name", "Folder"],
      ["updated", "Last commit"],
      ["bytes", "Disk"],
    ];

    return v_flex().id("table-" + repoIndex).flex_1().min_h(0)
      .child(h_flex().px(SPACE.lg).py(SPACE.xs).gap(SPACE.xs).items_center().flex_wrap().bg(t.chrome).border_b(1).border_color(t.border)
        .child(ui.meta("Sort:", t))
        .children(sorts.map(([key, name]) => {
          const active = field === key;
          return ui.button(t, "sort-" + repoIndex + key, name, () => {
            self.tableSort = saveSort("worktrees", key, active ? !descending : !["name", "branch"].includes(key));
          }, {
            compact: true, small: true, active,
            glyphRight: active ? (descending ? "down" : "up") : null,
          });
        })))
      .child(v_flex().id("worktrees-scroll-" + repoIndex).role("list").accessibility_label("Worktrees")
        .flex_1().min_h(0).overflow_y_scrollbar()
        .children(items.map((w, j) => {
          const selected = self.tree?.root === w.root && !self.tree.plan && !self.tree.ref;
          const measuring = self.measuring?.root === w.root;
          const sizeLabel = w.failed ? "Retry" : measuring ? "Reading…" : w.bytes == null ? "Measure" :
            (w.partial ? "≥ " : "") + diskSize(w.bytes);
          const rowAgents = owners.get(w.root) || [];
          const removable = w.root !== repo.root && !w.detached && Boolean(w.head);
          const removeDisabled = self.busy || selected || rowAgents.length > 0;
          const removeTip = selected
            ? "Switch to another worktree before removing this one"
            : rowAgents.length > 0
              ? "Stop or unlink active agents in this worktree first"
              : "Remove linked worktree folder (keeps Git branch)";
          const openWorktree = cx => {
            if (self.busy) return;
            self.mode = self.measuring = null;
            if (!selected) self.scan(cx, true, false, w.root);
          };

          return h_flex().id("wt-row-" + repoIndex + "-" + j).role("list_item").aria_selected(selected)
            .flex_none().px(SPACE.lg).py(SPACE.md).gap(SPACE.md)
            .items_center().flex_wrap().border_b(1).border_color(t.border)
            .when(selected, el => el.bg(t.selected))
            .hover(s => s.bg(selected ? t.selected : t.hover))
            .child(ui.button(t, "open" + repoIndex + "-" + j, selected ? "Active" : "Open", openWorktree, {
              compact: true, small: true,
              variant: "secondary",
              active: selected,
              glyph: selected ? "check" : "chevron-right",
              off: self.busy, tip: clean(w.root),
            }).min_w(84).justify_center().when(selected, b => b.text_color(toneColor(t, "ok"))))
            .child(v_flex().flex_1().min_w(160).gap(SPACE.xxs)
              .child(h_flex().gap(SPACE.sm).items_center().min_w(0)
                .child(ui.icon("branch", 13).text_color(selected ? t.accent : t.muted))
                .child(ui.label(clean(w.branch), t.foreground).font_semibold().text_size(sz.ui).min_w(0).text_ellipsis_middle())
                .when(w.review != null, e => e.child(ui.badge(w.review + "/" + w.total + " reviewed", t.foreground, t.raised))))
              .child(h_flex().gap(SPACE.sm).items_center().flex_wrap()
                .child(ui.label(clean(w.name), t.muted).text_size(sz.xs).font_family(sz.mono).tooltip(clean(w.root)))
                .child(ui.label("· " + compactTime(w.updated), t.muted).text_size(sz.xs).tooltip(localDate(w.updated)))
                .children(rowAgents.map(a => h_flex().gap(SPACE.xxs).items_center()
                  .child(ui.statusDot(agentStatusColor(t, a.status), 6, a.status === "working"))
                  .child(ui.button(t, "agent-" + repoIndex + "-" + j + "-" + a.address,
                    agentName(a) + " · " + agentStatusLabel(a.status), () => {
                      if (!current()?.agents.some(x => sameAgent(a, x))) return;
                      self.leave();
                      run("agent.focus", { terminal: a.address });
                    }, { compact: true, small: true }))))))
            .child(h_flex().gap(SPACE.xs).flex_none().items_center()
              .child(ui.button(t, "measure-" + repoIndex + "-" + j, sizeLabel, cx => self.measure(cx, [w], true), {
                compact: true, small: true, secondary: true, off: Boolean(self.measuring),
                tip: w.measured ? "Measured " + localDate(w.measured) + ". Click to refresh." : "Measure local disk usage",
              }))
              .when(removable, e => e.child(ui.button(t, "remove-checkout" + repoIndex + "-" + j, "Remove…",
                () => self.worktreePrompt(repo.root, w, true), {
                  compact: true, small: true,
                  off: removeDisabled,
                  tip: removeTip,
                }))));
        })));
  }

  function branchesTab(self, t, repo) {
    const b = self.branches;
    if (!b || b.root !== repo.root) {
      return ui.emptyState(t, {
        glyph: "branch",
        title: "Browse repository branches",
        description: "Compare any local or remote-tracking branch without switching worktrees.",
        actions: [ui.button(t, "load-branches", "Load branches", cx => self.showBranches(cx, repo.root), { variant: "primary", glyph: "branch" })],
      });
    }

    const locked = b.loading || b.reviewing;
    const items = b.items || [];
    const shown = items.slice(b.offset, b.offset + BRANCH_PAGE);
    const base = b.base;
    const progress = b.job?.all;
    const sz = ui.sz();

    // Compact 6-column responsive table fitting cleanly inside ~740px without horizontal scroll.
    const fields = [
      ["name", "Branch", 180],
      ["files", "Files", 54],
      ["add", "Diff", 92],
      ["ahead", "Ahead / Behind", 98],
      ["updated", "Last commit", 98],
      ["create", "Worktree", 96],
    ];
    const controlsWidth = 152;
    const totalW = fields.reduce((n, col) => n + col[2], controlsWidth);
    const cell = (key, w) => (key === "name" ? div().min_w(w).flex_1() : div().w(w).flex_none());

    const headerCell = ([key, name, w]) => {
      if (key === "create") return cell(key, w).px(SPACE.xs).child(ui.meta(name, t));
      const active = key === b.sort.field;
      return cell(key, w).child(ui.button(t, "branches-sort-" + key, name,
        c => {
          self.branchSort = b.sort = saveSort("branches", key, active ? !b.sort.descending : countField(key) || key === "updated");
          self.pageBranches(c, 0);
        }, {
          active, small: true, compact: true, off: locked,
          glyphRight: active ? (b.sort.descending ? "down" : "up") : null,
          tip: "Sort by " + name.toLowerCase(),
        }));
    };

    const statusText = b.loading ? "Reading branches…" : b.reviewing ? "Opening review…" :
      !b.rows.length ? "No committed branches here." : !base ? "Choose a base branch to compare." :
      !items.length ? "No matching branches." : b.job ? "Counting branch diffs…" :
      "Committed changes from the common ancestor.";

    return v_flex().flex_1().min_h(0).bg(t.background)
      .child(h_flex().flex_none().px(SPACE.lg).py(SPACE.sm).gap(SPACE.sm).items_center().flex_wrap()
        .bg(t.surface).border_b(1).border_color(t.border)
        .child(ui.searchBox(t, "branch-search-box", self.branchSearch, "Search branches", {
          value: b.query,
          onClear: () => { self.branchSearch.set_value(""); },
        }).min_w(160))
        .when(Boolean(base), e => e.child(ui.badge("Base: " + base.name, t.foreground, t.raised)))
        .child(ui.button(t, "branch-counts", progress ? "Stop counting" : "Count all", cx => {
          if (progress) {
            b.job = null;
            b.items = branchRows(b.rows, b.stats, b.query, b.sort);
            b.problem = "Counting stopped. Uncounted branches sort last.";
          } else self.pageBranches(cx, 0, true);
        }, { compact: true, small: true, secondary: true, off: locked || !base || !items.length, tip: "Compute diff stats across all branches for sorting" }))
        .when(items.length > 0, e => e.child(ui.meta((b.offset + 1) + "–" + (b.offset + shown.length) + " of " + items.length, t)))
        .child(h_flex().gap(SPACE.xs).items_center()
          .child(ui.button(t, "branch-prev", "Prev", c => self.pageBranches(c, b.offset - BRANCH_PAGE), { compact: true, small: true, secondary: true, off: locked || !b.offset }))
          .child(ui.button(t, "branch-next", "Next", c => self.pageBranches(c, b.offset + BRANCH_PAGE), { compact: true, small: true, secondary: true, off: locked || b.offset + shown.length >= items.length }))))
      .when(Boolean(b.error), e => e.child(div().px(SPACE.lg).py(SPACE.xs).child(
        ui.inlineError(t, b.error, ui.button(t, "retry-branches", "Retry", c => self.showBranches(c, repo.root, true), { compact: true, small: true, secondary: true })))))
      .when(!b.error && Boolean(b.problem), e => e.child(div().px(SPACE.lg).py(SPACE.xs).child(ui.inlineWarning(t, b.problem))))
      .when(!b.error && !b.problem, e => e.child(
        div().px(SPACE.lg).py(SPACE.xs).text_size(sz.xs).text_color(t.muted).child(statusText)))
      .when(Boolean(b.loading) && !shown.length && !b.error, e => e.child(ui.emptyState(t, {
        glyph: "spinner",
        spinning: true,
        title: "Reading branches…",
        description: "Loading local and remote-tracking branches for " + clean(fileName(repo.root)) + ".",
      })))
      .when(!shown.length && !b.loading && !b.error, e => e.child(ui.emptyState(t, {
        glyph: "branch",
        title: b.rows.length ? "No branches match your search" : "No committed branches",
        description: b.rows.length ? "Clear the search query to see all branches." : "Create an initial commit to compare branches.",
      })))
      .when(shown.length > 0, el => el.child(
        div().id("branch-table").flex_1().min_h(0).overflow_x_scrollbar()
          .child(v_flex().min_w(totalW).w_full().h_full()
            .child(h_flex().min_h(ui.ctrlH("sm") + SPACE.xs).px(SPACE.md).py(SPACE.xxs).bg(t.chrome).border_y(1).border_color(t.border).flex_none().items_center()
              .child(div().w(controlsWidth).flex_none())
              .children(fields.map(headerCell)))
            .child(v_flex().id("branch-rows").role("list").accessibility_label("Branches")
              .flex_1().min_h(0).overflow_y_scrollbar()
              .children(shown.map((item, i) => {
                const isBase = item.ref === base?.ref;
                const stats = b.stats.get(item.head);
                return h_flex().role("list_item").aria_selected(isBase)
                  .flex_none().min_h(ui.ctrlH("md") + SPACE.sm).px(SPACE.md).py(SPACE.xs).items_center().border_b(1).border_color(t.border)
                  .when(isBase, e => e.bg(t.selected))
                  .hover(s => s.bg(isBase ? t.selected : t.hover))
                  .child(h_flex().flex_none().w(controlsWidth).gap(SPACE.xs).items_center()
                    .child(ui.button(t, "branch-review-" + i, "Review", c => self.reviewBranch(c, item), {
                      compact: true, small: true, secondary: true, off: locked || !base || isBase, glyph: "chevron-right",
                      tip: isBase ? "Choose a different base to review this branch." : !base ? "Set a base branch first." : "Review committed changes without switching branches.",
                    }))
                    .child(ui.button(t, "branch-base-" + i, isBase ? "Base" : "Set base", c => {
                      b.base = item;
                      b.entry.baseHead = item.head;
                      b.stats.clear();
                      self.pageBranches(c, 0);
                    }, { compact: true, small: true, active: isBase, off: locked || isBase })))
                  .children(fields.map(([key, , size]) => {
                    if (key === "create") {
                      return cell(key, size).child(ui.button(t, "create-checkout" + i, "Worktree…", () => {
                        b.job = null;
                        self.worktreePrompt(b.root, item);
                      }, { compact: true, small: true, secondary: true, off: locked, tip: "Create a linked worktree from this branch" }));
                    }
                    if (key === "name") {
                      return cell(key, size).px(SPACE.xs).child(h_flex().gap(SPACE.xs).items_center().min_w(0)
                        .child(ui.label(clean(item.name), t.foreground).text_size(sz.sm).font_medium().min_w(0).text_ellipsis_middle()
                          .tooltip(item.ref + " · " + item.head))
                        .when(Boolean(item.remote), e => e.child(ui.badge("Remote", t.muted, t.raised)))
                        .when(Boolean(item.worktree), e => e.child(ui.badge(fileName(item.worktree), t.accent, tint(t.accent, "18")))));
                    }
                    if (key === "add") {
                      return cell(key, size).px(SPACE.xs).child(
                        stats?.add != null || stats?.delete != null
                          ? ui.stat(t, stats.add || 0, stats.delete || 0)
                          : ui.label(b.job ? "…" : "—", t.muted).text_size(sz.sm));
                    }
                    if (key === "ahead") {
                      const val = stats?.ahead != null || stats?.behind != null
                        ? "+" + (stats.ahead ?? 0) + " / −" + (stats.behind ?? 0)
                        : (b.job ? "…" : "—");
                      return cell(key, size).px(SPACE.xs).child(
                        ui.label(val, t.muted).text_size(sz.xs).font_family(sz.mono)
                          .tooltip(stats?.ahead != null ? stats.ahead + " ahead, " + (stats.behind ?? 0) + " behind" : val));
                    }
                    const value = key === "updated" ? compactTime(item.updated)
                      : stats?.[key] != null ? String(stats[key])
                      : b.job ? "…" : "—";
                    return cell(key, size).px(SPACE.xs).child(
                      ui.label(clean(value), t.muted).text_size(sz.sm)
                        .tooltip(key === "updated" ? localDate(item.updated) : clean(value)));
                  }));
              }))))));
  }

  function pullsTab(self, t, repo) {
    const pState = self.pulls;
    if (!pState || pState.root !== repo.root) {
      return ui.emptyState(t, {
        glyph: "git-compare",
        title: "GitHub pull requests",
        description: "Inspect open pull requests via gh and review committed changes locally.",
        actions: [ui.button(t, "load-pulls", "Load pull requests", cx => self.listPulls(cx, repo.root), { variant: "primary", glyph: "git-compare" })],
      });
    }

    const { items, loading, error } = pState;
    const sz = ui.sz();
    const decisionBadge = d => {
      if (d === "APPROVED") return ui.badge("Approved", toneColor(t, "ok"), tint(toneColor(t, "ok"), ALPHA.badge));
      if (d === "CHANGES_REQUESTED") return ui.badge("Changes requested", toneColor(t, "error"), tint(toneColor(t, "error"), ALPHA.badge));
      if (d === "REVIEW_REQUIRED") return ui.badge("Review required", toneColor(t, "warn"), tint(toneColor(t, "warn"), ALPHA.badge));
      return null;
    };

    if (!items.length) {
      return ui.emptyState(t, {
        glyph: loading ? "spinner" : error ? "alert" : "git-compare",
        spinning: Boolean(loading),
        title: loading ? "Loading pull requests…" : error ? "Could not load pull requests" : "No open pull requests",
        description: error || (loading ? "Querying GitHub via gh CLI." : "There are no open pull requests for " + clean(fileName(repo.root)) + "."),
        actions: error
          ? [ui.button(t, "retry-pulls", "Retry", cx => self.listPulls(cx, repo.root), { variant: "primary", glyph: "refresh" })]
          : !loading
            ? [ui.button(t, "refresh-pulls", "Refresh", cx => self.listPulls(cx, repo.root), { secondary: true, glyph: "refresh" })]
            : [],
      });
    }

    return v_flex().id("prs").role("list").accessibility_label("Pull requests")
      .flex_1().min_h(0).overflow_y_scrollbar().bg(t.background)
      .children(items.map(p => {
        const author = p.author?.login || (typeof p.author === "string" ? p.author : "");
        const badge = decisionBadge(p.reviewDecision);
        return h_flex().id("pr-row-" + p.number).role("list_item").flex_none().px(SPACE.lg).py(SPACE.md).gap(SPACE.md)
          .items_center().border_b(1).border_color(t.border).hover(s => s.bg(t.hover))
          .child(ui.button(t, "pull" + p.number, "Review #" + p.number, c => self.compareCommit(null, c, {
            action: "pull", root: repo.root, from: p.baseRefOid, to: p.headRefOid,
            name: p.headRefName, base: p.baseRefName, url: p.url,
          }), { compact: true, small: true, secondary: true, glyph: "chevron-right", off: self.busy, tip: "Review PR #" + p.number + " locally" }))
          .child(v_flex().flex_1().min_w(0).gap(SPACE.xs)
            .child(h_flex().gap(SPACE.sm).items_center().min_w(0)
              .when(Boolean(p.isDraft), e => e.child(ui.badge("Draft", t.foreground, t.raised)))
              .child(ui.label(clean(p.title), t.foreground).font_semibold().text_size(sz.ui).flex_1().min_w(0).tooltip(clean(p.title)))
              .when(Boolean(badge), e => e.child(badge))
              .when(Boolean(p.url), e => e.child(ui.iconButton(t, "open-pr-" + p.number, "open", "Open PR #" + p.number + " on GitHub", cx => cx?.open_url?.(p.url)))))
            .child(h_flex().gap(SPACE.sm).items_center().flex_wrap()
              .when(Boolean(p.headRefName && p.baseRefName), e => e.child(
                h_flex().max_w(320).px(SPACE.xs).py(SPACE.xxs).gap(SPACE.xxs).items_center()
                  .rounded(RADIUS.sm).bg(t.raised).font_family(sz.mono).text_size(sz.xs)
                  .child(ui.label(clean(p.headRefName), t.foreground).min_w(0))
                  .child(ui.icon("chevron-right", 11).text_color(t.muted))
                  .child(ui.label(clean(p.baseRefName), t.muted).min_w(0))))
              .when(Boolean(author), e => e.child(ui.meta("@" + clean(author), t)))
              .child(ui.gap())
              .when(Number.isFinite(p.additions) || Number.isFinite(p.deletions), e => e.child(ui.stat(t, p.additions || 0, p.deletions || 0)))
              .child(ui.meta(p.changedFiles + (p.changedFiles === 1 ? " file" : " files"), t))));
      }));
  }

  function worktreeForm(self, t) {
    const { remove, root, item, returnTo, confirm, error } = self.workJob;
    const op = self.worktreeRequest(), ready = confirm === JSON.stringify(op);
    const badName = !remove && Boolean(op.name) && (/\s|\.\.|[~^:?*[\]\\]|^\/|\/$|\.$/.test(op.name));
    const sz = ui.sz();
    const goBack = () => { self.workJob = null; self.mode = returnTo || "worktrees"; };
    return v_flex().id("worktree-prompt").flex_1().min_h(0).items_center().p(SPACE.xl).bg(t.background)
      .child(v_flex().w_full().max_w(580).gap(SPACE.md)
        .child(ui.subPageHeader(t, "cancel-op", remove ? "Remove linked worktree" : "Create linked worktree", goBack, [], { off: self.busy }))
        .child(v_flex().p(SPACE.lg).gap(SPACE.md).rounded(RADIUS.lg).bg(t.surface).border_1().border_color(t.border)
          .child(div().font_family(sz.mono).text_size(sz.sm).text_color(t.muted)
            .child(clean(fileName(root)) + " · " + (item.name || item.branch) + " · " + item.head.slice(0, 10)))
          .when(!remove, e => e.child(v_flex().gap(SPACE.xs)
            .child(ui.meta("Local branch name (enter a new name to branch from this commit)", t))
            .child(Input.new(self.newBranch).w_full().h(ui.ctrlH("md")).px(SPACE.sm).border_1().border_color(badName ? toneColor(t, "error") : t.border)
              .rounded(RADIUS.md).bg(t.background).text_color(t.foreground).accessibility_label("New local branch name"))
            .when(badName, w => w.child(ui.inlineWarning(t, "Branch names cannot contain spaces, '..' or special Git characters (~ ^ : ? * [ ] \\).")))))
          .when(Boolean(op.name) && !badName, e => e.child(v_flex().gap(SPACE.xxs)
            .child(ui.sectionLabel("Target path", t))
            .child(div().p(SPACE.sm).rounded(RADIUS.md).bg(t.background)
              .border_1().border_color(t.border).font_family(sz.mono).text_size(sz.xs).text_color(t.foreground)
              .child(clean(op.target)))))
          .when(remove, e => e.child(ui.inlineWarning(t, "Removes the worktree directory while preserving the Git branch. Requires a clean checkout merged into HEAD.")))
          .when(Boolean(error), e => e.child(ui.inlineError(t, error)))
          .child(h_flex().gap(SPACE.sm).justify_end()
            .child(ui.button(t, "cancel-op-btn", "Cancel", goBack, { off: self.busy, secondary: true }))
            .child(ui.button(t, "confirm-op",
              self.busy ? "Waiting for Git…" : remove ? (ready ? "Confirm removal" : "Prepare removal") : "Create worktree",
              c => self.confirmWorktree(c), { off: !op.name || badName || self.busy, variant: remove && ready ? "danger" : "primary" })))));
  }

  function postView(self, t) {
    const p = self.post, body = self.postText(p), locked = p.busy || p.done || p.uncertain;
    const openNotes = p.notes.filter(n => !n.resolved);
    const allSelected = openNotes.length > 0 && openNotes.every(n => p.selected.has(n.id));
    const sz = ui.sz();
    return v_flex().flex_1().min_h(0).items_center().p(SPACE.lg).bg(t.background)
      .child(v_flex().w_full().max_w(760).flex_1().min_h(0).gap(SPACE.md)
        .child(ui.subPageHeader(t, "post-back", "Post review comment to GitHub", () => { self.mode = self.post = null; }, [
          ui.badge(p.selected.size + " of " + openNotes.length + " selected", t.accent, tint(t.accent, ALPHA.badge)),
        ], { off: p.busy }))
        .child(ui.meta("Target: " + p.pull.url + " · Posts as one formatted PR summary comment (file & line references included).", t).min_w(0))
        .when(Boolean(p.done), e => e.child(
          h_flex().role("status").p(SPACE.md).gap(SPACE.sm).items_center().rounded(RADIUS.md)
            .bg(tint(toneColor(t, "ok"), ALPHA.subtle)).border_1().border_color(tint(toneColor(t, "ok"), ALPHA.border))
            .child(ui.icon("circle-check", 16).text_color(toneColor(t, "ok")))
            .child(ui.label("Review comment posted to GitHub.", t.foreground).text_size(sz.sm).font_medium().flex_1().min_w(0))
            .when(Boolean(p.pull?.url), el => el.child(ui.button(t, "open-posted-pr", "Open on GitHub", cx => cx?.open_url?.(p.pull.url), { compact: true, small: true, secondary: true, glyph: "open" })))
            .child(ui.button(t, "post-done-back", "Back to review", () => { self.mode = self.post = null; }, { compact: true, small: true, variant: "primary" }))))
        .when(openNotes.length > 0 && !p.done, e => e.child(
          v_flex().id("post-comments").flex_none().rounded(RADIUS.md).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
            .child(h_flex().px(SPACE.sm).py(SPACE.xs).gap(SPACE.xs).items_center().bg(t.chrome).border_b(1).border_color(t.border)
              .child(ui.sectionLabel("Comments to include", t))
              .child(ui.gap())
              .child(ui.button(t, "post-select-all", allSelected ? "Select none" : "Select all", () => {
                if (allSelected) p.selected.clear();
                else for (const n of openNotes) p.selected.add(n.id);
              }, { compact: true, small: true, off: locked })))
            .child(v_flex().when(openNotes.length > 5, el => el.h(180).overflow_y_scrollbar())
              .children(openNotes.map(n => h_flex().flex_none().px(SPACE.sm).py(SPACE.xs)
                .gap(SPACE.sm).items_center().border_b(1).border_color(t.border)
                .child(ui.button(t, "post-" + n.id, p.selected.has(n.id) ? "Included" : "Include", () => {
                  if (p.selected.has(n.id)) p.selected.delete(n.id); else p.selected.add(n.id);
                }, { compact: true, small: true, secondary: true, active: p.selected.has(n.id), off: locked }))
                .child(ui.label(clean(n.path + ": " + n.body), t.foreground).text_size(sz.sm).flex_1().min_w(0)))))))
        .child(div().id("post-body").flex_1().min_h(0).p(SPACE.md).rounded(RADIUS.md)
          .border_1().border_color(t.border).bg(t.surface).overflow_y_scrollbar()
          .font_family(sz.mono).text_size(sz.sm).text_color(body ? t.foreground : t.muted)
          .child(body || "Select one or more comments above to preview what will be posted."))
        .when(Boolean(p.error), e => e.child(ui.inlineError(t, p.error)))
        .when(!p.done, e => e.child(h_flex().justify_end().gap(SPACE.sm)
          .child(ui.button(t, "publish",
            p.busy ? "Posting to GitHub…" : p.selected.size ? "Post " + p.selected.size + (p.selected.size === 1 ? " comment" : " comments") + " to GitHub" : "Post comment to GitHub",
            c => self.submitPost(c), { off: locked || !body, variant: "primary" })))));
  }

  /**
   * Master-Detail Repos Workspace (Space Repositories, Worktrees, Branches, Pull Requests).
   */
  function render(self, t) {
    if (self.mode === "manage" && self.workJob) return worktreeForm(self, t);
    if (self.mode === "post" && self.post) return postView(self, t);

    const off = self.busy;
    const repos = self.repositories || [];
    const repo = selectedRepo(self);
    const repoIndex = repo ? repos.indexOf(repo) : -1;
    const activeTab = self.mode === "branches" ? "branches" : self.mode === "pulls" ? "pulls" : "worktrees";
    const sz = ui.sz();

    const buildLeftPane = () => v_flex().id("repositories").size_full().min_h(0).bg(t.chrome).border_r(1).border_color(t.border)
      .child(ui.paneHeader(t, "repos-header", "Repositories", [
        ui.iconButton(t, "once", "folder", "Open repository once (this session only)…", cx => self.choose(cx, false), { off }),
        ui.iconButton(t, "add", "folder-plus", "Add & pin repository to this Space…", cx => self.choose(cx, false, true), { off }),
      ]))
      .child(v_flex().id("repos-scroll").role("list").accessibility_label("Space repositories")
        .flex_1().min_h(0).overflow_y_scrollbar()
        .when(self.suggestions?.length > 0, el => el.child(v_flex().flex_none().border_b(1).border_color(t.border)
          .child(div().px(SPACE.md).py(SPACE.xs).bg(t.surface).border_b(1).border_color(t.border)
            .child(ui.sectionLabel("Suggested in Space", t)))
          .children(self.suggestions.map(({ root, count: n }, i) => v_flex().flex_none().px(SPACE.md).py(SPACE.sm).gap(SPACE.xs)
            .border_b(1).border_color(t.border)
            .child(h_flex().gap(SPACE.xs).items_center().min_w(0)
              .child(ui.icon("folder", 13).text_color(t.muted))
              .child(ui.label(clean(fileName(root)), t.foreground).text_size(sz.sm).font_medium().flex_1().min_w(0))
              .child(ui.meta(n + (n === 1 ? " worktree" : " worktrees"), t)))
            .child(h_flex().gap(SPACE.xs)
              .child(ui.button(t, "once" + i, "Open once", cx => self.attach(cx, root, false), { compact: true, small: true, secondary: true, off }))
              .child(ui.button(t, "pin" + i, "Pin to Space", cx => self.attach(cx, root, true), { compact: true, small: true, secondary: true, off })))))))
        .children((self.missing || []).map((root, i) => h_flex().flex_none().px(SPACE.md).py(SPACE.sm).gap(SPACE.xs)
          .items_center().border_b(1).border_color(t.border)
          .child(ui.label(clean(fileName(root)), t.muted).text_size(sz.sm).flex_1().min_w(0).tooltip("Folder no longer exists: " + clean(root)))
          .child(ui.button(t, "missing" + i, "Forget", cx => self.forget(cx, root), { compact: true, small: true, off }))))
        .when(!repos.length && !(self.suggestions?.length) && !(self.missing?.length), e => e.child(
          div().p(SPACE.md).child(ui.meta("No repositories linked to this Space yet.", t))))
        .children(repos.map((r, i) => {
          const isSelected = repo?.root === r.root;
          const pinned = self.pinned.includes(r.root);
          const pickRepo = (target, cx) => {
            if (!target) return;
            self.selectedRepoRoot = target.root;
            if ((self.width || 1100) < 580) self.narrowReposView = "detail";
            if (activeTab === "branches") self.showBranches(cx, target.root);
            else if (activeTab === "pulls") self.listPulls(cx, target.root);
            else self.mode = "worktrees";
          };
          return h_flex().id("repo-item-" + i).role("list_item").aria_selected(isSelected).tab_index(0)
            .accessibility_label(clean(fileName(r.root)) + ", " + r.worktrees.length + " worktrees")
            .flex_none().px(SPACE.md).py(SPACE.sm).gap(SPACE.sm)
            .items_center().border_b(1).border_color(t.border).cursor_pointer()
            .when(isSelected, e => e.bg(t.selected))
            .hover(s => s.bg(isSelected ? t.selected : t.hover))
            .focus(s => s.border_color(t.accent))
            .on_click((_, cx) => { pickRepo(r, cx); cx.notify(); })
            .on_key_down(({ key }, cx) => {
              if (key === "enter" || key === "space") { pickRepo(r, cx); cx.stop_propagation(); cx.notify(); }
              else if (key === "down" || key === "j") { pickRepo(repos[Math.min(repos.length - 1, i + 1)], cx); cx.stop_propagation(); cx.notify(); }
              else if (key === "up" || key === "k") { pickRepo(repos[Math.max(0, i - 1)], cx); cx.stop_propagation(); cx.notify(); }
            })
            .child(ui.icon("folder", 14).text_color(isSelected ? t.accent : t.muted))
            .child(v_flex().flex_1().min_w(0).gap(SPACE.xxs)
              .child(ui.label(clean(fileName(r.root)), t.foreground).text_size(sz.sm).font_medium().min_w(0))
              .child(ui.label(r.worktrees.length + (r.worktrees.length === 1 ? " worktree" : " worktrees") + (pinned ? " · Pinned" : ""), t.muted).text_size(sz.xs)))
            .child(ui.iconButton(t, "save" + i, pinned ? "pin-off" : "pin", pinned ? "Unpin repository from Space" : "Pin repository to Space", cx => {
              if (pinned) self.forget(cx, r.root); else self.remember(r.root, true);
            }, { off }));
        })));

    const buildRightPane = () => {
      if (!repo) {
        return v_flex().size_full().bg(t.background).child(ui.emptyState(t, {
          glyph: "folder",
          title: "No Git repository found",
          description: "Pin a repository for this Space, open a folder once, or review a standalone Markdown plan.",
          actions: [
            ui.button(t, "empty-add", "Add repository…", cx => self.choose(cx, false, true), { variant: "primary", glyph: "folder-plus", off }),
            ui.button(t, "empty-once", "Open folder once…", cx => self.choose(cx, false), { secondary: true, off }),
            ui.button(t, "empty-plan", "Open Markdown plan…", cx => self.choose(cx, true), { secondary: true, glyph: "file-text", off }),
          ],
        }));
      }

      const job = self.measuring;
      const allMeasured = repo.worktrees.every(w => self.measurements.has(w.root));

      const totalW = self.width || 1100;
      const narrowSingle = totalW < 580;
      const detailHeader = h_flex().id("repo-detail-header").min_h(ui.barH("sub")).flex_none()
        .px(SPACE.lg).py(SPACE.xs).gap(SPACE.sm).flex_wrap()
        .items_center().bg(t.surface).border_b(1).border_color(t.border)
        .when(narrowSingle, e => e.child(ui.button(t, "repos-narrow-back", "Repos", () => { self.narrowReposView = "list"; }, {
          compact: true, small: true, secondary: true, glyph: "chevron-left", tip: "Back to repositories list",
        })))
        .child(v_flex().flex_1().min_w(100).gap(SPACE.xxs)
          .child(ui.label(clean(fileName(repo.root)), t.foreground).font_semibold().text_size(sz.ui).min_w(0).tooltip(clean(repo.root))))
        .child(ui.segmented(t, "repo-detail-tabs", "Repository views", [
          { id: "tab-worktrees", label: "Worktrees", badge: repo.worktrees.length, active: activeTab === "worktrees", onClick: () => { self.mode = "worktrees"; } },
          { id: "branches" + repoIndex, label: "Branches", active: activeTab === "branches", off, onClick: cx => self.showBranches(cx, repo.root) },
          { id: "pulls" + repoIndex, label: "Pull Requests", active: activeTab === "pulls", off, onClick: cx => self.listPulls(cx, repo.root) },
        ]))
        .when(activeTab === "worktrees", e => e.child(
          job
            ? ui.button(t, "stop" + repoIndex, "Stop " + job.done + "/" + job.total, () => { self.measuring = null; }, { compact: true, small: true, secondary: true })
            : ui.button(t, "measure" + repoIndex, allMeasured ? "Re-measure disk" : "Measure disk", cx => self.measure(cx, repo.worktrees, allMeasured), { compact: true, small: true, off })
        ));

      return v_flex().size_full().min_h(0).bg(t.background)
        .child(detailHeader)
        .child(activeTab === "branches" ? branchesTab(self, t, repo)
          : activeTab === "pulls" ? pullsTab(self, t, repo)
          : worktreeRows(self, t, repo, repoIndex));
    };

    const totalW = self.width || 1100;
    const narrowSingle = totalW < 580;
    if (narrowSingle) {
      const showDetail = Boolean(repo && (self.narrowReposView === "detail" || (self.narrowReposView !== "list" && repos.length === 1)));
      return showDetail ? buildRightPane() : buildLeftPane();
    }

    const listMin = totalW < 760 ? Math.min(PANE.reposListMin, Math.max(170, Math.round(totalW * 0.30))) : PANE.reposListMin;
    const detailMin = Math.min(300, Math.max(240, totalW - listMin - 16));
    const listSize = totalW < 760
      ? Math.min(self.paneWidths?.reposList ?? PANE.reposListDefault, Math.max(listMin, Math.round(totalW * 0.36)))
      : (self.paneWidths?.reposList ?? PANE.reposListDefault);

    return shell.splitPanes("markr-repos-panes", [
      {
        size: listSize,
        min: listMin,
        max: PANE.reposListMax,
        content: buildLeftPane(),
      },
      {
        flex: true,
        min: detailMin,
        content: buildRightPane(),
      },
    ], (sizesArr, c) => {
      if (Array.isArray(sizesArr) && sizesArr[0] >= listMin) {
        savePaneWidths(self, { reposList: Math.round(sizesArr[0]) });
      }
      c.notify();
    });
  }

  return { render };
}
