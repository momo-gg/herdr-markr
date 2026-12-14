import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Textarea, TextareaState, TextView,
  Scrollbar, ScrollHandle, Select, Popup, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { branchRows, keyCommand, shortcuts, headings, textHits, reviewFiles, revision, locateLines,
  diffLayout, codeText, displayRuns, fragments } from "./model.js";
import { binding, keyLabel, shortcutKey, shortcutLabel, shortcutConflict, editHostKey } from "./model.js";
import { agents, appHome, checking, closeOverlay, exec, focused, hc, layout, panes, pickFiles,
  pickFolder, props, run, settings, spaces, terminals, theme, window, watchFolder, home,
  terminalRows, nextCommand, openOverlay, notify, keys, shared, readTextFile, writeTextFile } from "herdr";
import { sessionTree, selectedAgent, captureQuote, sameAgent, agentRef, associations } from "./model.js";
import { browseFiles, compareBy, conversation, diffRows, feedback, fileName, fileNote, lineAnchor, locate, markdown, markdownAnchor,
  pageBlocks, scopeKey, selectionIn, spaceContext, stamps, totals, watched } from "./model.js";

const node = (root, id) => root?.id === id ? root :
  root?.children?.map(child => node(child, id)).find(Boolean);
const current = () => spaceContext(spaces().find(s => s.active), focused(), panes(), agents(), terminals());
const contextKey = c => JSON.stringify([c?.id, c?.terminal, c?.folders, ...(c?.names || [])]);
const pinKey = space => "repositories-v1:" + space;
const hostShortcuts={
  toggle:{name:"Toggle Markr",section:"global",action:"mod.open:markr"},
  annotate:{name:"Annotate agent selection",section:"terminal",action:"markr.annotate"},
};
const keysPath=()=>appHome()+"/keys.json";
const BRANCH_PAGE = 12;
const fileRoles = {source:"Source",tests:"Tests",config:"Configuration",docs:"Documentation",generated:"Generated"};
const countField = field => ["ahead","behind","files","add","delete"].includes(field);
const tint = (color, opacity) => color.slice(0, 7) + opacity;
const gap = () => div().flex_1().min_w(0);
const label = (text, color) => div().text_color(color).truncate().child(text);
const iconDirs = {command:"terminals-bar",refresh:"project-search",collapse:"project-search",
  expand:"project-search",split:"git-diff",unified:"git-diff",code:"quick-actions"};
const icon = (name, px = 15) => svg("mods/"+(iconDirs[name] || "workspace-chrome")+"/"+name+".svg").size(px).flex_none();
const divider = t => div().flex_none().w(1).h(16).mx(4).bg(t.border);
const toolbar = (id,name) => h_flex().id(id).role("toolbar").accessibility_label(name).items_center().flex_none().gap(4);
const clean = s => s.replace(/[\u0000-\u001f\u007f]/g, " ");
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
const agentName = a => (a.app || a.program?.name || "Agent")+" "+a.address;
const sessionName = a => clean(a?.pane_name || a?.tab_name || "");
const sessionLabel = a => [agentName(a),sessionName(a)].filter(Boolean).join(" / ");
function spaceColor(t,id) {
  const color=id && typeof shared==="function" && shared("space.colors")?.[id];
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  return t[/^ansi[1-6]$/.test(color)?color:"ansi6"] || t.accent;
}
function sizes() {
  const prefs=settings(), ui=Number(prefs.ui_font_size) || 13;
  return {ui,meta:Math.max(11,ui-1),title:ui+2,text:Number(prefs.font_size) || 14};
}
const meta = (text,t) => label(text,t.muted).text_size(sizes().meta);
const heading = text => div().font_semibold().text_size(sizes().title).child(text);
const controlHeight = () => Math.max(28,sizes().ui+10);
const barHeight = () => controlHeight()+2*8+1;
const pageBar = (t,id,title,back,off=false) => h_flex().id("review-page-bar").flex_none().items_center().flex_wrap()
  .min_h(barHeight()).px(12).py(8).gap(8).border_b(1).border_color(t.border)
  .when(!!back,el=>el.child(button(t,id,title,back,{off,glyph:"chevron-left"})
    .min_w(38+Math.ceil(sizes().ui*5.7))).child(divider(t)));
const keycap = (text,t) => div().text_size(sizes().meta).px(6).py(2).bg(t.selected).rounded(4).child(text);
function locationName(anchor) {
  const {label,from,to,side}=anchor;
  if (!from || !to || anchor.section || !["new","old"].includes(side)) return label;
  const range=from===to ? "Line "+from : "Lines "+from+"–"+to;
  return side==="old" ? range+" (original)" : range;
}
const palette = t => [t.surface,t.foreground,t.muted,t.raised,t.accent].map(s => s.slice(0,7));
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

function button(t, id, text, action, options = {}) {
  const { active, primary, off, tip, glyph, compact, small } = options;
  const size=small?sizes().meta:sizes().ui;
  const height=compact ? Math.max(24,size+10) : controlHeight();
  const name = text && tip && !tip.startsWith(text) ? text + ". " + tip : tip || text;
  return h_flex().id(id).role("button").disabled(!!off).accessibility_label(name)
    .px(compact ? 6 : 8).gap(6).h(height).rounded(5).flex_none().items_center()
    .when(!text && !!glyph,el=>el.px(0).w(height).justify_center())
    .text_size(size).font_medium()
    .text_color(off ? t.dim : primary ? t.solid_foreground : active ? t.foreground : t.muted)
    .when(Boolean(tip), el => el.tooltip(tip))
    .when(Boolean(active || primary), el => el.bg(primary && !off ? t.solid : t.selected))
    .when(!off, el => el.cursor_pointer().hover(s => s.bg(primary ? t.accent : t.hover)
      .text_color(primary ? t.accent_foreground : t.foreground))
      .on_mouse_down("left", (_, cx) => cx.stop_propagation())
      .on_click((_, cx) => { action(cx); cx.notify(); }))
    .when(Boolean(glyph), el => el.child(icon(glyph,compact?14:16)))
    .when(Boolean(text), el => el.child(text));
}

const sendKey = () => window()?.platform === "macos" ? "Cmd+Enter" : "Ctrl+Enter";
const sendable = status => status === "idle" || status === "working";

function sessionSend(t,id,source,agent,off,sending,submit,shortcut=false,compact=false) {
  const status = agent?.status;
  const ready = sendable(status);
  const text = sending ? "Sending..." : status === "working" ? "Send now" : "Send to agent";
  const tip = ready ? text + ": " + agentName(source) + (shortcut ? " (" + sendKey() + ")" : "") :
    "The original session cannot receive messages.";
  return button(t,id,text,c=>submit(c,status), {primary:true,off:off || !ready || sending,tip,compact});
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

function agentWarning(agent) {
  if (!agent) return "Original session unavailable";
  if (agent.status === "idle") return "";
  return agent.status === "working" ? "Sending can interrupt this task" : "Check the agent before sending";
}

function placement(position,width,height) {
  const view = globalThis.window?.viewport_size?.();
  const zoom = Number(settings().zoom) || 1;
  if (view) {
    width = Math.min(width, Math.max(1, (view.width - 16)/zoom));
    height = Math.min(height, Math.max(1, (view.height - 16)/zoom));
  }
  if (!position) return {width,height};
  const x = position.x - 20*zoom;
  const above = position.y - (height + 10)*zoom;
  const y = above >= 8 ? above : position.y + 14*zoom;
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
  const x=(prompt.at.x-editor.at.x)/zoom,y=(prompt.at.y-editor.at.y)/zoom;
  // When the popup has to flip across the selection, don't animate from a false origin.
  if (x<0 || y<0 || x+width>editor.width+0.5 || y+height>editor.height+0.5) return;
  return {start:{x,y,width,height},end:{x:0,y:0,width:editor.width,height:editor.height},hint:tip.hint};
}

function localDate(ms) {
  if (ms == null) return "N/A";
  const d = new Date(ms);
  const two = n => String(n).padStart(2,"0");
  return d.getFullYear() + "-" + two(d.getMonth()+1) + "-" + two(d.getDate()) +
    " " + two(d.getHours()) + ":" + two(d.getMinutes());
}

function diskSize(bytes) {
  const units = ["B","KiB","MiB","GiB","TiB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
  return (i ? bytes.toFixed(1) : bytes) + " " + units[i];
}

function stat(t, a, d, columns = false) {
  const size=sizes().meta, width=columns ? 2*size : 0;
  return h_flex().gap(6).flex_none().text_size(size).font_medium()
    .when(a>0,e=>e.child(label("+"+a,t.ansi2).min_w(width).text_right()))
    .when(d>0,e=>e.child(label("−"+d,t.ansi1).min_w(width).text_right()));
}

function hint(t, message) {
  return div().p(16).text_size(sizes().ui).text_color(t.muted).child(message);
}

function list(id, items, height, key, row, click, scroll) {
  const el = v_virtual_list(id, items.length, height, i => key(items[i], i),
    ({ start, end }) => items.slice(start, end).map((item, i) => row(item, start + i)))
    .size_full().on_item_click(click);
  if (scroll) el.track_scroll(scroll);
  return div().relative().flex_1().min_h(0).min_w(0).child(el)
    .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
}

function read(key, fallback) {
  const value = localStorage.getItem(key);
  return value == null ? fallback : JSON.parse(value);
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

  init(initial, cx) {
    const p = props() ?? initial;
    this.toggle = p?.role === "toggle";
    this.docked = p?.role === "panel";
    if (p?.overlay && (p.role === "annotation" || p.role === "selection-tip")) {
      this.overlay = p.overlay;
      if (p.role === "annotation" && Markr.popup?.token === p.token) {
        this.popup = Markr.popup;
        this.comment = TextareaState.new({rows:3,placeholder:"Write a comment..."});
        this.comment.on("change",(_,c)=>c.notify());
        this.comment.on("submit",(e,c)=>{if (e.secondary && !e.shift) this.submitSelection(c);});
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
    if (this.toggle) {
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
    this.noteSort = savedSort("notes",["created","activity"],{field:"created",descending:true});
    this.foldedNotes = new Set();
    this.repositories = [];
    this.pinned = [];
    this.suggestions = [];
    this.missing = [];
    this.bases = checking() ? [] : read("bases-v1", []);
    this.scope = null;
    this.epoch = this.ticket = 0;
    this.noteInput = TextareaState.new({ rows: 3, placeholder: "Leave a local comment..." });
    this.replyInput = TextareaState.new({ rows: 2, placeholder: "Write a reply..." });
    this.comment = this.noteInput;
    this.base = InputState.new({ placeholder: "Branch, HEAD or blank for automatic" });
    this.base.on("submit", (_, c) => this.changeBase(c));
    this.scroll = VirtualListScrollHandle.new();
    this.fileScroll = VirtualListScrollHandle.new();
    this.handle = cx.focus_handle?.();
    this.menuFocus = cx.focus_handle?.();
    this.triggerFocus = cx.focus_handle?.();
    this.docScroll = typeof ScrollHandle === "undefined" ? null : ScrollHandle.new();
    this.notesScroll = typeof ScrollHandle === "undefined" ? null : ScrollHandle.new();
    this.repliesScroll = typeof ScrollHandle === "undefined" ? null : ScrollHandle.new();
    this.choiceScroll = VirtualListScrollHandle.new();
    this.picker = InputState.new({placeholder:"Search"});
    this.find = InputState.new({placeholder:"Find text"});
    this.patterns = InputState.new({placeholder:"*.g.dart, generated/, .cache/"});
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
        if (this.tree?.session || this.edit.replyTo) c.notify();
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
    for (const name of ["base","search","picker","find","patterns","branchSearch","newBranch"]) {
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
      if (typing==="picker" && ["up","down"].includes(e.key)) {
        const len=this.choices().length;
        if (len) {
          this.pickIndex=(this.pickIndex+(e.key==="up"?-1:1)+len)%len;
          this.choiceScroll.scroll_to_item(this.pickIndex,"center");
        }
      } else {
        const name=keyCommand(e,typing,this.mac,this.filter.shortcuts,this.bindings);
        if (!name || !this.command(name,cx)) return;
      }
      cx.stop_propagation();
      cx.notify();
    });
    if (this.filter.shortcuts!=="off" && !this.typing && !this.edit && !this.mode && !this.tool) {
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

  dismiss(cx) {
    if (this.openMenu) {this.openMenu=null;this.handle?.focus();return;}
    if (this.sending || this.updating || (this.mode==="post" && this.post?.busy) || (this.mode==="manage" && this.busy)) return;
    if (this.keyPage) {
      if (this.recording?.busy) return;
      if (this.recording) this.recording=null;
      else this.closeShortcuts();
      this.handle.focus();
      return;
    }
    if (this.edit) this.capture();
    else if (this.tool) this.tool=null;
    else if (this.mode==="notes" || (this.tree?.session && !this.mode && !this.thread)) {
      if (this.response && !this.mode) this.selectTree(this.sessions,cx);
      else this.backFromNotes(cx);
    }
    else if (this.findOpen) {this.findOpen=false;this.hit=null;}
    else if (this.typing==="search") {
      this.search.set_value("");
      this.fileOptions({query:""});
    } else if (this.mode) {this.mode=null;this.queued=null;this.measuring=null;}
    else if (this.sortOpen) this.sortOpen=false;
    else if (this.thread || this.selection) this.thread=this.selection=null;
    else {this.leave();return;}
    this.handle.focus();
  }

  command(name,cx) {
    if (name==="escape") { this.dismiss(cx); return true; }
    if (name==="save" && this.edit) {this.submitComment(cx);return true;}
    if (this.edit || this.sending || this.updating || this.mode || this.tool) return false;
    if (name==="patch") {this.choose(cx,"patch");return true;}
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
      if (["associate","turn","history","range"].includes(name) && (!files || this.tree.plan || this.tree.commit || this.tree.layer || this.busy)) return false;
      if (name==="history" || name==="range") {this.rangeStart=null;this.listCommits(cx);}
      this.tool=name;
      this.pickIndex=0;
      this.picker.set_value("");
      if (name==="settings") this.patterns.set_value(this.filter.patterns || "");
      else if (name!=="help") cx.timer.after(1,()=>{if (this.tool===name) this.picker.focus();});
    } else if (name==="inbox") this.showInbox(cx);
    else if (name==="share" && this.notes.some(n=>!n.resolved)) this.handoff(cx);
    else if (name==="previous" && this.previous.has(this.space)) this.scan(cx,true,false,this.previous.get(this.space));
    else if (name==="milestone" && files) this.saveCheckpoint(cx,"review");
    else if (name==="editor" && this.file) this.openEditor(cx);
    else if (name==="thread") this.nextThread(cx);
    else if (name==="next" || name==="prev") {
      const rows=this.browser().rows, files=rows.filter(r=>r.file);
      if (!files.length) return false;
      const at=files.findIndex(r=>r.path===this.file?.path);
      const next=name==="next" ? (at+1)%files.length : (at<=0?files.length-1:at-1);
      this.fileScroll.scroll_to_item(rows.indexOf(files[next]),"center");
      this.open(files[next].file,cx);
    } else if (!this.file || this.loading) return false;
    else if (name==="find") {
      this.findOpen=true;
      this.findNext(cx,0);
      cx.timer.after(1,()=>{if(this.findOpen) this.find.focus();});
    } else if (name==="review") this.toggleReviewed(cx);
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
        changes.reverse().find(i=>i<this.cursor) ?? changes[0];
      this.jump(next);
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
    else items=shortcuts.filter(([id])=>this.tool==="help" || !["escape","save","actions"].includes(id))
      .map(([id,name])=>({name,id,key:this.shortcut(id)}));
    if (!query || this.tool==="help") return items;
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
      if (!this.command(item.id,cx)) this.error="This command needs a different selection or view.";
    } else this.jumpText(item);
    cx.notify();
  }

  jump(index) {
    this.cursor=index;
    this.scroll.scroll_to_item(this.layoutRows().positions.get(index) ?? index,"center");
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
    this.reviewBeforeNotes=this.fromAgents=this.openMenu=null;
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
          result = await request({ action: "refresh", changed, bases: this.bases });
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
    this.images=this.layoutCache=this.stream=null;
    this.ticket++;
    this.pendingRender = this.loading = false;
    this.showLoading = false;
    this.preview = this.file = this.selection = this.line = this.thread = this.page = null;
    this.rows = [];
    this.findOpen = this.hit = this.hunk = null;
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
        const key = selectionKey(sessionChoice());
        if (!key || key === press.key || key === Markr.tip?.key) return;
        this.dismissTip();
        const token = newId();
        Markr.tip = {key,token,position};
        const shortcut = keys().find(k => k.section === "terminal" && k.action === "markr.annotate");
        const hint = shortcut?.keys === "cmd-shift-a" ? "⌘⇧A" : shortcut ? keyLabel(shortcut.keys) : "";
        Markr.tip.hint = hint;
        Markr.tip.bounds=placement(position,Math.ceil(sizes().ui*(hint ? 8+hint.length*0.68 : 6))+20,35);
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
    if (this.edit) this.storeDraft();
    if (this.tip && this.tip === Markr.tip) Markr.tip = null;
    if (this.popup && this.popup === Markr.popup) Markr.popup = null;
  }

  listenForCommands(cx) {
    if (checking() || typeof nextCommand !== "function") return;
    cx.spawn(async c=>{
      for (;;) {
        const name = await nextCommand();
        if (name==="annotate") this.annotate(c);
        else if (name==="toggle" && this.toggle) {
          this.dismissTip();
          toggleReview();
        }
      }
    });
  }

  annotate(cx,tip = Markr.tip) {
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
    const position = matches && tip.position;
    const bounds=placement(position,460,260);
    const reveal=matches && annotationReveal(tip,bounds);
    Markr.popup = {note,token,long:note.anchor.quote.length>8000,reveal};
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
      else if (failure) notify({title:"Saved in Session notes",body:failure,level:"warning"});
      else notify({title:"Sent to "+agentName(source),body:"Replies appear in Session notes.",level:"success"});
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
    if (!saved.some(r=>r.id===id)) localStorage.setItem(key,JSON.stringify([item,...saved]));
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
      notify({title:"Saved locally in Session notes",body:"Open the response there."});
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

  responsesView(t) {
    const key="responses:"+this.space;
    const items=read(key,[]).filter(r=>!this.noteAgent || sameAgent(this.noteAgent,r.source));
    if (!items.length) return div();
    return v_flex().id("responses").max_h(165).overflow_y_scrollbar().px(10)
      .children(items.map(r=>h_flex().items_center().gap(6).flex_none()
        .child(button(t,"read-"+r.id,"Review text",c=>this.openResponse(r,c),{off:!!this.edit || this.sending || this.updating}))
        .child(label(agentName(r.source)+" / "+localDate(r.captured),t.muted))
        .child(label(clean(r.text.slice(0,120)),t.foreground).flex_1().min_w(0))
        .child(button(t,"forget-"+r.id,this.forgetResponse===r.id?"Confirm remove":"Remove text",()=>{
          if (this.forgetResponse!==r.id) {this.forgetResponse=r.id;return;}
          localStorage.setItem(key,JSON.stringify(read(key,[]).filter(item=>item.id!==r.id)));
          this.forgetResponse=null;
        },{off:!!this.edit,tip:"Remove the saved response. Keep its comments and their quotes."}))));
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
      notify({title:"Saved in Session notes",body:"Your current review is still open."});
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
    this.openMenu=this.mode=null;
    const agents=this.fromAgents;
    this.fromAgents=this.noteAgent=null;
    if (this.tree?.session) {
      const target=this.filesTarget();
      if (target) this.selectTree(target,cx);
      else this.mode="worktrees";
    }
    if (agents && !this.edit) this.showInbox(cx);
  }

  selectTree(tree, cx, manual = true) {
    const key = tree && scopeKey(this.space, tree);
    const changed = key !== this.scope;
    if (changed || manual) this.response=this.noteAgent=null;
    const before = this.tree;
    if (this.findings && (changed || tree?.head!==before?.head || tree?.fork!==before?.fork || tree?.checkpoint))
      this.hideFindings();
    if (changed && tree?.session && before && !before.session) this.reviewBeforeNotes=before;
    if (changed) this.fromAgents=this.openMenu=null;
    const saved = changed && this.positions.get(key);
    if (changed) {
      if (before && !before.plan && !before.session && before.root!==tree?.root)
        this.previous.set(this.space,before.root);
      this.rememberReview();
      this.scope = key;
      this.since = !!saved?.since;
      this.mode = null;
      this.sortOpen = false;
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
    const scope=this.scope, root=this.tree.root;
    this.commits=[];
    cx.spawn(async c=>{
      try {
        const {commits}=await request({action:"history",root});
        if (scope===this.scope && ["history","range"].includes(this.tool)) this.commits=commits;
      } catch(e) { if (scope===this.scope) this.error=e.message; }
      c.notify();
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

  roundsView(t) {
    const rounds=read("rounds:"+this.scope,[]);
    const notes=new Map(this.notes.map(n=>[n.id,n]));
    return v_flex().flex_1().min_h(0)
      .child(pageBar(t,"back-rounds","Back",()=>{this.mode=null;}).child(heading("Review rounds"))
        .child(gap()).child(button(t,"snapshot","Save snapshot",c=>this.saveCheckpoint(c,"review"),
          {off:this.busy || this.capturing})))
      .when(!rounds.length,e=>e.child(hint(t,"Save a snapshot to compare it with later edits.")))
      .child(v_flex().id("rounds").px(16).min_h(0).flex_1().overflow_y_scrollbar()
        .children(rounds.map(r=>{
          const pending=r.ids.map(id=>notes.get(id)).filter(n=>n && !n.resolved);
          return v_flex().border_t(1).border_color(t.border).py(7).flex_none()
            .child(h_flex().items_center().gap(8).flex_wrap()
              .child(label(localDate(r.time)+" / "+r.kind+(r.agent?" / "+agentName(r.agent):""),t.foreground))
              .child(label(pending.length+" open of "+r.ids.length,t.muted)).child(gap())
              .child(button(t,"compare"+r.id,"Compare with current",c=>this.compare(c,r.kind,r),{off:this.busy})))
            .children(pending.map(n=>h_flex().gap(8).items_center().flex_none()
              .child(button(t,r.id+n.id,this.threadStatus(n),c=>{
                this.mode=null;
                const f=this.tree.files.find(f=>f.path===n.path);
                if (f) this.open(f,c,this.tree.plan || n.anchor.kind==="selection");
                else this.mode="notes";
                this.openThread(n.id);
                if (f && this.preview) this.revealThread();
              }))
              .child(label(clean(n.path+" / "+n.body),t.muted).flex_1().min_w(0))));
        })));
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

  changeBase(cx) {
    if (this.mode !== "base" || this.busy) return;
    const { branch, root } = this.tree;
    const base = this.base.value().trim();
    this.bases = this.bases.filter(b => b.root !== root || b.branch !== branch);
    if (base) this.bases.push({ branch, root, base });
    localStorage.setItem("bases-v1", JSON.stringify(this.bases));
    this.base.blur();
    this.mode = null;
    this.since = false;
    this.scan(cx, true);
    cx.notify();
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
    this.mode = null;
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
      this.page=this.layoutCache=this.hit=this.hunk=null;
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

  compose(anchor, cx, note, original) {
    if (this.loading && !note) return;
    if (!this.file && !note) return;
    if (this.edit) return;
    const reply=note?.replyTo;
    if (reply) {
      this.foldedNotes.delete(reply);
      this.deleting=null;
      this.openMenu=null;
      if (this.mode!=="notes" && this.file?.path===note.path && (!this.tree.session || this.response)) {
        this.openThread(reply);
        const parent=this.notes.find(n=>n.id===reply);
        if (parent) this.repliesScroll?.scroll_to_item(this.replies(parent).length);
      } else {
        if (!this.tree.session) this.mode="notes";
        const index=this.orderedNotes().findIndex(({n})=>n.id===reply);
        // The reply field is a direct sibling after its thread, even when the thread exceeds the viewport.
        if (index>=0) this.notesScroll?.scroll_to_item(index+1);
      }
    } else {
      this.thread=null;
      this.mode=null;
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
    if (this.findings) return this.hideFindings();
    const tree=this.tree;
    if (!tree || tree.plan || tree.session || tree.checkpoint || tree.commit || tree.layer || tree.error) return;
    this.findingScroll ??= VirtualListScrollHandle.new();
    this.findings={items:[]};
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
    this.findingScroll.scroll_to_item(this.findings.items.indexOf(note),"center");
    if (this.preview) this.revealThread();
  }

  replies(n) {
    return conversation({ ...n, agentReplies: this.mail?.[n.id]?.replies });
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

  finish(save, cx, sendStatus=null) {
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
    const next = this.edit.replyTo ?
      { ...parent, delivery:null, replies:[...(parent.replies || []), { author:"You", body, time:Date.now() }] } :
      { ...this.edit, id, body, delivery:null };
    next.updated=Date.now();
    if (!parent) next.created=next.updated;
    else if (!this.edit.replyTo) next.edited=next.updated;
    this.change(parent || next, next, cx, c => {
      if (this.edit?.replyTo && this.mode!=="notes" && this.file) this.repliesScroll?.scroll_to_item(this.replies(next).length);
      this.openThread(id);
      done();
      if (sendStatus) this.sendSessionNote(c,next,sendStatus);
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
    this.recipient = first?.source || null;
    this.included = new Set(pending.filter(n=>(!n.source || sameAgent(n.source,this.recipient)) &&
      (!!decision || n.delivery?.status!=="Sent")).map(n=>n.id));
    this.mode = "handoff";
    this.queued = this.receipt = null;
    this.prepare();
    cx.notify();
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
        if (approved) localStorage.setItem("approved:"+groups[0].scope,JSON.stringify(approved));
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
          notify({title:"Sent to "+agentName(recipient),body:"Replies appear in Session notes.",level:"success"});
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

  checkoutTable(t, worktrees, id, root=worktrees[0]?.root) {
    const {field,descending} = this.tableSort;
    const c=current();
    const owners=new Map();
    for (const {agent,checkout} of associations(c,this.repositories,this.assigned)) {
      const target=checkout?.root;
      if (!target) continue;
      if (!owners.has(target)) owners.set(target,[]);
      owners.get(target).push(agent);
    }
    const columns = [
      ["branch","Branch",194,"Branch or detached commit"],
      ["name","Folder",148,"Checkout folder"],
      ["review","Reviewed",114,"File count for loaded checkouts"],
      ["updated","Last commit",152,"Commit time at the tip of this checkout"],
      ["modified","Last edit",152,"Newest included file at measurement time"],
      ["bytes","Disk use",108,"Allocated file blocks, including build output. Excludes Git data, private files and nested checkouts."],
      ["agent","Agents",180,"Click an agent to return to its terminal"],
      ["created","Created",152,"Local folder creation time, when available"],
      ["manage","Linked folder",136,"Only clean, merged sibling checkouts can be removed"]
    ];
    const width = columns.reduce((n,col) => n + col[2], 86);
    const cell = (key, w) => key === "branch" ? div().min_w(w).flex_1() : div().w(w).flex_none();
    const header = ([key, name, w, tip]) => {
      if (key==="manage") return cell(key,w).child(meta(name,t).tooltip(tip));
      const active = field === key;
      return cell(key,w).child(button(t,"sort-"+id+key,name + (active ? descending ? " desc" : " asc" : ""),() => {
        this.tableSort = saveSort("worktrees",key,active ? !descending : !["name","branch"].includes(key));
      }, {active,tip,small:true,compact:true}));
    };
    const items = this.tableRows(worktrees.map(w=>{
      const tree=this.trees.find(t=>t.root===w.root && !t.plan && !t.error);
      const reviewed=tree && new Map(read("reviewed:"+scopeKey(this.space,tree),[]));
      const done=tree?.files.filter(f=>reviewed.get(f.path)===revision(tree,f)).length;
      return {...w,agent:owners.get(w.root)?.map(agentName).join(", "),review:done,total:tree?.files.length};
    }));
    const row = (w,j) => {
      const selected = this.tree?.root === w.root && !this.tree.plan && !this.tree.ref;
      const measuring = this.measuring?.root === w.root;
      const info = w.failed ? "Retry" : measuring ? "Reading..." : w.bytes == null ? "Measure" :
        (w.partial ? "≥ " : "") + diskSize(w.bytes);
      const measured = w.measured ? "Measured " + localDate(w.measured) +
        (w.partial ? ". Incomplete scan. The size is a lower bound." : "") + " Click to update." :
        "Measure local files in this checkout only";
      return h_flex().h(36).flex_none().items_center().border_t(1).border_color(t.border)
        .when(selected, el => el.bg(t.selected))
        .child(button(t, "open"+id+"-"+j, selected ? "Current" : "Open", cx => {
          this.mode = this.measuring = null;
          if (!selected) this.scan(cx,true,false,w.root);
        }, {off:this.busy,tip:clean(w.root),small:true,glyph:selected?"check":"chevron-right"}).w(86))
        .children(columns.map(([key,,size]) => {
          if (key==="manage") return cell(key,size).when(w.root!==root && !w.detached && !!w.head,e=>
            e.child(button(t,"remove-checkout"+id+"-"+j,"Remove...",()=>this.worktreePrompt(root,w,true),
              {off:this.busy || selected || !!owners.get(w.root)?.length,tip:"Review removal. Keep the Git branch."})));
          if (key==="agent") return cell(key,size).child(h_flex().id("agents"+id+"-"+j).overflow_x_scroll().items_center()
            .children((owners.get(w.root) || []).map(a=>button(t,"agent-"+id+"-"+j+"-"+a.address,agentName(a)+" / "+a.status,()=>{
              if (!current()?.agents.some(x=>sameAgent(a,x))) return;
              this.leave();
              run("agent.focus",{terminal:a.address});
            }))));
          if (key==="review") return cell(key,size).px(9).child(label(w.review==null?"Not loaded":w.review+" / "+w.total,t.muted));
          if (key === "bytes") return cell(key,size).child(button(t,"measure-"+id+"-"+j,info,
            cx => this.measure(cx,[w],true), {tip:measured,off:!!this.measuring}));
          const isName = key === "name" || key === "branch";
          const text = isName ? clean(w[key]) : localDate(w[key]);
          return cell(key,size).px(6).child(label(text,key === "branch" ? t.foreground : t.muted)
            .when(isName,el=>el.text_ellipsis_middle()).when(key==="branch",el=>el.font_medium())
            .tooltip(isName ? clean(w.root) : key === "modified" ? measured : text));
        }));
    };
    return div().id("table-"+id).w_full().flex_none().overflow_x_scrollbar()
      .child(v_flex().min_w(width).w_full().pb(8)
        .child(h_flex().h(34).bg(t.chrome).flex_none().items_center().child(div().w(86).flex_none()).children(columns.map(header)))
        .children(items.map(row)));
  }

  branchTable(t) {
    const b=this.branches;
    const locked=b.loading || b.reviewing;
    const items=b.items || [];
    const shown=items.slice(b.offset,b.offset+BRANCH_PAGE);
    const base=b.base;
    const fields=[
      ["name","Branch",184],["remote","Source",82],["worktree","Worktree",106],
      ["files","Files",68],["add","Added",80],["delete","Removed",98],
      ["ahead","Ahead",78],["behind","Behind",82],["updated","Last commit",148],
      ["create","Linked folder",136]
    ];
    const controlsWidth=Math.max(152,Math.ceil(sizes().meta*10)+32);
    const width=fields.reduce((n,col)=>n+col[2],controlsWidth);
    const cell=(key,w)=>key==="name" ? div().min_w(w).flex_1() : div().w(w).flex_none();
    const header=([key,name,w])=>{
      if (key==="create") return cell(key,w).child(meta(name,t));
      const active=key===b.sort.field;
      return cell(key,w).child(button(t,"branches-sort-"+key,name+(active ? b.sort.descending?" desc":" asc":""),c=>{
        this.branchSort=b.sort=saveSort("branches",key,active ? !b.sort.descending : countField(key) || key==="updated");
        this.pageBranches(c,0);
      },{active,small:true,compact:true,off:locked,tip:"Sort by "+name.toLowerCase()}));
    };
    const row=(item,i)=>{
      const selected=item.ref===base?.ref;
      const stats=b.stats.get(item.head);
      const reviewTip=selected ? "Choose a different base to review this branch." :
        !base ? "Set a base branch first." : "Review committed changes without switching branches.";
      return h_flex().flex_none().h(36).items_center().border_t(1).border_color(t.border)
        .when(selected,el=>el.bg(t.selected))
        .child(h_flex().flex_none().w(controlsWidth).items_center()
          .child(button(t,"branch-review-"+i,"Review",c=>this.reviewBranch(c,item),
            {off:locked || !base || selected,small:true,glyph:"chevron-right",tip:reviewTip}))
          .child(button(t,"branch-base-"+i,selected?"Base":"Set base",c=>{
            b.base=item;
            b.entry.baseHead=item.head;
            b.stats.clear();
            this.pageBranches(c,0);
          },{small:true,active:selected,off:locked || selected,
            tip:selected ? "Other branches are compared with this one." : "Compare other branches with this one."})))
        .children(fields.map(([key,,size])=>{
          if(key==="create") return cell(key,size).child(button(t,"create-checkout"+i,"Create...",()=>{
            b.job=null;
            this.worktreePrompt(b.root,item);
          },{off:locked,tip:"Create a worktree from this ref"}));
          const color=key==="name"?t.foreground:key==="add"?t.ansi2:key==="delete"?t.ansi1:t.muted;
          const partial=stats?.partial && (key==="add" || key==="delete");
          const value=key==="name" ? item.name : key==="updated" ? localDate(item.updated) :
            key==="remote" ? item.remote?"Remote":"Local" :
            key==="worktree" ? item.worktree ? fileName(item.worktree) : "None" :
            stats?.[key]!=null ? String(stats[key])+(partial?"*":"") : b.job ? "..." : "N/A";
          const tip=key==="name" ? item.ref+"  /  "+item.head : key==="worktree" && item.worktree ? item.worktree :
            stats?.error || (stats?.partial ? "Line counts exclude binary and protected files." : value);
          return cell(key,size).px(6).child(label(clean(value),color).tooltip(clean(tip))
            .when(key==="name",el=>el.font_medium().text_ellipsis_middle()));
        }));
    };
    const progress=b.job?.all;
    const state=b.loading ? "Reading branches..." : b.reviewing ? "Opening review..." :
      !b.rows.length ? "No committed branches here." : !base ? "Select a base to compare changes." :
      !items.length ? "No matching branches." : b.job ? "Counting changes..." :
      "Committed changes from the common ancestor. Remote branches use local records.";
    return v_flex().flex_1().min_h(0).gap(12).pb(16)
      .child(pageBar(t,"branches-back","Worktrees",()=>{this.branchSearch.blur();this.mode="worktrees";})
        .child(heading(clean(fileName(b.root))).min_w(0).truncate().text_ellipsis_middle().tooltip(clean(b.root)))
        .child(meta("Branches "+b.rows.length,t).flex_none()).child(gap())
        .when(!!base,el=>el.child(label("Base: "+base.name,t.foreground).min_w(0).max_w_1_2().text_ellipsis_middle().tooltip(base.ref))))
      .child(h_flex().flex_none().gap(6).items_center().flex_wrap().px(16)
        .child(Input.new(this.branchSearch).h(32).min_w(160).flex_1().px(9).rounded(6).bg(t.surface)
          .border_1().border_color(t.input).text_color(t.foreground))
        .child(button(t,"branch-counts",progress?"Stop counting":"Count all matches",cx=>{
          if (progress) {
            b.job=null;
            b.items=branchRows(b.rows,b.stats,b.query,b.sort);
            b.problem="Counting stopped. Uncounted branches sort last.";
          }
          else this.pageBranches(cx,0,true);
        },{off:locked || !base || !items.length,tip:"Count all matching branches in batches"}))
        .when(items.length>0,el=>el.child(label((b.offset+1)+"-"+(b.offset+shown.length)+" of "+items.length,t.muted)))
        .child(button(t,"branch-prev","Previous",c=>this.pageBranches(c,b.offset-BRANCH_PAGE),{off:locked || !b.offset}))
        .child(button(t,"branch-next","Next",c=>this.pageBranches(c,b.offset+BRANCH_PAGE),
          {off:locked || b.offset+shown.length>=items.length})))
      .child(div().px(16).text_size(sizes().meta).text_color(b.error || b.problem ? t.blocked : t.muted).child(b.error || b.problem || state))
      .when(shown.some(r=>b.stats.get(r.head)?.partial),el=>el.child(label("* Line counts exclude binary and protected files.",t.muted).px(16)))
      .when(!!shown.length,el=>el.child(div().id("branch-table").mx(16).flex_1().min_h(0).overflow_x_scrollbar()
        .child(v_flex().min_w(width).w_full().h_full().pb(9)
          .child(h_flex().h(34).bg(t.chrome).flex_none().items_center().child(div().w(controlsWidth).flex_none()).children(fields.map(header)))
          .child(v_flex().id("branch-rows").flex_1().min_h(0).overflow_y_scrollbar().children(shown.map(row))))));
  }

  listPulls(cx,root) {
    if (checking() || this.busy) return;
    this.mode="pulls";
    const job=this.pulls={root,items:[],loading:true};
    cx.spawn(async c=>{
      try {
        const r=await exec("gh",["pr","list","--limit","50","--json",
          "number,title,url,headRefName,headRefOid,baseRefName,baseRefOid,changedFiles,isDraft"],{cwd:root});
        if (r.code) throw new Error();
        job.items=JSON.parse(r.stdout).filter(p=>Number.isSafeInteger(p.number) &&
          /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(p.url) && p.url.endsWith("/"+p.number));
      } catch {job.error="Cannot list GitHub pull requests. Check gh and your repository access.";}
      finally {job.loading=false;c.notify();}
    });
  }

  pullView(t) {
    const {root,items,loading,error}=this.pulls;
    return v_flex().flex_1().min_h(0)
      .child(pageBar(t,"back-pulls","Worktrees",()=>{this.mode="worktrees";},this.busy).child(heading("GitHub / "+fileName(root)).min_w(0).truncate()))
      .when(!items.length,e=>e.child(hint(t,error || (loading?"Reading pull requests...":"No open GitHub.com pull requests."))))
      .child(v_flex().id("prs").flex_1().min_h(0).px(16).overflow_y_scrollbar()
        .children(items.map(p=>h_flex().flex_none().items_center().py(6).gap(8).border_b(1).border_color(t.border)
          .child(button(t,"pull"+p.number,"Review #"+p.number,c=>this.compareCommit(null,c,{
            action:"pull",root,from:p.baseRefOid,to:p.headRefOid,name:p.headRefName,base:p.baseRefName,url:p.url
          }),{off:this.busy,tip:p.url+" / Compare commits available locally"}))
          .child(label((p.isDraft?"Draft: ":"")+clean(p.title),t.foreground).flex_1().min_w(0))
          .child(label(p.changedFiles+" files",t.muted)))));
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

  postView(t) {
    const p=this.post, body=this.postText(p), locked=p.busy || p.done || p.uncertain;
    return v_flex().flex_1().min_h(0).gap(8).p(14)
      .child(label("Post a review comment to "+p.pull.url,t.foreground))
      .child(label("Only the selected comment text and file locations will be public to repository readers.",t.muted))
      .child(v_flex().id("post-comments").max_h(180).overflow_y_scrollbar()
        .children(p.notes.filter(n=>!n.resolved).map(n=>h_flex().flex_none().items_center()
          .child(button(t,"post-"+n.id,p.selected.has(n.id)?"Remove":"Include",()=>{
            if (p.selected.has(n.id)) p.selected.delete(n.id);else p.selected.add(n.id);
          },{off:locked})).child(label(clean(n.path+": "+n.body),t.foreground).flex_1().min_w(0)))))
      .child(div().id("post-body").flex_1().min_h(0).p(10).bg(t.surface).overflow_y_scrollbar().child(body))
      .when(!!p.error,e=>e.child(label(p.error,t.blocked)))
      .child(h_flex().items_center().gap(10)
        .child(button(t,"post-back","Back",()=>{this.mode=this.post=null;},{off:p.busy}))
        .child(button(t,"publish",p.done?"Posted":p.busy?"Checking GitHub...":"Post comment to GitHub",
          c=>this.submitPost(c),{off:locked || !body,primary:true})));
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
    if (JSON.stringify(op)!==job.confirm) {job.confirm=JSON.stringify(op);return;}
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

  worktreeForm(t) {
    const {remove,root,item,returnTo,confirm,error}=this.workJob;
    const op=this.worktreeRequest(), ready=confirm===JSON.stringify(op);
    return v_flex().flex_1().min_h(0).id("worktree-prompt").overflow_y_scrollbar().gap(10).p(16)
      .child(heading(remove?"Remove linked worktree":"Create linked worktree"))
      .child(div().child(clean(root)+" / "+(item.name || item.branch)+" / "+item.head.slice(0,12)))
      .when(!remove,e=>e.child(label("Local branch name. Use a new name to branch from this commit.",t.muted))
        .child(Input.new(this.newBranch).w_full().h(32).px(8).border_1().border_color(t.input).rounded(6).bg(t.surface)))
      .when(!!op.name,e=>e.child(div().child(clean(op.target))))
      .when(remove,e=>e.child(div().text_color(t.ansi3).child("This removes the folder. The branch stays in Git. Markr requires a clean checkout merged into the main checkout's HEAD.")))
      .when(!!error,e=>e.child(div().text_color(t.blocked).child(error)))
      .child(h_flex().gap(7)
        .child(button(t,"cancel-op","Cancel",()=>{this.workJob=null;this.mode=returnTo;},{off:this.busy}))
        .child(button(t,"confirm-op",this.busy?"Waiting for Git...":!ready?"Review operation":remove?"Confirm removal":"Confirm creation",
          c=>this.confirmWorktree(c),{off:!op.name || this.busy,primary:!remove})));
  }

  storeLinks() {
    localStorage.setItem("links:"+this.space,JSON.stringify([...this.assigned].slice(-256)));
  }

  showInbox(cx) {
    this.mode="inbox";
    this.noteAgent=null;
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
      } catch { state.error="Replies unavailable. Refresh Agents."; }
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

  inboxView(t,context) {
    const rows=this.inboxRows(context), state=this.inbox;
    return v_flex().flex_1().min_h(0)
      .child(pageBar(t,"back-inbox","Back",()=>{this.mode=null;}).child(heading("Agents in this Space"))
        .child(meta("Session notes belong to one agent. File comments belong to a worktree.",t).min_w(0)))
      .when(!!state.error,e=>e.child(hint(t,state.error)))
      .when(!rows.length,e=>e.child(hint(t,"No local agents in this Space.")))
      .child(v_flex().id("agents-inbox").min_h(0).flex_1().overflow_y_scrollbar().items_center().px(16)
        .children(rows.map(({agent,key,checkout,linked,review,notes,turn,open,waiting},i)=>{
          const currentTree=this.tree && !this.tree.plan && !this.tree.session && !this.tree.commit && !this.tree.error;
          const details=checkout ? (linked?"Linked: ":"Folder match: ")+fileName(checkout.root)+" / "+checkout.branch :
            linked ? "Linked worktree unavailable" : "No linked worktree";
          return v_flex().w_full().max_w(880).flex_none().gap(4).border_b(1).border_color(t.border).py(10)
            .child(h_flex().items_center().gap(10)
              .child(icon("terminal").text_color(spaceColor(t,this.space)))
              .child(label(sessionName(agent) || agentName(agent),t.foreground).font_semibold().min_w(0).tooltip(sessionLabel(agent)))
              .child(button(t,"focus"+i,agentName(agent),()=>{
                if (current()?.agents.some(a=>sameAgent(a,agent))) {
                  this.leave();run("agent.focus",{terminal:agent.address});
                }
              },{compact:true,tip:"Go to original agent"}))
              .child(gap())
              .when(!!open,e=>e.child(meta(open+" open",t).min_w(0)))
              .when(!!waiting && !state.error && !state.loading,e=>e.child(meta(waiting+" awaiting reply",t).text_color(t.ansi3).min_w(0)))
              .child(meta(agent.status,t).text_color(agent.status==="working"?t.ansi2:t.muted)))
            .child(h_flex().pl(24).items_center().flex_wrap().gap(5)
              .child(meta(details,t).min_w(0).max_w_1_2().tooltip(checkout?.root || linked || details))
              .when(!!review,e=>e.child(meta(review.done+"/"+review.tree.files.length+" reviewed",t)))
              .child(gap())
              .when(!!checkout,e=>e.child(button(t,"files"+i,"Files",c=>{
                this.mode=null;
                if (review) this.selectTree(review.tree,c);
                else this.scan(c,true,false,checkout.root);
              },{off:this.busy})))
              .when(!!turn,e=>e.child(button(t,"turn"+i,"Since capture",c=>{
                this.mode=null;this.selectTree(review.tree,c);
                if (!this.edit) this.compare(c,"turn");
              },{off:this.busy})))
              .when(notes.length>0,e=>e.child(button(t,"agent-notes"+i,"Session notes ("+notes.length+")",c=>{
                this.mode=null;this.selectTree(this.sessions,c);
                this.noteAgent=agentRef(agent);
                this.fromAgents=true;
              })))
              .when(!!review?.notes.length,e=>e.child(button(t,"work-notes"+i,"Worktree comments",c=>{
                this.mode=null;this.selectTree(review.tree,c);
                if (!this.edit) {this.mode="notes";this.fromAgents=true;}
              })))
              .when(!!linked || !!currentTree,e=>e.child(button(t,"link"+i,linked?"Unlink":"Link current worktree",c=>{
                if (linked) this.assigned.delete(key);else this.assigned.set(key,this.tree.root);
                this.storeLinks();this.showInbox(c);
              },{off:this.busy,tip:linked || this.tree?.root}))));
        })));
  }

  worktrees(t) {
    const off = this.busy;
    const count = n => n + (n === 1 ? " worktree" : " worktrees");
    const title = (root, detail) => h_flex().flex_1().min_w(146).items_center().gap(8)
      .child(icon("folder").text_color(t.muted))
      .child(label(clean(fileName(root)), t.foreground).min_w(0).font_semibold().text_ellipsis_middle().tooltip(clean(root)))
      .child(meta(detail,t).flex_none());
    const row = () => h_flex().min_h(40).flex_wrap().flex_none().items_center().gap(4);
    return v_flex().flex_1().min_h(0)
      .child(pageBar(t,"back","Back",this.tree ? ()=>{this.mode=null;} : null,off)
        .child(heading("Space repositories")).child(gap())
        .child(button(t, "once", "Open once...", cx => this.choose(cx, false), {off}))
        .child(button(t, "add", "Add repository...", cx => this.choose(cx, false, true),
          {off, glyph: "folder-plus", tip: "Choose a repository to remember in this Space"})))
      .child(v_flex().id("repositories").flex_1().min_h(0).overflow_y_scrollbar().px(16).py(8).gap(12)
        .when(!this.repositories.length && !this.suggestions.length, el => el.child(hint(t,
          "No Git checkout found. Add a repository for this Space or open a folder once.")))
        .when(this.suggestions.length > 0, el => el
          .child(label("Suggested by the Space or active tab name", t.muted))
          .children(this.suggestions.map(({root, count:n}, i) => row()
            .child(title(root, count(n)))
            .child(button(t, "once"+i, "Open once", cx => this.attach(cx,root,false), {off}))
            .child(button(t, "pin"+i, "Remember", cx => this.attach(cx,root,true),
              {off, primary:true, tip:"Remember this repository in the current Space"})))))
        .children(this.missing.map((root, i) => row().child(title(root, "Unavailable"))
          .child(button(t, "missing"+i, "Forget", cx => this.forget(cx,root), {off}))))
        .children(this.repositories.map(({root, worktrees}, i) => {
          const saved = this.pinned.includes(root);
          const job = this.measuring;
          const all = worktrees.every(w => this.measurements.has(w.root));
          return v_flex().flex_none().gap(2).py(6)
            .child(row().child(title(root, count(worktrees.length)))
              .child(button(t,"pulls"+i,"GitHub PRs",c=>this.listPulls(c,root),
                {off,tip:"Use gh to list open GitHub.com pull requests"}))
              .child(button(t,"branches"+i,"Branches",cx=>this.showBranches(cx,root),
                {off, glyph:"branch",tip:"Review local and remote-tracking branches without switching"}))
              .child(job ? button(t,"stop"+i,"Stop " + job.done + "/" + job.total,() => { this.measuring = null; },
                {tip:"Stop after the current checkout"}) :
                button(t,"measure"+i,all ? "Measure again" : "Measure disk",cx => this.measure(cx,worktrees,all),
                  {off, tip:"Scan file sizes and edit times one checkout at a time"}))
              .child(button(t, "save"+i, saved ? "Forget" : "Remember", cx => {
                if (saved) this.forget(cx,root);
                else this.remember(root,true);
              }, {off, tip:saved ? "Forget this link. Open terminals still count." : "Remember this repository in this Space"})))
            .child(this.checkoutTable(t,worktrees,i));
        })));
  }

  toolbar(t, context) {
    const browsing = this.mode === "worktrees" || this.mode==="branches" || (!this.tree && !this.mode);
    const count = this.repositories.reduce((n, repo) => n + repo.worktrees.length, 0);
    const open = this.notes.filter(n => !n.resolved && (!this.response || n.response===this.response.id) &&
      (!this.noteAgent || sameAgent(this.noteAgent,n.source)));
    const unsent = open.filter(n=>n.delivery?.status!=="Sent");
    const first = unsent[0]?.source;
    const multiple = first && unsent.some(n=>n.source && !sameAgent(n.source,first));
    const sendLabel = multiple ? "Send by agent" : "Send to agent";
    const off = !!this.edit || !!this.mode || !!this.tool || this.sending || this.updating;
    const name=context?.spaceName;
    const room=this.width/Math.max(13,sizes().ui);
    const compact=room<82, stacked=room<67, narrow=room<40;
    const scope=clean(name || "Current Space");
    const locked=!!this.edit || !!this.tool || this.sending || this.updating || this.busy ||
      (!!this.mode && !["worktrees","branches","inbox","notes"].includes(this.mode));
    const sessions=this.tree?.session && !this.mode && !this.response;
    const target=this.filesTarget();
    const jump=fn=>cx=>{
      this.openMenu=this.fromAgents=this.noteAgent=null;
      this.measuring=null;
      this.branchSearch.blur();
      fn(cx);
    };
    const nav=toolbar("review-nav","Review views").flex_wrap().justify_end().min_w(0)
      .when(stacked,el=>el.w_full())
      .child(button(t, "folder", "Worktrees & Branches",jump(() => {
        this.mode = this.mode==="worktrees" ? null : "worktrees";
      }), {compact,active:browsing,off:locked || !this.tree, glyph:"branch",
        tip:this.mode==="worktrees" && this.tree ? "Return to the review." :
          "Open a worktree or review a branch. "+count+(count===1?" worktree":" worktrees")+" in this Space."}))
      .child(button(t,"plan",compact ? "" : "Open plan",cx=>this.choose(cx,true),
        {compact,off,glyph:"file-text",tip:"Open a Markdown document"}))
      .child(divider(t))
      .child(button(t,"comments", (narrow?"Comments":"File comments")+(!this.tree?.session && this.notes.length?" "+this.notes.length:""),jump(cx=>{
        if (this.mode==="notes") {this.mode=null;return;}
        if (target!==this.tree) this.selectTree(target,cx);
        if (!this.edit) this.mode="notes";
      }),{compact,active:this.mode==="notes",off:locked || !target,tip:"Comments on files in this review"})
        .min_w(Math.ceil(sizes().ui*(narrow?6.6:8.6))+(compact?12:16)).justify_center())
      .child(button(t,"session-notes",narrow?"Notes":"Session notes",jump(cx=>{
        this.mode=null;
        if (!sessions) this.selectTree(this.sessions,cx);
      }),{compact,active:!!sessions,off:locked || !this.space,tip:"Session notes on selected agent text in this Space"}))
      .child(button(t,"inbox","Agents",jump(cx=>this.mode==="inbox" ? this.mode=null : this.showInbox(cx)),
        {compact,tip:"Agents, linked worktrees and open threads",active:this.mode==="inbox",off:locked || !this.space}));
    const utilities=toolbar("review-utilities","Markr tools").gap(2)
      .when(open.length>0,el=>el.child(button(t,"share",unsent.length?sendLabel+" ("+unsent.length+")":"Review sent",
        cx=>this.handoff(cx),{compact,primary:unsent.length>0,off:!!this.edit || !!this.tree?.error || this.sending || this.updating ||
          (off && this.mode!=="notes"),tip:"Review notes and send to one agent at a time"})))
      .child(button(t,"commands","",cx=>this.command("actions",cx),
        {compact,off,glyph:"command",tip:"Search Markr commands"+this.keyHint("actions")}))
      .child(button(t,"refresh","",cx=>{
        if (this.mode==="inbox") return this.showInbox(cx);
        if (this.mode==="branches") return this.showBranches(cx,this.branches.root,true);
        if (this.tree?.layer && !this.mode) return this.command(this.tree.layer,cx);
        if (this.tree?.pull && !this.mode) return this.listPulls(cx,this.tree.root);
        if (this.tree?.ref && !this.mode) return this.showBranches(cx,this.tree.root,true);
        this.mode = null;
        if (this.tree?.kind) this.compare(cx,this.tree.kind,this.tree.round);
        else this.scan(cx,true);
      }, {compact,off:(off && !browsing && this.mode!=="inbox") || this.busy,glyph:this.busy?"spinner":"refresh",
        tip:this.busy?"Reading changes":"Refresh review"}))
      .child(button(t,"settings","",cx=>this.command("settings",cx),{compact,off,glyph:"settings",tip:"Review settings"}));
    return toolbar("review-toolbar","Markr").flex_wrap().justify_end().min_h(barHeight()).px(compact?8:12).py(8).bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().flex_1().min_w(90).gap(8).items_center().tooltip("Markr / "+scope)
        .child(icon("git-compare",18).text_color(t.accent))
        .child(div().font_semibold().flex_none().child("Markr"))
        .when(!!name && (!compact || stacked),el=>el.child(label("/",t.dim))
          .child(div().size(8).rounded(4).flex_none().bg(spaceColor(t,this.space)))
          .child(label(scope,t.muted).min_w(0))))
      .when(!stacked,el=>el.child(nav).child(divider(t)))
      .child(utilities)
      .when(Boolean(props()?.overlay || this.docked), el => el.child(button(t, "close", "", () => this.leave(),
        {compact,glyph: "x", tip: "Close Markr"})))
      .when(stacked,el=>el.child(nav));
  }

  summary(t) {
    if (this.tree?.ref) {
      const tree=this.tree, {added,removed,unknown}=totals(tree.files);
      return h_flex().flex_none().items_center().min_h(barHeight()).px(12).py(8).gap(8).bg(t.surface).border_b(1).border_color(t.border)
        .child(button(t,"back-repositories","Worktrees",()=>{this.mode="worktrees";},{compact:true,glyph:"folder"}))
        .child(icon("chevron-right",12).text_color(t.dim))
        .child(button(t,"back-branches",tree.pull?"GitHub PRs":"Branches",cx=>tree.pull?this.listPulls(cx,tree.root):this.showBranches(cx,tree.root),
          {compact:true,glyph:"branch",tip:"Return to "+clean(fileName(tree.root))}))
        .child(icon("chevron-right",12).text_color(t.dim))
        .when(!!tree.pull,e=>e.child(button(t,"preview-post","Preview GitHub comment",()=>this.previewPost(),
          {off:!this.notes.some(n=>!n.resolved) || this.sending})))
        .child(label(tree.branch+"  /  "+tree.commit.slice(0,10)+"  vs  "+tree.base,t.foreground)
          .tooltip(tree.ref+" vs "+tree.baseRef).flex_1().min_w(0))
        .child(label("Read only  /  "+tree.files.length+" files",t.muted)).child(stat(t,added,removed))
        .when(unknown>0,el=>el.child(label(unknown+" uncounted",t.ansi3)));
    }
    const reviews=this.trees.filter(tree=>!tree.session);
    const multiple=reviews.length>1;
    return v_flex().id("trees").max_h(144).flex_none().overflow_y_scroll().bg(t.surface)
      .border_b(1).border_color(t.border).children(reviews.map((tree, i) => {
        const { added, removed, unknown } = totals(tree.files);
        const title = tree.plan ? tree.files[0].path : fileName(tree.root);
        const selected = this.tree && scopeKey(this.space, tree) === this.scope;
        const target = tree.error ? "Set target" : tree.base || "";
        return h_flex().h(multiple?Math.max(36,sizes().ui+20):barHeight()-1).flex_none().items_center().gap(8).px(12)
          .when(multiple && !!selected, el => el.bg(t.selected))
          .child(h_flex().id("tree" + i).flex_1().min_w(0).gap(8).items_center().cursor_pointer()
            .tooltip(clean(tree.root)).hover(s => s.text_color(t.accent))
            .on_click((_, cx) => {
              if (this.edit || this.mode) return;
              this.selectTree(tree, cx);
              cx.notify();
            })
            .child(icon(tree.plan ? "file-text" : "branch").text_color(selected?t.accent:t.muted))
            .child(label(clean(title),t.foreground).font_semibold().max_w_1_3().text_ellipsis_middle())
            .when(!tree.plan, el => el.child(label(tree.branch || "Unknown", t.muted)
              .flex_1().min_w(0).text_ellipsis_middle().tooltip(clean(tree.branch || "Unknown"))))
            .when(!!tree.plan,el=>el.child(gap()))
            .when(tree.plan, el => el.child(label("Document", t.muted)))
            .when(!tree.plan && !tree.error, el => el
              .child(meta(tree.files.length + (tree.files.length === 1 ? " file" : " files"),t).flex_none())
              .child(stat(t, added, removed))
              .when(unknown > 0, item => item.child(div().text_size(sizes().meta).text_color(t.ansi3)
                .child(unknown + " uncounted")))))
          .when(!tree.plan && selected && !tree.error,el=>el.child(button(t,"browse-branches-"+i,this.width<780?"":"Branches",
            cx=>this.showBranches(cx,tree.root),{compact:true,glyph:"branch",tip:"Browse branches for "+clean(title),off:this.busy})))
          .when(!tree.plan, el => el.child(divider(t)).child(button(t, "base" + i, "vs " + (target.length > 20 ? target.slice(0, 17) + "..." : target), cx => {
            this.selectTree(tree, cx);
            this.mode = "base";
            this.base.set_value(this.bases.find(b => b.root === tree.root && b.branch === tree.branch)?.base || "");
            cx.timer.after(1, () => this.base.focus());
          }, { off: !!this.edit || !!this.mode || this.busy, tip: tree.error || tree.reason + ": " + target + ". Change target." })));
      }));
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

  fileControls(t, index) {
    const { sort, query, status, reverse, role } = this.filter;
    const types=Object.entries(fileRoles).filter(([id])=>index.roles.has(id) || id===role)
      .map(([id,name])=>[id,name+"  "+(index.roles.get(id) || 0)]);
    const sorts = {path:"Name", lines:"Lines", updated:"Updated", created:"Created"};
    const titles = {A:"Added", M:"Modified", D:"Deleted", R:"Renamed", C:"Copied", T:"Type changed", U:"Unmerged", "!":"Ignored"};
    const clear = () => {
      this.search.set_value("");
      this.fileOptions({ query:"", status:null, role:null });
    };
    const control=(id,title,click,options)=>button(t,id,title,click,{compact:true,small:true,...options});
    return v_flex().flex_none().px(10).pt(9).pb(4).gap(7)
      .child(h_flex().gap(4).items_center().flex_wrap()
        .child(h_flex().flex_1().min_w(94).h(28).px(8).items_center().gap(6).bg(t.surface).rounded(5).border_1().border_color(t.input)
        .child(icon("search"))
        .child(Input.new(this.search).flex_1().min_w(0).h(26).text_color(t.foreground))
        .when(!!query, el => el.child(control("clear-search","",() => {
          this.search.set_value("");
          this.fileOptions({query:""});
        }, {glyph:"x",tip:"Clear search"}))))
        .child(control("sort",sorts[sort],() => { this.sortOpen = !this.sortOpen; },
          {active:this.sortOpen,tip:"Sort files by "+sorts[sort]}).h(28).border_1().border_color(t.input)
          .child(icon("chevron-down",12))))
      .when(!!this.sortOpen, el => el.child(v_flex().p(4).bg(t.surface).rounded(6)
        .children(Object.entries(sorts).map(([field,name]) => {
          const asc = field === "path" ? !reverse : !!reverse;
          const order = field === "path" ? (asc ? "A to Z" : "Z to A") :
            field === "lines" ? (asc ? "fewest first" : "most first") : (asc ? "oldest first" : "newest first");
          return button(t,"order-"+field,name + (field === sort ? "  /  " + order : ""), () => {
            this.fileOptions({sort:field,reverse:field === sort && !reverse});
            this.sortOpen = false;
          }, {active:sort === field,tip:field === sort ? "Reverse the order" :
            field === "lines" ? "Added plus deleted lines" : "Sort by " + name.toLowerCase()});
        }))))
      .when(types.length>1 || !!role,el=>el.child(h_flex().items_center().gap(4).flex_wrap()
        .child(meta("File type",t).pl(4)).child(gap())
        .child(this.selectOption(t,"file-role","File type",[[null,"All types"],...types],role || null,
          value=>this.fileOptions({role:value}),this.width<650?142:172))))
      .child(h_flex().id("status-options").role("toolbar").accessibility_label("Change type").items_center().flex_wrap().gap(3)
        .child(control("any-status","All",() => this.fileOptions({status:null}),{active:!status,tip:"All change types"}))
        .children(Object.entries(titles).filter(([id]) => index.counts.has(id) || id === status)
          .map(([id,name]) => control("status-"+id,name + " " + (index.counts.get(id) || 0),
            () => this.fileOptions({status:status === id ? null : id}), {active:status === id,tip:"Show "+name.toLowerCase()+" files"}))))
      .when(!!query || !!status || !!role, box => box.child(h_flex().items_center().px(4)
        .child(label((titles[status] || "Matches") + "  " + index.count + " of " + index.total,t.muted))
        .child(gap()).child(button(t,"reset-files","Clear",clear))));
  }

  findingList(t,paneWidth) {
    const {items,loading,error}=this.findings;
    const height=2*sizes().ui+30;
    const row=(n,i)=>v_flex().h(height).px(12).gap(4).justify_center().cursor_pointer()
      .when(n.id===this.thread,el=>el.bg(t.selected)).hover(s=>s.bg(t.hover))
      .child(meta((i+1)+".  "+clean(n.path)+"  /  "+locationName(n.anchor),t).text_ellipsis_middle())
      .child(label(clean(n.body),t.foreground));
    return v_flex().w(paneWidth).h_full().min_h(0).flex_none().bg(t.chrome).border_r(1).border_color(t.border)
      .child(toolbar("findings-tools","Agent findings").px(8).py(7).border_b(1).border_color(t.border)
        .child(button(t,"hide-findings","Files",()=>this.hideFindings(),
          {compact:true,glyph:"chevron-left",tip:"Hide findings and return to files"}))
        .child(gap()).child(meta("Findings "+items.length,t))
        .child(button(t,"reload-findings","",c=>this.loadFindings(c),
          {compact:true,off:loading,glyph:"refresh",tip:"Reload agent findings"})))
      .when(!!error,el=>el.child(hint(t,error)))
      .when(!items.length && !error,el=>el.child(hint(t,loading?"Loading findings...":"No agent findings for this worktree and revision.")))
      .when(!!items.length,el=>el.child(list("findings",items,height,(_,i)=>String(i),row,
        (key,c)=>this.visitFinding(items[Number(key)]?.id,c),this.findingScroll)));
  }

  sidebar(t, cx) {
    const paneWidth=this.width<650 ? 224 : this.width<820 ? 256 : this.width<1100 ? 288 : 312;
    if (this.findings) return this.findingList(t,paneWidth);
    const tree = this.tree, index = this.browser();
    const reviewTotal = index.total - (index.counts.get("!") || 0);
    const counts = new Map();
    for (const n of this.notes) if (!n.resolved) counts.set(n.path, (counts.get(n.path) || 0) + 1);
    const start = this.watch.get(this.watchKey());
    const {ui}=sizes();
    const height = this.filter.flat ? 2*ui+(this.filter.compact?14:22) : ui+(this.filter.compact?11:17);
    const row = item => {
      const f = item.file;
      const line = h_flex().h(height).pl(12 + Math.min(item.depth,6) * 12).pr(12).gap(6)
        .items_center().cursor_pointer().hover(s => s.bg(t.hover));
      if (item.generated) {
        const {added,removed,unknown}=item.generated;
        const detail=item.count+" generated files, +"+added+" −"+removed+(unknown?", "+unknown+" uncounted":"");
        return line.role("button").accessibility_label(detail).tooltip(detail)
          .child(icon(item.closed?"chevron-right":"chevron-down",12))
          .child(label("Generated",t.foreground).font_medium().min_w(0))
          .child(meta(String(item.count),t).flex_none()).child(gap())
          .child(stat(t,added,removed))
          .when(unknown>0,el=>el.child(meta(unknown+" ?",t)));
      }
      if (!f) return line.child(icon(item.closed ? "chevron-right" : "chevron-down",12))
        .child(icon("folder")).child(label(clean(item.name),t.foreground).min_w(0).font_medium())
        .child(meta(String(item.count),t).flex_none());
      const color = ({A:t.ansi2, D:t.ansi1, M:t.ansi3, R:t.ansi4})[f.status] || t.muted;
      const dir = f.path.slice(0, -item.name.length - 1);
      const note = counts.get(f.path);
      const detail = f.old && f.old !== f.path ? "From " + f.old : f.protected ? "Protected path" :
        f.status==="!" ? "Ignored by Git" : f.untracked ? "Untracked" : f.binary ? "Binary" : dir || "Root";
      return line.when(this.file?.path === f.path, el => el.bg(t.selected))
        .child(div().w(12).text_size(sizes().meta).flex_none().font_semibold().text_color(color).child(f.status))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_ellipsis_middle().tooltip(fileRoles[item.role]+"  /  "+clean(f.path)).child(clean(item.name))
            .when(this.file?.path===f.path,el=>el.font_semibold()))
          .when(this.filter.flat, el => el.child(meta(clean(detail),t).text_ellipsis_start())))
        .when(index.done.has(f.path),el=>el.child(icon("check",13).text_color(t.ansi2)))
        .when(!!note, el => el.child(div().rounded(4).px(4).text_size(sizes().meta).bg(t.surface).text_color(t.accent).child(String(note))))
        .when(f.status==="!",el=>el.child(meta("Ignored",t)))
        .when(!tree.plan && f.status!=="!" && (f.add>0 || f.delete>0), el => el.child(stat(t, f.add, f.delete,true)));
    };
    const collapsed=index.rows.some(r=>r.children && r.closed);
    const tools=toolbar("review-tools","Review tools").flex_wrap().gap(4)
      .when(!tree.commit && !tree.layer && !tree.patch,el=>el.child(button(t,"rounds","Rounds",()=>{this.mode="rounds";},
        {compact:true,small:true,glyph:paneWidth>=280?"clock":null,off:this.busy || !!this.edit,tip:"Review rounds"})))
      .when(!tree.plan,el=>el.child(button(t,"continuous","Continuous",c=>this.continuous(c),
        {compact:true,small:true,glyph:paneWidth>=280?"layers":null,off:!!this.edit || this.busy || !index.count,tip:"Continuous review"})))
      .when(!tree.plan && !tree.commit, el => el.child(button(t,"watch",start && paneWidth>=280?"Since watch":"Watch",()=>{
        if (!start) this.watch.set(this.watchKey(), { files:stamps(tree.files),time:new Date().toTimeString().slice(0,5) });
        this.since=true;
        if (!this.files().some(f=>f.path===this.file?.path)) this.resetFile();
      },{compact:true,small:true,off:!!this.edit || this.busy,active:this.since,
        tip:"Show files changed since you started watching. Counts stay relative to the branch."})));
    const controls=v_flex().id("file-controls").role("toolbar").accessibility_label("Filter changed files")
      .flex_none().overflow_y_scroll().max_h(Math.max(100,(this.height || 720)-296))
      .border_b(1).border_color(t.border)
      .when(!!tree.commit && !tree.ref,el=>el.child(button(t,"back-branch","Commit "+tree.commit?.slice(0,10)+" / Back to branch",
        c=>this.compare(c,null),{off:!!this.edit || this.busy})))
      .when(tree.plan && !tree.patch && !tree.kind && !!this.preview?.stamp,el=>el.child(h_flex().flex_wrap().gap(4).p(7)
        .child(button(t,"approve",read("approved:"+this.scope,null)===this.preview?.stamp?"Approved":"Approve plan",
          c=>this.handoff(c,"Approve"),{off:!!this.edit || this.notes.some(n=>!n.resolved),tip:"Resolve open threads before approval"}))
        .child(button(t,"request","Request changes",c=>this.handoff(c,"Request changes"),
          {off:!!this.edit || !this.notes.some(n=>!n.resolved)}))))
      .when(!!tree.kind || !!localStorage.getItem("feedback:"+this.scope) || !!localStorage.getItem("review:"+this.scope) ||
        !!localStorage.getItem("turn:"+this.scope),el=>el.child(v_flex().flex_none().p(7).gap(5).bg(t.surface)
        .child(h_flex().items_center().flex_wrap().gap(2)
          .children([[null,tree.plan?"Plan":"Branch"],["feedback","Since feedback"],["review","Since review"],["turn","Last turn"]]
            .filter(([k])=>!k || localStorage.getItem(k+":"+this.scope))
            .map(([k,name])=>button(t,"compare-"+k,name,c=>this.compare(c,k),
              {active:(tree.kind || null)===k,off:this.busy || !!this.edit}))))
        .when(!!tree.kind,e=>e.child(div().text_size(sizes().meta).text_color(t.muted).child(tree.reason+". Includes edits by others.")))))
      .when(!tree.commit && !tree.plan,el=>el.child(toolbar("layer-options","Compare changes")
        .mx(10).mt(10).p(2).gap(2).rounded(6).bg(t.surface).border_1().border_color(t.border)
        .children([[null,"Worktree"],["staged","Staged"],["unstaged","Unstaged"]].map(([key,title])=>
          button(t,"layer-"+key,title,c=>key?this.command(key,c):this.compare(c,null),
            {compact:true,small:true,active:(tree.layer || null)===key,off:!!this.edit || this.busy})
            .px(2).flex_1().min_w(0).justify_center()))))
      .child(h_flex().flex_none().px(10).h(Math.max(38,ui+22)).items_center().gap(4)
        .when(!this.since,row=>row.child(div().font_semibold().child(paneWidth<280?"Files":"Changed files")))
        .when(!!this.since,row=>row.child(button(t,"all-files","All files",()=>{this.since=false;},
          {glyph:"chevron-left",off:!!this.edit,compact:true,tip:"Return to all files"})))
        .child(gap())
        .when(!!reviewTotal,el=>el.child(meta(index.done.size+"/"+reviewTotal+(paneWidth<280?"":" reviewed"),t).min_w(0)
          .tooltip(index.done.size+" of "+reviewTotal+" files reviewed")))
        .when(!tree.plan,el=>el.child(button(t,"flat","",()=>this.fileOptions({flat:!this.filter.flat}),
          {compact:true,glyph:this.filter.flat?"folder":"files",tip:this.filter.flat?"Show folder tree":"Show flat file list"})))
        .when(!tree.plan && !this.filter.flat,el=>el.child(button(t,"fold","",()=>this.fileOptions({collapsed:!collapsed}),
          {compact:true,glyph:collapsed?"expand":"collapse",off:!!this.filter.query?.trim() || !index.folders.size,
            tip:collapsed?"Expand all folders":"Collapse all folders"}))))
      .when(!!reviewTotal,el=>el.child(div().h(2).mx(12).flex_none().rounded(1).bg(t.border)
        .child(div().h(2).rounded(1).bg(t.accent).w(Math.round((paneWidth-25)*Math.min(1,index.done.size/reviewTotal))))))
      .when(this.since && !!start, el => el.child(div().px(12).py(8).text_size(sizes().meta).text_color(t.muted)
        .child("Observed since " + start.time + " in this worktree. Includes edits by others.")))
      .when(!this.since && !!this.ignored?.loading, el=>el.child(hint(t,"Finding ignored files...")))
      .when(!this.since && !!this.ignored?.error, el=>el.child(hint(t,this.ignored.error)))
      .when(!this.since && !!this.ignored?.partial, el=>el.child(hint(t,"Ignored file list limited to 5,000 paths or 1 MiB of names.")))
      .when(!tree.plan && !!index.total,el=>el.child(this.fileControls(t,index)))
      .when(!!index.total, el=>el.child(h_flex().flex_none().items_center().px(8).pb(8).gap(2).flex_wrap()
          .children([["todo","Unreviewed"],["open","Unresolved"]].map(([value,name])=>
            button(t,"progress-"+value,name,()=>this.fileOptions({progress:this.filter.progress===value?null:value}),
              {compact:true,small:true,active:this.filter.progress===value})))
          .child(gap())
          .child(button(t,"next-note",paneWidth<280?"":"Next thread",cx=>this.nextThread(cx),
            {compact:true,small:true,glyph:"chevron-right",tip:"Next unresolved thread"+this.keyHint("thread"),
              off:!!this.edit || !this.notes.some(n=>!n.resolved)}))
          .when(!!this.filter.patterns,e=>e.child(button(t,"hidden","Show hidden",()=>this.fileOptions({showHidden:!this.filter.showHidden}),
            {compact:true,active:this.filter.showHidden})))));
    return v_flex().w(paneWidth).h_full().min_h(0).flex_none().bg(t.chrome).border_r(1).border_color(t.border)
      .child(controls)
      .when(!index.rows.length, el => el.child(hint(t, index.total ? "No files match these filters." :
        this.since ? "No new changes since the snapshot." : "No files differ from this base.")).child(gap()))
      .when(index.rows.length > 0, el => el.child(list("paths", index.rows, height,
        (_, i) => String(i), row, (key, c) => {
          const item = index.rows[Number(key)];
          if (!item) return;
          if (item.generated) this.fileOptions({generatedOpen:item.closed});
          else if (!item.file && !this.filter.query?.trim()) {
            const closed = new Set(this.filter.closed);
            if (closed.has(item.path)) closed.delete(item.path); else closed.add(item.path);
            this.filter = { ...this.filter, closed };
          } else if (item.file && !this.edit) this.open(item.file,c);
          c.notify();
        }, this.fileScroll)))
      .child(v_flex().flex_none().px(8).py(8).gap(4).border_t(1).border_color(t.border)
        .when(!tree.plan && !tree.commit && !tree.layer && !tree.checkpoint,el=>el.child(
          button(t,"findings","Agent findings",c=>this.toggleFindings(c),{compact:true,glyph:"chevron-right",
            off:!!this.edit || this.busy,tip:"Show local findings from agents in this worktree"})))
        .child(tools)
        .child(meta(tree.plan ? "Local document" : tree.kind ? "Snapshot comparison" :
          (tree.reason==="Inferred" ? "Detected base" : tree.reason) + "  /  " + tree.fork.slice(0, 8),t).px(4).pt(4)));
  }

  layoutRows() {
    const {split,fold}=this.filter;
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

  diffOptions(t) {
    const compact=this.width<900;
    const style={compact:true,small:true,off:this.loading || !!this.edit};
    const toggle=(key,title,enable,disable,short=title)=>{
      const active=!!this.filter[key];
      const tip=title+(active ? ": on. "+disable : ": off. "+enable);
      return button(t,"diff-"+key,compact?short:title,c=>{
        this.fileOptions({[key]:!this.filter[key]});
        if (key==="whitespace") this.open(this.file,c,false);
        else if ((key==="split" || key==="fold") && this.cursor>=0) this.jump(this.cursor);
      },{...style,tip,glyph:key==="split"?"split":null,active});
    };
    const context="Load up to "+(this.extended?3:20)+" unchanged lines before and after each change."+
      (this.filter.fold ? " Groups stay folded." : "");
    return toolbar("diff-options","Diff display").flex_1().min_w(0).flex_wrap().gap(2)
      .child(toggle("split","Side by side","Show old and new lines in separate columns. Long lines wrap.","Show changes in one column.",""))
      .child(toggle("words","Word diff","Highlight changed words within edited lines.","Highlight whole lines only.","Words"))
      .child(toggle("syntax","Syntax","Color keywords, strings and numbers.","Remove code colors. Keep diff highlights."))
      .when(!this.tree.checkpoint && !this.tree.patch,bar=>bar.child(toggle("whitespace","Ignore whitespace",
        "Skip differences in spaces or tabs.","Include whitespace changes in the diff.","Ignore spaces")))
      .child(h_flex().min_w(0).flex_wrap().items_center().gap(2)
        .when(!compact,group=>group.child(divider(t)))
        .child(toggle("fold","Fold context","Collapse groups of 3 or more unchanged lines.","Expand all folded groups of unchanged lines.","Fold"))
        .when(!this.tree.plan,group=>group.child(button(t,"expand-diff",this.extended?"Less context":"More context",cx=>{
          this.extended=!this.extended;
          this.open(this.file,cx,false);
        },{...style,tip:context}))));
  }

  diffClick(pair,right,cx,active=[]) {
    if(pair.gap) {this.fileOptions({fold:false});cx.notify();return;}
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

  diff(t, notes) {
    if (!this.rows.length) {
      if (this.preview?.error) return hint(t,this.preview.error);
      const renamed=this.file.status==="R" ? "Renamed from "+clean(this.file.old)+". " : "";
      const filtered=this.filter.whitespace && !this.tree.checkpoint && !this.tree.patch && !this.file.untracked;
      const option=this.width<900 ? "Ignore spaces" : "Ignore whitespace";
      return hint(t,renamed+(filtered ? "No text changes to show. Turn off "+option+" to include spaces and tabs." :
        "No text changes to display."));
    }
    const rows = this.rows, size = sizes().text, width = Math.min(48000, 150 + this.columns * size * 0.65);
    const {view,partners,wraps,compact,numberWidth}=this.layoutRows(), {split,syntax,words}=this.filter;
    const height = Math.ceil(size * 1.65), gutter=sizes().meta;
    const half=()=>h_flex().flex_1().flex_basis(0).min_w(0).h_full().overflow_hidden().items_center();
    const seam=()=>div().w(1).h_full().flex_none().bg(t.border);
    const column=(name,color)=>half().px(12).gap(8)
      .child(div().size(6).flex_none().rounded(3).bg(color))
      .child(label(name,t.foreground).font_medium().text_size(gutter).min_w(0));
    const active = notes.filter(n=>!n.resolved).map(n=>({n,a:this.linePosition(n.anchor)})).filter(m=>m.a);
    const marks = [...active.map(m=>m.a), this.edit?.anchor].filter(a => a?.from);
    const styled=new Map();
    const row = (index,right,part) => {
      if (index==null) return half().px(compact?2:6).bg(t.chrome);
      const r=rows[index];
      const color = r.kind === "+" ? t.ansi2 : r.kind === "-" ? t.ansi1 : r.kind === "@" ? t.ansi4 : null;
      const marked = marks.some(a => {
        if (split && a.side!==(right?"new":"old")) return false;
        const line = a.side === "old" ? r.old : r.next;
        return r.section===a.section && line != null && a.from <= line && line <= a.to;
      });
      const line = n => div().min_w(numberWidth || gutter*3).flex_none().text_right().text_size(gutter).text_color(t.muted).child(n && !part ? String(n) : "");
      let tokens=styled.get(index);
      if (!tokens) {
        const text=codeText(r.text),partner=partners.get(index);
        tokens=r.kind==="@" || (!syntax && !words) ? [{text}] :
          fragments(text,words && partner!=null ? codeText(rows[partner].text) : null,syntax);
        if (split) styled.set(index,tokens);
      }
      const cell=split ? half() : h_flex().h(height).w_full().overflow_hidden().items_center();
      return cell.gap(compact?2:split?4:7).px(compact?2:6).cursor_pointer()
        .when(!!color, el => el.bg(tint(color, "18")))
        .when(marked, el => el.bg(tint(t.ansi3, "33")))
        .when(this.cursor===index, el=>el.bg(t.selection))
        .hover(s => s.bg(t.hover))
        .child(div().size(6).flex_none().rounded(3).when(marked && !part,e=>e.bg(t.ansi3)))
        .when(!split || !right,e=>e.child(line(r.old))).when(!split || right,e=>e.child(line(r.next)))
        .child(div().w(12).flex_none().text_color(color || t.muted).child(part || r.kind === "@" ? "" : r.kind))
        .child(h_flex().flex_none().gap(0).items_center().children(displayRuns(tokens,wraps.get(index),part).map(span=>
          div().flex_none().whitespace_nowrap()
            .when(r.kind==="@",el=>el.text_size(sizes().ui))
            .text_color(r.kind==="@" ? t.ansi4 : t[span.color] || t.foreground)
            .when(!!span.changed,el=>el.bg(tint(color,"55"))).child(span.text))));
    };
    const pairView = pair => {
      if (pair.gap) return div().h(height).px(12).bg(t.surface).text_color(t.muted).cursor_pointer()
        .child("Show "+pair.gap+" unchanged lines");
      if (!split) return row(pair.left,false,0);
      if (rows[pair.left]?.kind==="@") {
        const heading=rows[pair.left].text;
        return label(heading,t.ansi4).w_full().h(height).px(12).text_size(sizes().ui).bg(tint(t.ansi4,"18")).tooltip(heading);
      }
      return h_flex().h(height).w_full().child(row(pair.left,false,pair.part)).child(seam()).child(row(pair.right,true,pair.part));
    };
    const area=div().id("code-area").w_full().min_w(split ? 0 : width).h_full()
      .on_mouse_down("left",e=>{this.rightSide=split && e.local_position.x>=e.bounds.width/2;})
      .child(v_virtual_list("code",view.length,height,i=>String(i),({start,end})=>{
        styled.clear();
        return view.slice(start,end).map(pairView);
      })
        .track_scroll(this.scroll).size_full().on_item_click((i,cx)=>{
          if (!this.loading && this.rows===rows && this.layoutCache?.view===view && view[+i])
            this.diffClick(view[+i],split && this.rightSide,cx,active);
        }));
    const body=div().relative().flex_1().min_h(0).min_w(0).font_family(settings().font_family || "JetBrains Mono").text_size(size)
      .child(split ? area : div().id("code-x").size_full().overflow_x_scrollbar().child(area))
      .child(Scrollbar.vertical("code").viewport_from_layout().absolute().inset_0());
    if (!split) return body;
    return v_flex().id("split-diff").size_full().min_w(0).min_h(0)
      .on_size_change(({width},cx)=>{
        const room=(width/(settings().zoom || 1)-1)/2;
        if (room===this.diffRoom || room<=0 || this.rows!==rows || !this.filter.split) return;
        const top=view[Math.floor(this.scroll.offset().y/height)];
        this.diffRoom=room;
        const layout=this.layoutRows();
        if (view===layout.view) return;
        const target=top?.left ?? top?.right;
        if (target!=null) this.scroll.scroll_to_item(layout.positions.get(target) ?? 0,"top");
        cx.notify();
      })
      .child(h_flex().w_full().h(gutter+14).flex_none().bg(t.chrome).border_b(1).border_color(t.border)
        .child(column("Original",t.ansi1)).child(seam()).child(column("Changed",t.ansi2)))
      .child(body);
  }

  document(t, notes) {
    const data = this.preview, text = data.text;
    if (!text) return hint(t, "This document is empty.");
    const inset=this.width<780 ? 16 : 32, measure=Math.min(840,sizes().text*50);
    if (!this.page) this.page = pageBlocks(text, data.figures);
    const marks = notes.filter(n => !n.resolved).map(n => ({id:n.id, anchor:locate(text,n.anchor)}))
      .filter(m => m.anchor);
    const current = this.selection || this.edit?.anchor;
    if (this.hit?.start!=null && this.hit.index==null) marks.push({anchor:this.hit});
    if (current?.kind === "selection") marks.push({anchor:current});
    const blockView = block => {
      const {start,end} = block;
      const here = marks.filter(m => m.anchor.start < end && m.anchor.end > start);
      if (block.asset) {
        const w = Math.min(this.docWidth || 500, measure, block.width, block.width * 450/block.height);
        return v_flex().flex_none().items_center().gap(8).py(12).bg(t.surface)
          .child(image(block.asset).w(w).h(w * block.height/block.width))
          .child(button(t, "figure-"+start, "Comment on diagram", cx =>
            this.compose(markdownAnchor(text, {range:{start,end}}),cx), {off:!!this.edit}));
      }
      const raw = block.text || text.slice(start,end).replace(/!\[/g, " [");
      const page = TextView.markdown("plan-"+this.ticket+"-"+start, raw).raw_html(false)
        .selectable(true).scrollable(false).on_link_click(() => {})
        .on_selection_change((s, cx) => {
          if (this.preview !== data || this.loading || this.edit || !s?.text) return;
          this.selection = selectionIn(text, block, s, data.deleted);
          this.thread = null;
          this.error = this.selection ? null : "Cannot locate this selection. Select a longer passage.";
          cx.notify();
        });
      for (const {id,anchor} of here)
        page.highlight_range(Math.max(0,anchor.start-start),Math.min(end,anchor.end)-start,
          id ? tint(t.ansi3,"44") : t.selection);
      return v_flex().w_full().min_w(0).flex_none()
        .when(!!block.error, el => el.child(label(block.error,t.muted)))
        .child(page);
    };
    const content = v_flex().id("document-"+(this.documentId ?? this.ticket)).flex_1().min_w(0).min_h(0)
      .overflow_y_scrollbar().track_scroll(this.docScroll).gap(16).items_center()
      .px(inset).py(inset).text_size(sizes().text)
      .on_size_change(({width}, cx) => {
        const w = Math.floor(width / (settings().zoom || 1))-2*inset;
        if (w > 0 && w !== this.docWidth) { this.docWidth = w; cx.notify(); }
      });
    for (const b of this.page) {
      const section=v_flex().w_full().max_w(measure).min_w(0).gap(8).flex_none().child(blockView(b));
      for (const mark of marks) {
        if (!mark.id || mark.anchor.end <= b.start || mark.anchor.end > b.end) continue;
        const note = notes.find(n => n.id === mark.id);
        section.child(h_flex().items_center().gap(8).border_l(2).border_color(t.ansi3).bg(t.surface).px(8).py(4)
          .child(button(t,"jump-"+note.id,locationName(mark.anchor),() => {
            if (this.thread === note.id) this.thread = null; else this.openThread(note.id);
          },{glyph:this.thread === note.id ? "chevron-down" : "chevron-right",off:!!this.edit,tip:"Show thread"}))
          .child(label(clean(note.body),t.muted).flex_1().min_w(0).text_size(sizes().ui)));
      }
      content.child(section);
    }
    return content;
  }

  threadActions(row, t, n, prefix) {
    const off = !!(this.edit || this.updating || this.sending);
    const resolve = (cx,approved) => {
      this.change(n,{...n,resolved:!n.resolved,approved},cx,()=>{this.thread=null;});
    };
    return row
      .when(!n.resolved, el => el.child(button(t, prefix+"reply"+n.id, "Reply", cx => {
        const draft=this.drafts.get(this.scope);
        if (draft?.replyTo===n.id) this.compose(null,cx,draft,draft.version);
        else this.compose(n.anchor, cx, {path:n.path, anchor:n.anchor, replyTo:n.id, response:n.response, source:n.source});
      }, {off, compact:true, active:prefix==="in-"})))
      .when(!n.resolved && !!n.delivery, el=>el.child(button(t,prefix+"approve"+n.id,"Approve",
        cx=>resolve(cx,true),{off,compact:true,tip:"Accept the change and resolve this thread locally"})))
      .child(button(t, prefix+"resolve"+n.id, n.resolved ? "Reopen" : "Resolve",
        cx=>resolve(cx,false), {off,compact:true}));
  }

  messages(t, n, inline=false) {
    const first={author:"You",body:n.body,time:n.created || n.captured,edited:n.edited};
    const replies=this.replies(n);
    const {ui,meta:size}=sizes();
    const stack=v_flex().w_full().min_w(0).gap(10);
    if (inline) {
      // Herdr needs a definite height to reveal a row in a scrollable conversation.
      if (replies.length) stack.h(156);
      else stack.max_h(156);
      stack.id("replies-"+n.id).min_h(0).overflow_y_scrollbar().px(6).track_scroll(this.repliesScroll);
    } else stack.flex_none();
    return stack
      .children([first,...replies].map(r=>{
        const mine=r.author==="You", color=mine ? t.accent : t.ansi2;
        const row=h_flex().w_full().min_w(0).flex_none();
        const time=text=>label(text,tint(t.foreground,"bc")).text_size(size).min_w(0).tooltip("Local time");
        return (mine ? row.justify_end() : row.justify_start())
          .child(v_flex().max_w_5_6().min_w(0).gap(4).px(12).py(8)
            .rounded(10).border_1().border_color(tint(color,"45")).bg(tint(color,mine?"1e":"10"))
            .child(h_flex().items_center().flex_wrap().gap(8).min_w(0)
              .child(label(clean(r.author),t.foreground).text_size(size).font_semibold())
              .when(!!r.time,e=>e.child(time(localDate(r.time))))
              .when(!!r.edited,e=>e.child(time("Edited "+localDate(r.edited)))))
            .child(div().min_w(0).text_size(ui+1).text_color(t.foreground).child(r.body)));
      }));
  }

  threadView(t, n) {
    const open = this.expanded.has(n.id);
    const writing=this.edit?.replyTo===n.id;
    const at = this.linePosition(n.anchor) || (this.preview?.text && locate(this.preview.text, n.anchor));
    const position = !at && n.anchor.kind !== "file" ? "Original: "+n.anchor.label : locationName(at || n.anchor);
    const count = 1 + this.replies(n).length;
    const title = position + " / " + count + (count > 1 ? " messages" : " message");
    const status = this.threadStatus(n);
    const preview = clean(open ? n.anchor.quote || n.path : n.body);
    return v_flex().id("conversation-"+n.id).px(12).py(8).min_w(0).min_h(0).gap(8)
      .when(open && !writing, el => el.max_h_1_2())
      .border_t(1).border_color(t.input).bg(t.surface)
      .child(h_flex().gap(8).items_center().flex_none().min_w(0)
        .child(button(t, "expand-"+n.id, title, () => {
          if (open) this.expanded.delete(n.id); else this.expanded.add(n.id);
        }, {off:writing,compact:true,glyph:open ? "chevron-down" : "chevron-right",tip:(open?"Collapse thread: ":"Expand thread: ")+title})
          .flex_initial().min_w(0).max_w_1_2().truncate().text_color(t.foreground))
        .child(meta(preview,t).flex_1().min_w(0).tooltip(preview))
        .child(meta(status,t).text_color(t.ansi3).min_w(0).max_w_1_3().tooltip(status))
        .when(!writing,el=>el.child(button(t,"hide-thread","",()=>{this.thread=null;},{compact:true,glyph:"x",tip:"Close thread"}))))
      .when(open, el => el
        .child(this.messages(t,n,true))
        .child(writing ? this.composer(t) : this.threadActions(h_flex().flex_none().items_center().flex_wrap().gap(4),t,n,"in-")));
  }

  composer(t) {
    const { anchor, path, replyTo } = this.edit;
    const reply=!!replyTo;
    const parent=this.sessionParent();
    const unavailable=reply && !this.notes.some(n=>n.id===replyTo && !n.resolved);
    const source=!unavailable && parent && !parent.resolved && parent.source;
    const agent=source && current()?.agents.find(a=>sameAgent(a,source));
    const quote = anchor.kind === "session" ? "" : clean(anchor.quote || "");
    const extend = anchor.kind === "lines" && !this.edit.id && !reply;
    const location = clean(fileName(path)) + " / " + locationName(anchor);
    const destination = unavailable ? unavailableThread :
      source ? agentWarning(agent) || "To " + sessionLabel(agent) : "Local only";
    const shortcut = unavailable ? "" : source ? sendable(agent?.status) ? sendKey() + " to send" : "" : sendKey() + " to save";
    const destinationTip = source && agentWarning(agent) ? agentName(source) + ": " + destination : destination;
    const empty=reply && !this.comment.value().trim();
    const box=v_flex().min_w(0).min_h(0).gap(8);
    if (reply) box.id("reply-"+replyTo).w_full().flex_none().p(8).rounded(10)
      .border_1().border_color(this.typing==="comment" ? t.accent : t.input).bg(t.surface);
    else box.px(16).py(12).border_t(1).border_color(t.border).bg(t.surface);
    return box
      .when(!!this.draftChanged, el => el.child(div().flex_none().text_color(t.ansi3)
        .child("The file or comparison may have changed. Check the original selection before saving.")))
      .when(!reply,box=>box.child(h_flex().flex_none().min_w(0).items_center().gap(6)
        .child(label(location,t.foreground).font_medium().min_w(0).tooltip(anchor.label + " / " + clean(path))
          .when(!!quote || extend, el => el.max_w_1_2()))
        .when(!!quote, el => el.child(label(quote,t.muted).flex_1().min_w(0).tooltip(quote)))
        .when(extend, el => el.child(label("Click another line to extend",t.muted).min_w(0)
          .tooltip("Click another line to extend")))))
      .when(!reply && anchor.kind==="session",el=>el.child(div().id("quoted-reply").min_h(0).max_h(144)
        .overflow_y_scrollbar().p(6).rounded(6).bg(t.background)
        .font_family(settings().font_family || "JetBrains Mono").text_color(t.foreground).child(anchor.quote)))
      .child(Textarea.new(this.comment).w_full().flex_none().text_color(t.foreground).text_size(sizes().ui+1)
        .when(reply,el=>el.h(48).p(4).accessibility_label("Write a reply"))
        .when(!reply,el=>el.h(68).p(8).bg(t.background).rounded(5).border_1().border_color(t.accent)))
      .child(h_flex().gap(4).flex_none().items_center().flex_wrap().justify_end()
        .child(h_flex().flex_auto().min_w(0).items_center().gap(6)
          .child(label(destination,t.muted).min_w(0).tooltip(destinationTip))
          .when(!!shortcut, el => el.child(meta(shortcut,t).flex_none())))
        .child(h_flex().gap(4).min_w(0).items_center().flex_wrap().justify_end()
          .child(button(t, "cancel", "Cancel", cx => this.finish(false, cx), {off:this.updating,compact:true}))
          .child(button(t, "save", source ? "Save locally" : reply ? "Reply" : "Save comment",
            cx => this.finish(true, cx), {primary: !source, off:this.updating || empty || unavailable,compact:true,
              tip:source ? undefined : (reply ? "Reply locally" : "Save comment locally") + " (" + sendKey() + ")"}))
          .when(!!source,el=>el.child(sessionSend(t,"submit-note",source,agent,this.updating || !this.comment.value().trim(),
            false,(cx,status)=>this.submitComment(cx,status),true,true)))));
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

  sequenceView(t) {
    const {rows,files,offset,loading,error}=this.stream;
    const height=Math.ceil(sizes().text*1.65);
    const row=r=>h_flex().h(height).items_center().gap(8).px(16).cursor_pointer().hover(e=>e.bg(t.hover))
      .when(!!r.title,e=>e.bg(t.surface).font_semibold())
      .when(!r.title,e=>e.font_family(settings().font_family || "JetBrains Mono").text_size(sizes().text))
      .child(label((r.kind || " ")+"  "+clean(r.text.slice(0,1200)),r.kind==="+"?t.ansi2:r.kind==="-"?t.ansi1:
        r.kind==="@"?t.ansi4:t.foreground));
    return v_flex().flex_1().min_h(0)
      .child(pageBar(t,"end-sequence","Back",()=>{this.mode=this.stream=null;}).child(heading("Files "+(offset+1)+" to "+Math.min(offset+8,files.length)+" of "+files.length))
        .child(gap()).child(button(t,"before-page","Previous",c=>this.continuous(c,offset-8,files),{off:!offset || loading}))
        .child(button(t,"after-page","Next",c=>this.continuous(c,offset+8,files),{off:offset+8>=files.length || loading})))
      .when(!!error || loading,e=>e.child(hint(t,error || "Reading changes...")))
      .when(rows.length>0,e=>e.child(list("stream"+offset,rows,height,(_,i)=>String(i),row,(key,c)=>{
        const r=rows[+key];
        this.open(r.file,c,false);
        if (r.index!=null) {
          this.pendingLine=r;
          if (this.preview) this.revealLine();
        }
        c.notify();
      })));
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

  imageView(t) {
    const data=this.images;
    if(data.error || data.loading) return hint(t,data.error || "Reading images...");
    const width=Math.max(100,Math.min(700,((this.width || 900)-390)/2));
    return h_flex().flex_1().min_h(0).id("image-pair").overflow_y_scrollbar().p(10).gap(10)
      .children(["before","after"].map(key=>{
        const src=data[key];
        const w=src?.asset && Math.min(width,src.width);
        return v_flex().flex_1().min_w(0).items_center().gap(10)
          .child(label((key==="before"?"Before":"After")+(w?" / "+src.width+" x "+src.height:""),t.muted))
          .child(w?image(src.asset).w(w).h(w*src.height/src.width):hint(t,src?.error || "No image"));
      }));
  }

  findingView(t,n) {
    const {items,loading}=this.findings;
    const i=items.indexOf(n), off=!!this.edit || this.busy;
    const at=this.linePosition(n.anchor);
    const stale=!at && !this.loading;
    const move=step=>c=>this.visitFinding(items[i+step].id,c);
    return v_flex().min_h(0).max_h_1_2().px(14).py(10).gap(7).border_t(1).border_color(t.input).bg(t.surface)
      .child(h_flex().items_center().gap(6).flex_wrap()
        .child(label("Agent finding "+(i+1)+" of "+items.length,t.accent).font_semibold())
        .child(meta(clean(n.path)+" / "+locationName(at || n.anchor),t).min_w(0).text_ellipsis_middle())
        .child(gap()).child(meta(localDate(n.created),t)))
      .child(v_flex().id("finding-"+n.id).min_h(0).overflow_y_scrollbar().gap(6)
        .when(stale,el=>el.child(label(this.file?"Original line changed":"File outside this diff",t.ansi3))
          .child(div().text_color(t.muted).child(n.anchor.quote)))
        .child(div().text_color(t.foreground).child(n.body)))
      .child(toolbar("finding-actions","Review finding").flex_wrap()
        .child(button(t,"finding-prev","Previous",move(-1),{compact:true,glyph:"chevron-left",off:off || i===0}))
        .child(button(t,"finding-next","Next",move(1),{compact:true,glyph:"chevron-right",off:off || i===items.length-1}))
        .child(gap())
        .child(button(t,"dismiss-finding","Dismiss",c=>this.loadFindings(c,n.id),
          {compact:true,off:loading || off,tip:"Remove this finding from the local review"})));
  }

  viewer(t) {
    const file = this.file, data = this.preview;
    const findings=this.findings?.items || [];
    const finding=findings.find(n=>n.id===this.thread);
    const notes = this.notes.filter(n => this.response ? n.response===this.response.id : n.path === file?.path);
    const plan = this.tree.plan;
    const md = !this.response && file && markdown(file.path) && (!plan || this.tree.checkpoint);
    const picture=!this.tree.checkpoint && !file?.protected && /\.(svg|png|jpe?g)$/i.test(file?.path);
    const open = notes.filter(n => !n.resolved);
    const count = open.length, thread = open.find(n => n.id === this.thread);
    const reviewed=file && !this.response && this.browser().done.has(file.path);
    const hasFiles=this.tree.files.length || this.ignored?.items?.length;
    const showDiff=!this.markdown && !this.pendingRender && !this.response && !this.images && !file?.untracked;
    const title=file && fileName(file.path);
    const folder=title && file.path.slice(0,-title.length);
    const compact=this.width<860;
    return v_flex().flex_1().min_w(0).min_h(0).h_full()
      .when(!file, el => el.child(v_flex().flex_1().min_w(0).justify_center().items_center().p(16).gap(12)
        .child(icon(hasFiles?"files":"circle-check",24).text_color(t.muted))
        .child(heading(this.findings ? finding ? "File unavailable" : "Choose an agent finding" :
          hasFiles ? "Choose a file to review" : "No changes to review"))
        .when(!!hasFiles && !this.findings,box=>box.child(h_flex().flex_wrap().justify_center().gap(12)
          .children([["files","Find file"],["next","Next"],["prev","Previous"]].filter(([id])=>this.shortcut(id))
            .map(([id,name])=>h_flex().items_center().gap(6)
              .child(keycap(this.shortcut(id),t))
              .child(meta(name,t))))))
        .when(!hasFiles && !this.tree.ref,box=>box.child(meta("Use Open plan to review a Markdown document.",t)))
        .when(!hasFiles && !!this.tree.ref && !this.tree.pull,box=>box.child(
          button(t,"choose-branch","Choose another branch",cx=>this.showBranches(cx,this.tree.root),{glyph:"branch"})))))
      .when(!!file, el => el
        .child(toolbar("file-heading","File review").min_w(0).pl(14).pr(8).py(6).min_h(40).flex_wrap().border_b(1).border_color(t.border)
          .when(!!this.response,e=>e.child(button(t,"back-response","Session notes",c=>this.selectTree(this.sessions,c),{off:!!this.edit})))
          .child(h_flex().flex_1().min_w(compact?80:108).items_center().gap(6).tooltip(clean(file.path))
            .child(icon(md || plan ? "file-text":"code",15).text_color(t.muted))
            .child(div().min_w(0).truncate().text_ellipsis_middle().font_semibold().child(clean(title)))
            .when(!!folder && !compact,row=>row.child(meta(clean(folder),t).max_w_1_2().min_w(0).text_ellipsis_start())))
          .when(!!picture,e=>e.child(button(t,"compare-images",this.images?"Diff":"Images",c=>{
            if(this.images) this.images=null;else this.loadImages(c);
          },{off:!!this.edit || this.loading})))
          .when(!!md, bar => bar
            .child(button(t, "diff", "Diff", () => { this.markdown = false; this.selection = null; }, {compact,active: !this.markdown, off: !!this.edit }))
            .child(button(t, "preview", "Preview", cx => {
              if (data?.palette === palette(t).join("")) this.markdown = true;
              else this.open(file, cx, true);
            },
              {compact,active: this.markdown, off: !!this.edit || typeof data?.text !== "string", tip: data?.textError })))
          .when(file.status==="!",bar=>bar.child(label("Ignored by Git",t.muted)))
          .child(h_flex().flex_wrap().gap(4).items_center()
            .when(!this.response && file.status!=="!",bar=>bar.child(button(t,"reviewed",compact?"":reviewed?"Reviewed":"Mark reviewed",cx=>this.toggleReviewed(cx),
              {compact,active:reviewed,glyph:reviewed?"circle-check":"square",off:this.loading || !!this.edit || !file.stamp,
                tip:(reviewed?"Mark as unreviewed":"Mark as reviewed")+this.keyHint("review")})))
            .child(button(t, "whole", compact?"":this.response ? "Comment on response" : "File comment", cx => this.compose(fileNote(), cx),
              {compact,glyph:"square-pen",off: !!this.edit || this.loading,tip:"Comment on the whole "+(this.response?"response":"file")+this.keyHint("whole")}))))
        .when(!!this.findOpen,box=>box.child(this.findBar(t)))
        .child(v_flex().id("preview-area").flex_1().min_w(0).min_h(0).overflow_hidden()
          .child(this.loading && !data ? (this.showLoading?hint(t,"Opening "+clean(title)+"..."):gap()) :
            this.images ? this.imageView(t) : this.markdown ? this.document(t, notes) :
              this.diff(t,notes.concat(findings.filter(n=>n.path===file.path)))))
        .when(!!thread && (!this.edit || this.edit.replyTo===thread.id), box => box.child(this.threadView(t, thread)))
        .when(!this.edit, box => box.child(toolbar("file-actions","File actions").min_h(36).px(8).py(4).border_t(1).border_color(t.border).bg(t.chrome)
          .when(!!this.selection, bar => bar
            .child(button(t, "selection", compact?"Comment":"Comment on "+locationName(this.selection), cx => this.compose(this.selection, cx),
              {primary:true,compact,tip:"Comment on "+locationName(this.selection)}).flex_initial().min_w(0).truncate())
            .child(button(t, "clear", "Clear", () => { this.selection = null; })))
          .when(!this.selection && showDiff,bar=>bar.child(this.diffOptions(t)))
          .when(!this.selection && !showDiff, bar => bar.child(meta(this.markdown || this.pendingRender ? "Select a passage to comment." :
            this.rows.length ? "Click one line or both ends of a range." : "Whole-file comments available.", t).min_w(0)))
          .when(!!this.selection || !showDiff,bar=>bar.child(gap()))
          .when(count > 0, bar => bar.child(button(t, "notes", count + " open", () => {
            this.openThread(open[(open.indexOf(thread) + 1) % count].id);
          },{compact:true,small:true,glyph:"chevron-right",tip:"Show next thread in this file"}))))))
      .when(!!finding && !this.edit,el=>el.child(this.findingView(t,finding)))
      .when(!!this.edit && (!thread || !this.edit.replyTo), el => el.child(this.composer(t)));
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

  noteList(t,context) {
    const locked = !!(this.edit || this.sending || this.updating);
    const reply=this.edit?.replyTo;
    const notes=this.orderedNotes(), session=this.tree.session;
    const folded=notes.some(({n})=>this.foldedNotes.has(n.id));
    const back=this.fromAgents?"Agents":session && !this.filesTarget()?"Worktrees":"Back to files";
    const order=this.noteSort.field==="activity"?"activity":this.noteSort.descending?"new":"old";
    return v_flex().flex_1().min_h(0)
      .child(pageBar(t,"back",back,cx=>this.backFromNotes(cx),locked).child(heading(session?"Session notes":"File comments"))
        .child(meta(String(notes.length),t)).child(gap())
        .when(!!this.noteAgent,e=>e.child(button(t,"reset-agent","Show all sessions",()=>{this.noteAgent=null;},{off:locked,compact:true})))
        .when(notes.length>1 && !reply,bar=>bar.child(this.selectOption(t,"notes-order","Sort threads",
          [["new","Newest first"],["old","Oldest first"],["activity","Last activity"]],order,
          key=>{this.noteSort=saveSort("notes",key==="activity"?"activity":"created",key!=="old");},141))
          .child(button(t,"fold-all-notes",folded?"Expand all":"Collapse all",()=>{
            for (const {n} of notes) {
              if (folded) this.foldedNotes.delete(n.id); else this.foldedNotes.add(n.id);
            }
          },{compact:true,glyph:folded?"expand":"collapse"}))))
      .when(!!this.tree.session,e=>e.child(this.responsesView(t)))
      .when(!!reply && !notes.some(({n})=>n.id===reply),e=>e.child(v_flex().flex_none().items_center().p(12)
        .child(div().w_full().max_w(780).child(this.composer(t)))))
      .when(!notes.length, el => el.child(hint(t,session?"Select text in an agent terminal and choose Annotate.":"Select lines or a passage in a file to comment.")))
      .child(v_flex().id("notes-list").flex_1().min_h(0).min_w(0).overflow_y_scrollbar().items_center().px(16)
        .when(!!this.notesScroll,e=>e.track_scroll(this.notesScroll))
        .children(notes.flatMap(({n,last,created,activity}) => {
          const writing=reply===n.id;
          const closed=this.foldedNotes.has(n.id);
          const canSend = n.source && !n.resolved && n.delivery?.status !== "Sent";
          const agent = n.source && context?.agents?.find(a=>sameAgent(a,n.source));
          const warning = canSend && agentWarning(agent);
          const file = this.tree.files.find(f => f.path === n.path) || this.ignored?.items?.find(f=>f.path===n.path);
          const shown = this.file?.path === n.path && this.preview && n.response===this.response?.id;
          const paragraph = n.anchor.kind === "selection";
          const at = shown && (paragraph && this.preview.text != null ? locate(this.preview.text, n.anchor) : this.linePosition(n.anchor));
          const moved = (paragraph || n.anchor.kind==="lines") && shown && !at ? "  /  Check original text" : "";
          const path = clean(n.path), location = locationName(at || n.anchor) + moved;
          const replied=last && last.author!=="You" && last.time>=(n.updated || 0);
          const state=this.threadStatus(n);
          const status=state==="Open" && replied ? "Replied" : state;
          const title=sessionName(agent) || (n.sessionTitle && clean(n.sessionTitle)) || path;
          const subtitle=title!==path ? path : location;
          const subdued=n.resolved || status==="Replied";
          const delivery = this.sendingNote===n.id ? "Sending..." : n.delivery?.status ||
            (n.source ? "Not sent" : n.shared ? "Shared" : "Local only");
          const actions = () => h_flex().items_center().flex_wrap().gap(4)
            .when(!!canSend,el=>el.child(sessionSend(t,"send-"+n.id,n.source,agent,locked,this.sendingNote===n.id,
              (cx,status)=>this.sendSessionNote(cx,n,status),false,true)))
            .when(!!n.source, el => el.child(button(t,"source-"+n.id,"Go to agent",() => {
              if (!current()?.agents.some(a=>sameAgent(a,n.source))) {this.error="The original agent is unavailable.";return;}
              this.leave();
              run("agent.focus",{terminal:n.source.address});
            },{off:locked,compact:true})))
            .when(!n.source, el => el.child(button(t, "show" + n.id, "Show file", cx => {
              this.since = false;
              this.open(file, cx, paragraph);
            }, {off:locked || !file,compact:true})))
            .child(button(t, "edit" + n.id, "Edit", cx => this.compose(n.anchor, cx, n),{off:locked,compact:true}));
          const thread=v_flex().flex_none().w_full().max_w(780).min_w(0).py(12).gap(8)
            .when(!writing,el=>el.border_b(1).border_color(t.border))
            .child(h_flex().id("fold-note-"+n.id).role("button").accessibility_label((closed?"Expand ":"Collapse ")+title)
              .rounded(4).px(4).py(4).gap(7).items_center().min_w(0).disabled(!!reply)
              .when(!reply,el=>el.cursor_pointer().hover(s=>s.bg(t.hover)).on_click((_,cx)=>{
                if (closed) this.foldedNotes.delete(n.id); else this.foldedNotes.add(n.id);
                cx.notify();
              }))
              .child(icon(closed?"chevron-right":"chevron-down",13).text_color(t.muted))
              .child(icon(n.source?"terminal":"file-text").text_color(spaceColor(t,this.space)))
              .child(label(title,subdued?t.muted:t.foreground).font_semibold().min_w(0).text_ellipsis_middle().tooltip(title))
              .child(meta(subtitle,t).min_w(0).max_w_1_3().tooltip(path+" / "+location))
              .child(gap())
              .when(!!activity && (closed || !created),e=>e.child(meta((activity>created?"Updated ":"")+localDate(activity),t).min_w(0)))
              .child(meta(delivery,t).flex_none().tooltip(n.delivery?.time?delivery+" "+localDate(n.delivery.time):delivery))
              .child(divider(t))
              .child(meta(status,t).text_color(subdued?t.muted:t.ansi3).min_w(0).max_w_1_3().tooltip(status)));
          if (closed) return thread.child(meta(clean(n.body),t).pl(24).min_w(0));
          const chat=v_flex().min_w(0).pl(24).pr(4).gap(12)
            .when(!!n.anchor.quote, el => el.child(div().id("note-quote-"+n.id).max_h(88).overflow_y_scrollbar()
              .border_l(1).border_color(t.input).bg(t.surface).px(12).py(8).text_color(t.muted).child(n.anchor.quote)))
            .child(this.messages(t,n))
            .when(!!warning && !writing,el=>el.child(div().text_color(t.ansi3).child(warning)))
            .when(this.sendErrors.has(n.id),el=>el.child(div().text_color(t.blocked).child(this.sendErrors.get(n.id))));
          if (writing) return [thread.child(chat),v_flex().w_full().max_w(780).min_w(0).flex_none()
            .pl(24).pr(4).pb(12).border_b(1).border_color(t.border).child(this.composer(t))];
          return thread.child(chat
            .child(this.threadActions(actions(),t,n,"all-")
              .child(gap())
              .child(button(t, "remove" + n.id, this.deleting === n.id ? "Confirm delete" : "Delete", cx => {
                if (this.deleting === n.id) { this.change(n, null, cx); this.deleting = null; }
                else this.deleting = n.id;
              },{off:locked,compact:true}).when(this.deleting===n.id,el=>el.text_color(t.ansi1)))));
        })));
  }

  sendView(t, context) {
    const target = context.agents.find(a=>sameAgent(a,this.recipient));
    const lock = !!(this.sending || this.queued);
    const enabled = (!!this.included.size || !!this.approved) && !lock;
    const required = this.groups().flatMap(g=>g.selected).find(n=>n.source)?.source;
    const ready = context.agents.filter(a=>sendable(a.status) && (!required || sameAgent(a,required)));
    const working = target?.status==="working";
    const choices = this.approved ? [] : this.batch.flatMap(({tree,notes}) => notes.filter(n=>!n.resolved).map(n=>({tree,n})));
    return v_flex().flex_1().min_h(0).p(16).gap(12)
      .child(h_flex().items_center().gap(10).child(heading("Review message"))
        .child(meta(this.included.size+" selected"+(required ? " for "+agentName(required) : ""),t).min_w(0)).child(gap())
        .child(button(t,"back","Back",()=>{this.mode=null;this.queued=null;},{off:this.sending,glyph:"chevron-left"})))
      .child(div().id("batch").max_h(165).overflow_y_scrollbar()
        .child(v_flex().gap(2).children(choices.map(({tree,n})=>{
          const included = this.included.has(n.id);
          const title = (tree.session ? "" : fileName(tree.root)+" / ")+n.path;
          return h_flex().id("include-"+n.id).gap(8).items_center().rounded(6).px(6).h(32).flex_none()
            .child(button(t,"choose-"+n.id,included?"Included":"Include",()=>{
              if (included) this.included.delete(n.id);
              else {
                if (n.source) this.recipient=n.source;
                this.included.add(n.id);
              }
              this.prepare();
            },{active:included,off:lock || !!(n.source && required && !sameAgent(n.source,required))}))
            .child(label(clean(title),t.foreground).min_w(0).max_w_1_3().text_ellipsis_middle().tooltip(clean(title)))
            .child(label(clean(n.body),t.muted).flex_1().min_w(0))
            .when(!!n.delivery,el=>el.child(label(n.delivery.status,t.muted)));
        }))))
      .child(div().id("message").flex_1().min_h(0).overflow_y_scrollbar().p(12).rounded(8).bg(t.surface)
        .font_family(settings().font_family || "JetBrains Mono").child(this.message || "Choose the comments to include."))
      .child(label(this.receipt || (this.queued ? "Waiting for "+agentName(this.recipient)+". Keep this review open." :
        required && !ready.length ? "The original session is unavailable. You can copy these notes." :
        working ? "Send now can interrupt the current task." : "Copy or Send adds instructions for replying to these threads."),t.muted))
      .child(h_flex().flex_none().gap(5).flex_wrap().items_center()
        .children(ready.map(a=>button(t,"to"+a.address,sessionLabel(a)+" / "+a.status,
          ()=>{this.recipient=agentRef(a);this.receipt=null;},{active:sameAgent(target,a),off:lock,tip:sessionLabel(a)})
          .max_w(300).truncate()))
        .child(gap())
        .when(!!this.queued,el=>el.child(button(t,"stop-queue","Cancel queue",()=>{this.queued=null;})))
        .child(button(t,"copy","Copy",cx=>this.send(cx,true),{off:!enabled}))
        .when(!!target,el=>el.child(button(t,"copy-focus","Copy and focus",cx=>this.send(cx,"focus",target.status),
          {off:!enabled,tip:"Copy and focus the selected agent. Paste manually. Nothing is sent."})))
        .when(working,el=>el.child(button(t,"queue","Send when idle",()=>{
          this.receipt=null;
          this.queued={agent:this.recipient,key:this.key,message:this.message,until:Date.now()+600000};
        },{off:!enabled,tip:"Wait up to 10 minutes while this review is open"})))
        .when(working || target?.status==="idle",el=>el.child(button(t,"send",this.sending ? "Sending..." :
          this.approved ? "Send approval" : "Send "+this.included.size+(working ? " now" : " to agent"),
          cx=>this.send(cx,false,target.status),{primary:true,off:!enabled}))));
  }

  closeShortcuts() {
    this.recording=this.hostKeys=this.keyRequest=null;
    this.keyPage=false;
  }

  shortcutRow(t,id,name) {
    const host=hostShortcuts[id], fixed=id==="escape" || id==="save";
    const current=host ? this.hostKeys?.[id] : binding(id,this.mac,this.bindings);
    const original=host ? "" : binding(id,this.mac);
    const r=this.recording?.id===id ? this.recording : null;
    const inactive=!host && current && !this.shortcut(id);
    const locked=!!this.recording || current==null;
    const text=current==null ? (this.hostKeys ? "Multiple bindings" : this.keyError ? "Unavailable" : "Loading...") :
      keyLabel(current) || "Not set";
    const status=r ? r.key===undefined ? "Press a shortcut" : r.key ? keyLabel(r.key) : "Clear shortcut?" : text;
    return v_flex().flex_none().py(5).gap(4).border_b(1).border_color(t.border)
      .child(h_flex().items_center().flex_wrap().gap(6).min_h(28)
        .child(label(name,t.foreground).min_w(150).flex_1().tooltip(name))
        .child(keycap(status,t).text_color(r ? t.accent : current ? t.foreground : t.muted).flex_none())
        .when(!!inactive && !r,el=>el.child(label("Paused",t.muted)))
        .when(fixed,el=>el.child(label("Fixed",t.muted).w(64).px(8)))
        .when(!r && !fixed,el=>el
          .when(!host && current!==original,row=>row.child(button(t,"reset-"+id,"Reset",()=>this.startRecording(id,original),
            {off:locked,tip:"Restore "+(keyLabel(original) || "no shortcut")+" for "+name})))
          .when(!!current,row=>row.child(button(t,"clear-"+id,"Clear",()=>this.startRecording(id,""),{off:locked,tip:"Clear shortcut for "+name})))
          .child(button(t,"record-"+id,"Record",()=>this.startRecording(id),{off:locked,tip:"Record shortcut for "+name})))
        .when(!!r,el=>el
          .child(button(t,"cancel-"+id,"Cancel",()=>{this.recording=null;},{off:!!r.busy}))
          .child(button(t,"save-"+id,r.busy?"Saving...":"Save",cx=>this.saveRecording(cx),
             {primary:true,off:r.busy || r.key===undefined || r.key===current || !!r.error}))))
      .when(!!r,el=>el.child(div().text_color(r.error?t.ansi3:t.muted).pb(3)
        .child(r.error || (host ? "Save updates Herdr's keys.json. Esc cancels." : "Press another shortcut to change it, or Esc to cancel."))));
  }

  shortcutView(t) {
    return v_flex().flex_1().min_h(0).items_center().p(16)
      .child(v_flex().w_full().max_w(720).flex_1().min_h(0)
        .child(h_flex().items_center().pb(12).flex_none().gap(8)
          .child(icon("command",18).text_color(t.muted)).child(heading("Keyboard shortcuts")).child(gap())
          .child(button(t,"back-settings","Back to settings",()=>this.closeShortcuts(),{off:!!this.recording,glyph:"chevron-left"})))
        .child(v_flex().id("review-shortcuts").flex_1().min_h(0).overflow_y_scrollbar().pr(10)
          .child(div().font_semibold().text_color(t.accent).child("Herdr"))
          .child(div().text_size(sizes().meta).text_color(this.keyError?t.ansi3:t.muted).py(6).child(this.keyError ||
            "Toggle works across Herdr. Annotate requires selected text in a terminal."))
          .children(Object.entries(hostShortcuts).map(([id,{name}])=>this.shortcutRow(t,id,name)))
          .child(div().font_semibold().text_color(t.accent).pt(20).child("Markr"))
          .child(div().text_size(sizes().meta).text_color(t.muted).py(6).child("Review shortcuts work when Markr has focus. Esc and comment submission stay available."))
          .children(shortcuts.map(([id,name])=>this.shortcutRow(t,id,name)))));
  }

  selectOption(t,id,name,values,value,change,width=180) {
    const active=Math.max(0,values.findIndex(([key])=>key===value));
    const open=this.openMenu===id;
    const track=id==="file-role" || open;
    const toggle=(show,cx)=>{
      if (!show && this.openMenu!==id) return;
      this.openMenu=show?id:null;
      this.menuIndex=active;
      (show?this.menuFocus:this.handle)?.focus();
      cx.notify();
    };
    const pick=(key,cx)=>{
      toggle(false,cx);
      if (key!==value) change(key,cx);
    };
    const trigger=h_flex().id(id+"-trigger").h(controlHeight()).w(width).px(9).gap(6).items_center()
      .when(track,el=>el.track_focus(this.triggerFocus))
      .border_1().border_color(open?t.accent:t.input).rounded(5).bg(t.raised).cursor_pointer()
      .hover(s=>s.bg(t.hover)).on_click((_,cx)=>toggle(!open,cx))
      .child(label(values[active][1],t.foreground).flex_1().min_w(0))
      .child(icon("chevron-down",14).text_color(t.muted));
    const popup=Popup.new(id+"-popup",trigger).anchor("top_right");
    if (open) popup.content(v_flex().id(id+"-choices").role("list_box").w(Math.max(width,160))
      .p(4).gap(2).rounded(6).border_1().border_color(t.input).bg(t.popover)
      .track_focus(this.menuFocus).on_key_down(({key},cx)=>{
        if (key==="escape") toggle(false,cx);
        else if (key==="up" || key==="down") {
          this.menuIndex=(this.menuIndex+(key==="up"?-1:1)+values.length)%values.length;
          cx.notify();
        } else if (key==="enter" || key==="space") pick(values[this.menuIndex][0],cx);
        else return;
        cx.stop_propagation();
      }).children(values.map(([key,text],i)=>h_flex().id(id+"-option-"+key).h(28).px(8).gap(6)
        .items_center().rounded(4).cursor_pointer().role("list_box_option").aria_selected(i===active)
        .when(i===this.menuIndex,el=>el.aria_active_descendant().bg(t.selected)).hover(s=>s.bg(t.hover))
        .on_click((_,cx)=>pick(key,cx)).child(label(text,t.foreground).flex_1())
        .when(i===active,el=>el.child(icon("check",14).text_color(t.accent))))));
    return Select.new(id).accessibility_label(name).open(open)
      .when(track,e=>e.track_focus(this.triggerFocus)).content_focus_handle(this.menuFocus)
      .on_open_change(toggle).child(popup);
  }

  settingsView(t) {
    if (this.keyPage) return this.shortcutView(t);
    const option=(name,key,values,initial=false)=>{
      const value=this.filter[key] ?? initial;
      return h_flex().flex_none().items_center().flex_wrap().gap(4).py(5)
        .child(label(name,t.foreground).min_w(160)).child(gap())
        .when(key==="shortcuts",row=>row.child(button(t,"edit-shortcuts","Edit shortcuts",cx=>this.openShortcuts(cx),{glyph:"command",tip:"Record or clear shortcuts"})))
        .child(this.selectOption(t,key,name,values,value,(id,cx)=>{
          this.fileOptions({[key]:id});
          if (key==="showIgnored") this.loadIgnored(cx);
        }));
    };
    const close=cx=>{
      this.fileOptions({patterns:this.patterns.value().trim()});
      this.dismiss(cx);
    };
    const section = name => div().pt(16).pb(6).font_semibold().text_color(t.accent).child(name);
    const help = text => div().text_size(sizes().meta).text_color(t.muted).pb(6).child(text);
    return v_flex().flex_1().min_h(0).items_center().p(16)
      .child(v_flex().w_full().max_w(720).flex_1().min_h(0)
        .child(h_flex().items_center().pb(12).gap(8).flex_none().border_b(1).border_color(t.border)
          .child(icon("settings",18).text_color(t.muted)).child(heading("Review settings"))
          .child(gap()).child(button(t,"done","Done",close,{primary:true})))
        .child(v_flex().id("review-settings").flex_1().min_h(0).overflow_y_scrollbar().pr(10)
          .child(section("Changed files"))
          .child(option("File view","flat",[[false,"Tree"],[true,"List"]]))
          .child(option("Folders","collapsed",[[false,"Expanded"],[true,"Collapsed"]]))
          .child(option("Sort files by","sort",[["path","Name"],["lines","Lines"],["updated","Updated"],["created","Created"]],"path"))
          .child(option("Sort order","reverse",this.filter.sort==="path" ? [[false,"A to Z"],[true,"Z to A"]] :
            this.filter.sort==="lines" ? [[false,"Most first"],[true,"Fewest first"]] : [[false,"Newest first"],[true,"Oldest first"]]))
          .child(option("Row spacing","compact",[[false,"Comfortable"],[true,"Compact"]]))
          .child(option("Git-ignored files","showIgnored",[[false,"Hide"],[true,"Show"]]))
          .child(help("Ignored files appear in the worktree only. Branch totals and snapshots exclude them."))
          .child(div().pt(8).pb(6).child("Hide files or generated folders"))
          .child(Input.new(this.patterns).w_full().h(32).flex_none().px(8).rounded(5).bg(t.surface).border_1().border_color(t.input))
          .child(help("Separate patterns with commas. Use * within a name or / after a folder. Branch totals include hidden files.").pt(6))
          .child(section("Review"))
          .child(option("Markdown files","preview",[[false,"Diff"],[true,"Preview"]]))
          .child(option("Open file in","editor",[["code","VS Code"],["zed","Zed"]],"code"))
          .child(option("Shortcuts","shortcuts",[["all","All"],["modifiers","No single keys"],["off","Off"]],"all"))
          .child(section("Performance"))
          .child(option("Preview cache","cache",[[0,"Off"],[4,"4 files"],[16,"16 files"],[32,"32 files"]],16))
          .child(option("Refresh files","manual",[[false,"Automatic"],[true,"Manual"]]))));
  }

  pickerView(t) {
    const rows=this.choices(), help=this.tool==="help";
    const title=this.tool==="range" ? (this.rangeStart ? "Compare "+this.rangeStart.slice(0,12)+" to..." : "Select base commit or paste a full hash") :
      shortcuts.find(([name])=>name===this.tool)?.[1];
    return v_flex().flex_1().min_h(0).items_center().p(16)
      .child(v_flex().w_full().max_w(720).gap(12).flex_1().min_h(0)
        .child(h_flex().items_center().gap(8).flex_none()
          .child(icon(this.tool==="actions"||help?"command":"search",18).text_color(t.muted))
          .child(heading(title)).child(gap())
          .child(button(t,"done","Close",cx=>this.dismiss(cx),{glyph:"x"})))
        .when(!help,box=>box.child(Input.new(this.picker).w_full().h(32).px(10).bg(t.surface).border_1().border_color(t.accent).rounded(5)))
        .when(!rows.length,box=>box.child(hint(t,"No matches.")))
        .when(!!rows.length,box=>box.child(list("picker-list",rows,34,(_,i)=>String(i),(row,i)=>
          h_flex().h(34).gap(12).px(10).items_center().rounded(5)
            .when(!help,el=>el.cursor_pointer().hover(s=>s.bg(t.hover)))
            .when(!help && i===this.pickIndex,el=>el.bg(t.selected))
            .child(label(clean(row.name),t.foreground).flex_1().min_w(0).text_ellipsis_middle().tooltip(clean(row.name)))
            .when(!!row.key,el=>el.child(keycap(row.key,t).flex_none())),
          (i,cx)=>this.pick(cx,+i),this.choiceScroll))));
  }

  findBar(t) {
    return h_flex().px(9).py(5).flex_none().gap(4).items_center().bg(t.surface)
      .child(Input.new(this.find).h(29).px(8).flex_1().min_w(0).bg(t.background).rounded(5))
      .child(label(this.hits.length ? (this.hitAt+1)+" / "+this.hits.length+(this.hits.length===2000?"+":"") :
        this.find.value() ? "No matches" : "Find",t.muted))
      .child(button(t,"find-prev","Previous",cx=>this.findNext(cx,-1)))
      .child(button(t,"find-next","Next",cx=>this.findNext(cx,1)))
      .child(button(t,"find-close","",cx=>this.dismiss(cx),{glyph:"x",tip:"Close search"}));
  }

  body(t, c, cx) {
    if (!c) return hint(t, "Markr needs a local Space. Remote Spaces are not scanned.");
    if (this.tool==="settings") return this.settingsView(t);
    if (this.tool) return this.pickerView(t);
    if (this.mode === "base") return v_flex().p(16).gap(12)
      .child(heading("Target branch"))
      .child(div().text_color(t.muted).child("Use a local branch or remote-tracking name such as origin/main. HEAD shows uncommitted changes. Leave blank for automatic selection."))
      .child(Input.new(this.base).w_full().h(32).px(8).rounded(6).bg(t.surface).border_1().border_color(t.input).text_color(t.foreground))
      .child(h_flex().gap(6).child(button(t, "cancel", "Cancel", () => {this.mode = null; this.base.blur();}))
        .child(button(t, "apply", "Compare", cx => this.changeBase(cx), {primary: true})));
    if (this.mode === "manage") return this.worktreeForm(t);
    if (this.mode === "pulls") return this.pullView(t);
    if (this.mode === "post") return this.postView(t);
    if (this.mode === "sequence") return this.sequenceView(t);
    if (this.mode === "rounds") return this.roundsView(t);
    if (this.mode === "inbox") return this.inboxView(t,c);
    if (this.mode === "branches") return this.branchTable(t);
    if (this.mode === "handoff") return this.sendView(t, c);
    if (this.mode === "notes") return this.noteList(t,c);
    if (this.mode === "worktrees") return this.worktrees(t);
    if (this.response) return this.viewer(t);
    if (this.tree?.session) return this.edit && !this.edit.replyTo ? this.composer(t) : this.noteList(t,c);
    if (!this.tree && this.busy && !this.repositories.length && !this.suggestions.length) return hint(t, "Finding worktrees...");
    if (!this.tree) return this.worktrees(t);
    if (this.tree.error) return hint(t, this.tree.error);
    return h_flex().flex_1().min_h(0).items_stretch().child(this.sidebar(t, cx)).child(this.viewer(t));
  }

  selectionTip(t,cx) {
    if (Markr.tip !== this.tip || !window()?.active || this.tip.key !== selectionKey(sessionChoice())) {
      cx.timer.after(1,()=>this.dismissTip());
      return div();
    }
    return h_flex().id("annotate-selection").size_full().items_center().px(10).gap(8)
      .bg(t.popover).text_color(t.foreground).text_size(sizes().ui).font_medium().cursor_pointer()
      .accessibility_label("Annotate agent selection").hover(s=>s.bg(t.hover))
      .on_mouse_down_out(()=>this.dismissTip())
      .on_mouse_down("left",(_,c)=>c.stop_propagation())
      .on_click((_,c)=>this.annotate(c,this.tip))
      .child("Annotate")
      .when(!!this.tip.hint,el=>el.child(gap()).child(label(this.tip.hint,t.muted)));
  }

  annotationForm(t) {
    const {source,anchor} = this.popup.note;
    const agent = current()?.agents.find(a=>sameAgent(a,source));
    const warning = agentWarning(agent);
    const empty = !this.comment.value().trim() || this.popup.long;
    const form=v_flex().id("session-annotation").size_full().p(16).gap(10).bg(t.popover)
      .text_size(sizes().ui).text_color(t.foreground).overflow_hidden()
      .child(h_flex().gap(8).items_center().flex_none()
        .child(icon("square-pen",16).text_color(t.muted)).child(heading("Annotate"))
        .child(label(sessionLabel(agent || source),t.muted).flex_1().min_w(0)))
      .child(div().id("session-quote").flex_1().min_h(0).overflow_y_scrollbar()
        .border_l(2).border_color(t.input).px(12).text_color(t.muted)
        .font_family(settings().font_family || "JetBrains Mono").child(anchor.quote))
      .child(Textarea.new(this.comment).w_full().h(80).p(8).bg(t.background)
        .rounded(5).border_1().border_color(t.accent).text_color(t.foreground).text_size(sizes().ui+1))
      .when(!!warning,el=>el.child(label(warning,t.ansi3).flex_none()))
      .child(h_flex().flex_none().items_center().flex_wrap().gap(6)
        .child(button(t,"cancel-annotation","Cancel",()=>closeOverlay(this.overlay),{off:this.sending}))
        .child(button(t,"review-response","Review text",()=>this.saveSelection(true),
          {off:this.sending,tip:"Save this selection locally and annotate several passages as Markdown"}))
        .child(gap())
        .child(button(t,"save-annotation","Save locally",()=>this.saveSelection(),
          {off:empty || this.sending,tip:"Save in Session notes without sending"}))
        .child(sessionSend(t,"send-annotation",source,agent,empty,this.sending,(c,status)=>this.submitSelection(c,status),true)));
    const reveal=this.popup.reveal;
    if (!reveal) return form;
    const bounds=this.revealed ? reveal.end : reveal.start;
    const timing={duration:190,easing:"ease-out"};
    // Reveal the full-size editor through a moving clip. Its controls never change width.
    return div().id("annotation-frame").relative().w(reveal.end.width).h(reveal.end.height)
      .on_size_change((_,cx)=>{
        if (this.revealed || this.popup!==Markr.popup) return;
        this.revealed=true;
        cx.notify();
      })
      .child(div().id("annotation-reveal").absolute().overflow_hidden().rounded(10).border_1().border_color(t.input)
        .bg(t.popover).shadow_md().left(bounds.x).top(bounds.y).w(bounds.width).h(bounds.height)
        .transition("width",timing).transition("height",timing).transition("left",timing).transition("top",timing)
        .child(form.absolute().left(-bounds.x).top(-bounds.y).w(reveal.end.width-2).h(reveal.end.height-2)
          .transition("left",timing).transition("top",timing)
          .opacity(this.revealed ? 1 : 0).transition("opacity",{duration:130,delay:15,easing:"ease-out"}))
        .child(h_flex().id("annotation-prompt").absolute().left(0).top(0).w(reveal.start.width-2).h(33).px(10).items_center()
          .text_color(t.foreground).text_size(sizes().ui).font_medium().child("Annotate")
          .when(!!reveal.hint,el=>el.child(gap()).child(label(reveal.hint,t.muted)))
          .opacity(this.revealed ? 0 : 1).transition("opacity",80)));
  }

  render(cx) {
    const t = theme();
    if (this.redirect) return div();
    if (this.tip) return this.selectionTip(t,cx);
    if (this.popup) return this.annotationForm(t);
    if (this.toggle) {
      const stack = dock(layout()), open = stack?.active === "review";
      const iconOnly = this.toggleWidth < 38 + 3.2*sizes().ui;
      return h_flex().id("markr-toggle").size_full().items_end().overflow_hidden().bg(t.chrome)
        .on_size_change(({width},c)=>{
          const available = width/(Number(settings().zoom) || 1);
          if (available !== this.toggleWidth) { this.toggleWidth=available; c.notify(); }
        })
        .when(!checking() && !open,el=>this.watchSelection(el))
        .child(h_flex().w_full().h_full().max_h(35).items_center().justify_center()
        .child(button(t, "review-tab", iconOnly ? "" : "Markr", () => toggleReview(),
          { active: open, glyph: "git-compare", tip: open ? "Close Markr and return to terminals" : "Open Markr to review changes and plans" })
          .max_h_full().max_w_full().overflow_hidden()));
    }
    const showing = !checking() && this.visible();
    if (!checking() && !showing) {
      this.recording=null;
      this.cancelQueue();
      this.stopWatching();
      this.wasVisible = false;
      return div();
    }
    const c = checking() ? null : current();
    if (showing) {
      if (!this.wasVisible && !this.edit) cx.timer.after(1,()=>{if(this.visible() && !this.typing && !this.edit) this.handle.focus();});
      if (this.key !== contextKey(c)) {
        // A running agent can change directories without changing the active review.
        if (c && c.id===this.space && c.terminal===this.terminal && this.tree &&
            !this.edit && !this.mode && !this.tool && !this.sending && !this.updating && !this.busy) {
          this.key=contextKey(c);
          if (!this.tree.commit && !this.tree.layer && !this.tree.kind) this.scan(cx,false);
        } else this.switchView(c,cx);
      }
      else if (!this.wasVisible && !this.edit && !this.mode && !this.tree?.commit && !this.tree?.layer) this.scan(cx, true);
      if (Markr.pending.length && !this.importing) {
        this.importing = true;
        cx.timer.after(1,ctx=>{
          this.importing = false;
          if (!this.visible()) return;
          while (Markr.pending.length) {
            const {note,response} = Markr.pending[0];
            if (response) this.acceptResponse(note,ctx);
            else this.acceptCapture(note,ctx);
            Markr.pending.shift();
          }
          ctx.notify();
        });
      }
      this.observeTurn(c,cx);
    }
    this.wasVisible = showing;
    if (showing && this.markdown && this.preview?.palette && this.preview.palette !== palette(t).join("")
        && !this.edit && !this.loading && !this.mode) this.open(this.file, cx, true);
    return v_flex().id("review-root").size_full().min_w(0).min_h(0).overflow_hidden()
      .when(!!this.handle,el=>this.keys(el))
      .bg(t.background).text_color(t.foreground).text_size(sizes().ui)
      .on_size_change(({width,height}, cx) => {
        const zoom=Number(settings().zoom) || 1;
        const w=width/zoom,h=height/zoom;
        if (w !== this.width || h !== this.height) { this.width=w; this.height=h; cx.notify(); }
      })
      .child(this.toolbar(t, c))
      .when(!!this.turnWatch,el=>el.child(button(t,"watching","Waiting for "+(this.turnWatch?.agent?.address || "")+" to work. Cancel watch",()=>{this.turnWatch=null;})))
      .when(!!this.capturing,el=>el.child(hint(t,"Saving local snapshot...")))
      .when(!this.tool && !this.tree?.session && this.trees.length > 0 && !this.mode && !this.edit, el => el.child(this.summary(t)))
      .when(!!this.error, el => el.child(div().px(14).py(7).text_color(t.blocked).child(this.error)))
      .when(!this.edit && !this.mode && !this.tool && this.drafts.has(this.scope), el => el.child(button(t, "draft", "Resume unsaved comment",
        cx => this.resumeDraft(cx))))
      .child(this.body(t, c, cx));
  }
}
