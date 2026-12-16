import {
  SPACE, RADIUS, PANE, ALPHA, PROSE_MAX_W, clean, tint, toneColor, localDate, compactTime,
  locationName, agentName, sessionName, agentWarning,
  agentStatusColor, agentStatusLabel, savePaneWidths,
} from "./tokens.js";

export function createInboxView(env, ui, shell, diffView) {
  const { div, h_flex, v_flex, current, run, sameAgent, agentRef, fileName, scopeKey, read, noteKey } = env;

  /**
   * Collect unified threads across active worktrees + Space session notes for the Inbox master list.
   */
  function collectThreads(self, context) {
    const items = [];
    const seen = new Set();
    const state = self.inbox;

    const addNote = (n, tree, scope, isSession) => {
      if (!n || seen.has(n.id)) return;
      seen.add(n.id);
      const replies = self.repliesFor
        ? self.repliesFor(n, scope)
        : (scope === self.scope ? self.replies(n) : (state?.mail?.get(scope)?.[n.id]?.replies || n.agentReplies || []));
      const last = replies.at(-1);
      const created = n.created || n.captured || 0;
      const activity = Math.max(created, n.updated || 0, last?.time || 0);
      const replied = Boolean(last && last.author !== "You" && last.time >= (n.updated || 0));
      const waiting = Boolean(!n.resolved && n.delivery?.status === "Sent" && !replied);
      const agent = n.source ? context?.agents?.find(a => sameAgent(a, n.source)) : null;
      items.push({
        n, tree, scope, isSession, replies, last, created, activity,
        replied, waiting, agent,
      });
    };

    if (self.tree && self.scope) {
      for (const n of self.notes || []) {
        addNote(n, self.tree, self.scope, Boolean(self.tree.session));
      }
    }
    if (state?.reviews) {
      for (const [scope, entry] of state.reviews.entries()) {
        if (scope === self.scope) continue;
        for (const n of entry.notes || []) {
          addNote(n, entry.tree, scope, Boolean(entry.tree?.session));
        }
      }
    } else if (self.space) {
      for (const tree of [...(self.trees || []).filter(tr => !tr.session && !tr.error), self.sessions].filter(Boolean)) {
        const scope = scopeKey(self.space, tree);
        if (scope === self.scope) continue;
        for (const n of read(noteKey(scope), [])) {
          addNote(n, tree, scope, Boolean(tree.session));
        }
      }
    }

    const statusFilter = self.inboxFilter || "open";
    const kindFilter = self.inboxKind || "all";
    const filtered = items.filter(it => {
      if (self.noteAgent && !sameAgent(self.noteAgent, it.n.source)) return false;
      if (kindFilter === "files" && it.isSession) return false;
      if (kindFilter === "sessions" && !it.isSession) return false;
      if (statusFilter === "replied") return !it.n.resolved && it.replied;
      if (statusFilter === "waiting") return !it.n.resolved && it.waiting;
      if (statusFilter === "open") return !it.n.resolved;
      if (statusFilter === "resolved") return Boolean(it.n.resolved);
      return true;
    });

    const { field, descending } = self.noteSort || { field: "activity", descending: true };
    const sortKey = field === "created" ? "created" : "activity";
    filtered.sort((a, b) => (a[sortKey] - b[sortKey]) * (descending ? -1 : 1));
    return { all: items, filtered };
  }

  /**
   * Collapsible horizontal strip showing live Space agents (hidden by default so Inbox stays focused).
   * Uses flat hairline-separated items instead of nested bordered cards.
   */
  function agentsStrip(self, t, context) {
    if (!context?.agents?.length) return null;
    const rows = self.inbox?.reviews
      ? self.inboxRows(context)
      : env.associations({ sources: new Map(), ...context }, self.repositories, self.assigned).map(link => ({
          ...link, review: null, waiting: 0, open: 0, turn: false,
        }));
    if (!rows.length) return null;
    const sz = ui.sz();
    const currentTree = self.tree && !self.tree.plan && !self.tree.session && !self.tree.commit && !self.tree.error;

    return h_flex().id("agents-strip").min_h(48).flex_none().px(SPACE.md).py(SPACE.xs).gap(SPACE.xs)
      .items_center().overflow_x_scrollbar().bg(t.chrome).border_b(1).border_color(t.border)
      .children(rows.map(({ agent, key, checkout, linked, review, turn, open, waiting }, i) => {
        const dotColor = agentStatusColor(t, agent.status);
        const statusWord = agentStatusLabel(agent.status);
        const activeFilter = Boolean(self.noteAgent && sameAgent(self.noteAgent, agent));
        const name = sessionName(agent) || agentName(agent);
        const toggleAgentFilter = () => {
          self.noteAgent = activeFilter ? null : agentRef(agent);
        };
        return h_flex().id("agent-chip-" + i).flex_none().px(SPACE.sm).py(SPACE.xs).gap(SPACE.sm)
          .items_center().rounded(RADIUS.md)
          .bg(activeFilter ? t.selected : t.surface)
          .border_1().border_color(activeFilter ? t.accent : t.border)
          .child(ui.statusDot(dotColor, 7, agent.status === "working"))
          .child(v_flex().role("button").tab_index(0).aria_selected(activeFilter)
            .min_h(ui.ctrlH("xs")).px(SPACE.xs).rounded(RADIUS.sm).justify_center()
            .border_1().border_color(tint(t.foreground, ALPHA.clear))
            .accessibility_label("Filter Inbox by " + name + " (" + statusWord + ")")
            .tooltip(activeFilter ? "Clear agent filter" : "Filter Inbox threads by " + name + " · " + statusWord)
            .gap(SPACE.xxs).cursor_pointer()
            .focus(s => s.border_color(t.accent))
            .on_click((_, cx) => { toggleAgentFilter(); cx.notify(); })
            .on_key_down(ui.keyActivate(toggleAgentFilter))
            .child(h_flex().gap(SPACE.xs).items_center()
              .child(ui.label(name, t.foreground).text_size(sz.sm).font_semibold().max_w(160))
              .child(ui.label("· " + statusWord, t.muted).text_size(sz.xs).flex_none())
              .when(open > 0, e => e.child(ui.badge(open, waiting ? toneColor(t, "warn") : t.foreground, waiting ? tint(toneColor(t, "warn"), ALPHA.badge) : t.raised))))
            .when(Boolean(checkout), e => e.child(
              ui.label(fileName(checkout.root) + " · " + checkout.branch, t.muted).text_size(sz.xs).max_w(200))))
          .child(ui.iconButton(t, "focus" + i, "terminal", "Focus " + agentName(agent), () => {
            if (current()?.agents.some(a => sameAgent(a, agent))) {
              self.leave();
              run("agent.focus", { terminal: agent.address });
            }
          }))
          .when(Boolean(checkout), e => e.child(ui.button(t, "files" + i, "Diff", c => {
            self.mode = null;
            if (review) self.selectTree(review.tree, c);
            else self.scan(c, true, false, checkout.root);
          }, { compact: true, small: true, off: self.busy })))
          .when(Boolean(turn), e => e.child(ui.button(t, "turn" + i, "Since turn", c => {
            self.mode = null;
            self.selectTree(review.tree, c);
            if (!self.edit) self.compare(c, "turn");
          }, { compact: true, small: true, off: self.busy })))
          .when(Boolean(linked || currentTree), e => e.child(ui.button(t, "link" + i, linked ? "Unlink" : "Link", c => {
            if (linked) self.assigned.delete(key); else self.assigned.set(key, self.tree.root);
            self.storeLinks();
            self.showInbox(c);
          }, { compact: true, small: true, off: self.busy, tip: linked ? "Unlink from " + clean(linked) : "Link agent to " + clean(self.tree?.root || "") })));
      }));
  }

  /**
   * Master-Detail Unified Inbox Workspace.
   */
  function render(self, t, context) {
    const locked = Boolean(self.edit || self.sending || self.updating);
    const sz = ui.sz();
    const { all, filtered } = collectThreads(self, context);
    const openCount = all.filter(it => !it.n.resolved).length;
    const repliedCount = all.filter(it => !it.n.resolved && it.replied).length;
    const waitingCount = all.filter(it => !it.n.resolved && it.waiting).length;
    const resolvedCount = all.filter(it => Boolean(it.n.resolved)).length;

    const selectedItem = filtered.find(it => it.n.id === self.selectedInboxId) || filtered[0] || null;
    const activeId = selectedItem?.n.id || null;

    const order = self.noteSort?.field === "activity" ? "activity" : self.noteSort?.descending ? "new" : "old";
    const statusFilter = self.inboxFilter || "open";
    const kindFilter = self.inboxKind || "all";
    const showAgents = Boolean(self.inboxAgentsOpen);
    const liveAgentsCount = context?.agents?.length || 0;
    const hasFilter = Boolean(statusFilter !== "open" || kindFilter !== "all" || self.noteAgent);

    // Streamlined, wrap-safe Inbox Sub-Bar (Open default + Replied / Waiting / Resolved / All)
    const subBar = h_flex().id("inbox-toolbar").min_h(ui.barH("sub")).flex_none()
      .px(SPACE.md).py(SPACE.xs).gap(SPACE.sm).flex_wrap()
      .items_center().bg(t.surface).border_b(1).border_color(t.border)
      .child(ui.segmented(t, "inbox-status-filter", "Filter threads", [
        { id: "inb-open", label: "Open", badge: openCount || null, active: statusFilter === "open", onClick: () => { self.inboxFilter = "open"; } },
        { id: "inb-replied", label: "Replied", badge: repliedCount || null, active: statusFilter === "replied", onClick: () => { self.inboxFilter = "replied"; } },
        { id: "inb-waiting", label: "Waiting", badge: waitingCount || null, active: statusFilter === "waiting", onClick: () => { self.inboxFilter = "waiting"; } },
        { id: "inb-resolved", label: "Resolved", badge: resolvedCount || null, active: statusFilter === "resolved", onClick: () => { self.inboxFilter = "resolved"; } },
        { id: "inb-all", label: "All", badge: all.length || null, active: statusFilter === "all", onClick: () => { self.inboxFilter = "all"; } },
      ]))
      .child(ui.segmented(t, "inbox-kind-filter", "Thread type", [
        { id: "kind-all", label: "All types", active: kindFilter === "all", onClick: () => { self.inboxKind = "all"; } },
        { id: "kind-files", label: "Files", active: kindFilter === "files", onClick: () => { self.inboxKind = "files"; } },
        { id: "kind-sessions", label: "Sessions", active: kindFilter === "sessions", onClick: () => { self.inboxKind = "sessions"; } },
      ]))
      .when(Boolean(self.noteAgent), e => e.child(ui.button(t, "reset-agent", "Agent: " + (sessionName(self.noteAgent) || agentName(self.noteAgent)), () => {
        self.noteAgent = null;
      }, { compact: true, small: true, secondary: true, glyphRight: "x", tip: "Clear agent filter" })))
      .when(Boolean(self.inbox?.loading), e => e.child(h_flex().role("status").gap(SPACE.xs).items_center()
        .child(ui.spinner(12, t.accent))
        .child(ui.meta("Syncing…", t))))
      .child(ui.gap())
      .when(liveAgentsCount > 0, e => e.child(ui.button(t, "toggle-agents", "Agents", () => { self.inboxAgentsOpen = !showAgents; }, {
        compact: true, small: true, glyph: "terminal", active: showAgents, badgeText: liveAgentsCount,
        tip: showAgents ? "Hide active Space agents" : "Show active Space agents & repo links",
      })))
      .child(ui.selectOption(self, t, "notes-order", "Sort threads",
        [["activity", "Last activity"], ["new", "Newest first"], ["old", "Oldest first"]], order,
        key => { self.noteSort = env.saveSort("notes", key === "activity" ? "activity" : "created", key !== "old"); }, 136));

    // Left Master Pane: Captured responses + Thread list
    const respKey = "responses:" + self.space;
    const rawResponses = self.responsesCache?.key === respKey ? self.responsesCache.items : (self.space ? read(respKey, []) : []);
    const responses = rawResponses.filter(r => !self.noteAgent || sameAgent(self.noteAgent, r.source));
    const respBoxHeight = Math.min(168, 30 + responses.length * 42);
    const reviewTarget = self.filesTarget();
    const annotateShortcut = self.mac ? "⌘⇧A" : "Ctrl+Shift+A";

    const buildListPane = () => v_flex().id("inbox-list-pane").size_full().min_h(0).bg(t.chrome).border_r(1).border_color(t.border)
      .when(responses.length > 0, e => e.child(v_flex().id("responses").flex_none()
        .when(responses.length > 3, b => b.h(respBoxHeight).overflow_y_scrollbar())
        .border_b(1).border_color(t.border)
        .child(h_flex().px(SPACE.md).py(SPACE.xs).items_center().gap(SPACE.xs)
          .child(ui.sectionLabel("Captured responses", t))
          .child(ui.badge(responses.length, t.foreground, t.raised)))
        .children(responses.map(item => h_flex().id("resp-" + item.id).flex_none().px(SPACE.md).py(SPACE.xs).gap(SPACE.xs)
          .items_center().hover(s => s.bg(t.hover))
          .child(ui.icon("file-text", 13).text_color(t.accent))
          .child(v_flex().flex_1().min_w(0).gap(SPACE.xxs)
            .child(ui.label(clean((item.text || "").slice(0, 80)), t.foreground).text_size(sz.xs).min_w(0))
            .child(ui.label([item.source ? agentName(item.source) : "", compactTime(item.captured)].filter(Boolean).join(" · "), t.muted).text_size(sz.xs).min_w(0)))
          .child(ui.button(t, "read-" + item.id, "Read", c => { self.mode = null; self.openResponse(item, c); }, { compact: true, small: true, off: locked, tip: "Open captured response as Markdown" }))
          .child(ui.confirmDangerButton(t, "forget-" + item.id, "", self.forgetResponse === item.id, c => {
            if (self.forgetResponse !== item.id) { self.forgetResponse = item.id; return; }
            self.forgetCapturedResponse(item.id, c);
          }, {
            glyph: self.forgetResponse === item.id ? null : "x",
            confirmText: "Confirm",
            tip: "Remove captured response",
            off: Boolean(self.edit),
          }))))))
      .when(!filtered.length, e => e.child(ui.emptyState(t, {
        glyph: hasFilter ? "filter" : "circle-check",
        title: hasFilter ? "No threads match" : "Inbox is clear",
        description: hasFilter
          ? "No conversations match the active status, type, or agent filter."
          : "Select text in any agent terminal (" + annotateShortcut + ") or click a diff line in Review to start a thread.",
        actions: hasFilter
          ? [ui.button(t, "reset-inbox-filters", "Reset filters", () => {
              self.inboxFilter = "open";
              self.inboxKind = "all";
              self.noteAgent = null;
            }, { secondary: true, compact: true })]
          : resolvedCount > 0 && statusFilter === "open"
            ? [ui.button(t, "inbox-show-resolved", "View " + resolvedCount + " resolved", () => {
                self.inboxFilter = "resolved";
              }, { secondary: true, compact: true })]
            : reviewTarget
              ? [ui.button(t, "inbox-go-review", "Go to Review", cx => {
                  self.mode = null;
                  if (self.tree?.session) self.selectTree(reviewTarget, cx);
                }, { secondary: true, compact: true, glyph: "git-compare" })]
              : [],
      })))
      .when(filtered.length > 0, e => e.child(
        v_flex().id("notes-list").role("list").accessibility_label("Inbox threads").flex_1().min_h(0).overflow_y_scrollbar()
          .when(Boolean(self.notesScroll), el => el.track_scroll(self.notesScroll))
          .children(filtered.map((item, idx) => {
            const { n, isSession, replies, last, activity, replied, waiting, agent } = item;
            const selected = activeId === n.id;
            const dotColor = n.resolved ? t.muted : replied ? toneColor(t, "ok") : waiting ? toneColor(t, "warn") : t.accent;
            const rowState = n.resolved ? "Resolved" : replied ? "Replied" : waiting ? "Waiting" : "Open";
            const title = isSession
              ? (sessionName(agent) || (n.sessionTitle && clean(n.sessionTitle)) || agentName(n.source))
              : clean(fileName(n.path));
            const subtitle = isSession
              ? (title === agentName(n.source) ? "Session note" : agentName(n.source))
              : locationName(n.anchor);
            const msgCount = replies.length + 1;
            const previewMsg = last
              ? (last.author === "You" ? "You: " : clean(last.author) + ": ") + clean(last.body)
              : clean(n.body);
            const pickItem = (target, cx) => {
              if (self.edit || !target) return;
              self.selectedInboxId = target.n.id;
              if ((self.width || 1100) < 580) self.narrowInboxView = "detail";
              if (target.tree && target.scope !== self.scope) {
                self.selectTree(target.tree, cx, false);
                self.mode = "inbox";
              }
            };
            return v_flex().id("inbox-row-" + n.id).role("list_item").aria_selected(selected).tab_index(0)
              .accessibility_label(title + ", " + rowState + ", " + clean(n.body).slice(0, 60))
              .flex_none().px(SPACE.md).py(SPACE.sm).gap(SPACE.xxs)
              .border_b(1).border_color(t.border).cursor_pointer()
              .when(selected, el => el.bg(t.selected))
              .hover(s => s.bg(selected ? t.selected : t.hover))
              .focus(s => s.border_color(t.accent))
              .on_click((_, cx) => { pickItem(item, cx); cx.notify(); })
              .on_key_down(({ key }, cx) => {
                if (key === "enter" || key === "space") { pickItem(item, cx); cx.stop_propagation(); cx.notify(); }
                else if (key === "down" || key === "j") { pickItem(filtered[Math.min(filtered.length - 1, idx + 1)], cx); cx.stop_propagation(); cx.notify(); }
                else if (key === "up" || key === "k") { pickItem(filtered[Math.max(0, idx - 1)], cx); cx.stop_propagation(); cx.notify(); }
              })
              .child(h_flex().gap(SPACE.xs).items_center().min_w(0)
                .child(h_flex().w(SPACE.md).flex_none().items_center().justify_center().child(ui.statusDot(dotColor, 6)))
                .child(ui.label(title, n.resolved ? t.muted : t.foreground).text_size(sz.sm).font_semibold().flex_1().min_w(0))
                .child(ui.label(compactTime(activity), t.muted).text_size(sz.xs).flex_none().tooltip(localDate(activity))))
              .child(h_flex().pl(SPACE.lg).gap(SPACE.xs).items_center().min_w(0)
                .child(ui.label(subtitle, t.muted).text_size(sz.xs).flex_1().min_w(0))
                .child(ui.label(rowState, dotColor).text_size(sz.xs).font_medium().flex_none())
                .when(msgCount > 1, el => el.child(ui.label("· " + msgCount + " msgs", t.muted).text_size(sz.xs).flex_none())))
              .child(div().min_w(0).pl(SPACE.lg).child(ui.label(previewMsg, t.muted).text_size(sz.xs).min_w(0)));
          }))));

    // Right Detail Pane: Selected thread conversation + anchored quote + focused actions + reply
    const buildDetailPane = () => {
      if (!selectedItem) {
        return v_flex().size_full().bg(t.background).child(ui.emptyState(t, {
          glyph: "square-pen",
          title: "Select a thread",
          description: "Choose a conversation from the left pane to inspect quotes, replies, and actions.",
        }));
      }
      const { n, tree, scope, isSession, agent, replied } = selectedItem;
      const onActiveScope = scope === self.scope;
      const writingReply = onActiveScope && self.edit?.replyTo === n.id;
      const editingNote = onActiveScope && self.edit?.id === n.id && !self.edit?.replyTo;
      const rawState = onActiveScope ? self.threadStatus(n) : (n.resolved ? "Resolved" : "Open");
      const stateText = rawState === "Open" && replied ? "Replied" : rawState;
      const tone = n.resolved ? t.muted : replied || stateText.startsWith("Addressed") ? t.ansi2 : t.ansi3;
      const canSend = Boolean(n.source && !n.resolved && n.delivery?.status !== "Sent");
      const warning = canSend && agentWarning(agent);
      const delivery = self.sendingNote === n.id ? "Sending…" : n.delivery?.status || (n.source ? "Not sent" : n.shared ? "Shared" : "Local");
      const targetFile = !isSession && tree?.files?.find(f => f.path === n.path);

      const ensureScope = cx => {
        if (tree && scope !== self.scope) {
          self.selectTree(tree, cx, false);
          self.mode = "inbox";
        }
      };

      const headerTitle = isSession ? (sessionName(agent) || (n.sessionTitle && clean(n.sessionTitle)) || agentName(n.source)) : clean(n.path);
      const headerSub = isSession
        ? (headerTitle === agentName(n.source) ? "Session note · " + localDate(n.created || n.captured) : agentName(n.source))
        : (locationName(n.anchor) + (tree ? " · " + fileName(tree.root) : ""));
      const quoteText = String(n.anchor?.quote || "").trim();
      const longQuote = Boolean(quoteText && (quoteText.split("\n").length > 4 || quoteText.length > 260));

      const startReply = cx => {
        if (locked) return;
        ensureScope(cx);
        const draft = self.drafts.get(self.scope);
        if (draft?.replyTo === n.id) self.compose(null, cx, draft, draft.version);
        else self.compose(n.anchor, cx, { path: n.path, anchor: n.anchor, replyTo: n.id, response: n.response, source: n.source });
      };

      const totalW = self.width || 1100;
      const narrowSingle = totalW < 580;
      const showDeliveryBadge = !(delivery === "Sent" && (stateText === "Replied" || stateText.startsWith("Addressed")));
      const threadHeader = h_flex().id("inbox-detail-header").flex_none().px(SPACE.lg).py(SPACE.sm).gap(SPACE.sm)
        .items_center().flex_wrap().bg(t.surface).border_b(1).border_color(t.border)
        .when(narrowSingle, e => e.child(ui.button(t, "inbox-narrow-back", "Threads", () => { self.narrowInboxView = "list"; }, {
          compact: true, small: true, secondary: true, glyph: "chevron-left", off: locked, tip: "Back to Inbox thread list",
        })))
        .child(v_flex().flex_1().min_w(160).gap(SPACE.xxs)
          .child(h_flex().gap(SPACE.sm).items_center().min_w(0)
            .child(ui.icon(isSession ? "terminal" : "file-text", 14).text_color(t.muted))
            .child(ui.label(headerTitle, t.foreground)
              .font_semibold().text_size(sz.ui).min_w(0).text_ellipsis_middle())
            .child(ui.badge(stateText, tone, tint(tone, ALPHA.badge)))
            .when(showDeliveryBadge, el => el.child(ui.badge(delivery, t.muted, t.raised))))
          .child(div().min_w(0).pl(SPACE.lg).child(ui.meta(headerSub, t).min_w(0))))
        .child(h_flex().gap(SPACE.xs).items_center().flex_wrap()
          .when(Boolean(canSend), e => e.child(ui.sessionSend(t, "send-" + n.id, n.source, agent, locked, self.sendingNote === n.id,
            (cx, status) => { ensureScope(cx); self.sendSessionNote(cx, n, status); }, false, true)))
          .when(Boolean(n.source), e => e.child(ui.button(t, "source-" + n.id, "Focus agent", () => {
            if (!current()?.agents.some(a => sameAgent(a, n.source))) { self.error = "The original agent is unavailable."; return; }
            self.leave();
            run("agent.focus", { terminal: n.source.address });
          }, { off: locked, compact: true, small: true, secondary: true, glyph: "terminal" })))
          .when(!n.source && Boolean(targetFile), e => e.child(ui.button(t, "show" + n.id, tree?.plan ? "Open plan" : "Show in diff", cx => {
            self.mode = null;
            self.since = false;
            if (tree && scope !== self.scope) self.selectTree(tree, cx, false);
            const openRendered = Boolean(tree?.plan && !tree?.checkpoint) || n.anchor.kind === "selection";
            self.open(targetFile, cx, openRendered);
            self.openThread(n.id);
          }, { off: locked, compact: true, small: true, secondary: true, glyph: tree?.plan ? "file-text" : "code" })))
          .when(!isSession && !n.resolved && Boolean(n.delivery), e => e.child(ui.button(t, "all-approve" + n.id, "Approve", cx => {
            ensureScope(cx);
            self.change(n, { ...n, resolved: true, approved: true }, cx);
          }, { off: locked, compact: true, small: true, tip: "Accept the change and resolve this thread" })))
          .child(ui.button(t, "all-resolve" + n.id, n.resolved ? "Reopen" : "Resolve", cx => {
            ensureScope(cx);
            self.change(n, { ...n, resolved: !n.resolved, approved: false }, cx);
          }, { off: locked, compact: true, small: true, secondary: true }))
          .child(ui.divider(t, 14))
          .child(ui.button(t, "edit" + n.id, "Edit", cx => {
            ensureScope(cx);
            self.compose(n.anchor, cx, n, null, { keepMode: true });
          }, { off: locked, compact: true, small: true, tip: "Edit original note" }))
          .child(ui.confirmDangerButton(t, "remove" + n.id, "Delete", self.deleting === n.id, cx => {
            ensureScope(cx);
            if (self.deleting === n.id) { self.change(n, null, cx); self.deleting = null; }
            else self.deleting = n.id;
          }, { off: locked })));

      return v_flex().id("inbox-detail-pane").size_full().min_h(0).bg(t.background)
        .child(threadHeader)
        .child(v_flex().id("inbox-thread-scroll").flex_1().min_h(0).overflow_y_scrollbar().px(SPACE.lg).py(SPACE.md).gap(SPACE.md)
          .child(v_flex().w_full().max_w(PROSE_MAX_W).gap(SPACE.md).flex_none()
            .when(Boolean(quoteText), el => el.child(
              v_flex().id("note-quote-" + n.id).flex_none()
                .rounded(RADIUS.md).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
                .child(h_flex().min_h(ui.ctrlH("xs")).px(SPACE.sm).items_center().bg(t.chrome).border_b(1).border_color(t.border)
                  .child(ui.label("Quoted passage", t.muted).text_size(sz.xs).font_medium()))
                .child(div().when(longQuote, q => q.h(120).overflow_y_scrollbar())
                  .px(SPACE.md).py(SPACE.sm).font_family(sz.mono).text_size(sz.sm).text_color(t.foreground)
                  .child(quoteText))))
            .child(editingNote ? diffView.composer(self, t, true) : diffView.messages(self, t, n, false, scope))
            .when(Boolean(warning) && !writingReply, el => el.child(ui.inlineWarning(t, warning)))
            .when(self.sendErrors.has(n.id), el => el.child(ui.inlineError(t, self.sendErrors.get(n.id))))))
        // Ready keyboard-accessible reply bar at the bottom of the detail pane (click or press R)
        .when(!n.resolved && !editingNote, el => el.child(
          div().flex_none().px(SPACE.lg).py(SPACE.sm).bg(t.surface).border_t(1).border_color(t.border)
            .child(div().w_full().max_w(PROSE_MAX_W)
              .child(writingReply
                ? diffView.composer(self, t, true)
                : h_flex().id("all-reply" + n.id).role("button").disabled(locked).tab_index(locked ? -1 : 0)
                  .accessibility_label("Reply to thread (R)")
                  .h(36).px(SPACE.md).gap(SPACE.sm).items_center().rounded(RADIUS.md)
                  .bg(t.background).border_1().border_color(t.border)
                  .when(!locked, e => e.cursor_pointer().hover(s => s.border_color(t.accent))
                    .focus(s => s.border_color(t.accent))
                    .on_mouse_down("left", (_, cx) => cx.stop_propagation())
                    .on_click((_, cx) => { startReply(cx); cx.notify(); })
                    .on_key_down(ui.keyActivate(startReply)))
                  .child(ui.icon("square-pen", 13).text_color(t.muted))
                  .child(ui.label("Reply to thread…", t.muted).text_size(sz.sm).flex_1().min_w(0))
                  .child(ui.keycap("R", t))))));
    };

    const strip = showAgents ? agentsStrip(self, t, context) : null;
    const orphanEdit = Boolean(
      self.edit &&
      (!self.edit.replyTo || !filtered.some(it => it.n.id === self.edit.replyTo)) &&
      (!self.edit.id || activeId !== self.edit.id)
    );
    const totalW = self.width || 1100;
    const narrowSingle = totalW < 580;
    const listMin = totalW < 760 ? Math.min(PANE.inboxListMin, Math.max(180, Math.round(totalW * 0.32))) : PANE.inboxListMin;
    const detailMin = Math.min(300, Math.max(240, totalW - listMin - 16));
    const listSize = totalW < 760
      ? Math.min(self.paneWidths?.inboxList ?? PANE.inboxListDefault, Math.max(listMin, Math.round(totalW * 0.36)))
      : (self.paneWidths?.inboxList ?? PANE.inboxListDefault);

    return v_flex().id("agents-inbox").flex_1().min_h(0).w_full()
      .child(subBar)
      .when(Boolean(self.inbox?.error), e => e.child(div().px(SPACE.md).py(SPACE.xs)
        .child(ui.inlineError(t, self.inbox.error, ui.button(t, "retry-inbox", "Retry", cx => self.showInbox(cx), { compact: true, small: true, secondary: true })))))
      .when(Boolean(strip), e => e.child(strip))
      .when(orphanEdit, e => e.child(diffView.composer(self, t)))
      .child(narrowSingle
        ? (self.narrowInboxView === "detail" && selectedItem ? buildDetailPane() : buildListPane())
        : shell.splitPanes("markr-inbox-panes", [
            {
              size: listSize,
              min: listMin,
              max: PANE.inboxListMax,
              content: buildListPane(),
            },
            {
              flex: true,
              min: detailMin,
              content: buildDetailPane(),
            },
          ], (sizesArr, c) => {
            if (Array.isArray(sizesArr) && sizesArr[0] >= listMin) {
              savePaneWidths(self, { inboxList: Math.round(sizesArr[0]) });
            }
            c.notify();
          }));
  }

  return { render, collectThreads };
}
