import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, h_resizable, resizable_panel, Input, InputState, Textarea, TextareaState, TextView,
  Scrollbar, ScrollHandle, Select, Popup, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { branchRows, keyCommand, shortcuts, headings, textHits, reviewFiles, revision, locateLines,
  diffLayout, codeText, displayRuns, fragments } from "./model.js";
import { binding, keyLabel, shortcutKey, shortcutLabel, shortcutConflict, editHostKey } from "./model.js";
import { agents, appHome, checking, closeOverlay, exec, focused, hc, layout, panes, pickFiles,
  pickFolder, props, run, settings, spaces, terminals, theme, window, watchFolder, home,
  terminalRows, nextCommand, openOverlay, notify, keys, shared, readTextFile, writeTextFile } from "herdr";
import { sessionTree, selectedAgent, captureQuote, sameAgent, agentRef, associations, cleanQuote, formatPromptSnippet } from "./model.js";
import { browseFiles, compareBy, conversation, diffRows, feedback, fileName, fileNote, lineAnchor, locate, markdown, markdownAnchor,
  pageBlocks, scopeKey, selectionIn, spaceContext, stamps, totals, watched } from "./model.js";
import { createMarkrUI, SPACE, BRANCH_PAGE, EAGER_DIFF_LIMIT, countField, hostShortcuts, localDate, agentName, sessionName, sessionLabel, sendable, sizes as uiSizes } from "./ui/index.js";

const node = (root, id) => root?.id === id ? root :
  root?.children?.map(child => node(child, id)).find(Boolean);
const current = () => spaceContext(spaces().find(s => s.active), focused(), panes(), agents(), terminals());
const contextKey = c => JSON.stringify([c?.id, c?.terminal, c?.folders, ...(c?.names || [])]);
const pinKey = space => "repositories-v1:" + space;
const keysPath=()=>appHome()+"/keys.json";
const sizes = () => uiSizes(typeof settings === "function" ? settings : () => ({}));
function selectionTipWidth(sz, hint) {
  const annotateText = Math.ceil(sz.sm * 4.4);
  const quickText = Math.ceil(sz.xs * 6.8);
  const hintText = hint
    ? 4 + Math.ceil([...hint].reduce((w, ch) => w + (/[^\x00-\x7f]/.test(ch) ? sz.xs * 0.9 : sz.xs * 0.6), 0))
    : 0;
  return Math.min(420, 110 + annotateText + quickText + hintText);
}
const noteKey = key => "notes-v1:" + key;
function sessionChoice() {
  const f = focused();
  const address = f?.shown || f?.agent || f?.terminal;
  if (!address || address.includes("/")) return;
  const selection = f.selection || terminals().find(t => t.address === address)?.selection;
  if (!selection || !spaces().some(s => s.active && s.id === f.space && !s.machine)) return;
  return selectedAgent(current(), {...f,selection}, []);
}
const selectionKey = target => target && JSON.stringify([target.agent, target.selection.start, target.selection.end]);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);
const sessionKey = id => scopeKey(id,sessionTree());
const palette = t => [t.surface,t.foreground,t.muted,t.raised,t.accent].map(s => s.slice(0,7));
function buildUI() {
  return createMarkrUI({
    div: typeof div !== "undefined" ? div : undefined,
    svg: typeof svg !== "undefined" ? svg : undefined,
    image: typeof image !== "undefined" ? image : undefined,
    h_flex: typeof h_flex !== "undefined" ? h_flex : undefined,
    v_flex: typeof v_flex !== "undefined" ? v_flex : undefined,
    h_resizable: typeof h_resizable === "function" ? h_resizable : null,
    resizable_panel: typeof resizable_panel === "function" ? resizable_panel : null,
    Input: typeof Input !== "undefined" ? Input : undefined,
    Textarea: typeof Textarea !== "undefined" ? Textarea : undefined,
    TextView: typeof TextView !== "undefined" ? TextView : undefined,
    Scrollbar: typeof Scrollbar !== "undefined" ? Scrollbar : undefined,
    Select: typeof Select !== "undefined" ? Select : undefined,
    Popup: typeof Popup !== "undefined" ? Popup : undefined,
    v_virtual_list: typeof v_virtual_list !== "undefined" ? v_virtual_list : undefined,
    settings: typeof settings === "function" ? settings : () => ({}),
    window: typeof window === "function" ? window : () => ({}),
    reducedMotion: () => Boolean(Markr.reducedMotion),
    run: typeof run === "function" ? run : () => {},
    props: typeof props === "function" ? props : () => null,
    closeOverlay: typeof closeOverlay === "function" ? closeOverlay : () => {},
    current, sameAgent, agentRef, fileName, scopeKey, revision, totals,
    read, saveSort, noteKey, associations, branchRows,
    codeText, displayRuns, fragments, locate, markdown, markdownAnchor,
    pageBlocks, selectionIn, stamps, fileNote, palette,
    binding, keyLabel, shortcuts, sessionChoice, selectionKey, cleanQuote,
  });
}
// Herdr keeps appHome on Windows but passes command arguments to WSL unchanged.
class HelperError extends Error {}

let guestHome;
function linuxAppHome(host, distro) {
  if (guestHome?.host === host && guestHome.distro === distro) return guestHome.path;
  const entry = {host, distro};
  guestHome = entry;
  entry.path = convertAppHome(host).catch(() => {
    if (guestHome === entry) guestHome = null;
    throw new HelperError("Cannot convert the Herdr folder for WSL. Check wslpath and the Windows drive mount.");
  });
  return entry.path;
}

async function convertAppHome(host) {
  const result = await exec("wslpath", ["-u", host], {timeout:5000});
  const path = result.stdout.replace(/\r?\n$/, "");
  if (result.code || !path.startsWith("/") || /[\r\n\0]/.test(path)) throw new Error();
  return path;
}
function replyHelper(mode, path) {
  if (mode === "skill") return null;
  if (mode === "cli") return "markr";
  if (mode === "local") return "~/.local/bin/markr";
  const prefix = typeof home === "function" && home()+"/";
  const relative = prefix && path.startsWith(prefix);
  const file = relative ? path.slice(prefix.length) : path;
  return "python3 -I -B " + (relative ? "~/" : "") + "'" + file.replace(/'/g, "'\\''") + "'";
}
const localNote = ({agentReplies, key, reviewRevision, sessionTitle, ...note}) => note;
const dock = root => {
  const stack = node(root, "review-body");
  if (stack?.type === "stack" && stack.children?.some(c => c.id === "main")
    && stack.children.some(c => c.id === "review" && c.content?.mod === "markr"
      && c.content?.props?.role === "panel")) return stack;
};

function toggleReview(stack = dock(layout())) {
  if (stack) run("layout.select", {stack:stack.id, child:stack.active==="review" ? "main" : "review"});
  else run("mod.open", {name:"markr"});
}

// Herdr only delivers mod commands to visible copies. The button must stay
// outside the review stack so it can receive the shortcut in both directions.
function hasToggle(root) {
  if (!root || root.hidden || root.id==="review-body") return false;
  if (root.content?.mod==="markr" && root.content.props?.role==="toggle") return true;
  return root.children?.some(child=>(root.type!=="stack" || child.id===root.active) && hasToggle(child));
}

function editToggleOverrides(text,prior,next) {
  const data=JSON.parse(text);
  const name=typeof shared==="function" && shared("layout");
  const root=name && layout();
  const active=dock(root) && hasToggle(root) ? "layout:"+name : null;
  // Keep the global mod.open fallback. Move only matching Markr overrides,
  // including when the shortcut is changed from a different layout.
  const paired=Object.keys(data).filter(s=>s.startsWith("layout:") && prior && data[s][prior]==="markr.toggle");
  for (const section of paired) text=editHostKey(text,section,prior,next,"markr.toggle");
  if (next && active && !paired.includes(active)) text=editHostKey(text,active,"",next,"markr.toggle");
  return text;
}

const statusChanged = "Not sent. The agent changed state. Check the original session and try again.";
const unavailableThread = "Thread closed or removed. Copy your draft before canceling.";
const noReceipt = "Delivery was not confirmed. Check the original agent before retrying.";

function sendFailure(code) {
  switch (code) {
    case 3: case 11: return "Not sent. The original session ended or is unavailable. You can copy the note.";
    case 7: return "Not sent. Check the selected agent in Herdr.";
    case 9: return "Not sent. The agent is blocked. Answer its question before sending.";
    case 10: return statusChanged;
    default: return noReceipt + (Number.isInteger(code) ? " (hc exit " + code + ")" : "");
  }
}

function sendArgs(recipient,status,message) {
  const terminal = terminals().find(t=>t.address===recipient.address);
  if (recipient.created && recipient.created!==terminal?.created_ms) return;
  const reported = terminal?.report?.state ?? terminal?.status;
  if (terminal?.state === "finished" || (terminal?.report?.app && terminal.report.app !== recipient.app)) return;
  // Herdr shows a seen "done" turn as idle. Core rejects --if idle for that
  // turn and has no --if done. Plain send still refuses a blocked terminal.
  if (status==="idle" && reported==="done" && terminal?.state==="live" &&
      (terminal.report?.app || terminal.agent) === recipient.app && recipient.app &&
      ["idle","done"].includes(terminal.status)) return ["send",recipient.address,message];
  if (reported && reported!==status) return;
  return ["send","--if",status,recipient.address,message];
}

async function deliver(recipient,status,message) {
  const args=sendArgs(recipient,status,message);
  if (!args) return statusChanged;
  const result=await hc(args);
  return result.code===0 ? null : sendFailure(result.code);
}

async function shareThreads(scope,recipient,selected,extra={}) {
  const data=await request({action:"threads",scope,recipient,share:selected.map(localNote),...extra});
  if (selected.some(n=>!/^[A-Z2-9]{10}$/.test(data.threads[n.id]?.code))) throw new Error("Missing thread code.");
  return data;
}

function placement(position,width,height,anchor=null) {
  const view = globalThis.window?.viewport_size?.();
  const zoom = Number(settings().zoom) || 1;
  if (view) {
    width = Math.min(width, Math.max(1, (view.width - 16)/zoom));
    height = Math.min(height, Math.max(1, (view.height - 16)/zoom));
  }
  if (!position) return {width,height};
  const x = anchor?.at ? anchor.at.x : position.x - 20*zoom;
  const above = anchor?.at
    ? anchor.at.y + (anchor.height - height)*zoom
    : position.y - (height + 10)*zoom;
  const below = anchor?.at ? anchor.at.y : position.y + 14*zoom;
  const y = above >= 8 ? above : below;
  return {width,height,at:{
    x:Math.max(8,Math.min(x,(view?.width ?? Infinity)-width*zoom-8)),
    y:Math.max(8,Math.min(y,(view?.height ?? Infinity)-height*zoom-8))
  }};
}

function annotationReveal(tip,editor) {
  const prompt=tip?.bounds;
  if (!tip?.animate || !prompt?.at || !editor.at) return;
  const zoom=Number(settings().zoom) || 1;
  const {width,height}=prompt;
  const rawX=(prompt.at.x-editor.at.x)/zoom,rawY=(prompt.at.y-editor.at.y)/zoom;
  // When the popup has to flip away from the button, don't animate from a false origin.
  if (rawX<-0.5 || rawY<-0.5 || rawX+width>editor.width+0.5 || rawY+height>editor.height+0.5) return;
  const x=Math.max(0,rawX),y=Math.max(0,rawY);
  return {start:{x,y,width,height},end:{x:0,y:0,width:editor.width,height:editor.height},hint:tip.hint};
}

function read(key, fallback) {
  const value = localStorage.getItem(key);
  if (value == null) return fallback;
  try { return JSON.parse(value); }
  catch { return fallback; }
}

function savedSort(table,fields,fallback) {
  const sort=checking() ? null : read("sort-v1:"+table,null);
  return fields.includes(sort?.field) && typeof sort.descending==="boolean" ? sort : fallback;
}

function saveSort(table,field,descending) {
  const sort={field,descending};
  localStorage.setItem("sort-v1:"+table,JSON.stringify(sort));
  return sort;
}

async function request(args) {
  const payload = JSON.stringify(args);
  if (payload.length > 96000) throw new Error("Too much text. Share fewer open comments at a time.");
  const distro = window()?.platform === "windows" && settings()?.wsl;
  const base = distro ? await linuxAppHome(appHome(), distro) : appHome();
  const path = base + "/mods/markr/review.py";
  let result;
  try {
    result = await exec("python3", ["-I", "-B", path, payload], { timeout: 20000 });
  } catch (e) {
    if (/timed? out|timeout/i.test(e.message)) throw new HelperError("The Markr helper timed out. Check the result before retrying.");
    throw new HelperError("Cannot start python3. Check Python 3.9+ in "+(distro ? "the active WSL distribution." : "Herdr's command environment."));
  }
  if (result.code) {
    if (/can't open file|cannot open file/i.test(result.stderr))
      throw new HelperError("Python cannot open mods/markr/review.py. Check the installation folder and its permissions.");
    if (/_?sqlite3/i.test(result.stderr))
      throw new HelperError("Python cannot load SQLite. Install Python with sqlite3 support.");
    throw new HelperError("The Markr helper failed. Check the installed mod files and Python version.");
  }
  let output;
  try { output = JSON.parse(result.stdout); }
  catch { throw new HelperError("The Markr helper returned an invalid response. Check the installed mod files."); }
  if (output.error) throw new HelperError(output.error);
  if (args.share) output.helper = replyHelper(output.replyMode, path);
  return output;
}

export default class Markr extends View {
  static pending = [];
  static postAttempts = new Set();
  static hosts = new Set();
  static promptDrafts = new Map();
  static pasteQueue = [];
  static pasteRunning = false;
  static pasteLastWritten = null;
  static pasteSavedClip = undefined;
  static reducedMotion = false;
  static motionChecked = false;

  static liveHost() {
    let fallback = null;
    for (const host of Markr.hosts) {
      if (!host?.hostCx) continue;
      if (host.toggle) return host;
      fallback ||= host;
    }
    return fallback;
  }

  init(initial, cx) {
    const p = props() ?? initial;
    this.toggle = p?.role === "toggle";
    this.docked = p?.role === "panel";
    if (!Markr.motionChecked && !checking() && window()?.platform === "macos") {
      Markr.motionChecked = true;
      cx.spawn?.(async c => {
        try {
          const r = await exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", 'ObjC.import("AppKit")',
            "-e", "$.NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion"], { timeout: 1200 });
          const next = r.code === 0 && r.stdout.trim() === "true";
          if (next !== Markr.reducedMotion) { Markr.reducedMotion = next; c.notify(); }
        } catch {}
      });
    }
    if (p?.overlay && (p.role === "annotation" || p.role === "selection-tip")) {
      this.overlay = p.overlay;
      if (p.role === "annotation" && Markr.popup?.token === p.token) {
        this.popup = Markr.popup;
        this.mac = window()?.platform === "macos";
        this.promptListOpen = false;
        const promptShortcut = this.mac ? "⌘⇧Enter" : "Ctrl+Shift+Enter";
        const sendShortcut = this.mac ? "⌘Enter" : "Ctrl+Enter";
        const targetAgent = current()?.agents.find(a => sameAgent(a, this.popup.note?.source));
        const placeholder = targetAgent?.status === "working"
          ? `Write a comment… (${promptShortcut} queues safely in prompt)`
          : targetAgent && sendable(targetAgent.status)
            ? `Write a comment… (${promptShortcut} adds to prompt, ${sendShortcut} sends)`
            : `Write a comment… (${promptShortcut} adds to prompt)`;
        this.comment = TextareaState.new({ rows: 3, placeholder });
        if (this.popup.preset) this.comment.set_value(this.popup.preset);
        this.comment.on?.("focus", (_, c) => { this.typing = "annotation"; c.notify(); });
        this.comment.on?.("blur", (_, c) => { if (this.typing === "annotation") { this.typing = null; c.notify(); } });
        this.comment.on("change",(_,c)=>c.notify());
        this.comment.on("submit",(e,c)=>{
          if (e.secondary && e.shift) this.appendToPrompt(c);
          else if (e.secondary && !e.shift) this.submitSelection(c);
        });
        cx.timer.after(1,()=>{if (this.popup===Markr.popup) this.comment.focus();});
      } else if (p.role === "selection-tip" && Markr.tip?.token === p.token) {
        this.tip = Markr.tip;
        this.listenForCommands(cx);
      } else {
        this.redirect = true;
        cx.timer.after(1,()=>closeOverlay(this.overlay));
      }
      return;
    }
    if (!checking() && p?.overlay && dock(layout())) {
      this.redirect = true;
      cx.timer.after(1, () => {
        const stack=dock(layout());
        if (stack) toggleReview(stack);
        closeOverlay(p.overlay);
      });
      return;
    }
    this.hostCx = cx;
    Markr.hosts.add(this);
    if (this.toggle) {
      this.pasteCommandListener = !checking() && typeof nextCommand === "function" && typeof cx.spawn === "function" && typeof cx.sleep === "function";
      this.listenForCommands(cx);
      return;
    }
    this.trees = [];
    this.watch = new Map();
    this.notes = [];
    this.sessions = sessionTree();
    this.sendErrors = new Map();
    this.reviewed = new Map();
    this.catalogs = new Map();
    this.branchCache = new Map();
    this.previews = new Map();
    this.cacheEpoch = 0;
    this.drafts = new Map();
    this.lastTree = new Map();
    this.positions = new Map();
    this.expanded = new Set();
    this.watchers = new Map();
    this.blockedWatches = new Set();
    this.dirty = new Set();
    this.mailDirty = false;
    this.attachments = new Map();
    this.previous = new Map();
    this.assigned = new Map();
    this.measurements = new Map();
    this.tableSort = savedSort("worktrees",["branch","name","review","updated","modified","bytes","agent","created"],{});
    this.branchSort = savedSort("branches",["name","remote","worktree","files","add","delete","ahead","behind","updated"],{field:"updated",descending:true});
    this.noteSort = savedSort("notes",["created","activity"],{field:"activity",descending:true});
    this.foldedNotes = new Set();
    this.repositories = [];
    this.pinned = [];
    this.suggestions = [];
    this.missing = [];
    this.bases = checking() ? [] : read("bases-v1", []);
    this.scope = null;
    this.epoch = this.ticket = 0;
    this.noteInput = TextareaState.new({ rows: 3, placeholder: "Leave a local comment…" });
    this.replyInput = TextareaState.new({ rows: 2, placeholder: "Write a reply…" });
    this.comment = this.noteInput;
    this._commentEmpty = true;
    this.base = InputState.new({ placeholder: "Filter branches or type a ref…" });
    this.base.on("change", (_, c) => {
      this.baseIndex = 0;
      this.baseScroll?.scroll_to_item?.(0, "top");
      c.notify();
    });
    this.base.on("submit", (_, c) => {
      if (this.topPopover === "base") this.activateBaseItem(c, this.baseIndex);
      else this.changeBase(c);
    });
    this.contextSearch = InputState.new({ placeholder: "Search worktrees, branches, plans…" });
    this.contextSearch.on("change", (_, c) => {
      this.contextIndex = 0;
      this.contextScroll?.scroll_to_item?.(0, "top");
      c.notify();
    });
    this.contextSearch.on("submit", (e, c) => this.activateContextItem(c, this.contextIndex, Boolean(e?.secondary)));
    this.scroll = VirtualListScrollHandle.new();
    this.fileScroll = VirtualListScrollHandle.new();
    this.contextScroll = VirtualListScrollHandle.new();
    this.baseScroll = VirtualListScrollHandle.new();
    this.handle = cx.focus_handle?.();
    this.menuFocus = cx.focus_handle?.();
    this.triggerFocus = cx.focus_handle?.();
    this.selectHandles = new Map();
    for (const id of ["notes-order", "shortcuts", "cache"]) {
      const h = cx.focus_handle?.();
      if (h) this.selectHandles.set(id, h);
    }
    this.docScroll = typeof ScrollHandle === "undefined" ? null : ScrollHandle.new();
    this.diffScroll = typeof ScrollHandle === "undefined" ? null : ScrollHandle.new();
    this.findingScroll = typeof ScrollHandle === "undefined" ? null : ScrollHandle.new();
    this.notesScroll = typeof ScrollHandle === "undefined" ? null : ScrollHandle.new();
    this.repliesScroll = typeof ScrollHandle === "undefined" ? null : ScrollHandle.new();
    this.hoverRow = null;
    this.eagerRowMap = null;
    this.commitsLoading = false;
    this.responsesCache = null;
    this.planApprovedStamp = undefined;
    this.gitBusy = false;
    this.inlineThreads = new Set();
    this.inlineEdit = false;
    this.editOrigin = "inline";
    this.filesOpen = true;
    this.inspectorOpen = false;
    this.inspectorTab = "threads";
    this.inspectorScope = "all";
    this.inspectorShowResolved = false;
    this.autoOpenedScopes = new Set();
    this.filtersOpen = false;
    this.diffOptionsOpen = false;
    this.topPopover = null;
    this.contextTab = "worktrees";
    this.contextIndex = 0;
    this.baseIndex = 0;
    this.contextChipWidth = 0;
    this.popoverRepoRoot = null;
    this.popoverBranchState = null;
    this.popoverBranchSeq = 0;
    this.closedGroups = new Set();
    this.activeGroup = null;
    this.fileFoldExpanded = false;
    this.tokenCache = null;
    this.minimapCache = null;
    this.flashRow = null;
    this.hunkHud = null;
    this._flashSeq = 0;
    this.inboxFilter = "open";
    this.inboxKind = "all";
    this.inboxAgentsOpen = false;
    this.selectedInboxId = null;
    this.selectedRepoRoot = null;
    this.confirmInterrupt = false;
    this.paneWidths = checking() ? {} : read("pane-widths-v2", {});
    this.commitInput = InputState.new({placeholder:"Commit message…"});
    this.commitInput.on("change",(_,c)=>c.notify());
    this.commitInput.on("submit",(_,c)=>this.commitStaged(c));
    this.choiceScroll = VirtualListScrollHandle.new();
    this.picker = InputState.new({placeholder:"Search"});
    this.find = InputState.new({placeholder:"Find text"});
    this.patterns = InputState.new({placeholder:"*.g.dart, generated/, .cache/"});
    this.patterns.on("change",(_,c)=>{
      if (this.tool==="settings") this.fileOptions({patterns:this.patterns.value().trim()});
      c.notify();
    });
    this.picker.on("change",(_,c)=>{ this.pickIndex=0; this.choiceScroll.scroll_to_item(0,"top"); c.notify(); });
    this.picker.on("submit",(_,c)=>this.pick(c));
    this.find.on("change",(_,c)=>this.findNext(c,0));
    this.find.on("submit",(e,c)=>this.findNext(c,e.shift ? -1 : 1));
    for (const input of [this.noteInput,this.replyInput]) {
      input.on?.("focus",(_,c)=>{this.typing="comment";c.notify();});
      input.on?.("blur",(_,c)=>{if (this.typing==="comment") {this.typing=null;c.notify();}});
      input.on?.("change",(_,c)=>{
        if (input!==this.comment || !this.edit) return;
        this.storeDraft();
        const isEmpty = !input.value().trim();
        const toggled = isEmpty !== this._commentEmpty;
        this._commentEmpty = isEmpty;
        if (toggled || this.tree?.session || this.edit.replyTo) c.notify();
      });
      input.on?.("submit",(e,c)=>{
        if (input===this.comment && e.secondary && !e.shift && this.edit) this.submitComment(c);
        c.notify();
      });
    }
    this.filter = {sort:"path", closed:new Set(), ...(checking() ? {} : read("file-options-v1", {}))};
    this.mac=window()?.platform==="macos";
    this.keyStore="shortcuts-v1:"+(this.mac?"mac":"other");
    this.bindings=checking() ? {} : read(this.keyStore,{});
    this.search = InputState.new({placeholder:"Search files"});
    this.branchSearch = InputState.new({placeholder:"Search branches"});
    this.newBranch = InputState.new({placeholder:"New local branch"});
    this.newBranch.on("change",(_,c)=>{if(this.workJob) this.workJob.confirm=null;c.notify();});
    this.branchSearch.on("change",(_,c)=>{
      const b=this.branches;
      if (!b || this.mode!=="branches" || b.query===this.branchSearch.value()) return;
      b.query=this.branchSearch.value();
      this.pageBranches(c,0);
      c.notify();
    });
    this.branchSearch.on("submit",(_,c)=>{
      const b=this.branches;
      if (this.mode==="branches" && b?.items?.length) {
        const row=b.items.slice(b.offset,b.offset+BRANCH_PAGE).find(r=>r.ref!==b.base?.ref);
        if (row) this.reviewBranch(c,row);
      }
    });
    for (const name of ["base","contextSearch","search","picker","find","patterns","branchSearch","newBranch","commitInput"]) {
      this[name].on?.("focus",(_,c)=>{this.typing=name;c.notify();});
      this[name].on?.("blur",(_,c)=>{if (this.typing===name) {this.typing=null;c.notify();}});
    }
    this.search.on("change", (_, c) => {
      this.fileOptions({ query:this.search.value() });
      c.notify();
    });
    this.search.on("submit", (_, c) => {
      const match = this.tree && this.browser().rows.find(row => row.file);
      if (match && !this.edit) {
        this.search.blur();
        this.open(match.file,c);
        c.notify();
      }
    });
    this.docs = new Map();
    if (checking()) return;
    this.setupKeys(cx);
    cx.timer.every(1200, c => {
      if (!this.visible() || !window()?.active) {
        this.cancelQueue();
        if (this.watchers.size || this.trees.length) this.catchUp = true;
        this.stopWatching();
        return;
      }
      this.listen(c);
      if (this.queued) this.checkQueue(c);
      if (this.updating || this.sending || this.mode === "handoff") return;
      if (this.mailDirty && !this.findings?.loading && (!this.fetching || this.fetching !== this.scope)
          && !(this.mode === "inbox" && this.inbox?.loading)) {
        this.mailDirty = false;
        if (this.mode==="inbox") this.showInbox(c);
        if (this.findings) this.loadFindings(c);
        this.refreshReplies(c);
      }
      if (this.busy || this.edit || this.mode || this.tool || this.loading || this.filter.manual || this.tree?.commit || this.tree?.layer) return;
      const now = Date.now();
      if (this.tree?.kind && (this.catchUp || this.dirty.has(this.tree.root))) {
        this.catchUp=false;
        this.compare(c,this.tree.kind,this.tree.round,true);
      } else if (this.catchUp) {
        this.catchUp = false;
        this.scan(c, true);
      } else if (this.dirty.size && now >= this.retryAt) this.scan(c, false, true);
      else if (this.blockedWatches.size && now >= this.pollAt) {
        this.refreshReplies(c);
        this.scan(c, false);
      }
    });
  }

  setupKeys(cx) {
    if (!this.handle) return;
    if (typeof nextCommand === "function") cx.spawn(async c=>{
      for (;;) {
        const name = await nextCommand();
        if (name==="focus") this.handle.focus();
        else if (name==="annotate" && !dock(layout())) this.annotate(c);
        c.notify();
      }
    });
    const mod = window()?.platform==="macos" ? "cmd-" : "ctrl-";
    const list = [["p","files"],["shift-p","actions"],["f","find"],["escape","escape"]];
    if (!Markr.keysInstalled && cx.bind_keys) {
      cx.bind_keys(list.map(([k,a])=>({keystroke:k==="escape"?k:mod+k,action:"markr_"+a,context:"MarkrReview"})));
      Markr.keysInstalled = true;
    }
  }

  shortcut(id) {
    return shortcutLabel(id,this.mac,this.bindings,this.filter.shortcuts);
  }

  keyHint(id) {
    const key=this.shortcut(id);
    return key ? " ("+key+")" : "";
  }

  openShortcuts(cx) {
    this.tool="settings";
    this.patterns.blur();
    this.handle.focus();
    this.recording=null;
    this.hostKeys=null;
    this.keyError=null;
    this.keyPage=true;
    const request=this.keyRequest={};
    if (checking()) return;
    cx.spawn(async c=>{
      try {
        const text=await readTextFile(keysPath());
        if (!this.keyPage || request!==this.keyRequest) return;
        const data=JSON.parse(text);
        const section=v=>v && typeof v==="object" && !Array.isArray(v);
        if (!section(data) || !Object.values(data).every(section)) throw Error();
        const found={};
        for (const [id,{section,action}] of Object.entries(hostShortcuts)) {
          const matches=Object.entries(data[section] || {}).filter(([,v])=>v===action ||
            (id==="toggle" && (v==="markr.toggle" || (v?.command==="mod.open" && v.args?.name==="markr"))));
          found[id]=matches.length>1 ? null : matches[0]?.[0] || "";
        }
        this.hostKeys={...found,text,used:Object.values(data).flatMap(s=>Object.keys(s).map(keys=>({keys})))};
      } catch {
        if (request===this.keyRequest) this.keyError="Cannot read Herdr shortcuts. Check keys.json and reopen this page.";
      }
      c.notify();
    });
  }

  startRecording(id,key) {
    if (this.tool!=="settings" || this.recording?.busy || id==="escape" || id==="save") return;
    this.patterns.blur();
    this.handle.focus();
    this.recording={id};
    if (key!==undefined) this.proposeKey(key);
  }

  proposeKey(key) {
    const r=this.recording;
    r.key=key;
    const host=typeof keys==="function" ? keys() : [];
    r.error=shortcutConflict(r.id,key,this.mac,this.bindings,host.concat(this.hostKeys?.used || []));
  }

  saveRecording(cx) {
    const r=this.recording;
    if (!r || r.busy || r.key===undefined || r.error || checking()) return;
    this.proposeKey(r.key);
    if (r.error) return;
    if (hostShortcuts[r.id]) return this.saveHostKey(cx,r);
    const next={...this.bindings,[r.id]:r.key};
    if (r.key===binding(r.id,this.mac)) delete next[r.id];
    localStorage.setItem(this.keyStore,JSON.stringify(next));
    this.bindings=next;
    this.recording=null;
  }

  saveHostKey(cx,r) {
    const snapshot=this.hostKeys;
    if (!snapshot || snapshot[r.id]==null || !this.keyPage || checking()) return;
    const {section,action}=hostShortcuts[r.id];
    let formatted;
    try {
      formatted=editHostKey(snapshot.text,section,snapshot[r.id],r.key,action);
      if (r.id==="toggle") formatted=editToggleOverrides(formatted,snapshot.toggle,r.key);
      JSON.parse(formatted);
    } catch {
      r.error="Cannot safely edit this shortcut. Check keys.json for duplicate bindings.";
      return;
    }
    r.busy=true;
    cx.spawn(async c=>{
      try {
        await writeTextFile(keysPath(),formatted,snapshot.text);
        if (this.recording===r) this.openShortcuts(c);
      } catch {
        r.busy=false;
        r.error="Could not save. Herdr shortcuts may have changed. Reopen this page to reload them.";
      }
      c.notify();
    });
  }

  keys(el) {
    el.track_focus(this.handle).on_key_down((e,cx)=>{
      if (this.recording && this.tool==="settings" && this.handle.is_focused()) {
        cx.stop_propagation();
        if (this.recording.busy || e.is_held) return;
        const key=shortcutKey(e);
        if (key==="escape") this.recording=null;
        else if (key) this.proposeKey(key);
        cx.notify();
        return;
      }
      const typing=this.typing || (!this.handle.is_focused() ? "field" : null);
      if (this.topPopover === "context") {
        if (e.key === "tab") {
          this.contextTab = this.contextTab === "worktrees" ? "branches" : "worktrees";
          this.contextIndex = 0;
          this.contextScroll?.scroll_to_item?.(0, "top");
          if (this.contextTab === "branches") this.loadPopoverBranches(cx, this.popoverRepoRoot, false);
          this.contextSearch?.focus?.();
          cx.stop_propagation();
          cx.notify();
          return;
        }
        if (["up", "down"].includes(e.key)) {
          const items = this.contextItems(current());
          const selectable = items.map((it, idx) => (!it.header ? idx : -1)).filter(idx => idx >= 0);
          if (selectable.length) {
            const curPos = selectable.indexOf(this.contextIndex);
            const nextPos = curPos < 0
              ? (e.key === "up" ? selectable.length - 1 : 0)
              : (curPos + (e.key === "up" ? -1 : 1) + selectable.length) % selectable.length;
            this.contextIndex = selectable[nextPos];
            this.contextScroll?.scroll_to_item?.(this.contextIndex, "center");
          }
          cx.stop_propagation();
          cx.notify();
          return;
        }
        if (e.key === "enter" && !this.typing) {
          this.activateContextItem(cx, this.contextIndex, Boolean(e.modifiers?.platform || e.modifiers?.control));
          cx.stop_propagation();
          cx.notify();
          return;
        }
      }
      if (this.topPopover === "base") {
        if (e.key === "tab") {
          const tr = this.tree && !this.tree.session ? this.tree : this.filesTarget();
          const subView = Boolean(tr && (tr.layer || (tr.commit && !tr.ref) || tr.kind));
          if (!subView) this.base?.focus?.();
          cx.stop_propagation();
          return;
        }
        if (["up", "down"].includes(e.key)) {
          const items = this.baseItems();
          const selectable = items.map((it, idx) => (!it.header ? idx : -1)).filter(idx => idx >= 0);
          if (selectable.length) {
            const curPos = selectable.indexOf(this.baseIndex);
            const nextPos = curPos < 0
              ? (e.key === "up" ? selectable.length - 1 : 0)
              : (curPos + (e.key === "up" ? -1 : 1) + selectable.length) % selectable.length;
            this.baseIndex = selectable[nextPos];
            this.baseScroll?.scroll_to_item?.(this.baseIndex, "center");
          }
          cx.stop_propagation();
          cx.notify();
          return;
        }
        if (e.key === "enter" && !this.typing) {
          this.activateBaseItem(cx, this.baseIndex);
          cx.stop_propagation();
          cx.notify();
          return;
        }
      }
      if (e.key === "tab" && ((this.tool && this.tool !== "settings") || this.mode === "base")) {
        (this.mode === "base" ? this.base : this.picker)?.focus?.();
        cx.stop_propagation();
        return;
      }
      if (typing==="picker" && ["up","down"].includes(e.key)) {
        const len=this.choices().length;
        if (len) {
          this.pickIndex=(this.pickIndex+(e.key==="up"?-1:1)+len)%len;
          this.choiceScroll.scroll_to_item(this.pickIndex,"center");
        }
      } else if (!typing && !this.edit && !this.topPopover && !this.tool && this.mode === "inbox" &&
          e.key === "r" && !e.modifiers?.platform && !e.modifiers?.control && !e.modifiers?.alt && !e.modifiers?.shift) {
        if (!this.startSelectedInboxReply(cx)) return;
      } else {
        const name=keyCommand(e,typing,this.mac,this.filter.shortcuts,this.bindings);
        if (!name || !this.command(name,cx)) return;
      }
      cx.stop_propagation();
      cx.notify();
    });
    if (this.filter.shortcuts!=="off" && !this.typing && !this.edit && !this.mode && !this.tool && !this.topPopover) {
      el.key_context("MarkrReview");
      for (const name of ["files","actions","find","escape"])
        el.on_action("markr_"+name,(_,cx)=>{
          const key=binding(name,this.mac);
          const action=shortcuts.find(([id])=>binding(id,this.mac,this.bindings,this.filter.shortcuts)===key);
          if (action && !this.typing && this.handle.is_focused() && this.command(action[0],cx)) { cx.stop_propagation(); cx.notify(); }
        });
    }
    return el;
  }

  selectHandle(id) {
    if (!id || id === "file-role") return this.triggerFocus;
    return this.selectHandles?.get(id) || this.triggerFocus;
  }

  dismiss(cx) {
    if (this.openMenu) {this.openMenu=null;this.handle?.focus();return;}
    if (this.deleting || this.forgetResponse || this.confirmInterrupt) {
      this.deleting = this.forgetResponse = null;
      this.confirmInterrupt = false;
      this.handle?.focus();
      return;
    }
    if (this.sending || this.updating || (this.mode==="post" && this.post?.busy) || (this.mode==="manage" && this.busy)) return;
    if (this.keyPage) {
      if (this.recording?.busy) return;
      if (this.recording) this.recording=null;
      else this.closeShortcuts();
      this.handle.focus();
      return;
    }
    if (this.edit) this.capture();
    else if (this.topPopover) { this.closeTopPopover(cx); return; }
    else if (this.tool) this.tool=null;
    else if (this.diffOptionsOpen) this.diffOptionsOpen=false;
    else if (this.filtersOpen) this.filtersOpen=false;
    else if (this.mode==="notes" || (this.tree?.session && !this.mode && !this.thread)) {
      if (this.response && !this.mode) this.selectTree(this.sessions,cx);
      else this.backFromNotes(cx);
    }
    else if (this.findOpen) {this.findOpen=false;this.hit=null;}
    else if (this.typing==="search") {
      this.search.set_value("");
      this.fileOptions({query:""});
    } else if (this.mode) {this.mode=null;this.queued=null;this.measuring=null;}
    else if (this.thread || this.selection) this.thread=this.selection=null;
    else {this.leave();return;}
    this.handle.focus();
  }

  commandRequirement(id) {
    const files = Boolean(this.tree && !this.tree.session);
    const gitTree = Boolean(files && !this.tree.plan && !this.tree.commit && !this.tree.layer);
    if (["files","next","prev","milestone"].includes(id) && !files) return "Requires a repository";
    if (id==="sequence" && (!files || this.tree.plan)) return "Requires a Git diff";
    if (id==="rounds" && (!gitTree || this.tree.patch)) return "Requires a worktree";
    if ((id==="staged" || id==="unstaged") && (!files || this.tree.plan || this.tree.commit)) return "Requires a worktree";
    if (id==="outline" && !this.markdown) return "Requires Markdown preview";
    if (["associate","turn"].includes(id) && (!gitTree || this.tree.ref)) return "Requires a worktree";
    if (["history","range"].includes(id) && (!files || this.tree.plan || this.tree.commit || this.tree.patch || this.tree.error)) return "Requires a worktree";
    if (id==="share" && !this.notes.some(n=>!n.resolved)) return "No open comments";
    if (id==="previous" && !this.previous.has(this.space)) return "No previous worktree";
    if (id==="editor" && !this.file) return "Requires an open file";
    if (id==="stage" && (!this.file || !this.canGitWrite() || this.file.protected || this.file.status==="!" || this.response)) return "Requires a trackable file";
    if (["find","review","whole","comment","nextHunk","prevHunk"].includes(id) && !this.file) return "Requires an open file";
    if ((id==="nextHunk" || id==="prevHunk") && this.markdown) return "Requires diff view";
    return null;
  }

  command(name,cx) {
    if (name==="escape") { this.dismiss(cx); return true; }
    if (name==="save" && this.edit) {this.submitComment(cx);return true;}
    const topWorkspace = !this.mode || ["inbox","notes","worktrees","branches","pulls"].includes(this.mode);
    const globalCmd = ["actions","settings","help","inbox","patch","worktree"].includes(name);
    if (this.edit || this.sending || this.updating || this.tool) return false;
    if (this.mode && !(topWorkspace && globalCmd)) return false;
    if (name==="patch") {this.choose(cx,"patch");return true;}
    if (name==="worktree") {this.openTopPopover("context",cx);return true;}
    if (name==="sequence" && this.tree && !this.tree.session && !this.tree.plan) {this.continuous(cx);return true;}
    if (name==="rounds" && this.tree && !this.tree.session && !this.tree.commit && !this.tree.layer && !this.tree.patch) {
      this.mode="rounds";return true;
    }
    const files=this.tree && !this.tree.session;
    if (["files","next","prev"].includes(name) && !files) return false;
    if (name==="staged" || name==="unstaged") {
      if (!files || this.busy || this.tree.plan || this.tree.commit) return false;
      this.compareCommit(null,cx,{action:"layer",layer:name,head:this.tree.head,branch:this.tree.branch});
    } else if (["files","actions","help","outline","settings","worktree","associate","turn","history","range"].includes(name)) {
      if (name==="outline" && !this.markdown) return false;
      if (["associate","turn"].includes(name) && (!files || this.tree.plan || this.tree.commit || this.tree.layer || this.tree.ref || this.busy)) return false;
      if (["history","range"].includes(name) && (!files || this.tree.plan || this.tree.commit || this.tree.patch || this.tree.error || this.busy)) return false;
      if (name==="history" || name==="range") {this.rangeStart=null;this.listCommits(cx);}
      this.tool=name;
      this.pickIndex=0;
      this.picker.set_value("");
      if (name==="settings") this.patterns.set_value(this.filter.patterns || "");
      else cx.timer.after(1,()=>{if (this.tool===name) this.picker.focus();});
    } else if (name==="inbox") this.showInbox(cx);
    else if (name==="share" && this.notes.some(n=>!n.resolved)) this.handoff(cx);
    else if (name==="previous" && this.previous.has(this.space)) this.scan(cx,true,false,this.previous.get(this.space));
    else if (name==="milestone" && files) this.saveCheckpoint(cx,"review");
    else if (name==="editor" && this.file) this.openEditor(cx);
    else if (name==="thread") this.nextThread(cx);
    else if (name==="next" || name==="prev") {
      const { grouped, rows } = this.ui().reviewView.buildSourceControlRows(this, this.browser());
      const fileRows = rows.filter(r => r.file);
      if (!fileRows.length) return false;
      const at = fileRows.findIndex(r => r.file.path === this.file?.path && (!grouped || !this.activeGroup || r.group === this.activeGroup));
      const nextIdx = name === "next" ? (at + 1) % fileRows.length : (at <= 0 ? fileRows.length - 1 : at - 1);
      const target = fileRows[nextIdx];
      this.activeGroup = target.group || null;
      this.fileScroll.scroll_to_item(rows.indexOf(target), "center");
      this.open(target.file, cx);
    } else if (!this.file || this.loading) return false;
    else if (name==="find") {
      this.findOpen=true;
      this.findNext(cx,0);
      cx.timer.after(1,()=>{if(this.findOpen) this.find.focus();});
    } else if (name==="review") this.toggleReviewed(cx);
    else if (name==="stage") {
      if (!this.canGitWrite() || this.file.protected || this.file.status==="!" || this.response || this.gitBusy) return false;
      if (this.stageActionForFile(this.file) === "unstage") this.gitUnstage(cx, [this.file.path]);
      else this.gitStage(cx, [this.file.path]);
    }
    else if (name==="whole") this.compose(fileNote(),cx);
    else if (name==="comment") {
      if (this.selection) this.compose(this.selection,cx);
      else if (!this.markdown && this.cursor>=0) this.chooseLine(this.cursor,cx);
      else this.error="Select a passage or move to a change first.";
    } else if ((name==="nextHunk" || name==="prevHunk") && !this.markdown) {
      const changes=[];
      this.rows.forEach((r,i)=>{
        if ("+-".includes(r.kind) && !"+-".includes(this.rows[i-1]?.kind || "@")) changes.push(i);
      });
      if (!changes.length) return false;
      const next=name==="nextHunk" ? changes.find(i=>i>this.cursor) ?? changes[0] :
        [...changes].reverse().find(i=>i<this.cursor) ?? changes.at(-1);
      const hunkNum=changes.indexOf(next)+1;
      this.jump(next);
      this.flashDiffRow(next,cx,`Hunk ${hunkNum} / ${changes.length}`);
    } else return false;
    return true;
  }
  choices() {
    const query=this.picker.value().toLowerCase().trim();
    let items;
    if (this.tool==="files") items=this.files().map(file=>({name:file.path,file}));
    else if (this.tool==="worktree") items=this.repositories.flatMap(r=>r.worktrees.map(w=>({name:w.branch+" / "+w.root,root:w.root})));
    else if (this.tool==="outline") items=headings(this.preview.text);
    else if (this.tool==="history" || this.tool==="range") {
      if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(query)) return [{name:query,commit:query}];
      items=this.commits || [];
    }
    else if (this.tool==="turn" || this.tool==="associate") items=current().agents.map(agent=>({
      name:sessionLabel(agent)+" / "+agent.status+
        (this.tool==="associate" && this.assigned.get(JSON.stringify(agentRef(agent)))===this.tree.root ? " (unlink)" : ""),
      agent:agentRef(agent)}));
    else items=shortcuts
      .filter(([id])=>this.tool==="help" ? Boolean(this.shortcut(id)) : !["escape","save","actions"].includes(id))
      .map(([id,name])=>{
        const req = this.tool==="actions" ? this.commandRequirement(id) : null;
        return {name,id,key:this.shortcut(id),unavailable:Boolean(req),hint:req};
      });
    if (!query) return items;
    return items.filter(({name})=>{
      const s=name.toLowerCase();
      let from=0;
      for(const ch of query) {
        const pos=s.indexOf(ch,from);
        if (pos<0) return false;
        from=pos+1;
      }
      return true;
    });
  }

  pick(cx,index=this.pickIndex) {
    if (!this.tool || this.tool==="help") return;
    const item=this.choices()[index];
    if (!item) return;
    if (item.unavailable) {
      this.error = item.name + ": " + item.hint + ".";
      cx.notify();
      return;
    }
    const tool=this.tool;
    this.tool=null;
    this.picker.blur();
    this.handle?.focus();
    if (item.file) this.open(item.file,cx);
    else if (item.root) this.scan(cx,true,false,item.root);
    else if (item.commit && tool==="range") {
      if (this.rangeStart) this.compareCommit(null,cx,{action:"range",from:this.rangeStart,to:item.commit});
      else {
        this.rangeStart=item.commit;
        this.tool="range";this.picker.set_value("");this.pickIndex=0;
        cx.timer.after(1,()=>{if (this.tool==="range") this.picker.focus();});
      }
    }
    else if (item.commit) this.compareCommit(item.commit,cx);
    else if (item.agent && tool==="associate") {
      const key=JSON.stringify(item.agent);
      if (this.assigned.get(key)===this.tree.root) this.assigned.delete(key);
      else this.assigned.set(key,this.tree.root);
      this.storeLinks();
      this.showInbox(cx);
    } else if (item.agent) this.watchTurn(item.agent,cx);
    else if (item.id) {
      if (!this.command(item.id,cx)) this.error=item.name+" is unavailable in this view.";
    } else this.jumpText(item);
    cx.notify();
  }

  jump(index) {
    this.cursor=index;
    const layout=this.layoutRows();
    const pos=layout.positions.get(index) ?? index;
    if (layout.view.length<=EAGER_DIFF_LIMIT && this.diffScroll) {
      const itemPos = this.eagerRowMap?.[pos] ?? pos;
      this.diffScroll.scroll_to_item(itemPos);
    } else this.scroll.scroll_to_item(pos,"center");
  }

  flashDiffRow(index, cx, hudText = null) {
    const token = ++this._flashSeq;
    this.flashRow = { index, token };
    if (hudText) this.hunkHud = { text: hudText, token };
    cx?.timer?.after?.(460, c => {
      if (this.flashRow?.token === token) { this.flashRow = null; c.notify(); }
    });
    if (hudText) {
      cx?.timer?.after?.(1700, c => {
        if (this.hunkHud?.token === token) { this.hunkHud = null; c.notify(); }
      });
    }
    cx?.notify?.();
  }

  jumpToMinimap(rowIndex, cx, hudText = null) {
    if (rowIndex == null || rowIndex < 0 || rowIndex >= this.rows.length) return;
    this.jump(rowIndex);
    this.flashDiffRow(rowIndex, cx, hudText);
  }

  jumpText(hit) {
    this.hit=hit;
    this.page=pageBlocks(this.preview.text,this.preview.figures,hit.start);
    const i=this.page.findIndex(b=>b.start<=hit.start && hit.start<b.end);
    if (i>=0) this.docScroll?.scroll_to_item(i);
  }

  findNext(cx,dir) {
    if (!this.findOpen || !this.file) return;
    if (!dir) this.hits=textHits(this.rows,this.markdown ? this.preview.text : null,this.find.value());
    const len=this.hits.length;
    this.hitAt=dir && len ? (this.hitAt+dir+len)%len : 0;
    this.hit=this.hits[this.hitAt];
    if (this.hit) {
      if (this.markdown) this.jumpText(this.hit);
      else this.jump(this.hit.index);
    }
    cx.notify();
  }

  nextThread(cx) {
    const notes=this.notes.filter(n=>!n.resolved && (!this.response || n.response===this.response.id));
    if (!notes.length) { this.error="No unresolved threads in this review.";return; }
    const note=notes[(notes.findIndex(n=>n.id===this.thread)+1)%notes.length];
    if (this.response) { this.openThread(note.id);this.revealThread();return; }
    const file=this.tree.files.find(f=>f.path===note.path) || this.ignored?.items?.find(f=>f.path===note.path);
    if (!file) {if (!this.tree.session) this.mode="notes";this.openThread(note.id);return;}
    this.since=false;
    this.open(file,cx,this.tree.plan || note.anchor.kind==="selection");
    this.openThread(note.id);
    if (this.preview) this.revealThread();
  }

  linePosition(anchor) {
    if (anchor.kind !== "lines") return null;
    if (this.positionsFor !== this.rows) {
      this.positionsFor=this.rows;
      this.anchors=new WeakMap();
    }
    if (!this.anchors.has(anchor)) this.anchors.set(anchor,locateLines(this.rows,anchor));
    return this.anchors.get(anchor);
  }

  revealThread() {
    const note=this.notes.find(n=>n.id===this.thread) || this.findings?.items.find(n=>n.id===this.thread);
    if (!note) return;
    if (this.markdown && this.preview.text) {
      const match=locate(this.preview.text,note.anchor);
      if (match) this.jumpText(match);
    } else {
      const a=this.linePosition(note.anchor);
      if (!a) return;
      const i=this.rows.findIndex(r=>r.section===a.section && (a.side==="old"?r.old:r.next)===a.from);
      if (i>=0) this.jump(i);
    }
  }


  stopWatching() {
    for (const w of this.watchers.values()) w.pending?.cancel();
    this.watchers.clear();
    this.blockedWatches.clear();
  }

  relevant(dir, path) {
    if (path === dir) return true;
    if (/(^|\/)(node_modules|\.git\/(?:objects|logs)|\.dart_tool|\.next|\.turbo|target|\.venv|__pycache__)(\/|$)/.test(path.slice(dir.length))) return false;
    return !this.repositories.some(repo => repo.worktrees.some(w =>
      w.root.startsWith(dir + "/") && path.startsWith(w.root + "/")));
  }

  listen(cx) {
    if (!window()?.active || !this.visible()) return;
    const roots = new Set(this.filter.manual || this.tree?.ref ? [] :
      this.trees.filter(t => !t.plan && !t.session && t.root !== home() && t.root !== "/").map(t => t.root));
    const mail = appHome() + "/data/markr-threads";
    if (this.findings || this.notes.some(n => n.shared) || (this.mode==="inbox" && this.inbox?.hasShared)) roots.add(mail);
    for (const dir of this.blockedWatches) if (!roots.has(dir)) this.blockedWatches.delete(dir);
    for (const [dir,w] of this.watchers) {
      if (!roots.has(dir)) { this.watchers.delete(dir); w.pending?.cancel(); }
    }
    for (const dir of roots) {
      if (this.watchers.has(dir) || this.blockedWatches.has(dir)) continue;
      const w = {};
      this.watchers.set(dir, w);
      cx.spawn(async c => {
        try {
          while (this.watchers.get(dir) === w) {
            w.pending = watchFolder(dir);
            // Catch replies written before the first watch or between two watches.
            if (dir === mail) this.mailDirty = true;
            const paths = await w.pending;
            if (this.watchers.get(dir) !== w) return;
            if (!paths.length) {
              this.watchers.delete(dir);
              return;
            }
            const changed=dir===mail ? [] : paths.filter(path=>this.relevant(dir,path));
            if (changed.length) {
              this.invalidate(dir,changed);
              this.measurements.delete(dir);
              this.dirty.add(dir);
            }
            await c.sleep(100);
          }
        } catch {
          if (this.watchers.get(dir) === w) this.blockedWatches.add(dir);
        }
      });
    }
  }

  visible() {
    return window()?.visible && (!this.docked || dock(layout())?.active === "review");
  }

  leave() {
    this.queued = null;
    this.closeShortcuts();
    if (props()?.overlay) closeOverlay(props().overlay);
    else if (this.docked) run("layout.select", { stack: "review-body", child: "main" });
  }

  switchView(c, cx) {
    this.stopWatching();
    this.findings=null;
    this.branches=null;
    this.workJob=this.pulls=this.post=null;
    this.ignored=null;
    this.closeShortcuts();
    this.topPopover = this.popoverBranchState = this.popoverRepoRoot = null;
    this.autoOpenedScopes?.clear?.();
    this.tool = this.typing = null;
    this.dirty.clear();
    this.mailDirty = false;
    this.mail = {};
    this.queued = this.recipient = this.batch = this.receipt = null;
    this.retryAt = 0;
    this.rememberReview();
    this.epoch++;
    this.busy = false;
    this.resetFile();
    this.mode = this.error = this.tree = this.scope = this.measuring = null;
    this.notes = [];
    this.trees = [];
    this.key = contextKey(c);
    this.space = c?.id;
    this.assigned = new Map(c ? read("links:"+c.id,[]) : []);
    this.inbox = this.response = this.noteAgent = null;
    this.reviewBeforeNotes=this.openMenu=null;
    this.terminal = c?.terminal;
    this.repositories = [];
    this.pinned = [];
    this.suggestions = [];
    this.missing = [];
    const entry = this.catalogs.get(this.key);
    if (entry && Date.now() - entry.at < 60000) {
      this.repositories = entry.repositories;
      this.suggestions = entry.suggestions;
    }
    this.scan(cx, true);
  }

  scan(cx, manual, partial = false, target = null) {
    const c = current();
    if (!c || this.busy || this.key !== contextKey(c)) return;
    this.catchUp = false;
    if (manual && !partial && !target) this.invalidate();
    const job = ++this.epoch;
    if (!partial) this.pinned = read(pinKey(c.id), []);
    const pinned = [...new Set([...this.pinned, ...(this.attachments.get(c.id) || [])])];
    const resume = !target && !this.tree && this.lastTree.get(c.id);
    const selected = target || (this.tree?.plan ? null : this.tree?.root) || (resume && !resume.plan ? resume.root : null);
    const changed = partial ? [...this.dirty] : null;
    this.dirty.clear();
    const started = Date.now();
    this.busy = true;

    cx.spawn(async cx => {
      try {
        let result;
        if (partial) {
          result = await request({ action: "refresh", changed, bases: this.bases, sessionScope: sessionKey(c.id) });
          if (job !== this.epoch || contextKey(current()) !== this.key) return;
        }
        let trees;
        if (!partial || result.rescan) {
          result = await request({ action: "scan", folders: c.folders, bases: this.bases, sessionScope:sessionKey(c.id),
            names: c.names, pinned, selected });
          if (job !== this.epoch || contextKey(current()) !== this.key) return;
          this.error = result.gitError || (result.missed ? "Some folders are unavailable." : null);
          if (result.annotationError) this.error="Cannot read session notes. Check access to data/markr-threads and refresh.";
          if (result.annotations?.length) this.importAnnotations(c.id,result.annotations,cx);
          this.repositories = result.repositories;
          this.missing = result.missing;
          this.suggestions = result.suggestions;
          this.catalogs.delete(this.key);
          if (this.catalogs.size >= 6) this.catalogs.delete(this.catalogs.keys().next().value);
          this.catalogs.set(this.key,{at:Date.now(), repositories:this.repositories, suggestions:this.suggestions});
          trees = result.trees;
        } else {
          const updates = new Map(result.trees.map(t => [t.root,t]));
          trees = this.trees.filter(t => !t.plan && !t.session).map(t => {
            const update = updates.get(t.root);
            return update ? { ...update, folders:t.folders } : t;
          });
          for (const repo of this.repositories) {
            for (const w of repo.worktrees) w.branch = updates.get(w.root)?.branch || w.branch;
          }
        }
        this.trees = trees.concat(this.docs.get(c.id) || []);
        if (this.tree?.session || resume?.scope === sessionKey(c.id) || read(noteKey(sessionKey(c.id)), []).length ||
            localStorage.getItem("responses:"+c.id)?.length>2 || localStorage.getItem("draft:"+sessionKey(c.id)))
          this.trees.push(this.sessions);
        const requested = target && trees.find(tree => tree.root === target);
        if (target && !requested) this.error = "That worktree is no longer available. Refresh to see the current list.";
        const active = requested || this.trees.find(tree => scopeKey(c.id, tree) === (this.scope || resume?.scope)) ||
          (resume && trees.find(tree => tree.root === resume.root)) ||
          this.trees.find(tree => tree.folders.includes(c.cwd)) || this.trees[0];
        if (this.edit || this.mode) {
          if (this.scope && (!active || scopeKey(c.id, active) !== this.scope)) this.error = "The branch changed. Close the draft and refresh.";
        } else {
          this.selectTree(active, cx, manual && !(active?.session && (this.response || this.noteAgent)));
        }
      } catch (e) {
        if (job === this.epoch) this.error = "Cannot refresh. " + e.message;
      } finally {
        if (job === this.epoch) {
          this.busy = false;
          this.retryAt = Date.now() + Math.min(60000, Math.max(1000, 5 * (Date.now() - started)));
          this.pollAt = this.retryAt + 30000;
          this.listen(cx);
          cx.notify();
        }
      }
    });
  }

  resetFile() {
    this.pendingLine=null;
    this.hoverRow=null;
    this.eagerRowMap=null;
    this.inlineThreads=new Set();
    this.inlineEdit=false;
    this.fileFoldExpanded=false;
    this.tokenCache=null;
    this.minimapCache=null;
    this.flashRow=null;
    this.hunkHud=null;
    this.images=this.layoutCache=this.stream=null;
    this.ticket++;
    this.pendingRender = this.loading = false;
    this.showLoading = false;
    this.preview = this.file = this.selection = this.line = this.thread = this.page = null;
    this.rows = [];
    this.findOpen = this.hit = null;
    this.hits = [];
    this.cursor = -1;
    this.markdown = false;
  }

  watchSelection(el) {
    return el.on_mouse_down_out(e => {
      if (e.button !== "left") return;
      this.press = {key:selectionKey(sessionChoice())};
    }).on_window_mouse_up("left",(e,cx)=>{
      const press = this.press;
      this.press = null;
      if (!press || Markr.popup || !e.position) return;
      const position = {x:e.position.x,y:e.position.y};
      // Native terminals settle the selection on release. No polling or row reads.
      this.release?.cancel();
      this.release = cx.timer.after(50,c=>{
        this.release = null;
        if (this.press || Markr.popup || !window()?.active || dock(layout())?.active === "review") return;
        this.syncPromptDrafts();
        const key = selectionKey(sessionChoice());
        if (!key || key === press.key || key === Markr.tip?.key) return;
        this.dismissTip();
        const token = newId();
        Markr.tip = {key,token,position};
        const shortcut = keys().find(k => k.section === "terminal" && k.action === "markr.annotate");
        const hint = shortcut?.keys === "cmd-shift-a" ? "⌘⇧A" : shortcut ? keyLabel(shortcut.keys) : "";
        Markr.tip.hint = hint;
        Markr.tip.bounds=placement(position,selectionTipWidth(sizes(),hint),35);
        Markr.tip.overlay = openOverlay({mod:"markr",kind:"window",props:{role:"selection-tip",token},...Markr.tip.bounds});
        this.checkMotion(Markr.tip,c);
      });
    });
  }

  checkMotion(tip,cx) {
    if (window()?.platform!=="macos" || checking()) return;
    if (Date.now()<this.motionUntil) {tip.animate=this.motionAllowed;return;}
    this.motionUntil=Date.now()+60000;
    this.motionAllowed=false;
    cx.spawn(async()=>{
      // Only a boolean leaves AppKit. A fast click or a failed check opens the normal popup.
      try {
        const result=await exec("/usr/bin/osascript",["-l","JavaScript","-e",'ObjC.import("AppKit")',
          "-e","$.NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion"],{timeout:1200});
        this.motionAllowed=result.code===0 && result.stdout.trim()==="false";
        if (Markr.tip===tip) tip.animate=this.motionAllowed;
      } catch { this.motionAllowed=false; }
    });
  }

  dismissTip() {
    const tip = Markr.tip;
    if (!tip || (this.tip && this.tip !== tip)) return;
    Markr.tip = null;
    closeOverlay(tip.overlay);
  }

  close() {
    Markr.hosts.delete(this);
    this.pasteCommandListener = false;
    if (this.edit) this.storeDraft();
    if (this.tip && this.tip === Markr.tip) Markr.tip = null;
    if (this.popup && this.popup === Markr.popup) Markr.popup = null;
  }

  setFilesOpen(open) {
    this.filesOpen = open;
    if (open && this.width > 0 && this.width < 860) this.inspectorOpen = false;
    if (this.width > 0 && this.width < 580) this.narrowReviewPane = open ? "files" : "viewer";
  }

  setInspectorOpen(open) {
    this.inspectorOpen = open;
    if (open && this.width > 0 && this.width < 860) this.filesOpen = false;
    if (this.width > 0 && this.width < 580) this.narrowReviewPane = open ? "inspector" : "viewer";
  }

  reconcilePanes(w) {
    if (!(w > 0)) return;
    if (w < 860 && this.filesOpen !== false && this.inspectorOpen) {
      this.inspectorOpen = false;
    }
  }

  stageActionForFile(file = this.file) {
    if (!file || !this.tree) return "stage";
    if (this.tree.layer === "staged") return "unstage";
    if (!this.tree.layer && this.activeGroup === "staged" && file.staged) return "unstage";
    if (!this.tree.layer && file.staged && !file.unstaged) return "unstage";
    return "stage";
  }

  revealFileInTree(path) {
    if (!path || !this.tree) return;
    const parts = path.split("/").slice(0, -1);
    if (parts.length && !this.filter.flat) {
      const closed = new Set(this.filter.closed);
      let changed = false;
      let cur = "";
      for (const seg of parts) {
        cur = cur ? cur + "/" + seg : seg;
        if (this.filter.collapsed) {
          if (!closed.has(cur)) { closed.add(cur); changed = true; }
        } else if (closed.has(cur)) {
          closed.delete(cur); changed = true;
        }
      }
      if (changed) this.filter = { ...this.filter, closed };
    }
    const file = this.tree.files?.find(f => f.path === path);
    if (file && this.closedGroups?.size) {
      const group = this.activeGroup || (file.staged ? "staged" : file.unstaged ? "changes" : "branch");
      if (this.closedGroups.has(group)) this.closedGroups.delete(group);
    }
    const idx = this.browser();
    if (idx.rows.some(r => r.generated && r.closed) && !idx.rows.some(r => r.file?.path === path)) {
      this.filter = { ...this.filter, generatedOpen: true };
    }
    const { rows } = this.ui().reviewView.buildSourceControlRows(this, this.browser());
    const rowIdx = rows.findIndex(r => r.file?.path === path && (!this.activeGroup || !r.group || r.group === this.activeGroup));
    if (rowIdx >= 0) this.fileScroll?.scroll_to_item?.(rowIdx, "center");
  }

  firstUnreviewedFile() {
    if (!this.tree || this.tree.session || this.tree.error) return null;
    const idx = this.browser();
    const list = idx.filtered || idx.visible || [];
    const hasTextDiff = f => !f.protected && !f.binary && (f.add > 0 || f.delete > 0);
    return list.find(f => hasTextDiff(f) && !idx.done.has(f.path))
      || list.find(f => !f.protected && !idx.done.has(f.path))
      || list.find(f => hasTextDiff(f))
      || list.find(f => !f.protected)
      || list[0]
      || null;
  }

  nextUnreviewed(cx) {
    if (!this.tree || this.tree.session || this.tree.error) return false;
    const idx = this.browser();
    const list = idx.filtered || idx.visible || [];
    if (!list.length) return false;
    const at = list.findIndex(f => f.path === this.file?.path);
    const start = at < 0 ? 0 : (at + 1) % list.length;
    for (let step = 0; step < list.length; step++) {
      const candidate = list[(start + step) % list.length];
      if (!idx.done.has(candidate.path) && candidate.path !== this.file?.path) {
        this.activeGroup = candidate.staged && !candidate.unstaged ? "staged" : candidate.unstaged ? "changes" : null;
        this.revealFileInTree(candidate.path);
        this.open(candidate, cx);
        return true;
      }
    }
    return false;
  }

  forgetCapturedResponse(id, cx) {
    if (!this.space || !id) return;
    const respKey = "responses:" + this.space;
    const next = read(respKey, []).filter(x => x.id !== id);
    localStorage.setItem(respKey, JSON.stringify(next));
    this.responsesCache = { key: respKey, items: next };
    this.forgetResponse = null;
    if (this.response?.id === id) {
      this.response = null;
      this.resetFile();
      if (this.mode !== "inbox") this.showInbox(cx);
    }
    cx?.notify?.();
  }

  startSelectedInboxReply(cx) {
    if (this.edit || this.sending || this.updating) return false;
    const c = current();
    const { filtered } = this.ui().inboxView.collectThreads(this, c);
    const selected = filtered.find(it => it.n.id === this.selectedInboxId) || filtered[0];
    if (!selected || selected.n.resolved) return false;
    const { n, tree, scope } = selected;
    if (tree && scope !== this.scope) {
      this.selectTree(tree, cx, false);
      this.mode = "inbox";
    }
    const draft = this.drafts.get(this.scope);
    if (draft?.replyTo === n.id) this.compose(null, cx, draft, draft.version);
    else this.compose(n.anchor, cx, { path: n.path, anchor: n.anchor, replyTo: n.id, response: n.response, source: n.source });
    return true;
  }

  promptKey(source) {
    return source ? JSON.stringify([source.space, source.address, source.created || 0]) : null;
  }

  syncPromptDrafts() {
    const liveAgents = agents();
    const liveTerms = terminals();
    const now = Date.now();
    for (const [key, draft] of Markr.promptDrafts) {
      if (now - draft.updated > 30 * 60 * 1000) {
        Markr.promptDrafts.delete(key);
        continue;
      }
      const term = liveTerms.find(t => t.address === draft.source.address);
      const agent = liveAgents.find(a => sameAgent({ ...a, created: term?.created_ms ?? a.created }, draft.source));
      if (!agent || term?.state === "finished") {
        Markr.promptDrafts.delete(key);
        continue;
      }
      const status = agent.status;
      if (status === "working" && (draft.lastStatus !== "working" || draft.sawIdle)) {
        Markr.promptDrafts.delete(key);
        continue;
      }
      if (status === "idle" || status === "done") draft.sawIdle = true;
      draft.lastStatus = status;
    }
  }

  promptDraftFor(source) {
    this.syncPromptDrafts();
    const key = this.promptKey(source);
    return key ? Markr.promptDrafts.get(key) || null : null;
  }

  clearPromptDraft(source, cx) {
    const key = this.promptKey(source);
    if (key) Markr.promptDrafts.delete(key);
    this.promptListOpen = false;
    cx?.notify?.();
  }

  promptTarget(source) {
    if (!source || current()?.id !== source.space) return null;
    const agent = current()?.agents.find(a => sameAgent(a, source));
    if (!agent) return null;
    const live = terminals().find(t => t.address === source.address);
    if (live && (live.state === "finished" || (source.created && live.created_ms && source.created !== live.created_ms))) return null;
    return agent;
  }

  recordPromptPaste(source, agentStatus, count) {
    const key = this.promptKey(source);
    if (!key) return;
    Markr.promptDrafts.set(key, {
      source,
      count,
      lastStatus: agentStatus,
      sawIdle: agentStatus === "idle" || agentStatus === "done",
      updated: Date.now(),
    });
  }

  isPasteTargetFocused(source) {
    const f = focused();
    if (!f || !source) return false;
    if (source.space && f.space && f.space !== source.space) return false;
    if (current()?.id && source.space && current().id !== source.space) return false;
    // In Herdr, `f.shown` overrides `f.terminal`, while `f.agent` can remain on a previously
    // viewed agent even when another terminal pane has keyboard focus — always check `f.terminal` before `f.agent`.
    const effective = f.shown || f.terminal || f.agent || null;
    if (effective !== source.address) return false;
    return Boolean(this.promptTarget(source));
  }

  async drainPasteQueue(c) {
    try {
      while (Markr.pasteQueue.length > 0) {
        const job = Markr.pasteQueue.shift();
        if (!job) continue;
        try {
          await this.executePaste(c, job);
        } catch { /* keep FIFO queue healthy for subsequent items */ }
      }
    } finally {
      Markr.pasteRunning = false;
    }
  }

  async executePaste(c, job) {
    const { source, chunk, prevClip, count, mac, agentStatus } = job;
    const findPane = () => panes().find(p => p.terminal === source.address || (source.pane && p.pane === source.pane));
    const snapshotScroll = () => {
      const s = findPane()?.scroll;
      return s && s.from_bottom > 0 ? { total: s.total, offset: s.offset, len: s.len, from_bottom: s.from_bottom } : null;
    };
    const savedScroll = job.savedScroll !== undefined ? job.savedScroll : snapshotScroll();
    const focusTarget = () => {
      const targetPane = findPane();
      run("agent.focus", { terminal: source.address });
      run("pane.focus", targetPane ? { pane: targetPane.pane } : { terminal: source.address });
      return targetPane;
    };
    const notifyAdded = () => notify({
      title: count > 1 ? `Added to prompt (${count})` : "Added to prompt",
      body: "Appended to your terminal prompt. Select more to keep adding, or press Enter to send.",
      level: "success",
    });
    const notifyFallback = () => notify({
      title: "Copied to clipboard",
      body: "Focus " + agentName(source) + " and press " + (mac ? "⌘V" : "Ctrl+V") + " to paste into your prompt.",
      level: "warning",
    });
    const notifyClipboardChanged = () => notify({
      title: "Paste cancelled",
      body: "Your clipboard changed before paste completed, so your copied text was kept.",
      level: "warning",
    });

    // Wait for closeOverlay() to finish tearing down the popup window before taking focus.
    await c.sleep(100);
    if (current()?.id && source.space && current().id !== source.space) {
      notifyFallback();
      return;
    }
    focusTarget();
    let confirmed = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      await c.sleep(90);
      if (this.isPasteTargetFocused(source)) { confirmed = true; break; }
      if (attempt < 2) focusTarget();
    }
    if (!confirmed) {
      notifyFallback();
      return;
    }
    let curClip;
    try { curClip = c.read_from_clipboard?.(); } catch { curClip = undefined; }
    const ownsClipboard = curClip == null || curClip === chunk || curClip === Markr.pasteLastWritten || curClip === prevClip;
    if (!ownsClipboard) {
      Markr.pasteLastWritten = null;
      notifyClipboardChanged();
      return;
    }
    try {
      if (curClip !== chunk) {
        c.write_to_clipboard?.(chunk);
        Markr.pasteLastWritten = chunk;
      }
    } catch { /* clipboard already holds chunk */ }
    if (!this.isPasteTargetFocused(source)) {
      notifyFallback();
      return;
    }
    const scrollBeforePaste = savedScroll || snapshotScroll();
    run("terminal.paste");
    if (scrollBeforePaste && scrollBeforePaste.from_bottom > 0) {
      run("terminal.scroll", { terminal: source.address, lines: -scrollBeforePaste.from_bottom });
    }
    this.recordPromptPaste(source, agentStatus, count);
    notifyAdded();
    if (scrollBeforePaste && scrollBeforePaste.from_bottom > 0) {
      let expectedOffset = scrollBeforePaste.offset;
      let lastTotal = scrollBeforePaste.total;
      const syncScroll = (onlyIfSnappedOrGrew = false) => {
        const cur = findPane()?.scroll;
        if (!cur) return;
        const maxOffset = Math.max(0, cur.total - cur.len);
        const targetOffset = Math.max(0, Math.min(scrollBeforePaste.offset, maxOffset));
        const snappedOrGrew = cur.from_bottom === 0 || cur.total !== lastTotal;
        if (onlyIfSnappedOrGrew && !snappedOrGrew) return;
        const delta = targetOffset - cur.offset;
        if (delta !== 0) run("terminal.scroll", { terminal: source.address, lines: delta });
        expectedOffset = targetOffset;
        lastTotal = cur.total;
      };
      await c.sleep(40);
      syncScroll(false);
      await c.sleep(80);
      const cur2 = findPane()?.scroll;
      if (cur2 && cur2.offset !== expectedOffset) syncScroll(true);
      await c.sleep(Markr.pasteQueue.length > 0 ? 30 : 330);
    } else {
      await c.sleep(Markr.pasteQueue.length > 0 ? 150 : 450);
    }
    if (Markr.pasteQueue.length === 0) {
      const restore = typeof Markr.pasteSavedClip === "string" ? Markr.pasteSavedClip : prevClip;
      Markr.pasteSavedClip = undefined;
      if (typeof restore === "string") {
        try {
          if (c.read_from_clipboard?.() === chunk) {
            c.write_to_clipboard?.(restore);
            Markr.pasteLastWritten = null;
          }
        } catch { /* ignore stale context */ }
      }
    }
  }

  schedulePaste(source, chunk, prevClip, count = 1, agentStatus = "idle", savedScroll = undefined) {
    const findPane = () => panes().find(p => p.terminal === source.address || (source.pane && p.pane === source.pane));
    const resolvedScroll = savedScroll !== undefined
      ? savedScroll
      : (() => {
          const s = findPane()?.scroll;
          return s && s.from_bottom > 0 ? { total: s.total, offset: s.offset, len: s.len, from_bottom: s.from_bottom } : null;
        })();
    const focusTarget = () => {
      const targetPane = findPane();
      run("agent.focus", { terminal: source.address });
      run("pane.focus", targetPane ? { pane: targetPane.pane } : { terminal: source.address });
      return targetPane;
    };

    run("terminal.clear_selection", { terminal: source.address });
    focusTarget();

    // Primary path (live Herdr): enqueue and signal "markr.paste" over Herdr's native command bus
    // so the permanently-mounted toggle view wakes via nextCommand() in its OWN alive GPUI context
    // (never synchronously inside the dying overlay call frame, which cancels c.sleep()).
    const commandHost = [...Markr.hosts].find(h => h?.pasteCommandListener);
    if (commandHost) {
      Markr.pasteQueue.push({ source, chunk, prevClip, count, mac: this.mac, agentStatus, savedScroll: resolvedScroll });
      run("markr.paste");
      return;
    }

    // Secondary async path (unit tests with toggle cx.sleep but without nextCommand bus).
    const asyncHost = [...Markr.hosts].find(h => h?.toggle && typeof h?.hostCx?.spawn === "function" && typeof h?.hostCx?.sleep === "function");
    if (asyncHost) {
      Markr.pasteQueue.push({ source, chunk, prevClip, count, mac: this.mac, agentStatus, savedScroll: resolvedScroll });
      if (!Markr.pasteRunning) {
        Markr.pasteRunning = true;
        asyncHost.hostCx.spawn(async c => { await asyncHost.drainPasteQueue(c); });
      }
      return;
    }

    // Fallback path (headless unit tests / non-docked layouts without toggle worker).
    const restoreScrollNow = () => {
      if (resolvedScroll && resolvedScroll.from_bottom > 0) {
        run("terminal.scroll", { terminal: source.address, lines: -resolvedScroll.from_bottom });
      }
    };
    const finishRestore = c => {
      if (typeof prevClip !== "string") return;
      try {
        if (c?.read_from_clipboard?.() === chunk) {
          c.write_to_clipboard?.(prevClip);
          Markr.pasteLastWritten = null;
        }
      } catch { /* ignore stale context */ }
    };
    const notifyAdded = () => notify({
      title: count > 1 ? `Added to prompt (${count})` : "Added to prompt",
      body: "Appended to your terminal prompt. Select more to keep adding, or press Enter to send.",
      level: "success",
    });
    const notifyFallback = () => notify({
      title: "Copied to clipboard",
      body: "Focus " + agentName(source) + " and press " + (this.mac ? "⌘V" : "Ctrl+V") + " to paste into your prompt.",
      level: "warning",
    });

    const candidates = [...Markr.hosts].sort((a, b) => Number(Boolean(b?.toggle)) - Number(Boolean(a?.toggle)));
    for (const host of candidates) {
      const timerCx = host?.hostCx;
      if (!timerCx?.timer?.after) continue;
      try {
        timerCx.timer.after(80, c1 => {
          if (current()?.id && source.space && current().id !== source.space) {
            notifyFallback();
            return;
          }
          focusTarget();
          const attemptPaste = (c, attempt) => {
            c.timer.after(80, c2 => {
              if (!this.isPasteTargetFocused(source)) {
                if (attempt < 2) {
                  focusTarget();
                  attemptPaste(c2, attempt + 1);
                  return;
                }
                notifyFallback();
                return;
              }
              let curClip;
              try { curClip = c2.read_from_clipboard?.(); } catch { curClip = undefined; }
              if (curClip != null && curClip !== chunk && curClip !== Markr.pasteLastWritten && curClip !== prevClip) {
                notify({ title: "Paste cancelled", body: "Your clipboard changed before paste completed, so your copied text was kept.", level: "warning" });
                return;
              }
              try {
                if (curClip !== chunk) {
                  c2.write_to_clipboard?.(chunk);
                  Markr.pasteLastWritten = chunk;
                }
              } catch { /* clipboard already holds chunk */ }
              run("terminal.paste");
              restoreScrollNow();
              this.recordPromptPaste(source, agentStatus, count);
              notifyAdded();
              c2.timer.after(380, restoreCx => finishRestore(restoreCx));
            });
          };
          attemptPaste(c1, 0);
        });
        return;
      } catch {
        Markr.hosts.delete(host);
      }
    }
    if (this.isPasteTargetFocused(source)) {
      run("terminal.paste");
      restoreScrollNow();
      this.recordPromptPaste(source, agentStatus, count);
      notifyAdded();
    } else {
      notifyFallback();
    }
  }

  copyQuote(cx) {
    const quote = cleanQuote(this.popup?.note?.anchor?.quote ?? "");
    if (!quote) return;
    cx?.write_to_clipboard?.(quote);
    this.quoteCopied = true;
    cx?.notify?.();
    cx?.timer?.after?.(1500, c => { this.quoteCopied = false; c?.notify?.(); });
  }

  appendToPrompt(cx) {
    const popup = this.popup;
    if (!popup || popup !== Markr.popup || this.sending || popup.long) return;
    const { source, anchor } = popup.note;
    const agent = this.promptTarget(source);
    if (!agent) {
      notify({ title: "Cannot add to prompt", body: "Check that the original agent session is still open.", level: "warning" });
      return;
    }
    const body = this.comment.value().trim();
    const key = this.promptKey(source);
    const existing = this.promptDraftFor(source);
    const queuedForSource = Markr.pasteQueue.filter(j => this.promptKey(j.source) === key).length;
    const prevCount = (existing?.count || 0) + queuedForSource;
    const chunk = formatPromptSnippet(anchor?.quote ?? "", body, { append: prevCount > 0 });
    if (!chunk) return;
    const targetPane = panes().find(p => p.terminal === source.address || (source.pane && p.pane === source.pane));
    const savedScroll = targetPane?.scroll && targetPane.scroll.from_bottom > 0
      ? { total: targetPane.scroll.total, offset: targetPane.scroll.offset, len: targetPane.scroll.len, from_bottom: targetPane.scroll.from_bottom }
      : null;
    const prevClip = cx?.read_from_clipboard?.();
    if (Markr.pasteQueue.length === 0 && !Markr.pasteRunning) {
      Markr.pasteSavedClip = prevClip;
      cx?.write_to_clipboard?.(chunk);
      Markr.pasteLastWritten = chunk;
    }
    this.comment?.blur?.();
    Markr.popup = null;
    closeOverlay(this.overlay);
    this.schedulePaste(source, chunk, prevClip, prevCount + 1, agent.status, savedScroll);
  }

  listenForCommands(cx) {
    if (checking() || typeof nextCommand !== "function") return;
    cx.spawn(async c=>{
      for (;;) {
        const name = await nextCommand();
        if (name==="annotate") this.annotate(c);
        else if (name==="paste" && this.pasteCommandListener) {
          if (!Markr.pasteRunning && Markr.pasteQueue.length > 0) {
            Markr.pasteRunning = true;
            c.spawn(async taskCx => {
              await this.drainPasteQueue(taskCx);
            });
          }
        }
        else if (name==="toggle" && this.toggle) {
          this.dismissTip();
          toggleReview();
        }
      }
    });
  }

  annotate(cx,tip = Markr.tip,preset = null) {
    if (Markr.popup || checking()) return;
    const target = sessionChoice();
    const matches = tip && tip.key === selectionKey(target);
    if (this.tip && (!matches || this.tip !== Markr.tip)) {
      this.dismissTip();
      return;
    }
    if (!target) return;
    let note;
    try {
      note = captureQuote(target,terminalRows,true);
      const live=current()?.agents.find(a=>sameAgent(a,note.source));
      if (sessionName(live)) note.sessionTitle=sessionName(live).slice(0,160);
    } catch (e) {
      notify({title:"Cannot annotate",body:e.message,level:"error"});
      return;
    }
    const token = newId();
    if (preset === "review") {
      Markr.pending.push({note:{...note,body:"",id:token,delivery:null},response:true});
      this.dismissTip();
      if (dock(layout())) run("layout.select",{stack:"review-body",child:"review"});
      else run("mod.open",{name:"markr"});
      return;
    }
    this.syncPromptDrafts();
    const position = matches && tip.position;
    const cleanedLines = cleanQuote(note.anchor.quote).split("\n").length;
    const popupH = note.anchor.quote.length > 8000 ? 360 : cleanedLines <= 2 ? 304 : cleanedLines <= 4 ? 344 : 400;
    const bounds=placement(position,580,popupH,matches ? tip.bounds : null);
    const reveal=matches && annotationReveal(tip,bounds);
    Markr.popup = {note,token,long:note.anchor.quote.length>8000,reveal,preset};
    try {
      openOverlay({mod:"markr",props:{role:"annotation",token},
        kind:position ? "popup" : "dialog",...(reveal ? {frame:"none"} : {}),...bounds});
    } catch {
      Markr.popup = null;
      notify({title:"Could not open the comment box",level:"error"});
    }
    this.dismissTip();
  }

  submitSelection(cx,status) {
    const popup=this.popup, body=this.comment.value().trim();
    if (!popup || popup!==Markr.popup || this.sending || !body || popup.long) return;
    const {source}=popup.note;
    const agent = current()?.agents.find(a=>sameAgent(a,source));
    if (!sendable(agent?.status) || (status && agent.status !== status) || !this.matches(source,agent.status)) {
      notify({title:"Not sent",body:"Check the original agent, or save this note locally.",level:"warning"});
      return;
    }
    const expected=agent.status, context=contextKey(current()), started=Date.now();
    const note={...popup.note,body,id:popup.token,delivery:null};
    const scope=sessionKey(source.space);
    this.sending=true;
    cx.notify();
    cx.spawn(async c=>{
      // The editor owns this task. Close it only once the receipt is durable.
      let data;
      try {
        data=await shareThreads(scope,source.app,[note],{annotation:note.sessionTitle || null});
      } catch (e) {
        this.sending=false;
        const body = e instanceof HelperError ? e.message : "Could not save the reply thread. Check local storage and try again.";
        notify({title:"Not sent",body,level:"error"});
        c.notify();
        return;
      }
      let failure=statusChanged;
      if (popup===Markr.popup && context===contextKey(current()) && window()?.visible &&
          Date.now()-started<=5000 && this.matches(source,expected)) {
        const message=feedback(sessionTree(),[{...note,code:data.threads[note.id].code}],data.helper);
        try { failure=await deliver(source,expected,message); }
        catch { failure=noReceipt; }
      }
      const delivery={time:Date.now(),target:agentRef(source),
        status:!failure ? "Sent" : failure.startsWith(noReceipt) ? "Delivery unknown" : "Not sent"};
      let saved=false;
      try {
        saved=(await request({action:"threads",scope,receipt:{id:note.id,delivery}})).saved;
      } catch { /* The original row remains available with unknown delivery. */ }
      if (!saved) notify({title:failure ? "Check delivery" : "Sent to "+agentName(source),
        body:"Could not save the receipt. Check the original agent before retrying.",level:"warning"});
      else if (failure) notify({title:"Saved in Markr Inbox",body:failure,level:"warning"});
      else notify({title:"Sent to "+agentName(source),body:"Replies appear in Markr Inbox.",level:"success"});
      if (popup===Markr.popup) {
        Markr.popup=null;
        closeOverlay(this.overlay);
      }
    });
  }

  saveSelection(response = false) {
    const body = this.comment.value().trim();
    if (this.sending || !this.popup || this.popup !== Markr.popup || (!response && (!body || this.popup.long))) return;
    const {note,token} = this.popup;
    if (current()?.id !== note.source.space) {
      notify({title:"Session changed",body:"Check the original session before continuing.",level:"warning"});
      return;
    }
    // Only the review panel can write its own localStorage. Pass the note in
    // memory, never in overlay props or in shared values visible to other mods.
    Markr.pending.push({note:{...note,body,id:token,delivery:null},response});
    Markr.popup = null;
    closeOverlay(this.overlay);
    if (dock(layout())) run("layout.select",{stack:"review-body",child:"review"});
    else run("mod.open",{name:"markr"});
  }

  importAnnotations(space,annotations,cx) {
    const scope=sessionKey(space), key=noteKey(scope);
    const notes=read(key,[]), ids=new Set(notes.map(n=>n.id));
    if (annotations.some(n=>n.source?.space!==space)) throw new Error("Wrong Space for session notes.");
    const incoming=annotations.filter(n=>!ids.has(n.id));
    if (incoming.length) {
      notes.push(...incoming);
      localStorage.setItem(key,JSON.stringify(notes));
      if (this.scope===scope) this.notes=notes;
    }
    // Acknowledge only after storage succeeds. A repeated import keeps edits.
    cx.spawn(async c=>{
      try {
        const result=await request({action:"threads",scope,imported:annotations.map(n=>n.id)});
        if (result.annotations?.length && this.space===space) {
          this.importAnnotations(space,result.annotations,c);
          if (this.scope===scope) this.mailDirty=true;
          c.notify();
        }
      }
      catch {
        if (this.space===space) {
          this.error="Session notes saved. Refresh to finish importing them.";
          c.notify();
        }
      }
    });
  }

  acceptResponse(note,cx) {
    const {id,path,source,captured,anchor,body}=note;
    const key="responses:"+source.space;
    const saved=read(key,[]);
    const item={id,path,source,captured,sessionTitle:note.sessionTitle,text:anchor.quote};
    if (!saved.some(r=>r.id===id)) {
      const nextSaved=[item,...saved];
      localStorage.setItem(key,JSON.stringify(nextSaved));
      this.responsesCache={key,items:nextSaved};
    }
    if (body) {
      const scope=sessionKey(source.space), storage=noteKey(scope);
      const notes=read(storage,[]);
      if (!notes.some(n=>n.id===id)) {
        const next=[...notes,{id,source,path,response:id,body,captured,sessionTitle:note.sessionTitle,anchor:{...fileNote(),label:"Whole response"}}];
        localStorage.setItem(storage,JSON.stringify(next));
        if (this.scope===scope && JSON.stringify(this.notes)===JSON.stringify(notes)) this.notes=next;
      }
    }
    if (this.space!==source.space || this.edit || this.sending || this.updating || this.mode==="handoff") {
      notify({title:"Saved locally in Markr Inbox",body:"Open the response there."});
      return;
    }
    if (!this.trees.includes(this.sessions)) this.trees.push(this.sessions);
    this.openResponse(item,cx);
  }

  openResponse(item,cx) {
    if (this.space!==item.source.space || this.edit) return;
    this.mode=this.tool=null;
    this.selectTree(this.sessions,cx);
    if (this.edit) return;
    this.response=item;
    this.file={path:item.path};
    this.preview={text:item.text};
    this.markdown=true;
    this.handle?.focus();
  }

  acceptCapture(note,cx) {
    const scope = sessionKey(note.source.space);
    const key = noteKey(scope);
    const notes = read(key, []);
    if (!notes.some(n => n.id === note.id)) {
      notes.push(note);
      localStorage.setItem(key,JSON.stringify(notes));
    }
    if (this.space !== note.source.space) {
      notify({title:"Saved locally in the original Space",body:"No message sent."});
      return;
    }
    if (!this.trees.includes(this.sessions)) this.trees.push(this.sessions);
    if (this.scope === scope) this.notes = notes;
    if (this.edit || this.sending || this.updating || this.mode === "handoff") {
      notify({title:"Saved in Markr Inbox",body:"Your current review is still open."});
      return;
    }
    this.tool = null;
    this.selectTree(this.sessions,cx);
    this.openThread(note.id);
  }

  rememberReview() {
    this.capture();
    if (!this.scope || !this.tree) return;
    this.lastTree.set(this.space, {scope:this.scope, root:this.tree.root, plan:this.tree.plan});
    const {query, status, closed, role, generatedOpen} = this.filter;
    this.positions.set(this.scope, {path:this.file?.path, rendered:this.markdown || this.pendingRender,
      version:this.editVersion,
      query, status, closed, role, generatedOpen, collapsed:this.filter.collapsed, since:this.since});
  }

  filesTarget() {
    if (this.tree && !this.tree.session) return this.tree;
    const last=this.reviewBeforeNotes;
    if (last?.commit || last?.kind || last?.layer) return last;
    const trees=this.trees.filter(tree=>!tree.session);
    return (last && trees.find(tree=>scopeKey(this.space,tree)===scopeKey(this.space,last))) || trees[0];
  }

  backFromNotes(cx) {
    this.openMenu=this.mode=this.noteAgent=null;
    if (this.tree?.session) {
      const target=this.filesTarget();
      if (target) this.selectTree(target,cx);
      else this.mode="worktrees";
    }
  }

  selectTree(tree, cx, manual = true) {
    const key = tree && scopeKey(this.space, tree);
    const changed = key !== this.scope;
    if (changed || manual) this.response=this.noteAgent=null;
    const before = this.tree;
    if (this.findings && (changed || tree?.head!==before?.head || tree?.fork!==before?.fork || tree?.checkpoint))
      this.hideFindings();
    if (changed && tree?.session && before && !before.session) this.reviewBeforeNotes=before;
    if (changed) this.openMenu=null;
    const saved = changed && this.positions.get(key);
    if (changed) {
      if (before && !before.plan && !before.session && before.root!==tree?.root)
        this.previous.set(this.space,before.root);
      this.rememberReview();
      this.scope = key;
      this.since = !!saved?.since;
      this.mode = null;
      this.resetFile();
      const query = saved?.query || "";
      const closed = saved?.collapsed === this.filter.collapsed && saved?.closed || new Set();
      this.filter = { ...this.filter, query, status:saved?.status, closed, role:saved?.role, generatedOpen:saved?.generatedOpen };
      if (this.search.value() !== query) this.search.set_value(query);
    }
    this.tree = tree;
    if (tree!==before || manual) this.loadIgnored(cx);
    if (changed) {
      this.reviewed = new Map(key ? read("reviewed:"+key,[]) : []);
      this.planApprovedStamp = key && tree?.plan ? read("approved:"+key, null) : null;
      const savedDraft=key && read("draft:"+key,null);
      if (savedDraft) this.drafts.set(key,savedDraft);
      this.filter = {...this.filter,progress:null,showHidden:false};
    }
    this.notes = key ? read(noteKey(key), []) : [];
    if (changed) this.mail = {};
    if (manual || changed) this.refreshReplies(cx);
    if (tree?.session) {
      if (this.response && !changed) return;
      this.resetFile();
      this.mode = null;
      if (changed && this.drafts.has(key)) this.resumeDraft(cx);
      return;
    }
    if (!tree || tree.error) { this.resetFile(); return; }
    const files = this.files();
    const draft = changed && this.drafts.get(key);
    const anchorKind = draft?.anchor?.kind;
    const draftMode = draft?.rendered ?? (anchorKind === "selection" ? true : anchorKind === "lines" ? false : undefined);
    const rendered = draftMode ?? (tree.plan ? !tree.checkpoint : changed ? !!saved?.rendered : this.markdown);
    const path = draft?.path || saved?.path || this.file?.path;
    const next = files.find(f => f.path === path);
    if (!next) {
      this.resetFile();
      if (draft && !this.ignored?.loading) this.resumeDraft(cx);
      if (path && this.ignored?.loading && !this.since) {
        this.ignored.resume={path,rendered,draft,version:saved?.version,ticket:this.ticket};
      }
      return;
    }
    if (changed || manual || before?.fork !== tree.fork || before?.head !== tree.head ||
        JSON.stringify(next.stamp) !== JSON.stringify(this.file?.stamp)) {
      this.open(next, cx, rendered, !changed && !draft);
      if (draft) this.compose(null,cx,draft,draft.version || saved?.version);
    }
  }

  listCommits(cx) {
    const scope=this.scope, root=this.canonicalRepoFor?.(this.tree)?.root || this.tree.root;
    this.commits=[];
    this.commitsLoading=true;
    cx.spawn(async c=>{
      try {
        const {commits}=await request({action:"history",root});
        if (scope===this.scope && ["history","range"].includes(this.tool)) this.commits=commits;
      } catch(e) { if (scope===this.scope) this.error=e.message; }
      finally {
        if (scope===this.scope) this.commitsLoading=false;
        c.notify();
      }
    });
  }

  compareCommit(commit,cx,options={action:"commit",commit}) {
    const scope=this.scope,tree=this.tree;
    const pull=options.action==="pull" ? options : null;
    this.busy=true;
    const job=++this.epoch;
    cx.spawn(async c=>{
      try {
        const data=await request({root:tree?.root,...options});
        if (job!==this.epoch || scope!==this.scope || this.edit || (pull && this.mode!=="pulls")) return;
        this.mode=this.error=null;
        this.since=false;
        this.resetFile();
        this.selectTree({...(pull?{}:tree),...data,pull,kind:null,round:null,checkpoint:null},c);
        if(!this.file && data.files.length) this.open(data.files[0],c,false);
      } catch(e) {if (scope===this.scope) this.error=e.message;}
      finally {if(job===this.epoch) {this.busy=false;c.notify();}}
    });
  }

  rounds() {
    return this.scope ? read("rounds:"+this.scope,[]) : [];
  }

  recordRound(scope,kind,snap,notes) {
    const key="rounds:"+scope;
    const round={...snap,kind,ids:notes.filter(n=>!n.resolved).map(n=>n.id)};
    const rounds=[round,...read(key,[]).filter(r=>r.id!==snap.id)].slice(0,12);
    localStorage.setItem(key,JSON.stringify(rounds));
    localStorage.setItem(kind+":"+scope,JSON.stringify(round));
  }

  threadStatus(n) {
    if (n.resolved) return n.approved ? "Approved" : "Resolved";
    const last=this.replies(n).at(-1);
    if (last?.addressed && last.time>=(n.updated || 0)) return "Addressed. Verify";
    if (n.reviewRevision) {
      const file=this.tree.files.find(f=>f.path===n.path) || this.ignored?.items?.find(f=>f.path===n.path);
      if (!file) return "Outside this diff";
      if (file.stamp && n.reviewRevision!==revision(this.tree,file)) return "Diff changed. Verify";
    }
    return "Open";
  }

  saveCheckpoint(cx,kind,agent) {
    const tree=this.tree,space=this.space,scope=this.scope;
    if (!tree || tree.session || tree.error || tree.commit || tree.layer || tree.patch || this.capturing) return;
    this.capturing=true;
    cx.spawn(async c=>{
      try {
        const snap=await this.checkpoint(tree,space);
        if (scope!==this.scope) return;
        this.recordRound(scope,kind,{...snap,agent},this.notes);
        this.error=snap.skipped ? snap.skipped+" files unavailable for comparison." : null;
      } catch(e) { if (scope===this.scope) this.error=e.message; }
      finally { this.capturing=false;c.notify(); }
    });
  }

  watchTurn(agent,cx) {
    this.turnWatch={agent,scope:this.scope};
    this.observeTurn(current(),cx);
  }

  observeTurn(c,cx) {
    if (Markr.promptDrafts.size > 0) this.syncPromptDrafts();
    const w=this.turnWatch;
    if (!w) return;
    if (w.scope!==this.scope) { this.turnWatch=null;return; }
    const a=c?.agents.find(a=>sameAgent(a,w.agent));
    if (!a || !["working","idle"].includes(a.status)) {this.turnWatch=null;return;}
    if (a.status==="working" && !this.capturing) {
      this.turnWatch=null;
      this.saveCheckpoint(cx,"turn",w.agent);
    }
  }

  openEditor(cx) {
    if (this.tree.commit || this.tree.session || this.tree.layer || this.file.protected || this.file.status==="D") {
      this.error="Open a local file that still exists.";
      return;
    }
    const line=this.rows[this.cursor]?.next || this.selection?.from || 1;
    const target=this.tree.root+"/"+this.file.path+":"+line+":1";
    const zed=this.filter.editor==="zed";
    cx.spawn(async c=>{
      try {
        const r=await exec(zed?"zed":"code",zed?[target]:["--goto",target]);
        if (r.code) throw new Error();
      } catch {this.error="Could not open the editor. Check its command-line launcher.";c.notify();}
    });
  }

  async checkpoint(tree,space,approved) {
    return request({action:"snapshot",space,root:tree.root,head:tree.head,branch:tree.branch,plan:tree.plan,approved});
  }

  compare(cx,kind,round=null,refresh=false) {
    if (this.busy || this.edit || !this.tree || this.tree.session) return;
    const source=this.trees.find(t=>scopeKey(this.space,t)===this.scope) ||
      this.trees.find(t=>t.root===this.tree.root && !t.plan) || this.tree;
    const checkpoint=round || (kind && read(kind+":"+this.scope,null));
    if (!refresh) {
      this.since=false;
      this.mode=null;
      this.invalidate();
    }
    const last=this.file?.path || source.files[0]?.path;
    const select=tree=>{
      this.resetFile();
      this.selectTree(tree,cx);
      const file=tree.files.find(f=>f.path===last) || tree.files[0];
      if (file && !this.file) this.open(file,cx,kind ? false : !!tree.plan);
    };
    if (!kind) {
      this.error=null;
      select(source);
      if (!source.plan) this.scan(cx,true);
      return;
    }
    if (!checkpoint) return;
    this.dirty.delete(source.root);
    const job=++this.epoch, space=this.space, scope=this.scope;
    this.busy=true;
    cx.spawn(async c=>{
      try {
        const data=await request({action:"compare",space,root:source.root,branch:source.branch,checkpoint:checkpoint.id});
        if (job!==this.epoch || scope!==this.scope || this.edit || this.mode) return;
        this.error=null;
        const skipped=data.files.filter(f=>f.skipped).length;
        const tree={...source,...data,checkpoint:checkpoint.id,kind,round:checkpoint,
          reason:"Since "+kind+"  /  "+localDate(checkpoint.time)+(skipped?"  /  "+skipped+" unavailable":"")};
        if (!refresh) this.resetFile();
        this.selectTree(tree,c,!refresh);
        const file=data.files.find(f=>f.path===last) || data.files[0];
        if (file && !this.file) this.open(file,c,false);
      } catch(e) {
        if (job===this.epoch) this.error=e.message;
      } finally {
        if(job===this.epoch) {this.busy=false;c.notify();}
      }
    });
  }

  watchKey() {
    return JSON.stringify([this.terminal, this.scope, this.tree?.base]);
  }

  loadIgnored(cx) {
    const tree=this.tree;
    this.ignored=null;
    if (!this.filter.showIgnored || !tree || tree.plan || tree.session || tree.error || tree.commit || tree.kind || tree.layer) {
      if (this.filter.status==="!") this.fileOptions({status:null});
      if (this.file?.status==="!" && !this.edit) this.resetFile();
      return;
    }
    const state=this.ignored={loading:true};
    cx.spawn(async c=>{
      try {
        const {ignored,partial}=await request({action:"ignored",root:tree.root,branch:tree.branch,head:tree.head});
        if (state!==this.ignored || this.tree!==tree) return;
        const paths=new Set(tree.files.map(f=>f.path));
        this.ignored={items:ignored.filter(f=>!paths.has(f.path)),partial};
        const resume=state.resume;
        if (resume?.ticket===this.ticket && !this.tool && !this.mode && !this.edit && !this.since) {
          const file=this.ignored.items.find(f=>f.path===resume.path);
          if (file) {
            this.open(file,c,resume.rendered);
            if (resume.draft) this.compose(null,c,resume.draft,resume.draft.version || resume.version);
          } else if (resume.draft) this.resumeDraft(c);
        }
      } catch(e) {
        if (state===this.ignored) this.ignored={error:e.message};
      }
      c.notify();
    });
  }

  files() {
    const files = this.tree?.files || [];
    const baseline = this.watch.get(this.watchKey());
    if (this.since && baseline) return watched(files, baseline.files);
    return this.ignored?.items ? files.concat(this.ignored.items) : files;
  }

  canonicalRepoFor(tree) {
    if (!tree || tree.plan || tree.session) return null;
    return (this.repositories || []).find(r =>
      r.root === tree.root || (r.worktrees || []).some(w => w.root === tree.root)
    ) || null;
  }

  openTopPopover(kind, cx, opts = {}) {
    if (this.edit || this.sending || this.updating) return;
    if (this.topPopover === kind && !opts.tab && !opts.keepOpen) {
      this.closeTopPopover(cx);
      return;
    }
    this.openMenu = null;
    this.tool = null;
    if (this.mode === "base") this.mode = null;
    const activeTree = this.tree && !this.tree.session ? this.tree : this.filesTarget();
    if (kind === "base") {
      if (!activeTree || activeTree.plan || activeTree.pull) {
        this.topPopover = null;
        return;
      }
      if (this.tree?.session) this.selectTree(activeTree, cx);
      this.topPopover = "base";
      this.baseIndex = 0;
      this.base.set_value("");
      this.baseScroll?.scroll_to_item?.(0, "top");
      const subView = Boolean(activeTree.layer || (activeTree.commit && !activeTree.ref) || activeTree.kind);
      if (!subView) {
        const repoRoot = this.canonicalRepoFor(activeTree)?.root || activeTree.root;
        this.popoverRepoRoot = repoRoot;
        this.loadPopoverBranches(cx, repoRoot, false);
        cx?.timer?.after?.(1, () => { if (this.topPopover === "base") this.base.focus(); });
      } else {
        this.handle?.focus?.();
      }
      cx?.notify?.();
      return;
    }
    const repo = this.canonicalRepoFor(activeTree) || this.repositories?.[0] || null;
    this.popoverRepoRoot = opts.repoRoot || repo?.root || activeTree?.root || null;
    this.topPopover = "context";
    this.contextTab = opts.tab || "worktrees";
    this.contextIndex = 0;
    this.contextSearch.set_value(opts.query ?? "");
    this.contextScroll?.scroll_to_item?.(0, "top");
    if (this.contextTab === "branches" && this.popoverRepoRoot) {
      this.loadPopoverBranches(cx, this.popoverRepoRoot, false);
    }
    cx?.timer?.after?.(1, () => { if (this.topPopover === "context") this.contextSearch.focus(); });
    cx?.notify?.();
  }

  closeTopPopover(cx) {
    if (!this.topPopover) return;
    this.topPopover = null;
    this.contextSearch?.blur?.();
    this.base?.blur?.();
    if (this.mode === "base") this.mode = null;
    this.handle?.focus?.();
    cx?.notify?.();
  }

  loadPopoverBranches(cx, root, refresh = false) {
    if (!root) { this.popoverBranchState = null; return; }
    const cached = this.branchCache.get(root);
    if (!refresh && cached && Date.now() - cached.time < 60000) {
      this.popoverBranchState = { root, loading: false, error: null };
      return;
    }
    const seq = ++this.popoverBranchSeq;
    const key = this.key;
    this.popoverBranchState = { root, loading: true, error: null };
    cx?.spawn?.(async c => {
      try {
        const data = await request({ action: "branches", root });
        if (seq !== this.popoverBranchSeq || key !== this.key) return;
        this.branchCache.delete(root);
        if (this.branchCache.size >= 4) this.branchCache.delete(this.branchCache.keys().next().value);
        this.branchCache.set(root, { ...data, time: Date.now(), stats: new Map() });
        this.popoverBranchState = { root, loading: false, error: null };
      } catch (e) {
        if (seq === this.popoverBranchSeq) {
          this.popoverBranchState = { root, loading: false, error: e.message || "Could not list branches." };
        }
      }
      c.notify();
    });
  }

  contextItems(context) {
    const q = (this.contextSearch?.value() || "").trim();
    const ql = q.toLowerCase();
    const activeTree = this.tree && !this.tree.session ? this.tree : this.filesTarget();
    const owners = new Map();
    for (const { agent, checkout } of associations(context, this.repositories || [], this.assigned || new Map())) {
      if (!checkout?.root) continue;
      if (!owners.has(checkout.root)) owners.set(checkout.root, []);
      owners.get(checkout.root).push(agent);
    }

    if (this.contextTab === "branches") {
      const repoRoot = this.popoverRepoRoot || this.canonicalRepoFor(activeTree)?.root || this.repositories?.[0]?.root || activeTree?.root;
      const cached = repoRoot ? this.branchCache.get(repoRoot) : null;
      const rows = (cached?.branches || []).filter(b =>
        !ql || b.name.toLowerCase().includes(ql) || (b.worktree && fileName(b.worktree).toLowerCase().includes(ql))
      );
      if (ql) {
        rows.sort((a, b) => Number(b.name.toLowerCase().startsWith(ql)) - Number(a.name.toLowerCase().startsWith(ql)));
      }
      return rows.map(row => ({
        kind: "branch",
        id: "br:" + row.ref,
        repoRoot,
        row,
        isActive: Boolean(activeTree && (activeTree.ref === row.ref || (!activeTree.ref && row.worktree && activeTree.root === row.worktree))),
        agents: row.worktree ? (owners.get(row.worktree) || []) : [],
      }));
    }

    const items = [];
    const repos = this.repositories?.length
      ? this.repositories
      : (this.trees || []).filter(tr => !tr.session && !tr.plan).map(tr => ({
          root: tr.root,
          worktrees: [{ root: tr.root, branch: tr.branch, updated: tr.updated }],
        }));
    const multiRepo = repos.length > 1;
    for (const repo of repos) {
      const repoName = fileName(repo.root);
      const matched = (repo.worktrees || []).filter(w => {
        if (!ql) return true;
        return (w.branch || "").toLowerCase().includes(ql) ||
          fileName(w.root).toLowerCase().includes(ql) ||
          w.root.toLowerCase().includes(ql) ||
          repoName.toLowerCase().includes(ql);
      });
      if (!matched.length) continue;
      if (multiRepo) items.push({ header: true, id: "hdr:" + repo.root, title: repoName });
      for (const w of matched) {
        const scanned = (this.trees || []).find(tr => tr.root === w.root && !tr.plan && !tr.session && !tr.ref);
        const diffTotals = scanned && !scanned.error ? totals(scanned.files || []) : null;
        const isActive = Boolean(activeTree && activeTree.root === w.root && !activeTree.plan && !activeTree.ref);
        items.push({
          kind: "worktree",
          id: "wt:" + w.root,
          repoRoot: repo.root,
          repoName,
          root: w.root,
          folder: fileName(w.root),
          branch: w.branch || "detached",
          isMain: w.root === repo.root,
          isActive,
          scanned,
          diffTotals,
          agents: owners.get(w.root) || [],
          updated: w.updated,
        });
      }
    }

    const planDocs = [...(this.docs?.get(this.space) || [])];
    if (activeTree?.plan && !planDocs.some(d => scopeKey(this.space, d) === scopeKey(this.space, activeTree))) {
      planDocs.push(activeTree);
    }
    const matchedPlans = planDocs.filter(p => {
      if (!ql) return true;
      const name = p.files?.[0]?.path || "Plan";
      return name.toLowerCase().includes(ql) || (p.root || "").toLowerCase().includes(ql);
    });
    if (matchedPlans.length) {
      if (items.length) items.push({ header: true, id: "hdr:plans", title: "Open plans" });
      for (const p of matchedPlans) {
        items.push({
          kind: "plan",
          id: "plan:" + scopeKey(this.space, p),
          tree: p,
          title: p.files?.[0]?.path || "Plan",
          folder: fileName(p.root),
          isActive: Boolean(activeTree && scopeKey(this.space, activeTree) === scopeKey(this.space, p)),
        });
      }
    }

    if (ql && !items.some(it => !it.header) && (this.popoverRepoRoot || repos.length)) {
      items.push({ kind: "search-branches", id: "jump-branches", query: q });
    }
    return items;
  }

  activateContextItem(cx, index = this.contextIndex, createWorktree = false) {
    const items = this.contextItems(current());
    let item = items[index];
    if (item?.header) item = items.find((it, i) => i > index && !it.header) || items.find(it => !it.header);
    if (!item) return;
    if (item.kind === "search-branches") {
      this.contextTab = "branches";
      this.contextIndex = 0;
      this.contextScroll?.scroll_to_item?.(0, "top");
      const targetRoot = this.popoverRepoRoot || this.repositories?.[0]?.root || this.tree?.root;
      if (targetRoot) {
        this.popoverRepoRoot = targetRoot;
        this.loadPopoverBranches(cx, targetRoot, false);
      }
      this.contextSearch?.focus?.();
      cx?.notify?.();
      return;
    }
    if (item.kind === "worktree") {
      this.closeTopPopover(cx);
      this.mode = null;
      if (item.scanned && !item.scanned.error) this.selectTree(item.scanned, cx);
      else this.scan(cx, true, false, item.root);
      cx?.notify?.();
      return;
    }
    if (item.kind === "plan") {
      this.closeTopPopover(cx);
      this.mode = null;
      this.selectTree(item.tree, cx);
      cx?.notify?.();
      return;
    }
    if (item.kind === "branch") {
      if (item.row.worktree) {
        this.closeTopPopover(cx);
        this.mode = null;
        const scanned = (this.trees || []).find(tr => tr.root === item.row.worktree && !tr.plan && !tr.session && !tr.ref);
        if (scanned && !scanned.error) this.selectTree(scanned, cx);
        else this.scan(cx, true, false, item.row.worktree);
        cx?.notify?.();
        return;
      }
      if (createWorktree) {
        this.closeTopPopover(cx);
        this.worktreePrompt(item.repoRoot, item.row, false);
        if (this.workJob) this.workJob.returnTo = null;
        cx?.notify?.();
        return;
      }
      this.openBranchDiff(cx, item.repoRoot, item.row);
    }
  }

  openBranchDiff(cx, root, row, baseRow = null) {
    if (!root || !row || this.busy || this.edit) return;
    const cached = this.branchCache.get(root);
    const branches = cached?.branches || [];
    let targetBase = baseRow;
    if (!targetBase && this.tree?.ref && (this.canonicalRepoFor(this.tree)?.root || this.tree.root) === root && this.tree.baseRef) {
      targetBase = branches.find(b => b.ref === this.tree.baseRef && b.ref !== row.ref);
    }
    if (!targetBase && cached?.base) {
      targetBase = branches.find(b => b.ref === cached.base && b.ref !== row.ref);
    }
    if (!targetBase) {
      targetBase = branches.find(b => b.ref !== row.ref && /^(origin\/)?(main|master|develop)$/.test(b.name)) ||
        branches.find(b => b.ref !== row.ref);
    }
    if (!targetBase || targetBase.ref === row.ref) {
      this.error = "Choose a different base branch to compare against.";
      this.closeTopPopover(cx);
      return;
    }
    this.closeTopPopover(cx);
    const job = ++this.epoch;
    const key = this.key;
    this.busy = true;
    this.error = null;
    cx.spawn(async c => {
      try {
        const tree = await request({
          action: "branch", root, ref: row.ref, head: row.head,
          baseRef: targetBase.ref, baseHead: targetBase.head,
        });
        if (job !== this.epoch || key !== contextKey(current())) return;
        this.mode = this.error = null;
        this.since = false;
        this.selectTree(tree, c);
        if (!this.file && tree.files?.length) this.open(tree.files[0], c);
        this.handle?.focus?.();
      } catch (e) {
        if (job === this.epoch) this.error = e.message;
      } finally {
        if (job === this.epoch) {
          this.busy = false;
          c.notify();
        }
      }
    });
  }

  baseItems() {
    const tr = this.tree && !this.tree.session ? this.tree : this.filesTarget();
    if (!tr || tr.plan || tr.pull) return [];
    const subView = Boolean(tr.layer || (tr.commit && !tr.ref) || tr.kind);
    if (subView) {
      return [
        { kind: "subview", action: "full", id: "sub-full", label: "Return to full branch diff", hint: tr.branch || "Branch", glyph: "branch" },
        { kind: "subview", action: "staged", id: "sub-staged", label: "Staged changes vs HEAD", hint: "Index", glyph: "layers", isActive: tr.layer === "staged" },
        { kind: "subview", action: "unstaged", id: "sub-unstaged", label: "Unstaged changes vs Index", hint: "Working tree", glyph: "layers", isActive: tr.layer === "unstaged" },
        { kind: "subview", action: "range", id: "sub-range", label: "Compare commits…", hint: "Commit range", glyph: "commit", isActive: Boolean(tr.commit && !tr.ref) },
      ];
    }
    const q = (this.base?.value() || "").trim();
    const ql = q.toLowerCase();
    const repoRoot = this.canonicalRepoFor(tr)?.root || tr.root;
    const cached = this.branchCache.get(repoRoot);
    const customSaved = this.bases.find(b => b.root === tr.root && b.branch === tr.branch)?.base || "";
    const isReadOnly = Boolean(tr.ref && !tr.pull);
    const items = [];
    const seenValues = new Set();

    if (!isReadOnly) {
      if (!ql || "automatic".includes(ql) || "auto".includes(ql) || "merge base".includes(ql)) {
        items.push({
          kind: "base", id: "base-auto", value: "", label: "Automatic",
          hint: tr.base && !customSaved && !tr.error ? "Detected: " + tr.base : "Auto-detect merge base",
          isActive: !customSaved && !tr.error,
        });
        seenValues.add("");
      }
      if (!ql || "head".includes(ql) || "uncommitted".includes(ql)) {
        items.push({
          kind: "base", id: "base-head", value: "HEAD", label: "HEAD",
          hint: "Uncommitted changes only",
          isActive: customSaved === "HEAD",
        });
        seenValues.add("HEAD");
      }
    }

    const defaultNames = ["origin/main", "main", "origin/master", "master", "develop"];
    const rawBranches = (cached?.branches || []).filter(b => !(isReadOnly && b.ref === tr.ref));
    if (rawBranches.length) {
      const rank = b => {
        if (isReadOnly ? b.ref === tr.baseRef : (customSaved && b.name === customSaved)) return 0;
        if (b.ref === cached?.base) return 1;
        const di = defaultNames.indexOf(b.name);
        if (di >= 0) return 2 + di;
        return 20;
      };
      const sorted = rawBranches.slice().sort((a, b) => rank(a) - rank(b));
      for (const b of sorted) {
        if (ql && !b.name.toLowerCase().includes(ql)) continue;
        const val = isReadOnly ? b.ref : b.name;
        if (seenValues.has(val)) continue;
        seenValues.add(val);
        const isDefault = b.ref === cached?.base || (!customSaved && !isReadOnly && tr.base === b.name);
        items.push({
          kind: "base",
          id: "base-br-" + b.ref,
          value: val,
          label: b.name,
          hint: (isDefault ? "Default · " : "") + (b.remote ? "Remote" : b.worktree ? "Worktree" : "Local"),
          isActive: isReadOnly ? tr.baseRef === b.ref : customSaved === b.name,
          row: b,
        });
      }
    } else if (!isReadOnly) {
      const fallbacks = [...new Set([tr.base, "origin/main", "main", "master"].filter(Boolean))];
      for (const name of fallbacks) {
        if (seenValues.has(name) || (ql && !name.toLowerCase().includes(ql))) continue;
        seenValues.add(name);
        items.push({
          kind: "base",
          id: "base-fb-" + name,
          value: name,
          label: name,
          hint: name === tr.base && !customSaved ? "Detected base" : "Branch",
          isActive: customSaved === name,
        });
      }
    }

    if (!isReadOnly && q && !items.some(it => it.value.toLowerCase() === ql || it.label.toLowerCase() === ql)) {
      items.push({
        kind: "base", id: "base-custom", value: q,
        label: 'Compare against "' + q + '"',
        hint: "Custom ref or commit SHA",
        custom: true,
      });
    }
    return items;
  }

  activateBaseItem(cx, index = this.baseIndex) {
    const items = this.baseItems();
    const item = items[index] || items.find(it => !it.header);
    if (!item) {
      if (!this.tree?.ref && this.base.value().trim()) this.applyBaseRef(cx, this.base.value().trim());
      return;
    }
    if (item.kind === "subview") {
      this.closeTopPopover(cx);
      if (item.action === "full") this.compare(cx, null);
      else if (item.action === "staged") this.command("staged", cx);
      else if (item.action === "unstaged") this.command("unstaged", cx);
      else if (item.action === "range") this.command("range", cx);
      cx?.notify?.();
      return;
    }
    if (item.kind === "base") this.applyBaseRef(cx, item.value, item.row || null);
  }

  applyBaseRef(cx, baseValue, branchRow = null) {
    if (this.busy) return;
    const tr = this.tree && !this.tree.session ? this.tree : this.filesTarget();
    if (!tr || tr.plan || tr.pull) return;
    const base = String(baseValue ?? "").trim();
    if (tr.ref && !tr.pull) {
      const repoRoot = this.canonicalRepoFor(tr)?.root || tr.root;
      const cached = this.branchCache.get(repoRoot);
      const currentRow = cached?.branches.find(r => r.ref === tr.ref) || { ref: tr.ref, name: tr.branch, head: tr.head };
      const targetBase = branchRow || cached?.branches.find(r => r.ref === base || r.name === base);
      if (!targetBase) {
        this.error = "Choose a local or remote branch as comparison base.";
        this.closeTopPopover(cx);
        return;
      }
      this.openBranchDiff(cx, repoRoot, currentRow, targetBase);
      return;
    }
    const { branch, root } = tr;
    this.bases = this.bases.filter(b => b.root !== root || b.branch !== branch);
    if (base) this.bases.push({ branch, root, base });
    localStorage.setItem("bases-v1", JSON.stringify(this.bases));
    this.closeTopPopover(cx);
    this.mode = null;
    this.since = false;
    this.scan(cx, true, false, root);
    cx?.notify?.();
  }

  changeBase(cx) {
    if (this.mode !== "base" && this.topPopover !== "base") return;
    this.applyBaseRef(cx, this.base.value());
  }

  remember(root, save) {
    const key = pinKey(this.space);
    const pins = new Set(read(key, []));
    if (save) pins.add(root); else pins.delete(root);
    localStorage.setItem(key, JSON.stringify([...pins]));
    this.pinned = [...pins];
    this.catalogs.delete(this.key);
    this.attachments.get(this.space)?.delete(root);
  }

  forget(cx, root) {
    if (this.busy || this.edit || this.key !== contextKey(current())) return;
    this.remember(root, false);
    if (this.mode !== "worktrees") this.mode = null;
    this.scan(cx, true);
  }

  attach(cx, path, save, exact = true) {
    if (this.busy || this.edit || this.key !== contextKey(current())) return;
    const job = ++this.epoch;
    this.busy = true;
    cx.spawn(async cx => {
      try {
        const { root, selected } = await request({ action: "resolve", path, exact });
        if (job !== this.epoch || this.key !== contextKey(current())) return;
        if (save) this.remember(root, true);
        else {
          const temporary = this.attachments.get(this.space) || new Set();
          temporary.add(root);
          this.attachments.set(this.space, temporary);
        }
        this.busy = false;
        this.mode = null;
        this.scan(cx, true, false, selected);
      } catch (e) {
        if (job === this.epoch) this.error = e.message;
      } finally {
        if (job === this.epoch) {
          this.busy = false;
          cx.notify();
        }
      }
    });
  }

  choose(cx, plan, save = false) {
    const key = this.key, mode = this.mode;
    cx.spawn(async cx => {
      try {
        const path = plan ? (await pickFiles({prompt: plan==="patch" ? "Open unified diff" : "Open Markdown plan"}))?.[0]
                          : await pickFolder({prompt: save ? "Remember repository in this Space" : "Open repository once"});
        if (!path || this.key !== key || key !== contextKey(current()) || this.edit || mode !== this.mode) return;
        if (!plan) {
          this.attach(cx, path, save, false);
          return;
        }
        this.epoch++;
        this.busy = false;
        this.error = null;
        const patch=plan==="patch";
        if (!patch && !markdown(path)) throw new Error("Choose a Markdown document.");
        const name = fileName(path), root = path.slice(0, -name.length - 1) || "/";
        const file = { path: name, old: name, status: "P" };
        const tree = { root, branch: "plan:" + name, plan: true, folders: [], files: [file] };
        if (patch) {
          const {stamp}=await request({action:"patch",path});
          if (this.key!==key || key!==contextKey(current()) || this.mode!==mode || this.edit) return;
          tree.patch=true;
          tree.branch="patch:"+name+":"+stamp;
          file.stamp=stamp;
        }
        const keep = item => scopeKey(this.space, item) !== scopeKey(this.space, tree);
        this.docs.set(this.space, [...(this.docs.get(this.space) || []).filter(keep), tree]);
        this.trees = [...this.trees.filter(keep), tree];
        this.selectTree(tree, cx);
        if (!this.edit) this.open(file, cx, !patch);
      } catch (e) {
        if (key === this.key) this.error = e.message;
      }
      cx.notify();
    });
  }

  invalidate(root, paths) {
    this.cacheEpoch++;
    const broad = !paths || paths.some(p => !p.startsWith(root+"/") || p === root+"/.git" ||
      (p.startsWith(root+"/.git/") && !p.endsWith(".lock")) || p.endsWith("/.gitattributes"));
    for (const [key,entry] of this.previews) {
      if (root && entry.root !== root) continue;
      if (broad || paths.some(p => entry.path === p || entry.path.startsWith(p+"/") ||
        (entry.data.figures?.length && /\.svg$/i.test(p)))) this.previews.delete(key);
    }
  }

  showPreview(entry, rendered) {
    const replacing=!!this.preview;
    if (replacing) {
      this.page=this.layoutCache=this.hit=null;
      this.cursor=-1;
    }
    this.preview = entry.data;
    if (entry.data.stamp && this.tree.plan) {
      this.file.stamp=entry.data.stamp;
      this.index=null;
    }
    this.rows = entry.rows;
    this.columns = entry.columns;
    this.markdown = rendered && typeof entry.data.text === "string";
    this.loading = this.pendingRender = false;
    this.revealLine();
    if (this.thread && !replacing) this.revealThread();
    if (this.findOpen) this.hits=textHits(this.rows,this.markdown ? this.preview.text : null,this.find.value());
  }

  cachePreview(key, entry) {
    if (entry.cost > 2000000) return;
    let used = entry.cost;
    for (const value of this.previews.values()) used += value.cost;
    const limit=this.filter.cache ?? 16;
    const budget = limit*256000;
    if (!limit || entry.cost>budget) return;
    while (this.previews.size >= limit || used > budget) {
      const oldest = this.previews.keys().next().value;
      used -= this.previews.get(oldest).cost;
      this.previews.delete(oldest);
    }
    this.previews.set(key,entry);
  }

  open(file, cx, rendered = (this.tree.plan && !this.tree.checkpoint) || (!!this.filter.preview && markdown(file.path)), refresh=false) {
    if (this.tree?.plan && !this.tree.checkpoint) rendered = true;
    const keep = refresh && this.file?.path===file.path && !file.protected && !this.images &&
      this.preview && !this.preview.error && !this.edit;
    if (keep) {
      this.ticket++;
      this.selection = this.line = null;
    } else {
      this.handle?.focus();
      this.capture();
      this.resetFile();
      this.mode = null;
      this.tool = null;
      this.scroll.scroll_to_item(0, "top");
      this.diffScroll?.scroll_to_item?.(0);
      this.documentId = this.ticket;
    }
    this.file = file;
    this.loading = true;
    this.pendingRender = rendered;
    const { root, branch, fork, head, plan,checkpoint,commit,layer,patch } = this.tree;
    const whitespace=!!this.filter.whitespace && !checkpoint;
    const space=this.space,extend=this.extended;
    const ticket = this.ticket;
    const render = rendered && markdown(file.path) ? palette(theme()) : null;
    const cacheable = !plan && this.filter.cache!==0 && !this.filter.manual && file.stamp && !file.protected && !this.blockedWatches.has(root);
    const key = cacheable && JSON.stringify([this.scope, head, fork, file.path, file.stamp, render,checkpoint,extend,whitespace]);
    const entry = key && this.previews.get(key);
    const version = this.cacheEpoch;
    if (entry) {
      this.previews.delete(key);
      if (commit || Date.now() - entry.at < 30000) {
        this.previews.set(key,entry);
        this.showPreview(entry,rendered);
        return;
      }
    }
    if (!keep) cx.timer.after(180,c=>{
      if (this.ticket===ticket && this.loading) {this.showLoading=true;c.notify();}
    });
    cx.spawn(async cx => {
      try {
        const data = await request(patch ? {action:"patch",path:root+"/"+file.path,stamp:file.stamp} :
          { action: "preview", root, branch, head, fork, plan, file, render,space,checkpoint,commit,extend,layer,whitespace });
        data.palette = render?.join("");
        if (this.ticket !== ticket) return;
        const rows = diffRows(data);
        const columns = rows.reduce((n,r) => Math.max(n,r.text.length),0);
        const cost = (data.text?.length || 0) + (data.patch?.length || 0) + rows.length * 96;
        const next = {root,path:root+"/"+file.path,data,rows,columns,cost,at:Date.now()};
        if (key && version === this.cacheEpoch) this.cachePreview(key,next);
        this.showPreview(next,rendered);
      } catch (e) {
        if (this.ticket!==ticket) return;
        const failed={root,path:root+"/"+file.path,data:{error:e.message},rows:[],columns:0,cost:128,at:Date.now()};
        if (key && version===this.cacheEpoch && /^(Binary file\. |The file is larger than 1 MiB\.)/.test(e.message))
          this.cachePreview(key,failed);
        this.showPreview(failed,false);
      } finally {
        if (ticket === this.ticket) {
          this.pendingRender = this.loading = false;
          cx.notify();
        }
      }
    });
  }

  storeDraft() {
    if (!this.edit || !this.scope) return;
    const body=this.comment.value(),key="draft:"+this.scope;
    if (!body.trim()) {
      this.drafts.delete(this.scope);
      localStorage.removeItem?.(key);
      return;
    }
    const saved={...this.edit,body,version:this.editVersion,rendered:this.markdown || this.pendingRender};
    this.drafts.set(this.scope,saved);
    localStorage.setItem(key,JSON.stringify(saved));
  }

  resumeDraft(cx) {
    const draft=this.drafts.get(this.scope);
    if (!draft) return;
    if (draft.response && !this.response) {
      const item=read("responses:"+this.space,[]).find(r=>r.id===draft.response);
      if (item) this.openResponse(item,cx);
    }
    this.compose(null,cx,draft,draft.version);
  }

  capture() {
    if (!this.edit) return;
    this.storeDraft();
    this.comment.blur();
    this.edit = null;
  }

  compose(anchor, cx, note, original, opts = {}) {
    if (this.loading && !note) return;
    if (!this.file && !note) return;
    if (this.edit) return;
    this.editOrigin = opts.origin || "inline";
    const reply=note?.replyTo;
    if (reply) {
      this.foldedNotes.delete(reply);
      this.deleting=null;
      this.openMenu=null;
      if (this.mode!=="notes" && this.mode!=="inbox" && this.file?.path===note.path && (!this.tree.session || this.response)) {
        this.openThread(reply);
        const parent=this.notes.find(n=>n.id===reply);
        if (parent) this.repliesScroll?.scroll_to_item(this.replies(parent).length);
      } else {
        if (this.mode!=="inbox" && !this.tree.session) this.mode="notes";
        const index=this.orderedNotes().findIndex(({n})=>n.id===reply);
        if (index>=0) this.notesScroll?.scroll_to_item?.(index);
      }
    } else {
      this.thread=null;
      if (!opts.keepMode) this.mode=null;
    }
    if (this.response && anchor?.kind==="file") anchor={...anchor,label:"Whole response"};
    this.edit = note ? {...note} : { path: this.file.path, anchor,
      ...(this.response ? {source:this.response.source,response:this.response.id,sessionTitle:this.response.sessionTitle} : {}) };
    if (!note && this.file.stamp && !this.tree.session) this.edit.reviewRevision=revision(this.tree,this.file);
    delete this.edit.version;
    delete this.edit.rendered;
    const version = JSON.stringify([this.tree?.fork,this.tree?.head,this.file?.stamp]);
    this.editVersion = original || version;
    this.draftChanged = !!original && (original !== version || !!this.tree?.plan);
    this.comment=reply ? this.replyInput : this.noteInput;
    this.comment.set_value(this.edit.body || "");
    this._commentEmpty = !this.comment.value().trim();
    this.selection = this.line = null;
    cx.timer.after(1, () => { if (this.edit) this.comment.focus(); });
    cx.notify();
  }

  chooseLine(i, cx, side) {
    if (this.edit?.id || this.edit?.replyTo || !this.rows[i] || this.rows[i].kind === "@") return;
    const anchor = lineAnchor(this.rows, this.line ?? i, i, side);
    if (side && this.line!=null && this.edit?.anchor.side!==side) {
      this.error = "Select lines in the same column.";
      cx.notify();
      return;
    }
    if (!anchor) {
      this.error = "Select lines on one side of the same diff block.";
      cx.notify();
      return;
    }
    this.error = null;
    if (this.edit) {
      if (this.edit.anchor.kind !== "lines") return;
      this.edit.anchor = anchor;
    } else {
      this.compose(anchor, cx);
      this.line = i;
    }
    cx.notify();
  }

  openThread(id) {
    this.thread = id;
    this.foldedNotes.delete(id);
    this.expanded.add(id);
  }

  hideFindings() {
    if (this.findings?.items.some(n=>n.id===this.thread)) this.thread=null;
    this.findings=null;
  }

  toggleFindings(cx) {
    if (this.findings) {
      this.inspectorOpen = false;
      return this.hideFindings();
    }
    const tree=this.tree;
    if (!tree || tree.plan || tree.session || tree.checkpoint || tree.commit || tree.layer || tree.error) return;
    this.findings={items:[]};
    this.inspectorOpen = true;
    this.inspectorTab = "findings";
    this.loadFindings(cx);
  }

  loadFindings(cx,dismiss) {
    const panel=this.findings;
    if (!panel || panel.loading) return;
    const {head,fork}=this.tree, scope=this.scope;
    panel.loading=true;
    panel.error=null;
    cx.spawn(async c=>{
      try {
        const data=await request({action:"threads",scope,findings:{head,fork},dismiss});
        if (this.findings!==panel) return;
        const items=data.findings;
        for (const note of items) note.anchor={...note.anchor,changedOnly:true};
        if (panel.items.some(n=>n.id===this.thread) && !items.some(n=>n.id===this.thread)) this.thread=null;
        panel.items=items;
      } catch (e) {
        panel.error=e.message || "Could not load findings. Try again.";
      } finally {
        panel.loading=false;
        if (this.findings===panel) c.notify();
      }
    });
  }

  visitFinding(id,cx) {
    const note=this.findings?.items.find(n=>n.id===id);
    if (!note || this.edit || this.busy) return;
    const file=this.tree.files.find(f=>f.path===note.path && !f.protected);
    if (file) this.open(file,cx,false);
    else this.resetFile();
    this.thread=id;
    const idx = this.findings.items.indexOf(note);
    if (idx >= 0) this.findingScroll?.scroll_to_item?.(idx);
    if (this.preview) this.revealThread();
  }

  repliesFor(n, scope = this.scope) {
    const agentReplies = scope === this.scope
      ? (this.mail?.[n.id]?.replies || this.inbox?.mail?.get(scope)?.[n.id]?.replies)
      : this.inbox?.mail?.get(scope)?.[n.id]?.replies;
    return conversation({ ...n, agentReplies });
  }

  replies(n) {
    return this.repliesFor(n, this.scope);
  }

  refreshReplies(cx) {
    if (!this.scope || this.fetching===this.scope || !this.notes.some(n => n.shared)) return;
    const scope = this.scope;
    this.fetching = scope;
    cx.spawn(async c => {
      try {
        const data = await request({ action: "threads", scope, ids: this.notes.map(n => n.id) });
        if (scope !== this.scope) return;
        this.mail = data.threads;
      } catch (e) {
        if (scope === this.scope) this.error = e instanceof HelperError ? e.message : "Could not read agent replies. Try Refresh.";
      } finally {
        if (this.fetching===scope) this.fetching = null;
        c.notify();
      }
    });
  }

  notesCurrent() {
    const latest = read(noteKey(this.scope), []);
    if (JSON.stringify(this.notes) === JSON.stringify(latest)) return true;
    this.notes = latest;
    this.error = "Comments changed in another view. Review them before saving.";
    return false;
  }

  updateNote(id, next) {
    this.deleting = null;
    if (!this.notesCurrent()) return false;
    const notes = this.notes.slice();
    const index = notes.findIndex(n => n.id === id);
    if (!next && index >= 0) notes.splice(index, 1);
    else if (index >= 0) notes[index] = next;
    else if (next) notes.push(next);
    localStorage.setItem(noteKey(this.scope), JSON.stringify(notes));
    this.sendErrors?.delete(id);
    this.notes = notes;
    if (this.inbox?.reviews?.has(this.scope)) {
      const entry = this.inbox.reviews.get(this.scope);
      this.inbox.reviews.set(this.scope, { ...entry, notes });
    }
    this.error = null;
    return true;
  }

  change(n, next, cx, saved) {
    const commit = context => {
      if (!this.updateNote(n.id, next)) return;
      if (saved) saved(context);
    };
    if (!n.shared) return commit(cx);
    if (this.updating || !this.notesCurrent()) return;
    const scope = this.scope;
    this.updating = true;
    cx.spawn(async c => {
      try {
        const op = !next ? {remove:[n.id]} : next.resolved ? {close:[n.id]} :
          n.resolved || n.paused ? {} : { share:[localNote(next)] };
        if (next && n.resolved) next.paused = true;
        await request({action:"threads", scope, ...op});
        this.updating = false;
        if (this.scope === scope) commit(c);
      } catch (e) {
        if (scope === this.scope) this.error = e instanceof HelperError ? e.message : "Could not update the shared thread. Retry.";
      } finally {
        this.updating = false;
        c.notify();
      }
    });
  }

  sessionParent() {
    if (!this.tree?.session || !this.edit) return;
    return this.notes.find(n=>n.id===(this.edit.replyTo || this.edit.id)) || (!this.edit.replyTo && this.edit);
  }

  submitComment(cx,status) {
    const parent=this.sessionParent();
    if (!parent?.source || parent.resolved) return this.finish(true,cx);
    const agent=current()?.agents.find(a=>sameAgent(a,parent.source));
    if (!sendable(agent?.status) || (status && agent.status!==status)) {
      this.error="Not sent. Check the original agent, or save this note locally.";
      return;
    }
    this.finish(true,cx,agent.status);
  }

  replyTargetFor(note) {
    if (!note || note.resolved) return null;
    const liveAgents = current()?.agents || [];
    if (note.source) return liveAgents.find(a => sameAgent(a, note.source)) || null;
    const original = note.delivery?.target || note.lastTarget;
    if (original) return liveAgents.find(a => sameAgent(a, original) && sendable(a.status)) || null;
    if (this.recipient) return liveAgents.find(a => sameAgent(a, this.recipient) && sendable(a.status)) || null;
    return liveAgents.length === 1 && sendable(liveAgents[0].status) ? liveAgents[0] : null;
  }

  finish(save, cx, sendStatus=null, sendTarget=null) {
    if (this.updating || this.sending || !this.edit) return;
    const done = () => {
      this.drafts.delete(this.scope);
      localStorage.removeItem?.("draft:"+this.scope);
      this.edit = this.line = null;
      if (this.error===unavailableThread) this.error=null;
      this.comment.blur();
      if (this.tree?.session) this.mode = null;
      this.handle?.focus();
    };
    if (!save) return done();
    const body = this.comment.value().trim();
    if (!body) return;
    const id = this.edit.replyTo || this.edit.id || newId();
    const parent = this.notes.find(n => n.id === id);
    if (this.edit.id && !parent && this.edit.shared) {this.error="This thread no longer exists.";return;}
    if (this.edit.replyTo && (!parent || parent.resolved)) {this.error=unavailableThread;return;}
    const preservedTarget = parent?.delivery?.target || parent?.lastTarget || null;
    const next = this.edit.replyTo ?
      { ...parent, delivery:null, ...(preservedTarget ? { lastTarget: preservedTarget } : {}),
        replies:[...(parent.replies || []), { author:"You", body, time:Date.now() }] } :
      { ...this.edit, id, body, delivery:null };
    next.updated=Date.now();
    if (!parent) next.created=next.updated;
    else if (!this.edit.replyTo) next.edited=next.updated;
    this.change(parent || next, next, cx, c => {
      if (this.edit?.replyTo && this.mode!=="notes" && this.file) this.repliesScroll?.scroll_to_item(this.replies(next).length);
      this.openThread(id);
      done();
      if (sendStatus && sendTarget) this.sendDirectReply(c, next, sendTarget, sendStatus);
      else if (sendStatus) this.sendSessionNote(c,next,sendStatus);
    });
  }

  outgoing() {
    const text = this.preview?.text;
    return this.notes.filter(n => !n.resolved).map(n => {
      let anchor = n.anchor;
      if (n.path === this.file?.path && (!n.response || n.response===this.response?.id) && anchor.kind === "selection" && text != null) {
        anchor = locate(text, anchor) || { ...anchor, label: anchor.label + " (original selection changed)" };
      }
      if (n.path === this.file?.path && anchor.kind === "lines" && this.preview) {
        anchor = this.linePosition(anchor) || {...anchor,label:anchor.label+" (original lines not in this diff)"};
      }
      return { ...n, anchor, agentReplies:this.mail?.[n.id]?.replies };
    });
  }

  handoff(cx,decision=null) {
    this.decision=decision;
    this.approved=decision==="Approve" ? this.preview.stamp : null;
    const seen = new Set([this.scope]);
    this.batch = [{ tree:this.tree, scope:this.scope, notes:this.notes }];
    for (const tree of this.trees || []) {
      if (decision) break;
      const scope = scopeKey(this.space,tree);
      if (tree.error || seen.has(scope)) continue;
      seen.add(scope);
      const notes = read(noteKey(scope),[]);
      if (notes.some(n=>!n.resolved)) this.batch.push({tree,scope,notes});
    }
    const pending = this.approved ? [] : this.outgoing().filter(n=>
      (!this.response || n.response===this.response.id) && (!this.noteAgent || sameAgent(this.noteAgent,n.source)));
    const first = pending.find(n=>n.delivery?.status!=="Sent") || pending[0];
    const preferred = this.recipient && current()?.agents?.some(a => sameAgent(a, this.recipient)) ? this.recipient : null;
    this.recipient = first?.source || preferred || null;
    this.included = new Set(pending.filter(n=>(!n.source || sameAgent(n.source,this.recipient)) &&
      (!!decision || n.delivery?.status!=="Sent")).map(n=>n.id));
    this.mode = "handoff";
    this.queued = this.receipt = null;
    this.confirmInterrupt = false;
    this.prepare();
    cx.notify();
  }

  copyOpenNotes(cx) {
    const open = (this.notes || []).filter(n => !n.resolved &&
      (!this.response || n.response === this.response.id) &&
      (!this.noteAgent || sameAgent(this.noteAgent, n.source)));
    if (!open.length || !this.tree) return;
    const unsent = open.filter(n => n.delivery?.status !== "Sent");
    const chosen = unsent.length ? unsent : open;
    const text = feedback(this.tree, chosen, null);
    cx?.write_to_clipboard?.(text);
    notify({
      title: "Copied " + chosen.length + (chosen.length === 1 ? " comment" : " comments"),
      body: "Paste into any agent terminal when ready.",
      level: "success",
    });
  }

  groups() {
    if (this.approved) return [{...this.batch[0],selected:[]}];
    return this.batch.map(g=>({...g,selected:(g.scope === this.scope ? this.outgoing() : g.notes)
      .filter(n=>!n.resolved && this.included.has(n.id))})).filter(g=>g.selected.length);
  }

  format(groups, shared) {
    if (this.approved) return "Approved plan: "+JSON.stringify(this.tree.root+"/"+this.file.path)+
      "\nSHA-256: "+this.approved+"\nApproval applies only to this exact document revision. Verify before acting.";
    const intro=this.decision ? "Please revise the plan and return it for review before implementing.\n\n" : "";
    return intro+groups.map(({tree,scope,selected}) => feedback(tree,selected.map(n=>
      shared ? {...n,code:shared.get(scope).threads[n.id].code} : n
    ),shared?.get(scope).helper)).join("\n\n");
  }

  prepare() {
    this.message = this.format(this.groups());
    this.receipt = null;
    this.queued = null;
  }

  matches(recipient, status) {
    return /^t[a-z0-9]+$/.test(recipient?.address) &&
      current()?.agents.some(a=>sameAgent(a,recipient) && a.status===status);
  }

  cancelQueue() {
    if (!this.queued) return;
    this.queued = null;
    this.receipt = "Queue canceled. Review the message again.";
  }

  checkQueue(cx) {
    const q = this.queued;
    if (!q) return;
    if (this.mode !== "handoff" || this.key !== q.key || this.key !== contextKey(current()) ||
        !sameAgent(this.recipient,q.agent) || this.message !== q.message || !this.visible() ||
        Date.now() > q.until) {
      this.cancelQueue();
      return;
    }
    if (this.matches(q.agent,"working")) return;
    this.queued = null;
    if (this.matches(q.agent,"idle")) this.send(cx);
    else this.receipt = "Queue canceled. The original agent is unavailable or needs attention.";
    cx.notify();
  }

  sendDirectReply(cx, n, targetAgent, status) {
    if (!n || !targetAgent || this.sending || this.updating || this.queued ||
        this.edit || this.mode === "handoff" || n.resolved) return;
    const targetRef = agentRef(targetAgent);
    if (!sendable(status) || !this.matches(targetRef, status) ||
        !this.notes.includes(n) || !this.visible() || this.key !== contextKey(current())) {
      this.sendErrors.set(n.id, statusChanged);
      return;
    }
    this.error = null;
    this.decision = this.approved = this.receipt = null;
    this.batch = [{ tree: this.tree, scope: this.scope, notes: this.notes }];
    this.recipient = targetRef;
    this.included = new Set([n.id]);
    this.prepare();
    this.send(cx, false, status, { id: n.id });
  }

  sendSessionNote(cx,n,status) {
    if (!n || this.sending || this.updating || this.queued || !this.tree?.session ||
        this.edit || this.mode === "handoff" || n.resolved || n.delivery?.status === "Sent") return;
    if (!sendable(status) || !this.matches(n.source,status) ||
        !this.notes.includes(n) || !this.visible() || this.key !== contextKey(current())) {
      this.sendErrors.set(n.id,statusChanged);
      return;
    }
    this.error = null;
    this.decision = this.approved = this.receipt = null;
    this.batch = [{tree:this.tree,scope:this.scope,notes:this.notes}];
    this.recipient = n.source;
    this.included = new Set([n.id]);
    this.prepare();
    this.send(cx,false,status,{id:n.id});
  }

  send(cx, copy = false, status = "idle", direct = null) {
    if (this.sending || this.queued || (!direct && this.mode !== "handoff") || this.key !== contextKey(current())) return;
    const recipient = this.recipient, groups = this.groups(), batch = this.batch;
    const approved=this.approved, space=this.space, messagePreview=this.message;
    const exact = groups.flatMap(g=>g.selected).filter(n=>n.source);
    if (copy!==true && (!this.matches(recipient,status) || exact.some(n=>!sameAgent(recipient,n.source)))) {
      if (direct) this.sendErrors.set(direct.id,statusChanged);
      else this.receipt = "Check the selected agent and its status.";
      return;
    }
    const valid = () => (direct ? this.scope === groups[0]?.scope && !this.edit && !this.tool : this.mode === "handoff") &&
      this.batch === batch && this.key === contextKey(current()) &&
      this.visible() &&
      this.message===messagePreview && this.approved===approved &&
      (copy || (this.matches(recipient,status) && sameAgent(recipient,this.recipient)));
    const unchanged = () => groups.every(g=>JSON.stringify(read(noteKey(g.scope),[]))===JSON.stringify(g.notes));
    if (!groups.length || !unchanged() || this.message !== this.format(groups)) {
      if (direct) this.sendErrors.set(direct.id,"Comments changed. Refresh before sending.");
      else this.receipt = "Comments changed. Go back and review the new message.";
      return;
    }
    this.sendingNote = direct?.id;
    if (direct) this.sendErrors.delete(direct.id);
    this.sending = true;
    cx.spawn(async c => {
      let problem = "Could not prepare the local reply thread. Check the note length and local storage.";
      try {
        const shared = new Map();
        for (const g of groups) {
          if (!g.selected.length) continue;
          const data = await shareThreads(g.scope,copy ? null : recipient.app,g.selected);
          const {threads} = data;
          shared.set(g.scope,data);
          const latest = read(noteKey(g.scope),[]);
          if (JSON.stringify(latest) !== JSON.stringify(g.notes)) throw new Error("Comments changed.");
          g.notes = latest.map(n=>threads[n.id] ? {...n,shared:true,paused:false} : n);
          localStorage.setItem(noteKey(g.scope),JSON.stringify(g.notes));
          batch.find(b=>b.scope===g.scope).notes = g.notes;
          if (this.scope === g.scope) {
            this.notes=g.notes;
            this.mail={...this.mail,...threads};
          }
          if (!valid()) throw new Error(statusChanged);
        }
        problem = "Could not save the review snapshot. Refresh and try again.";
        const captures=[];
        for (const g of groups) {
          if (g.tree.session || g.tree.commit || g.tree.layer || g.tree.patch || !g.tree.files) continue;
          captures.push([g.scope,await this.checkpoint(g.tree,space,approved)]);
          if (!valid()) throw new Error(statusChanged);
        }
        const message = this.format(groups,shared);
        if (!unchanged()) throw new Error("Comments changed.");
        if (!valid()) throw new Error(statusChanged);
        problem = "Could not copy the notes. Try again.";
        if (copy) c.write_to_clipboard(message);
        else {
          problem = noReceipt;
          const failure = await deliver(recipient,status,message);
          if (failure) {
            problem = failure;
            throw new Error(problem);
          }
        }
        problem = copy ? "Copied, but Markr could not save the receipt." : "Sent, but Markr could not save the receipt. Check the agent before resending.";
        for (const [scope,snapshot] of captures)
          this.recordRound(scope,"feedback",{...snapshot,agent:copy ? null : agentRef(recipient)},groups.find(g=>g.scope===scope).selected);
        if (approved) {
          localStorage.setItem("approved:"+groups[0].scope,JSON.stringify(approved));
          if (this.scope===groups[0].scope) this.planApprovedStamp=approved;
        }
        const delivery = {status:copy ? "Copied" : "Sent", time:Date.now(), target:copy ? null : agentRef(recipient)};
        for (const g of groups) {
          if (JSON.stringify(read(noteKey(g.scope),[])) !== JSON.stringify(g.notes)) continue;
          const ids=new Set(g.selected.map(n=>n.id));
          for (const id of ids) this.sendErrors?.delete(id);
          const notes = g.notes.map(n=>ids.has(n.id) ? {...n,delivery} : n);
          localStorage.setItem(noteKey(g.scope),JSON.stringify(notes));
          batch.find(b=>b.scope===g.scope).notes = notes;
          if (this.scope===g.scope) this.notes = notes;
        }
        if (batch !== this.batch) return;
        this.included.clear();
        this.decision=this.approved=null;
        this.message = "";
        if (direct) {
          notify({title:"Sent to "+agentName(recipient),body:"Replies appear in Markr Inbox.",level:"success"});
        } else if (copy==="focus" && this.matches(recipient,status)) {
          this.leave();
          run("agent.focus",{terminal:recipient.address});
          notify({title:"Copied. Paste into "+agentName(recipient)+" to review.",body:"Nothing sent."});
        } else this.receipt = copy ? "Copied with local reply instructions." : "Sent to "+agentName(recipient)+". Threads stay open.";
      } catch(e) {
        if (batch === this.batch) {
          const message = e instanceof HelperError || e.message===statusChanged ? e.message :
            e.message==="Comments changed." ? "Comments changed. Refresh before sending." : problem;
          if (direct) this.sendErrors.set(direct.id,message);
          else this.receipt = message;
        }
      } finally {
        this.sendingNote = null;
        this.sending = false;
        c.notify();
      }
    });
  }

  showBranches(cx,root,refresh=false) {
    if (this.busy || this.edit || this.sending || this.updating) return;
    this.mode="branches";
    this.measuring=this.error=null;
    const previous=this.branches?.root===root ? this.branches : null;
    const b=this.branches={root,query:previous?.query || "",offset:0,rows:[],stats:new Map(),
      sort:this.branchSort,loading:true};
    this.branchSearch.set_value(b.query);
    const apply = data => {
      b.loading=false;
      b.rows=data.branches;
      const preferred=previous?.base?.ref || (root===this.tree?.root && this.tree.baseRef);
      b.base=b.rows.find(r=>r.ref===preferred) ||
        b.rows.find(r=>r.ref===data.base);
      if (data.baseHead!==b.base?.head) {
        data.stats.clear();
        data.baseHead=b.base?.head;
      }
      b.stats=data.stats;
      b.entry=data;
    };
    const cache=this.branchCache.get(root);
    if (!refresh && cache && Date.now()-cache.time<60000) {
      apply(cache);
      this.pageBranches(cx,previous?.offset || 0);
      return;
    }
    const key=this.key;
    cx.spawn(async c=>{
      try {
        const data=await request({action:"branches",root});
        if (this.branches!==b || key!==this.key || this.mode!=="branches") return;
        this.branchCache.delete(root);
        if (this.branchCache.size>=4) this.branchCache.delete(this.branchCache.keys().next().value);
        const entry={...data,time:Date.now(),stats:new Map()};
        this.branchCache.set(root,entry);
        apply(entry);
        this.pageBranches(c,0);
      } catch (e) {
        if (this.branches===b) { b.loading=false; b.error=e.message; }
      }
      c.notify();
    });
  }

  pageBranches(cx,offset,all=false) {
    const b=this.branches;
    if (b.loading || b.reviewing || b.error) return;
    const rows=()=>branchRows(b.rows,b.stats,b.query,b.sort);
    b.items=rows();
    b.offset=offset<b.items.length ? Math.max(0,offset) : 0;
    b.job=null;
    b.problem=null;
    if (!b.base) return;
    all=all || countField(b.sort.field);
    const targets=all ? b.items : b.items.slice(b.offset,b.offset+BRANCH_PAGE);
    const heads=[...new Set(targets.map(r=>r.head))].filter(head=>!b.stats.has(head));
    if (!heads.length) return;
    const job=b.job={all};
    const active=()=>this.branches===b && b.job===job && this.mode==="branches" && this.visible();
    cx.spawn(async c=>{
      try {
        if (b.query && c.sleep) await c.sleep(160);
        for (let i=0;i<heads.length && active();i+=BRANCH_PAGE) {
          const {stats}=await request({action:"branchStats",root:b.root,base:b.base.head,
            heads:heads.slice(i,i+BRANCH_PAGE)});
          if (!active()) return;
          for (const [head,counts] of Object.entries(stats)) b.stats.set(head,counts);
          c.notify();
        }
        if (active() && all) b.items=rows();
      } catch {
        if (active()) b.problem="Could not read counts. Refresh to try again.";
      } finally {
        if (b.job===job) b.job=null;
        c.notify();
      }
    });
  }

  reviewBranch(cx,row) {
    const b=this.branches;
    if (!b?.base || !row || b.base.ref===row.ref || b.reviewing || this.mode!=="branches") return;
    const base=b.base;
    b.job=b.problem=null;
    b.reviewing=true;
    this.branchSearch.blur();
    cx.spawn(async c=>{
      try {
        const tree=await request({action:"branch",root:b.root,ref:row.ref,head:row.head,
          baseRef:base.ref,baseHead:base.head});
        if (this.branches!==b || this.mode!=="branches" || this.key!==contextKey(current()) || !this.visible()) return;
        this.mode=this.error=null;
        this.since=false;
        this.selectTree(tree,c);
        if (!this.file && tree.files.length) this.open(tree.files[0],c);
        this.handle?.focus();
      } catch(e) {
        if (this.branches===b) b.problem=e.message;
      } finally {
        b.reviewing=false;
        c.notify();
      }
    });
  }

  measure(cx, rows, force = false) {
    if (this.measuring) return;
    const queue = rows.filter(w => force || !this.measurements.has(w.root));
    const job = { rows, total:queue.length, done:0 };
    this.measuring = job;
    cx.spawn(async c => {
      try {
        for (const w of queue) {
          if (this.measuring !== job || this.mode !== "worktrees" || !this.visible()) break;
          job.root = w.root;
          c.notify();
          try {
            const info = await request({action:"measure",root:w.root});
            if (this.measuring !== job || this.mode !== "worktrees") break;
            this.measurements.set(w.root,{...info,measured:Date.now()});
          } catch {
            if (this.measuring === job) this.measurements.set(w.root,{failed:true});
          }
          job.done++;
        }
      } finally {
        if (this.measuring === job) this.measuring = null;
        c.notify();
      }
    });
  }

  tableRows(rows) {
    const {field,descending} = this.tableSort;
    const items = rows.map(w => ({...w,name:fileName(w.root),...this.measurements.get(w.root)}));
    return field ? items.sort((a,b) => compareBy(a[field],b[field],descending) ||
      compareBy(a.root,b.root,false)) : items;
  }

  listPulls(cx,root) {
    if (checking() || this.busy) return;
    this.mode="pulls";
    const job=this.pulls={root,items:[],loading:true};
    cx.spawn(async c=>{
      try {
        const r=await exec("gh",["pr","list","--limit","50","--json",
          "number,title,url,headRefName,headRefOid,baseRefName,baseRefOid,changedFiles,isDraft,author,additions,deletions,reviewDecision,updatedAt"],{cwd:root});
        if (r.code) throw new Error();
        job.items=JSON.parse(r.stdout).filter(p=>Number.isSafeInteger(p.number) &&
          /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(p.url) && p.url.endsWith("/"+p.number));
      } catch {job.error="Cannot list GitHub pull requests. Check gh and your repository access.";}
      finally {job.loading=false;c.notify();}
    });
  }

  canGitWrite() {
    const tr=this.tree;
    return Boolean(tr && !tr.plan && !tr.session && !tr.commit && !tr.checkpoint && !tr.ref && !tr.error);
  }

  refreshAfterGit(cx) {
    this.invalidate(this.tree?.root);
    if (this.tree?.layer) this.command(this.tree.layer,cx);
    else this.scan(cx,true);
  }

  gitStage(cx,paths,all=false,trackedOnly=false) {
    if (!this.canGitWrite() || this.gitBusy || this.busy || this.edit) return;
    const {root,branch,head}=this.tree, scope=this.scope;
    this.gitBusy=true;
    this.error=null;
    cx.spawn(async c=>{
      try {
        await request({action:"stage",root,branch,head,...(all?{all:true,...(trackedOnly?{trackedOnly:true}:{})}:{paths})});
        if (scope!==this.scope) return;
        this.gitBusy=false;
        this.refreshAfterGit(c);
      } catch(e) {
        if (scope===this.scope) this.error=e.message;
      } finally { this.gitBusy=false; c.notify(); }
    });
  }

  gitUnstage(cx,paths,all=false) {
    if (!this.canGitWrite() || this.gitBusy || this.busy || this.edit) return;
    const {root,branch,head}=this.tree, scope=this.scope;
    this.gitBusy=true;
    this.error=null;
    cx.spawn(async c=>{
      try {
        await request({action:"unstage",root,branch,head,...(all?{all:true}:{paths})});
        if (scope!==this.scope) return;
        this.gitBusy=false;
        this.refreshAfterGit(c);
      } catch(e) {
        if (scope===this.scope) this.error=e.message;
      } finally { this.gitBusy=false; c.notify(); }
    });
  }

  commitStaged(cx) {
    if (!this.canGitWrite() || this.gitBusy || this.busy || this.edit) return;
    const message=this.commitInput.value().trim();
    if (!message) { this.error="Enter a commit message first."; cx.notify(); return; }
    const {root,branch,head,indexHash}=this.tree, scope=this.scope;
    this.gitBusy=true;
    this.error=null;
    cx.spawn(async c=>{
      try {
        const res=await request({action:"commitStaged",root,branch,head,message,...(indexHash !== undefined ? {expectedIndexHash: indexHash} : {})});
        if (scope!==this.scope) return;
        this.commitInput.set_value("");
        this.commitInput.blur();
        this.gitBusy=false;
        notify({title:"Committed "+((res.commit || "").slice(0,8)),body:message.split("\n")[0].slice(0,120),level:"success"});
        this.invalidate(root);
        if (this.tree?.layer) this.compare(c,null);
        else this.scan(c,true);
      } catch(e) {
        if (scope===this.scope) this.error=e.message;
      } finally { this.gitBusy=false; c.notify(); }
    });
  }

  previewPost() {
    const {pull}=this.tree;
    if (!pull || this.edit || checking()) return;
    this.mode="post";
    this.post={pull,scope:this.scope,notes:this.notes,selected:new Set()};
  }

  postText(post) {
    return post.notes.filter(n=>!n.resolved && post.selected.has(n.id))
      .map(n=>n.path+" ("+n.anchor.label+")\n"+n.body).join("\n\n");
  }

  submitPost(cx) {
    const post=this.post;
    if (!post || post.busy || post.done || post.uncertain || this.mode!=="post" || checking()) return;
    const body=this.postText(post), {url,from,to,root}=post.pull;
    const valid=()=>this.post===post && this.mode==="post" && this.scope===post.scope &&
      this.visible() && this.key===contextKey(current()) && this.postText(post)===body &&
      JSON.stringify(post.notes)===JSON.stringify(read(noteKey(post.scope),[]));
    if (!body || !valid()) {post.error="Comments changed. Open the preview again.";return;}
    const attempt=JSON.stringify([url,from,to,body]);
    if (Markr.postAttempts.has(attempt)) {
      post.error="This review was already sent or attempted. Check GitHub before retrying.";
      return;
    }
    Markr.postAttempts.add(attempt);
    post.busy=true;
    post.error=null;
    cx.spawn(async c=>{
      let posting=false;
      try {
        const r=await exec("gh",["pr","view",url,"--json","url,headRefOid,baseRefOid"],{cwd:root});
        if (r.code) throw new Error();
        const latest=JSON.parse(r.stdout);
        if (!valid() || latest.url!==url || latest.headRefOid!==to || latest.baseRefOid!==from) {
          post.error="The pull request or comments changed. Review them again.";
          return;
        }
        posting=true;
        const result=await exec("gh",["pr","review",url,"--comment","--body",body],{cwd:root});
        if (result.code) throw new Error();
        post.done=true;
      } catch {
        post.error=posting ? "Submission not confirmed. Check GitHub before retrying." :
          "Could not verify the pull request. Nothing posted.";
        post.uncertain=posting;
      } finally {
        if (!posting) Markr.postAttempts.delete(attempt);
        post.busy=false;
        c.notify();
      }
    });
  }

  worktreePrompt(root,item,remove=false) {
    this.workJob={root,item,remove,returnTo:this.mode};
    this.mode="manage";
    this.newBranch.set_value(remove ? item.branch : item.remote || item.worktree ? "" : item.name);
  }

  worktreeRequest() {
    const {root,item,remove}=this.workJob;
    const name=this.newBranch.value().trim();
    const target=remove ? item.root : root+"-"+name.replace(/[^a-zA-Z0-9._-]+/g,"-");
    return {action:remove?"removeWorktree":"createWorktree",root,target,name,head:item.head,ref:item.ref};
  }

  confirmWorktree(cx) {
    const job=this.workJob;
    if(checking() || !job || this.mode!=="manage" || this.busy || !this.visible() || this.key!==contextKey(current())) return;
    const op=this.worktreeRequest();
    if (!op.name) return;
    if (job.remove && JSON.stringify(op)!==job.confirm) {job.confirm=JSON.stringify(op);return;}
    job.confirm=null;
    const uses=path=>path===op.target || path?.startsWith(op.target+"/");
    if (job.remove && (this.tree?.root===op.target || panes().some(p=>uses(p.cwd)) ||
      terminals().some(t=>t.state!=="finished" && (uses(t.foreground?.cwd) || uses(t.cwd))) ||
      associations(current(),this.repositories,this.assigned).some(a=>a.linked===op.target))) {
      job.error="A review, link or terminal still uses this checkout. Close it or unlink it first.";
      return;
    }
    const key=this.key;
    this.busy=true;
    job.error=null;
    cx.spawn(async c=>{
      try {
        await request({...op,confirmed:op.target});
        this.branchCache.delete(op.root);
        this.catalogs.clear();
        if (key!==this.key || this.workJob!==job) return;
        this.mode=this.workJob=null;
        this.busy=false;
        this.scan(c,true,false,job.remove?op.root:op.target);
      } catch(e) {
        if(this.workJob===job) {job.error=e.message;this.busy=false;}
      } finally {c.notify();}
    });
  }

  storeLinks() {
    localStorage.setItem("links:"+this.space,JSON.stringify([...this.assigned].slice(-256)));
  }

  showInbox(cx) {
    this.mode="inbox";
    this.noteAgent=null;
    if (this.space) {
      const respKey = "responses:" + this.space;
      this.responsesCache = { key: respKey, items: read(respKey, []) };
    }
    const state=this.inbox={reviews:new Map(),mail:new Map()};
    const shared=[];
    for (const tree of [...this.trees.filter(t=>!t.session && !t.error),this.sessions]) {
      const scope=scopeKey(this.space,tree), notes=read(noteKey(scope),[]);
      const reviewed=new Map(read("reviewed:"+scope,[]));
      state.reviews.set(scope,{tree,notes,done:tree.files.filter(f=>reviewed.get(f.path)===revision(tree,f)).length,
        turn:read("turn:"+scope,null)});
      const ids=notes.filter(n=>n.shared && !n.resolved).map(n=>n.id);
      if (ids.length) shared.push({scope,ids});
    }
    if (!shared.length) return;
    state.loading=state.hasShared=true;
    cx.spawn(async c=>{
      try {
        for(const g of shared) {
          if (state!==this.inbox || this.mode!=="inbox") return;
          const {threads}=await request({action:"threads",...g});
          state.mail.set(g.scope,threads);
        }
      } catch { state.error="Replies unavailable. Refresh Inbox."; }
      finally {state.loading=false;c.notify();}
    });
  }

  inboxRows(context) {
    const {reviews,mail}=this.inbox;
    const session=sessionKey(this.space);
    return associations(context,this.repositories,this.assigned).map(link=>{
      const {checkout,agent}=link;
      const scope=checkout && scopeKey(this.space,checkout);
      const review=reviews.get(scope);
      const notes=reviews.get(session).notes.filter(n=>sameAgent(agent,n.source));
      let waiting=0, open=0;
      for (const [key,items] of [[session,notes],[scope,review?.notes || []]]) {
        for (const n of items) {
          if (n.resolved) continue;
          open++;
          if (sameAgent(agent,n.delivery?.target) &&
            !mail.get(key)?.[n.id]?.replies?.some(r=>r.time>=n.delivery.time)) waiting++;
        }
      }
      return {...link,review,waiting,open,notes,turn:sameAgent(agent,review?.turn?.agent)};
    });
  }

  toggleReviewed(cx) {
    const file=this.file;
    if (!file || file.status==="!" || this.loading || this.edit || !this.scope) return;
    const value=revision(this.tree,file);
    if (!value || (!this.tree.commit && this.dirty.has(this.tree.root))) {
      this.error="Refresh this review before marking the file.";
      return;
    }
    const key="reviewed:"+this.scope;
    const reviewed=new Map(read(key,[]));
    if (reviewed.get(file.path)===value) reviewed.delete(file.path);
    else reviewed.set(file.path,value);
    localStorage.setItem(key,JSON.stringify([...reviewed]));
    this.reviewed=reviewed;
    cx.notify();
  }

  fileOptions(change) {
    this.filter = { ...this.filter, ...change };
    if (change.collapsed !== undefined) this.filter.closed = new Set();
    const keys=["flat","collapsed","sort","reverse","compact","patterns","preview","shortcuts","cache","manual","editor","showIgnored",
      "split","fold","words","syntax","whitespace"];
    if (keys.some(k=>k in change)) {
      localStorage.setItem("file-options-v1",JSON.stringify(Object.fromEntries(keys.map(k=>[k,this.filter[k]]))));
      if ("manual" in change || "cache" in change) this.invalidate();
      if (change.manual) this.stopWatching();
      if (change.manual===false) this.catchUp=true;
    }
    const listKeys=["query","status","role","progress","flat","collapsed","sort","reverse","patterns","showHidden","showIgnored"];
    if (listKeys.some(key=>key in change)) this.fileScroll.scroll_to_item(0,"top");
  }

  browser() {
    const index = this.index;
    const source = this.tree.files, watch = this.since && this.watch.get(this.watchKey());
    if (index && index.source === source && index.filter === this.filter && index.watch === watch && index.ignored === this.ignored &&
        index.notes===this.notes && index.reviewed===this.reviewed) return index;
    const files = this.files();
    const candidates=this.filter.progress==="todo" ? files.filter(f=>f.status!=="!") : files;
    const {visible,done}=reviewFiles(this.tree,candidates,this.filter,this.notes,this.reviewed);
    const counts = new Map();
    for (const f of files) counts.set(f.status,(counts.get(f.status) || 0) + 1);
    this.index = { ...browseFiles(visible,this.filter),visible,source,filter:this.filter,watch,counts,total:files.length,
      done,notes:this.notes,reviewed:this.reviewed,ignored:this.ignored };
    return this.index;
  }

  layoutRows() {
    const split = this.filter.split;
    const fold = Boolean(this.filter.fold && !this.fileFoldExpanded);
    const reveal=fold && this.rows[this.cursor]?.kind===" " ? this.cursor : -1;
    const compact=split && this.diffRoom<280;
    const numberWidth=compact ? sizes().meta*2 : split ? sizes().meta*3 : 0;
    // Reserve fixed space for padding, a comment dot, the sign, gaps and the scrollbar.
    const fixed=compact ? 36 : 52;
    const columns=split && this.diffRoom ? Math.max(2,Math.floor((this.diffRoom-numberWidth-fixed)/(sizes().text*0.65))) : 0;
    const key=[!!split,!!fold,reveal,columns,!!compact,numberWidth].join(":");
    if (this.layoutCache?.source!==this.rows || this.layoutCache.key!==key)
      this.layoutCache={source:this.rows,key,columns,compact,numberWidth,...diffLayout(this.rows,split,fold,reveal,columns)};
    return this.layoutCache;
  }

  diffClick(pair,right,cx,active=[]) {
    if(pair.gap) {this.fileFoldExpanded=true;cx.notify();return;}
    const i=right ? pair.right : pair.left;
    if(i==null) return;
    const row=this.rows[i];
    if(!row || row.kind==="@") return;
    const side=this.filter.split ? (right?"new":"old") : null;
    this.cursor=i;
    const n=!this.edit && active.find(({a})=>{
      if (side && a.side!==side) return false;
      const line=a.side==="old"?row.old:row.next;
      return row.section===a.section && line!=null && a.from<=line && line<=a.to;
    })?.n;
    if(n) {
      if(this.thread===n.id) this.thread=null; else this.openThread(n.id);
      cx.notify();
    } else this.chooseLine(i,cx,side);
  }

  continuous(cx,offset=0,files=null) {
    if (!files) {
      const index=this.browser();
      files=browseFiles(index.visible.filter(f=>!f.protected && f.status!=="!"),
        {...this.filter,flat:true,groupGenerated:false}).rows.map(r=>r.file);
    }
    const group=files.slice(offset,offset+8);
    if (!group.length) { this.error="No matching files to review.";return; }
    const {root,branch,head,fork,commit,layer,checkpoint}=this.tree;
    const job=this.stream={offset,files,rows:[],loading:true};
    this.mode="sequence";
    cx.spawn(async c=>{
      try {
        const {items}=await request({action:"sequence",root,branch,head,fork,commit,layer,checkpoint,
          space:this.space,files:group,whitespace:this.filter.whitespace && !checkpoint});
        if (job!==this.stream || this.mode!=="sequence") return;
        for (const [i,data] of items.entries()) {
          const file=group[i];
          job.rows.push({file,title:true,text:file.path});
          const rows=diffRows(data);
          if (!rows.length || rows.length>8000)
            job.rows.push({file,text:data.error || (rows.length?"Open the full diff separately.":"No text changes.")});
          else rows.forEach((row,index)=>job.rows.push({file,index,text:row.text,kind:row.kind}));
        }
      } catch(e) {job.error=e.message;}
      finally {job.loading=false;c.notify();}
    });
  }

  revealLine() {
    const r=this.pendingLine;
    this.pendingLine=null;
    if (r && r.file===this.file && this.rows[r.index]?.text===r.text) this.jump(r.index);
  }

  loadImages(cx) {
    const {root,branch,head,fork,commit,layer}=this.tree;
    const job=this.images={loading:true};
    const file=this.file;
    cx.spawn(async c=>{
      try {
        Object.assign(job,await request({action:"images",root,branch,head,fork,commit,layer,file}));
      } catch(e) {job.error=e.message;}
      finally {job.loading=false;if(this.images===job)c.notify();}
    });
  }

  orderedNotes() {
    const {field,descending}=this.noteSort;
    const rows=[];
    for (const n of this.notes) {
      if (this.noteAgent && !sameAgent(this.noteAgent,n.source)) continue;
      const last=this.replies(n).at(-1);
      const created=n.created || n.captured || 0;
      const activity=Math.max(created,n.updated || 0,last?.time || 0);
      rows.push({n,last,created,activity});
    }
    return rows.reverse().sort((a,b)=>(a[field]-b[field])*(descending?-1:1));
  }

  closeShortcuts() {
    this.recording=this.hostKeys=this.keyRequest=null;
    this.keyPage=false;
  }


  ui() {
    if (!this._ui) this._ui = buildUI();
    return this._ui;
  }

  messages(t, n, inline = false) {
    return this.ui().diffView.messages(this, t, n, inline);
  }

  composer(t, embedded = false) {
    return this.ui().diffView.composer(this, t, embedded);
  }

  body(t, c, cx) {
    const { ui, reviewView, inboxView, reposView, overlays } = this.ui();
    if (!c) return ui.hint(t, "Markr needs a local Space. Remote Spaces are not scanned.");
    if (this.tool === "settings") return overlays.settingsView(this, t);
    if (this.mode === "handoff") return overlays.sendView(this, t, c);
    if (this.mode === "rounds") return overlays.roundsView(this, t);
    if (this.mode === "sequence") return overlays.sequenceView(this, t);
    if (["worktrees", "branches", "pulls", "manage", "post"].includes(this.mode)) return reposView.render(this, t);
    if (this.mode === "inbox" || this.mode === "notes") return inboxView.render(this, t, c);
    if (this.response) return reviewView.render(this, t, cx);
    if (this.tree?.session) return inboxView.render(this, t, c);
    if (!this.tree && this.busy && !this.repositories.length && !this.suggestions.length) {
      return ui.emptyState(t, { glyph: "spinner", spinning: true, title: "Finding worktrees…", description: "Scanning folders in this Space." });
    }
    if (!this.tree) return reposView.render(this, t);
    if (this.tree.error) {
      return v_flex().flex_1().min_h(0).p(SPACE.lg).bg(t.background)
        .child(ui.inlineError(t, this.tree.error, ui.button(t, "retry-tree", "Retry", c => this.scan(c, true), { compact: true, small: true, secondary: true })));
    }
    return reviewView.render(this, t, cx);
  }

  render(cx) {
    const t = theme();
    if (this.redirect) return div();
    const { ui, shell, overlays } = this.ui();
    if (this.tip) return overlays.selectionTip(this, t, cx, Markr);
    if (this.popup) return overlays.annotationForm(this, t, Markr);
    if (this.toggle) {
      if (!checking() && Markr.promptDrafts.size > 0) this.syncPromptDrafts();
      const stack = dock(layout()), open = stack?.active === "review";
      const iconOnly = this.toggleWidth < 38 + 3.2 * sizes().ui;
      return h_flex().id("markr-toggle").size_full().items_end().overflow_hidden().bg(t.chrome)
        .on_size_change(({ width }, c) => {
          const available = width / (Number(settings().zoom) || 1);
          if (available !== this.toggleWidth) { this.toggleWidth = available; c.notify(); }
        })
        .when(!checking() && !open, el => this.watchSelection(el))
        .child(h_flex().w_full().h_full().max_h(35).items_center().justify_center()
          .child(ui.button(t, "review-tab", iconOnly ? "" : "Markr", () => toggleReview(),
            { active: open, glyph: "git-compare", tip: open ? "Close Markr and return to terminals" : "Open Markr to review changes and plans" })
            .max_h_full().max_w_full().overflow_hidden()));
    }
    const tabOpen = !this.docked || dock(layout())?.active === "review";
    const showing = !checking() && this.visible();
    if (!checking() && !tabOpen) {
      this.recording = null;
      this.cancelQueue();
      this.stopWatching();
      this.wasVisible = false;
      return div();
    }
    if (!checking() && !showing) {
      this.recording = null;
      this.cancelQueue();
      this.stopWatching();
    }
    const c = checking() ? null : current();
    if (!checking() && tabOpen) {
      if (showing && !this.wasVisible && !this.edit) cx.timer.after(1, () => { if (this.visible() && !this.typing && !this.edit) this.handle.focus(); });
      if (this.key !== contextKey(c)) {
        // A running agent can change directories without changing the active review.
        if (c && c.id === this.space && c.terminal === this.terminal && this.tree &&
            !this.edit && !this.mode && !this.tool && !this.sending && !this.updating && !this.busy) {
          this.key = contextKey(c);
          if (!this.tree.commit && !this.tree.layer && !this.tree.kind) this.scan(cx, false);
        } else this.switchView(c, cx);
      } else if (showing && !this.wasVisible && !this.edit && !this.mode && !this.tree?.commit && !this.tree?.layer) this.scan(cx, true);
      if (Markr.pending.length && !this.importing) {
        this.importing = true;
        cx.timer.after(1, ctx => {
          this.importing = false;
          if (!this.visible()) return;
          while (Markr.pending.length) {
            const { note, response } = Markr.pending[0];
            if (response) this.acceptResponse(note, ctx);
            else this.acceptCapture(note, ctx);
            Markr.pending.shift();
          }
          ctx.notify();
        });
      }
      if (showing) this.observeTurn(c, cx);
      if (showing && !this.mode && !this.tool && !this.edit && !this.loading && !this.busy &&
          this.tree && !this.tree.session && !this.tree.error && !this.file && this.scope &&
          this.width > 0 && !this.autoOpenedScopes.has(this.scope)) {
        const first = this.firstUnreviewedFile();
        if (first) {
          this.autoOpenedScopes.add(this.scope);
          const targetScope = this.scope;
          cx.timer.after(1, c2 => {
            if (this.scope === targetScope && !this.file && !this.edit && !this.mode && !this.loading) {
              this.revealFileInTree(first.path);
              this.open(first, c2);
              c2.notify();
            }
          });
        }
      }
    }
    this.wasVisible = showing;
    if (showing && this.markdown && this.preview?.palette && this.preview.palette !== palette(t).join("")
        && !this.edit && !this.loading && !this.mode) this.open(this.file, cx, true);

    try {
      const banners = shell.bannerStack(this, t);
      const bodyEl = this.body(t, c, cx);
      const footer = shell.activeWorkspace(this) === "review" ? shell.footerBar(this, t, c) : null;
      const floatingOverlay = c && this.tool && this.tool !== "settings"
        ? overlays.pickerView(this, t)
        : c && this.topPopover === "context"
          ? overlays.contextPopover(this, t, c)
          : c && (this.topPopover === "base" || this.mode === "base")
            ? overlays.basePopover(this, t)
            : null;

      return v_flex().id("review-root").relative().size_full().min_w(0).min_h(0).overflow_hidden()
        .when(Boolean(this.handle), el => this.keys(el))
        .bg(t.background).text_color(t.foreground).text_size(sizes().ui)
        .on_size_change(({ width, height }, cx2) => {
          const zoom = Number(settings().zoom) || 1;
          const w = width / zoom, h = height / zoom;
          if (w !== this.width || h !== this.height) {
            this.width = w;
            this.height = h;
            this.reconcilePanes(w);
            cx2.notify();
          }
        })
        .child(shell.topBar(this, t, c))
        .when(Boolean(banners), el => el.child(banners))
        .child(bodyEl)
        .when(Boolean(footer), el => el.child(footer))
        .when(Boolean(floatingOverlay), el => el.child(floatingOverlay));
    } catch (err) {
      const fallback = v_flex().id("review-error").role("alert").size_full().p(SPACE.lg).gap(SPACE.md)
        .bg(t.background).text_color(t.foreground)
        .child(ui.inlineError(t, "Markr encountered an unexpected view error: " + String(err?.message || err),
          ui.button(t, "reset-view", "Reset view", c => {
            this.mode = this.tool = this.topPopover = this.error = null;
            this.edit = null;
            c.notify();
          }, { variant: "primary", compact: true })))
        .child(div().flex_1().min_h(0).overflow_y_scrollbar().p(SPACE.sm).rounded(6).bg(t.surface)
          .border_1().border_color(t.border).font_family(sizes().mono).text_size(sizes().xs).text_color(t.muted)
          .child(String(err?.stack || err)));
      return this.handle ? this.keys(fallback) : fallback;
    }
  }
}
