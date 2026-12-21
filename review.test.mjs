import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, symlinkSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./mods/markr/review.py", import.meta.url));
function read(input) {
  return JSON.parse(execFileSync("python3", ["-I", "-B", script, JSON.stringify(input)], { encoding: "utf8" }));
}
const scan = (folders, bases = []) => read({ action: "scan", folders, bases }).trees;
const show = (tree, path) => read({ action: "preview", ...tree, file: tree.files.find(f => f.path === path) });

function fixture(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "markr-")));
  t.after(() => rmSync(parent, { recursive: true }));
  const root = join(parent, "checkout");
  mkdirSync(root);
  const git = (...args) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c",
    "commit.gpgsign=false", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args],
    { cwd: root, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  git("init", "--quiet", "-b", "main");
  const write = (name, value) => writeFileSync(join(root, name), value);
  return { root, parent, git, write };
}

test("a missing Git executable is distinct from an empty Space",t=>{
  const {root}=fixture(t);
  const input={action:"scan",folders:[root],bases:[],sessionScope:"s"};
  const result=JSON.parse(execFileSync("python3",["-I","-B","-c",
      'import os,runpy,sys;os.environ["PATH"]="";sys.argv.pop(0);runpy.run_path(sys.argv[0],run_name="__main__")',
      script,JSON.stringify(input)],{encoding:"utf8"}));
  assert.match(result.gitError,/Git/);
  assert.deepEqual(result.annotations,[]);
});

test("multiple worktrees, merge base, index, working files, renames, untracked plans", t => {
  const { root, parent, write, git } = fixture(t);
  write("plan.md", "# Plan\n\nFirst.\n");
  write("renamed.txt", "before\n");
  write("deleted.md", "old\n");
  write("file[1].js", "a\n");
  write("file1.js", "keep\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("switch", "-qc", "feature");
  git("mv", "renamed.txt", "two words.txt");
  git("rm", "-q", "deleted.md");
  git("commit", "-qm", "feature");
  const other = join(parent, "other");
  git("worktree", "add", "-q", other, "main");
  write("plan.md", "# Plan\n\nIntermediate.\n");
  git("add", "plan.md");
  write("plan.md", "# Plan\n\nFinal.\n");
  write("file[1].js", "b\n");
  write("file1.js", "different\n");
  write("new\nplan.md", "line one\nline two");
  write("image", Buffer.from([0, 1, 2]));
  symlinkSync("plan.md", join(root, "link.md"));
  mkdirSync(join(root, "sub"));
  const index = join(root, ".git", "index");
  const before = statSync(index).mtimeMs;
  const [a, b] = scan([root, join(root, "sub"), other, parent]);
  assert.equal(a.error, undefined);
  assert.equal(a.base, "main");
  assert.equal(a.folders.length, 2);
  assert.equal(b.files.length, 0);
  assert.equal(a.files.find(x => x.path === "two words.txt").status, "R");
  assert.equal(a.files.find(x => x.path === "new\nplan.md").add, 2);
  assert.equal(a.files.find(x => x.path === "image").add, null);
  assert.equal(show(a, "deleted.md").text, "old\n");
  assert.equal(show(a, "new\nplan.md").text, "line one\nline two");
  assert.match(show(a, "link.md").error, /links/);
  assert.match(show(a, "plan.md").patch, /\+Final/);
  assert.doesNotMatch(show(a, "file[1].js").patch, /different/);
  assert.equal(statSync(index).mtimeMs, before);
  const [head] = scan([root], [{ root: a.root, branch: a.branch, base: "HEAD" }]);
  assert.equal(head.files.some(x => x.status === "D"), false);
  assert.match(scan([root], [{ root: a.root, branch: a.branch, base: "--stat" }])[0].error, /branch/);
});

test("Git ignores apply by default; opt-in lists ignored paths without changing the branch or snapshots",t=>{
  const {root,write,git,call}=snapshots(t);
  mkdirSync(join(root,"sub"));
  write("tracked.tmp","before\n");
  write("sub/.gitignore","*.log\n!keep.log\n");
  git("add",".");
  git("commit","-qm","fixture");
  write(".gitignore","*.tmp\n.env*\nbuild/\n");
  write("tracked.tmp","after\n");
  write("not tracked.tmp","draft\n");
  write("sub/debug.log","debug\n");
  write("sub/keep.log","keep\n");
  mkdirSync(join(root,"build"));
  write("build/notes.md","generated\n");
  write(".env.example","synthetic fixture\n");
  symlinkSync("sub/keep.log",join(root,"link.tmp"));
  const [tree]=scan([root]);
  assert.deepEqual(tree.files.map(f=>f.path),[".gitignore","sub/keep.log","tracked.tmp"]);
  const {ignored,partial}=call({...tree,action:"ignored"});
  assert.equal(partial,false);
  assert.deepEqual(ignored.map(f=>f.path),["build/notes.md","not tracked.tmp","sub/debug.log"]);
  assert.ok(ignored.every(f=>f.status==="!" && f.untracked && f.add==null));
  assert.equal(call({...tree,action:"preview",file:ignored[0]}).text,"generated\n");
  const {id}=call({...tree,action:"snapshot"});
  write("not tracked.tmp","changed\n");
  assert.equal(call({...tree,action:"compare",checkpoint:id}).files.length,0);
});

test("find the closest Git ancestor, even for a missing working folder, without scanning children", t => {
  const { root, parent } = fixture(t);
  const child = join(root, "docs");
  mkdirSync(child);
  execFileSync("git", ["init","-q","-b","main",child]);
  const missing = join(child, "old", "session");
  assert.deepEqual(scan([parent]), []);
  const found = scan([missing, child, root]);
  assert.equal(found.length, 2);
  assert.deepEqual(found[0].folders, [missing, child]);
  assert.ok(found[0].root.endsWith("/checkout/docs"));
  assert.deepEqual(found[1].folders, [root]);
});

test("Space and active tab names suggest only Git roots directly below a project folder", t => {
  const { parent } = fixture(t);
  const init = path => execFileSync("git", ["init","-q","-b","main",join(parent,path)]);
  init("paper-trail-app");
  init("papertrail-api");
  init("papertrails");
  init("archive/papertrail");
  init("not-current");
  mkdirSync(join(parent,"PaperTrail"));
  symlinkSync("paper-trail-app", join(parent,"papertrail-link"));
  const c = spaceContext({id:"s1", name:"PaperTrail", named:true, folder:parent,
    tabs:[{id:"t",active:true,named:true,name:"Check out"},{id:"x",named:true,name:"not current"}]}, null, [], [], []);
  const result = read({action:"scan",folders:c.folders, bases:[], names:c.names});
  assert.deepEqual(result.trees, []);
  assert.deepEqual(result.suggestions?.map(s => s.root.split("/").pop()),
    ["checkout","paper-trail-app","papertrail-api"]);
  assert.ok(result.suggestions.every(s => s.count === 1 && !s.files));
  assert.deepEqual(read({action:"scan", folders:[parent], names:[], bases:[]}).suggestions, []);
});

test("a confirmed repo lists nested linked worktrees but reads changes only on selection", t => {
  const {root, parent, git, write} = fixture(t);
  write("plan.md","first\n");
  git("add", ".");
  git("commit","-qm","initial");
  const other = join(root, ".worktrees", "draft one");
  git("worktree","add","-q","-b","draft",other);
  writeFileSync(join(other, "plan.md"),"second\n");
  const request = {action:"scan", folders:[parent], names:["Checkout"], bases:[], pinned:[root]};
  const first = read(request);
  assert.equal(first.repositories?.length, 1);
  assert.deepEqual(first.suggestions, []);
  const [repo] = first.repositories;
  assert.deepEqual(repo.worktrees.map(w=>w.branch), ["main","draft"]);
  assert.deepEqual(first.trees.map(w=>w.branch), ["main"]);
  const selected = repo.worktrees[1].root;
  const second = read({...request, selected});
  assert.deepEqual(second.trees.map(w=>w.branch), ["draft"]);
  assert.equal(second.trees[0].files[0].path, "plan.md");
  assert.equal(second.trees[0].files[0].add, 1);
  const detected = read({...request, folders:[other, parent]});
  assert.equal(detected.repositories.length, 1);
  assert.deepEqual(detected.trees.map(w=>w.branch), ["draft"]);
  assert.deepEqual(read({...request, pinned:[],selected}).trees, []);
});

test("remember a linked folder as its main repository, never its parent after removal", t => {
  const {root, parent, git, write} = fixture(t);
  write("plan.md","init\n");
  git("add", ".");
  git("commit","-qm","initial");
  const sibling = join(parent, "companion");
  execFileSync("git", ["init","-q","-b","main",sibling]);
  const child = join(root,"child");
  git("worktree","add","-q","--detach",child);
  mkdirSync(join(child,"docs"));
  assert.deepEqual(read({action:"resolve", path:join(child,"docs")}), {root, selected:child});
  const request = {action:"scan", folders:[parent], names:["Companion"], bases:[], pinned:[root,sibling,root]};
  const result = read({...request,selected:child});
  assert.deepEqual(result.repositories.map(r=>r.root), [root,sibling]);
  assert.match(result.trees[0].branch,/^detached@/);
  assert.deepEqual(result.suggestions, []);
  git("worktree","remove",child);
  mkdirSync(child);
  const stale = read({...request,pinned:[child,sibling],selected:child});
  assert.deepEqual(stale.missing, [child]);
  assert.deepEqual(stale.trees.map(w=>w.root), [sibling]);
  assert.ok(read({action:"resolve",path:child,exact:true}).error);
  assert.ok(read({action:"resolve",path:parent}).error);
});

test("agent worktree exemption is limited to registered checkouts, not agent state or private files", t => {
  const {root, parent, git, write} = fixture(t);
  write("plan.md","init\n");
  git("add", ".");
  git("commit","-qm","initial");
  const child = join(root,".claude","worktrees","idea");
  git("worktree","add","-q","-b","idea",child);
  writeFileSync(join(child,"plan.md"),"updated\n");
  const req = {action:"scan",folders:[parent],bases:[],pinned:[root],selected:child};
  const result = read(req);
  assert.deepEqual(result.repositories[0].worktrees.map(w=>w.root),[root,child]);
  assert.equal(result.trees[0].root,child);
  assert.equal(show(result.trees[0],"plan.md").text,"updated\n");
  assert.deepEqual(read({action:"resolve",path:child}), {root,selected:child});
  for (const path of [".claude/private.md",".env",".codex/state.md","secrets.json",".ssh/test.md"]) {
    assert.ok(read({action:"preview",root:child,file:{path,old:path},plan:true}).error);
  }
  const fake = join(root,".claude","worktrees","not-linked");
  execFileSync("git", ["init","-q","-b","main",fake]);
  assert.ok(read({action:"resolve",path:fake}).error);
  assert.deepEqual(scan([fake]),[]);
  assert.deepEqual(read({...req,pinned:[]}).trees,[]);
});

test("file dates use local birth and edit times, with missing paths left unknown", t => {
  const {root, git, write} = fixture(t);
  write("gone.md","old\n");
  git("add", ".");
  git("commit","-qm","init");
  git("rm","-q","gone.md");
  write("new.md","new\n");
  const [gone, file] = scan([root])[0].files;
  const stat = statSync(join(root, "new.md"));
  assert.equal(file.updated,Math.trunc(stat.mtimeMs));
  assert.equal(file.created,process.platform === "darwin" ? Math.trunc(stat.birthtimeMs) : null);
  assert.equal(gone.updated,null);
  assert.equal(gone.created,null);
});

test("file roles use the path and prioritize generated output over tests and configuration",async()=>{
  const {fileRole}=await import("./mods/markr/model.js");
  for (const [role,paths] of Object.entries({
    source:["src/watch.ts","lib/configure.py","src/testimony.js","builder/main.go"],
    tests:["tests/api.go","src/app.spec.tsx","src/index_test.go","pkg/test_reader.py","ui/__tests__/Home.dart"],
    config:["tsconfig.app.json","package.json",".github/workflows/test.yml","vite.config.ts","src/.eslintrc","Cargo.toml"],
    docs:["README","docs/api/intro.rst","notes/PLAN.MD","CHANGELOG.md","guide.mdx"],
    generated:["pnpm-lock.yaml","package-lock.json","ui/build/out.js","api/data.g.dart","src/__generated__/types.ts",
      "test/hello.snap","vendor/map.min.js","src/app.js.map","tests/service_pb2.py"]
  })) for (const path of paths) assert.equal(fileRole(path),role,path);
});

test("file browser groups folders, reveals search matches, filters status and sorts unknown values last", async () => {
  const { browseFiles } = await import("./mods/markr/model.js");
  const files = [
    {path:"src/lib/a.ts", status:"M", add:1, delete:4, updated:90, created:10},
    {path:"src/b.ts",status:"A",add:8,delete:0,updated:70,created:70},
    {path:"test/c.ts",status:"D",add:0,delete:1},
    {path:"test/b.ts",old:"old/alias.ts",status:"R",add:0,delete:0,updated:50,created:20},
    {path:"icon.png",status:"M",binary:true}
  ];
  const paths = opts => browseFiles(files,opts).rows.map(r=>r.path);
  assert.deepEqual(paths({}),["src","src/lib","src/lib/a.ts","src/b.ts","test","test/b.ts","test/c.ts","icon.png"]);
  const closed = new Set(["src","test","src/lib"]);
  assert.deepEqual(paths({closed}),["src","test","icon.png"]);
  assert.deepEqual(paths({closed,query:"LiB/A"}),["src","src/lib","src/lib/a.ts"]);
  assert.deepEqual(paths({query:"alias",status:"R"}),["test","test/b.ts"]);
  assert.deepEqual(paths({status:"D"}),["test","test/c.ts"]);
  assert.deepEqual(paths({flat:true,sort:"lines"}),["src/b.ts","src/lib/a.ts","test/c.ts","test/b.ts","icon.png"]);
  assert.deepEqual(paths({flat:true,sort:"updated",reverse:true}).slice(0,3),["test/b.ts","src/b.ts","src/lib/a.ts"]);
  assert.deepEqual(paths({sort:"created",flat:true}).slice(0,3),["src/b.ts","test/b.ts","src/lib/a.ts"]);
  assert.equal(browseFiles(files,{status:"M"}).count,2);
  assert.deepEqual(paths({status:"M",query:"z"}),[]);
});

async function panelFixture(overrides = {}) {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const model = await import("./mods/markr/model.js");
  const markrUI = await import("./mods/markr/ui/index.js");
  const source = readFileSync(new URL("./mods/markr/main.js",import.meta.url),"utf8");
  const stored = new Map(), pending = [], requests = [];
  const input = () => {
    let value = "";
    const events={};
    return {on:(name,fn)=>events[name]=fn,emit:(name,event,cx)=>events[name]?.(event,cx),
      value:()=>value,set_value:v=>value=v,blur(){},focus(){}};
  };
  const host = { ...model, ...markrUI, uiSizes:markrUI.sizes, View:class {}, checking:()=>false, props:()=>null,
    InputState:{new:input}, TextareaState:{new:input},
    Select:{new:()=>overrides.div()},Popup:{new:()=>overrides.div()},
    VirtualListScrollHandle:{new:()=>({scroll_to_item(){}})},
    localStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},
    window:()=>({active:false,visible:true}), appHome:()=>"/sample",
    exec:async (_,args)=>{
      const req = JSON.parse(args.at(-1));
      requests.push(req);
      return {code:0,stdout:JSON.stringify(read(req))};
    }, ...overrides
  };
  const Panel = runInNewContext(source.slice(source.indexOf("const node =")).replace("export default class", "class") + "\nMarkr",host);
  const cx = {notify(){},timer:{every(){},after(){}},spawn:fn=>pending.push(fn(cx))};
  const settle = async () => { while (pending.length) await pending.shift(); };
  const open = () => {
    const p = new Panel();
    p.init({},cx);
    return p;
  };
  return {open, cx, settle, requests, stored};
}

test("WSL runs the helper from the Windows app home and keeps repository paths in Linux", async () => {
  const space={id:"s",active:true,folder:"/home/user/repo",tabs:[]};
  const host=String.raw`D:\My Tools\Herdr`, guest="/drives/d/My Tools/Herdr";
  const calls=[];
  const {open,cx,settle}=await panelFixture({
    window:()=>({platform:"windows",visible:true}),settings:()=>({wsl:"Ubuntu"}),
    spaces:()=>[space],agents:()=>[],panes:()=>[],terminals:()=>[],focused:()=>null,appHome:()=>host,
    exec:async(cmd,args)=>{
      calls.push([cmd,...args]);
      return cmd==="wslpath" ? {code:0,stdout:guest+"\n"} :
        {code:0,stdout:JSON.stringify({trees:[],repositories:[],missing:[],suggestions:[]})};
    }
  });
  const p=open();
  p.switchView(spaceContext(space,null,[],[],[]),cx);
  await settle();
  p.scan(cx,true);
  await settle();
  assert.equal(p.error,null);
  assert.deepEqual(calls[0],["wslpath","-u",host]);
  assert.equal(calls.length,3);
  for (const call of calls.slice(1)) {
    assert.deepEqual(call.slice(0,4),["python3","-I","-B",guest+"/mods/markr/review.py"]);
    assert.deepEqual(JSON.parse(call[4]).folders,[space.folder]);
  }
});

test("native hosts bypass wslpath and switching the WSL distribution or app home resets the cache",async()=>{
  const space={id:"s",active:true,tabs:[]},calls=[];
  let platform,wsl,host;
  const {open,cx,settle}=await panelFixture({
    window:()=>({platform,visible:true}),settings:()=>({wsl}),appHome:()=>host,
    spaces:()=>[space],agents:()=>[],panes:()=>[],terminals:()=>[],focused:()=>null,
    exec:async(cmd,args)=>{
      calls.push(cmd==="wslpath" ? args[1] : args[2]);
      return cmd==="wslpath" ? {code:0,stdout:"/mount/"+wsl+"\r\n"} :
        {code:0,stdout:'{"trees":[],"repositories":[],"missing":[],"suggestions":[]}'};
    }
  });
  const p=open();
  for ([platform,host,wsl] of [["linux","/app","Ubuntu"],["macos","/custom"],["windows","C:\\App"],
      ["windows","C:\\App","Ubuntu"],["windows","C:\\App","Debian"],["windows","D:\\App","Debian"]]) {
    p.switchView(spaceContext(space,null,[],[],[]),cx);
    await settle();
    assert.equal(p.error,null);
  }
  assert.deepEqual(calls,["/app/mods/markr/review.py","/custom/mods/markr/review.py","C:\\App/mods/markr/review.py",
    "C:\\App","/mount/Ubuntu/mods/markr/review.py","C:\\App","/mount/Debian/mods/markr/review.py",
    "D:\\App","/mount/Debian/mods/markr/review.py"]);
});

test("WSL retries a failed conversion and never passes a relative path to Python",async()=>{
  const space={id:"s",active:true,tabs:[]}, failures=[];
  let calls=0;
  const {open,cx,settle}=await panelFixture({
    window:()=>({platform:"windows",visible:true}),settings:()=>({wsl:"Ubuntu"}),
    spaces:()=>[space],agents:()=>[],panes:()=>[],terminals:()=>[],focused:()=>null,
    appHome:()=>"C:\\Herdr",exec:async cmd=>{
      if (cmd==="wslpath") {
        calls++;
        if (calls===1) throw new Error("raw command failure");
        return {code:0,stdout:calls===2?"relative":"/mnt/c/Herdr\n"};
      }
      return {code:0,stdout:'{"trees":[],"repositories":[],"missing":[],"suggestions":[]}'};
    }
  });
  const visit=()=>{
    const p=open();
    p.switchView(spaceContext(space,null,[],[],[]),cx);
    return p;
  };
  const a=visit(), b=visit();
  await settle();
  assert.equal(calls,1);
  failures.push(a.error,b.error);
  const c=visit();
  await settle();
  failures.push(c.error);
  for (const message of failures) assert.match(message,/wslpath/);
  const d=visit();
  await settle();
  assert.equal(d.error,null);
  assert.equal(calls,3);
});

test("helper failures identify the missing dependency without exposing stderr or retrying",async()=>{
  const space={id:"s",active:true,tabs:[]};
  for (const [failure,expected] of [
    [null,/python3/i],
    ["python3: can't open file 'private': [Errno 2] No such file",/review\.py/],
    ["ModuleNotFoundError: No module named '_sqlite3'",/SQLite/],
    ["unrelated error",/Markr helper/]
  ]) {
    let runs=0;
    const {open,cx,settle}=await panelFixture({
      spaces:()=>[space],agents:()=>[],panes:()=>[],terminals:()=>[],focused:()=>null,
      exec:async()=>{
        runs++;
        if (!failure) throw new Error("cannot run python3: private");
        return {code:1,stderr:failure+" private"};
      }
    });
    const p=open();
    p.switchView(spaceContext(space,null,[],[],[]),cx);
    await settle();
    assert.match(p.error,expected);
    assert.doesNotMatch(p.error,/private/);
    assert.equal(runs,1);
  }
});

test("generated changes fold into a summary in tree and list views without reducing totals",async()=>{
  const {open}=await panelFixture();
  const p=open();
  const files=[
    {path:"api.ts",status:"A",add:9,delete:0},
    {path:"package-lock.json",status:"M",add:12,delete:1},
    {path:"dist/api.js",status:"D",add:0,delete:13},
    {path:"dist/icon.png",status:"A",binary:true}
  ];
  p.tree={root:"/test",files};
  for (const flat of [false,true]) {
    p.fileOptions({flat,generatedOpen:false,query:"",role:null,status:null});
    const index=p.browser();
    assert.equal(index.count,4);
    assert.equal(index.total,4);
    assert.equal(index.done.size,0);
    assert.equal(index.roles.get("generated"),3);
    assert.equal(index.rows.length,2);
    assert.equal(index.rows[0].role,"source");
    const group=index.rows[1];
    assert.equal(group.closed,true);
    assert.equal(group.count,3);
    assert.deepEqual(group.generated,{added:12,removed:14,unknown:1});
    p.fileOptions({generatedOpen:true,sort:"lines"});
    assert.deepEqual(p.browser().rows.slice(2).map(r=>r.path),["dist/api.js","package-lock.json","dist/icon.png"]);
    p.fileOptions({generatedOpen:false,query:"LOCK"});
    assert.equal(p.browser().rows.find(r=>r.file).path,"package-lock.json");
    p.fileOptions({query:"",role:"generated",status:"M"});
    assert.equal(p.browser().rows[0].file,files[1]);
    p.fileOptions({status:null,role:"source"});
    assert.equal(p.browser().count,1);
    assert.equal(p.browser().total,4);
  }
});

test("browser combines tree, list, status and search without changing review totals", async () => {
  const ui = await panelFixture();
  const open = () => {
    const p = ui.open();
    p.tree = {root:"/test",files:[{path:"a/b",status:"A"},{path:"a/c",status:"M"}]};
    return p;
  };
  const p = open();
  assert.equal(p.browser().rows.length,3);
  assert.equal(p.browser(),p.browser());
  p.fileOptions({collapsed:true});
  assert.equal(p.browser().rows.length,1);
  assert.equal(open().browser().rows.length,1);
  p.fileOptions({query:"b",status:"A"});
  assert.equal(p.browser().rows.length,2);
  p.fileOptions({flat:true});
  assert.deepEqual(p.browser().rows.map(r=>r.path),["a/b"]);
  assert.equal(open().browser().count,2);
  assert.equal(p.tree.files.length,2);
});

test("ignored paths load only on request, persist as an option and never leak between views",async()=>{
  const requests=[];
  const {open,cx,settle}=await panelFixture({exec:async (_,args)=>{
    const req=JSON.parse(args.at(-1));
    requests.push(req);
    return {code:0,stdout:JSON.stringify({ignored:["local.tmp","tracked.tmp"].map(path=>
      ({path,old:path,status:"!",untracked:true,stamp:["!",0]}))})};
  }});
  const p=open(),tree={branch:"main",root:"/repo",files:[{path:"tracked.tmp",status:"M"}]};
  p.selectTree(tree,cx);
  assert.equal(requests.length,0);
  p.fileOptions({showIgnored:true});
  p.loadIgnored(cx);
  assert.equal(p.browser().count,1);
  await settle();
  assert.equal(open().filter.showIgnored,true);
  assert.equal(p.browser().count,2);
  assert.equal(tree.files.length,1);
  p.fileOptions({progress:"todo"});
  assert.equal(p.browser().count,1);
  p.fileOptions({progress:null});
  p.tool="files";
  p.picker.set_value("local");
  assert.equal(p.choices()[0].file.status,"!");
  p.fileOptions({status:"!",query:"local"});
  assert.equal(p.browser().count,1);
  p.fileOptions({patterns:"*.tmp"});
  assert.equal(p.browser().count,0);
  p.fileOptions({showHidden:true});
  assert.equal(p.browser().count,1);
  p.file=p.choices()[0].file;
  p.loadIgnored(cx);
  p.fileOptions({showIgnored:false});
  p.loadIgnored(cx);
  await settle();
  assert.equal(p.file,null);
  assert.equal(p.filter.status,null);
  assert.equal(p.choices().length,0);
  assert.equal(open().filter.showIgnored,false);
  p.fileOptions({showIgnored:true});
  p.selectTree(tree,cx);
  p.selectTree({...tree,kind:"feedback"},cx);
  await settle();
  assert.equal(p.ignored,null);
  assert.equal(requests.length,3);
  assert.ok(requests.every(r=>r.action==="ignored"));
});

test("worktrees report creation and commit times without walking files for size", t => {
  const {root, git, write} = fixture(t);
  write("demo.md","one\n");
  git("add", ".");
  git("commit","-qm","init");
  const child = join(root,"draft");
  git("worktree","add","-q","--detach",child);
  const old = Number(git("show","-s","--format=%ct","HEAD")) * 1000;
  const {repositories:[repo]} = read({action:"scan",folders:[root],bases:[],changed:[]});
  for (const w of repo.worktrees) {
    assert.equal(w.updated,old);
    assert.equal(w.created,process.platform === "darwin" ? Math.trunc(statSync(w.root).birthtimeMs) : null);
    assert.equal(w.bytes,undefined);
    assert.equal(w.modified,undefined);
  }
  assert.equal(repo.worktrees.length,2);
});

test("on-demand measurement skips sibling worktrees, private paths and symlink targets", t => {
  const {root, parent, git, write} = fixture(t);
  write("demo.md","one\n");
  git("add", ".");
  git("commit","-qm","init");
  const child = join(root,"draft");
  git("worktree","add","-q","--detach",child);
  const measure = path => read({action:"measure",root:path});
  const data = "a".repeat(8192);
  mkdirSync(join(root,"docs"));
  write("docs/file",data);
  const first = measure(root);
  assert.ok(first.bytes >= statSync(join(root,"docs/file")).blocks * 512);
  assert.equal(first.modified, Math.trunc(statSync(join(root,"docs/file")).mtimeMs));
  assert.equal(first.partial,false);
  writeFileSync(join(child,"big"),data.repeat(8));
  mkdirSync(join(root,".ssh"));
  write(".ssh/ignored",data.repeat(8));
  symlinkSync(join(root,".ssh"),join(root,"link"));
  const next = measure(root);
  assert.equal(next.modified,first.modified);
  assert.ok(next.bytes < first.bytes + data.length);
  assert.ok(measure(child).bytes > first.bytes);
  assert.ok(measure(parent).error);
});

test("worktree table measures only on request, reuses sizes and sorts unknown values last", async () => {
  const calls = [];
  const {open,cx,settle} = await panelFixture({exec:async (_,args)=>{
    const req = JSON.parse(args.at(-1));
    calls.push(req.root);
    return {code:0,stdout:JSON.stringify({bytes:req.root === "/a" ? 5 : 20,modified:20})};
  }});
  const p = open();
  p.mode = "worktrees";
  const rows = [{root:"/a",branch:"a",updated:10},{root:"/b",branch:"b",updated:20}];
  const order = () => Array.from(p.tableRows(rows),w=>w.root);
  p.tableSort = {field:"updated",descending:true};
  assert.deepEqual(order(),["/b","/a"]);
  assert.deepEqual(calls,[]);
  p.measure(cx,rows);
  await settle();
  p.measure(cx,rows);
  await settle();
  assert.deepEqual(calls,["/a","/b"]);
  rows.push({root:"/c",branch:"c"});
  p.tableSort = {field:"bytes",descending:true};
  assert.deepEqual(order(),["/b","/a","/c"]);
  p.tableSort.descending = false;
  assert.deepEqual(order(),["/a","/b","/c"]);
  p.measure(cx,rows,true);
  p.mode = null;
  await settle();
  assert.equal(calls.length,3);
});

test("Space switching restores the selected checkout, Markdown mode and private draft only in its original branch", async () => {
  const space = {id:"a",active:true,folder:"/sample",tabs:[]};
  const hosts = {spaces:()=>[space],agents:()=>[],focused:()=>null,terminals:()=>[],panes:()=>[],
    theme:()=>({surface:"#000",foreground:"#eee",muted:"#ccc",raised:"#111",accent:"#def"})};
  let branch = "topic", v = 1;
  const {open,cx,settle,stored} = await panelFixture({...hosts,exec:async (_,args)=>{
    const req = JSON.parse(args.at(-1));
    if (req.action === "preview") return {code:0,stdout:JSON.stringify({text:"Plan text"})};
    const tree = {root:"/sample",branch:"main",folders:["/sample"],files:[]};
    const linked = {root:"/linked",branch,folders:[],files:[{path:"plan.md",stamp:[branch,v]}]};
    const trees = req.selected === "/linked" ? [tree,linked] : [tree];
    return {code:0,stdout:JSON.stringify({trees,repositories:[],missing:[],suggestions:[]})};
  }});
  const p = open();
  async function visit(id) {
    space.id = id;
    p.switchView(spaceContext(space,null,[],[],[]),cx);
    await settle();
    assert.equal(p.error,null);
  }
  await visit("a");
  p.scan(cx,true,false,"/linked");
  await settle();
  p.open(p.tree.files[0],cx,true);
  await settle();
  p.compose(fileNote(),cx);
  p.comment.set_value("do not send");
  await visit("b");
  assert.equal(p.file,null);
  assert.ok(!p.edit);
  await visit("a");
  assert.equal(p.tree.root,"/linked");
  assert.equal(p.file.path,"plan.md");
  assert.equal(p.markdown,true);
  assert.equal(p.edit.path,"plan.md");
  assert.equal(p.comment.value(),"do not send");
  assert.equal(p.outgoing().length,0);
  assert.equal(stored.size,1);
  assert.ok(stored.has("draft:"+p.scope));
  await visit("b");
  branch = "different";
  await visit("a");
  assert.ok(!p.edit);
  assert.equal(p.file,null);
  await visit("b");
  branch = "topic";
  v++;
  await visit("a");
  assert.equal(p.edit.path,"plan.md");
  assert.equal(p.draftChanged,true);
  assert.equal(p.comment.value(),"do not send");
  p.finish(false,cx);
  assert.equal(stored.has("draft:"+p.scope),false);
  await visit("b");
  await visit("a");
  assert.ok(!p.edit);
  assert.equal(p.file.path,"plan.md");
});

test("live previews survive unrelated edits and replace the active file in place", async () => {
  let calls=0, jumps=0;
  const {open,cx,settle}=await panelFixture({exec:async()=>({code:0,stdout:JSON.stringify({patch:"@@ -1 +1 @@\n-old\n+new "+(++calls)})})});
  const p=open(), a={path:"a.js",stamp:["M",1]}, b={path:"src/b.js",stamp:["M",2]};
  const tree={root:"/sample",branch:"draft",head:"1",fork:"a",files:[a,b]};
  p.selectTree(tree,cx);
  p.scroll.scroll_to_item=()=>jumps++;
  for(const f of [a,b]) {p.open(f,cx);await settle();}
  p.invalidate(tree.root,["/sample/src/other.js"]);
  p.dirty.add(tree.root);
  p.open(a,cx);
  await settle();
  assert.equal(calls,2);
  assert.equal(p.rows.at(-1).text,"new 1");
  p.invalidate(tree.root,["/sample/a.js"]);
  p.dirty.clear();
  const next={...a,stamp:["M",3]}, old=p.preview;
  p.selectTree({...tree,files:[next,b]},cx,false);
  assert.equal(p.preview,old);
  assert.equal(p.loading,true);
  await settle();
  assert.equal(p.rows.at(-1).text,"new 3");
  assert.equal(jumps,3);
  p.open(b,cx);
  await settle();
  assert.equal(calls,3);
  p.invalidate(tree.root,["/sample/src"]);
  p.open(b,cx);
  await settle();
  assert.equal(calls,4);
});

test("stable non-text previews are reusable, read failures and invalidated changes retry",async()=>{
  let calls=0;
  const {open,cx,settle}=await panelFixture({exec:async(_,args)=>{
    calls++;
    const {file}=JSON.parse(args.at(-1));
    return {code:0,stdout:JSON.stringify(file.path==="a.pdf" ? {error:"Binary file. No text preview."} : {error:"Read failed"})};
  }});
  const p=open(),a={path:"a.pdf",stamp:["M",1]},b={path:"b.md",stamp:["M",2]};
  p.tree={root:"/sample",branch:"draft",head:"1",fork:"a",files:[a,b]};
  for (const f of [a,b,a,b]) {p.open(f,cx);await settle();}
  assert.equal(calls,3);
  assert.equal(p.preview.error,"Read failed");
  p.invalidate("/sample",["/sample/a.pdf"]);
  p.open(a,cx);
  await settle();
  assert.equal(calls,4);
  assert.match(p.preview.error,/Binary/);
});

test("unchanged previews reuse memory within a review, invalidation and base changes force reads", async () => {
  let calls = 0;
  const {open,cx,settle,stored} = await panelFixture({exec:async () => {
    calls++;
    return {code:0,stdout:JSON.stringify({patch:"@@ -1 +1 @@\n-old\n+new "+calls})};
  }});
  const p = open();
  const a = {path:"a.js",stamp:["M",1]}, b = {path:"b.js",stamp:["M",2]};
  p.scope = "a";
  p.tree = {root:"/sample",branch:"draft",head:"1",fork:"a",files:[a,b]};
  const visit = async f => { p.open(f,cx); await settle(); };
  await visit(a);
  await visit(b);
  await visit(a);
  assert.equal(calls,2);
  assert.equal(p.rows.at(-1).text,"new 1");
  await visit({...a,stamp:["M",3]});
  assert.equal(calls,3);
  p.tree.fork = "b";
  await visit(a);
  assert.equal(calls,4);
  p.invalidate("/sample");
  await visit(a);
  assert.equal(calls,5);
  p.scope = "other-space";
  await visit(a);
  assert.equal(calls,6);
  assert.equal(stored.size,0);
  for (let i=0;i<32;i++) await visit({...a,path:i+".js"});
  await visit(a);
  assert.equal(calls,39);
});

test("returning to a Space immediately shows only its cached worktrees while Git validates them", async () => {
  const space = {id:"a",active:true,folder:"/sample",tabs:[]};
  const hosts = {spaces:()=>[space],agents:()=>[],focused:()=>null,terminals:()=>[],panes:()=>[]};
  let rev = "first";
  const {open,cx,settle} = await panelFixture({...hosts,exec:async () => {
    const root = "/" + space.id;
    const tree = {root,branch:rev,files:[],folders:["/sample"]};
    const repositories = [{root,worktrees:[{root,branch:rev}]}];
    return {code:0,stdout:JSON.stringify({trees:[tree],repositories,missing:[],suggestions:[]})};
  }});
  const p = open();
  function visit(id) {
    space.id = id;
    p.switchView(spaceContext(space,null,[],[],[]),cx);
  }
  visit("a");
  await settle();
  visit("b");
  assert.deepEqual(Array.from(p.repositories),[]);
  await settle();
  rev = "second";
  visit("a");
  assert.equal(p.repositories[0]?.root,"/a");
  assert.equal(p.repositories[0].worktrees[0].branch,"first");
  assert.equal(p.busy,true);
  assert.equal(p.file,null);
  await settle();
  assert.equal(p.repositories[0].worktrees[0].branch,"second");
  visit("b");
  await settle();
  space.folder = "/different";
  visit("a");
  assert.equal(p.repositories.length,0);
  await settle();
});

test("unborn branch and protected paths", t => {
  const { root, git, write } = fixture(t);
  write("staged.md", "draft");
  git("add", "staged.md");
  write("notes.md", "not staged");
  const [a] = scan([root]);
  assert.equal(a.error, undefined);
  assert.equal(a.files.length, 2);
  assert.equal(show(a, "staged.md").text, "draft");
  for (const path of ["../private.md", ".env", ".ssh/file.md"]) {
    assert.ok(read({action: "preview", root, file: { path, old: path }, plan: true}).error);
  }
});

import { diffRows, feedback, fileNote, lineAnchor, locate, locateLines, markdownAnchor, scopeKey, spaceContext,
  stamps, totals, watched } from "./mods/markr/model.js";

test("standalone patches scope navigation and clicks to one file",async()=>{
  const {open,cx}=await panelFixture();
  for (const same of [true,false]) {
    const p=open();
    const patch=["first.js","second.js"].map((file,i)=>
      "diff --git a/"+file+" b/"+file+"\n--- a/"+file+"\n+++ b/"+file+"\n@@ -1 +1 @@\n-before\n+"+(same?"same":"result"+i)+"\n").join("");
    const rows=diffRows({patch,standalone:true});
    const [first,second]=rows.flatMap((r,i)=>r.kind==="+"?[i]:[]);
    let jumped;
    const anchor=lineAnchor(rows,second);
    const note={id:"target",path:"example.patch",anchor};
    Object.assign(p,{rows,notes:[note],tree:{patch:true},file:{path:note.path},thread:note.id,jump:i=>jumped=i});
    p.revealThread();
    assert.equal(jumped,second);
    assert.match(anchor.label,/second\.js/);
    p.thread=null;
    const active=[{a:p.linePosition(anchor),n:note}];
    p.diffClick({left:first},false,cx,active);
    assert.equal(p.thread,null);
    assert.match(p.edit.anchor.label,/first\.js/);
    p.finish(false,cx);
    p.diffClick({left:second},false,cx,active);
    assert.equal(p.thread,note.id);
  }
});

test("standalone unified patches keep file sections and header-like hunk lines separate", () => {
  const patch=[
    "--- first.js\told", "+++ first.js\tnew", "@@ -1 +1 @@", "--- content", "+++ content",
    "--- second.js\told", "+++ second.js\tnew", "@@ -1 +1 @@", "-before", "+after",
    "--- removed.js", "+++ /dev/null", "@@ -4 +0,0 @@", "-gone", "",
  ].join("\r\n");
  const rows=diffRows({patch,standalone:true});
  const changed=rows.flatMap((r,i)=>r.kind==="@"?[]:[i]);
  assert.deepEqual(changed.map(i=>rows[i].text),["-- content","++ content","before","after","gone"]);
  assert.deepEqual(changed.map(i=>rows[i].section),[1,1,2,2,3]);
  assert.equal(lineAnchor(rows,changed[4]).label,'File 3 "removed.js" / old L4');
  const moved=diffRows({patch:patch.replace("@@ -1 +1 @@\r\n-before","@@ -3 +3 @@\r\n-before"),standalone:true});
  assert.equal(locateLines(moved,lineAnchor(rows,changed[3]))?.label,'File 2 "second.js" / new L3');
});

test("diff comments distinguish deletions and context across hunks", () => {
  const rows = diffRows({patch: "--- a/x\n+++ b/x\n@@ -4,2 +4,3 @@\n-before\n+after\n+also\n end\n@@ -18 +19 @@\n-x\n+y\n"});
  assert.equal(lineAnchor(rows, 1).label, "old L4");
  assert.equal(lineAnchor(rows, 3, 2).label, "new L4-5");
  assert.equal(lineAnchor(rows, 2, 4).quote, "after\nalso\nend");
  assert.equal(lineAnchor(rows, 4, 6), null);
  assert.equal(lineAnchor(rows, 1, 2), null);
  assert.equal(lineAnchor(rows, 7).from, 19);
  const anchor = lineAnchor(rows, 2, 3);
  const moved = diffRows({patch:"@@ -4 +4,3 @@\n+rewrite\n+after\n+also\n"});
  assert.equal(locateLines(moved,anchor).label,"new L5-6");
  assert.equal(locateLines(moved.slice(0,3),anchor),null);
  assert.equal(locateLines([...moved,...moved],anchor),null);
  assert.equal(locateLines(rows,lineAnchor(rows,1)).side,"old");
  assert.equal(diffRows({ added:true, text:"one\ntwo\n" }).length, 3);
});

test("long selections stay anchored without sharing more than the quoted excerpt", () => {
  for (const n of [2000,2001,3000,64000]) {
    const text="X".repeat(n-1)+"!";
    const anchor=markdownAnchor(text,{range:{start:0,end:n}});
    assert.ok(anchor.quote.length<=2000);
    assert.equal(locate(text,anchor)?.end,n);
    assert.equal(locate("Moved\n"+text,anchor)?.from,2);
    assert.equal(locate(text.slice(0,-1)+"?",anchor),null);
    const rows=diffRows({added:true,text:text+"\nend"});
    for (const end of [1,2]) {
      const line=lineAnchor(rows,1,end);
      assert.ok(line.quote.length<=2000);
      assert.equal(locateLines(rows,line)?.to,end);
      assert.equal(locateLines(diffRows({added:true,text:"start\n"+text+"\nend"}),line)?.from,2);
      assert.equal(locateLines(diffRows({added:true,text:text.slice(0,-1)+"?\nend"}),line),null);
    }
  }
});

test("long diff anchors find a unique move among repeated lines without rereading each range", () => {
  const repeated="same line\n".repeat(500);
  const quote=repeated+"only here\n"+repeated;
  const anchor=lineAnchor(diffRows({added:true,text:quote}),1,1001);
  const moved=diffRows({added:true,text:repeated+quote+repeated});
  let reads=0;
  for (const row of moved) {
    const text=row.text;
    Object.defineProperty(row,"text",{get() {reads++;return text;}});
  }
  assert.equal(locateLines(moved,anchor)?.from,501);
  assert.ok(reads<=moved.length*6,`Read ${reads} texts for ${moved.length} rows`);
  assert.equal(locateLines(diffRows({added:true,text:repeated+quote+quote}),anchor),null);
  assert.equal(locateLines(diffRows({added:true,text:quote+quote}),anchor),anchor);
});

test("Markdown retains source offsets and matches only a unique moved quote", () => {
  const text = "# A 📌\n\nChoose **B**.\nNext.\n", start = text.indexOf("Choose");
  const a = markdownAnchor(text, { range: { start, end:text.length } });
  assert.equal(a.label, "new L3-4");
  assert.equal(a.quote, "Choose **B**.\nNext.\n");
  assert.equal(locate("Extra line\n" + text, a).from, 4);
  assert.equal(locate("Extra line\n" + text + text, a), null);
  assert.equal(locate("Rewritten", a), null);
  assert.equal(markdownAnchor("a a", { text:"a" }), null);
});

test("Space and session scope exclude other Spaces and remote terminals", () => {
  const space = { id:"s1", folder:"/one", tabs:[{id:"tab"}] };
  const ctx = spaceContext(space, {space:"s1",terminal:"t2",cwd:"/two"},
    [{tab:"tab",terminal:"t2",cwd:"/two"}, {tab:"other",terminal:"t3",cwd:"/three"}],
    [{address:"t4",space:"s1"}, {address:"away/t5",space:"s1"}, {address:"t6",space:"s2"}],
    [{address:"t4",foreground:{cwd:"/four"}}]);
  assert.deepEqual(ctx.folders, ["/two","/four","/one"]);
  assert.equal(ctx.agents.length, 1);
  assert.equal(spaceContext({...space,machine:"remote"}), null);
  const a = {path:"a", add:1, delete:0, stamp:[1]}, b = {path:"b", add:null, delete:null, stamp:[2]};
  assert.deepEqual(watched([a,b], stamps([a])), [b]);
  assert.deepEqual(totals([a,b]), {added:1,removed:0,unknown:1});
  assert.notEqual(scopeKey("s1", {root:"a",branch:"b"}), scopeKey("s1", {root:"a",branch:"c"}));
});

test("prefer current pane foreground over stale launch and Space folders", () => {
  const c = spaceContext({id:"s",folder:"/start",tabs:[{id:"tab",active:true}]},null,
    [{tab:"tab",terminal:"t2",cwd:"/old",focused:true}],[],
    [{address:"t2",foreground:{cwd:"/live"},cwd:"/start"}]);
  assert.deepEqual(c.folders, ["/live","/start"]);
  assert.equal(c.terminal, "t2");
});

test("handoff selects only an installed Markr skill and matching launcher", async t=>{
  const {parent}=fixture(t);
  const {copyFileSync,chmodSync}=await import("node:fs");
  const bin=join(parent,".local","bin"), mod=join(parent,"mods","markr");
  mkdirSync(bin,{recursive:true});
  mkdirSync(mod,{recursive:true});
  const helper=join(mod,"review.py");
  copyFileSync(script,helper);
  chmodSync(helper,0o700);
  const mode=(recipient,path=bin)=>JSON.parse(execFileSync("python3",["-I","-B","-c",
    'import runpy,sys,os;p=sys.argv.pop(1);m=runpy.run_path(p);base=sys.argv.pop(1);m["Path"].home=classmethod(lambda cls:cls(base));os.environ["PATH"]=sys.argv.pop(1);m["main"]()',
    helper,parent,path,JSON.stringify({action:"threads",recipient,scope:"demo",share:[{id:"one",body:"test"}]})],
    {encoding:"utf8"})).replyMode;
  assert.equal(mode("codex"),"bundled");
  symlinkSync(helper,join(bin,"markr"));
  assert.equal(mode("codex"),"cli");
  const skill=join(parent,".agents","skills","markr");
  mkdirSync(skill,{recursive:true});
  writeFileSync(join(skill,"SKILL.md"),"---\nname: markr\n---\n");
  assert.equal(mode("codex"),"skill");
  assert.equal(mode("claude-code"),"cli");
  assert.equal(mode(null),"cli");
  const claude=join(parent,".claude","skills");
  mkdirSync(claude,{recursive:true});
  symlinkSync(skill,join(claude,"markr"));
  assert.equal(mode("claude-code"),"skill");
  assert.equal(mode("claude"),"skill");
  assert.equal(mode("unknown"),"cli");
  assert.equal(mode(null,"/bin"),"local");
  symlinkSync("/bin/false",join(parent,"markr"));
  assert.equal(mode("other",parent),"local");
});

test("the inspector reveals agent findings explicitly, walks the diff and flags stale quotes",async()=>{
  const tree={root:"/repo",branch:"main",head:"abc",fork:"abc",files:[{path:"a.js"},{path:"dist/b.js"}]};
  const items=tree.files.map(({path},i)=>({id:"finding-"+i,path,created:123,body:"Check "+path,
    anchor:{kind:"lines",side:"new",from:1,to:1,label:"new L1",quote:"after"}}));
  const clicks={},labels=[],lists={},tracked=[];
  const el=()=>new Proxy({},{
    get:(node,k,chain)=>(...args)=>{
      if (k==="when" && args[0]) args[1](chain);
      if (k==="id") node.id=args[0];
      if (k==="track_focus") tracked.push([node.id,args[0]]);
      if (k==="on_click") clicks[node.id]=args[0];
      if (k==="child" && typeof args[0]==="string") labels.push(args[0]);
      return chain;
    }
  });
  const {open,cx,settle}=await panelFixture({div:el,h_flex:el,v_flex:el,svg:el,Input:{new:el},settings:()=>({}),
    Scrollbar:{vertical:el},v_virtual_list:(id,count,keyHeight,key,render)=>{
      render({start:0,end:count});
      const list={size_full:()=>list,track_scroll:()=>list,on_item_click:click=>{lists[id]=click;return el();}};
      return list;
    },exec:async(_,args)=>{
      const req=JSON.parse(args.at(-1));
      const data=req.findings?{findings:items}:{patch:req.file.path==="a.js"?
        "@@ -1 +1 @@\n-before\n+after":"@@ -1,2 +1,2 @@\n after\n-before\n+changed"};
      return {code:0,stdout:JSON.stringify(data)};
    }});
  cx.focus_handle=()=>({focus(){}});
  const p=open(),t=new Proxy({},{get:()=>"#888888"});
  p.space="s";p.width=1040;p.height=700;
  p.selectTree(tree,cx);
  p.filtersOpen=true;
  const render=()=>{labels.length=0;p.ui().reviewView.render(p,t,cx);};
  render();
  assert.ok(tracked.some(([id,handle])=>id==="file-role-trigger" && handle===p.triggerFocus));
  assert.ok(labels.includes("Findings"));
  assert.ok(!labels.includes("Check a.js"));
  assert.ok(labels.includes("Generated"));
  lists.paths("1",cx);
  render();
  assert.ok(labels.includes("dist/b.js"));
  clicks.findings({},cx);await settle();render();
  assert.equal(p.inspectorOpen,true);
  assert.equal(p.inspectorTab,"findings");
  assert.ok(labels.includes("Check a.js"));
  clicks["finding-row-0"]({},cx);await settle();render();
  assert.ok(labels.includes("Next"));
  clicks["finding-next"]({},cx);await settle();render();
  assert.equal(p.file.path,"dist/b.js");
  assert.ok(labels.includes("Original line changed"));
  assert.equal(p.cursor,-1);
  clicks["finding-prev"]({},cx);await settle();render();
  assert.equal(p.file.path,"a.js");
  assert.equal(p.rows[p.cursor].text,"after");
  clicks["hide-findings"]({},cx);render();
  assert.equal(p.inspectorOpen,false);
  assert.ok(!labels.includes("Check a.js"));
});

test("agent findings stay hidden until requested and navigate without entering the outgoing review",async()=>{
  const tree={root:"/repo",branch:"main",head:"abc",fork:"abc",files:[{path:"a.js"},{path:"dist/b.js"}]};
  const list=tree.files.map(({path},i)=>({id:"finding-"+i,path,body:"Review "+path,
    anchor:{kind:"lines",side:"new",from:1,to:1,label:"new L1",quote:"after"}}));
  const calls=[];
  const {open,cx,settle}=await panelFixture({exec:async(_,args)=>{
    const req=JSON.parse(args.at(-1));
    calls.push(req);
    if (req.action==="preview") return {code:0,stdout:JSON.stringify({patch:"@@ -1 +1 @@\n-before\n+after"})};
    return {code:0,stdout:JSON.stringify({threads:{},findings:list.filter(n=>n.id!==req.dismiss)})};
  }});
  const p=open();
  p.space="s";
  p.selectTree(tree,cx);
  await settle();
  assert.equal(calls.length,0);
  assert.ok(!p.findings);
  p.toggleFindings(cx);
  await settle();
  assert.equal(calls[0].scope,scopeKey("s",tree));
  assert.deepEqual(calls[0].findings,{head:"abc",fork:"abc"});
  assert.equal(p.file,null);
  assert.equal(p.findings.items.length,2);
  p.visitFinding(list[0].id,cx);
  await settle();
  assert.equal(p.file.path,"a.js");
  assert.equal(p.rows[p.cursor].text,"after");
  assert.equal(p.thread,list[0].id);
  assert.equal(p.outgoing().length,0);
  assert.equal(p.notes.length,0);
  p.visitFinding(list[1].id,cx);
  await settle();
  assert.equal(p.file.path,"dist/b.js");
  assert.equal(p.rows[p.cursor].text,"after");
  p.loadFindings(cx,list[1].id);
  await settle();
  assert.equal(p.findings.items.length,1);
  assert.equal(p.thread,null);
  p.visitFinding(list[0].id,cx);
  await settle();
  p.toggleFindings(cx);
  assert.ok(!p.findings);
  assert.equal(p.thread,null);
  assert.equal(p.file.path,"a.js");
});

test("open findings refresh with the mailbox, and switching bases discards a late response",async()=>{
  const tree={root:"/repo",branch:"main",head:"abc",fork:"abc",files:[]};
  let release,tick,requests=0;
  const {open,cx,settle}=await panelFixture({window:()=>({visible:true,active:true}),exec:async()=>{
    requests++;
    if (requests===2) await new Promise(resolve=>{release=resolve;});
    return {code:0,stdout:'{"findings":[{"id":"finding-one"}]}'};
  }});
  cx.timer.every=(_,f)=>{tick=f;};
  const p=open();
  p.space="s";
  p.selectTree(tree,cx);
  p.toggleFindings(cx);
  await settle();
  p.mailDirty=true;
  tick(cx);
  assert.equal(requests,2);
  p.selectTree({...tree,fork:"other"},cx);
  release();
  await settle();
  assert.ok(!p.findings);
  p.mailDirty=true;
  tick(cx);
  await settle();
  assert.equal(requests,2);
});

test("filing a finding does not read other untracked files",t=>{
  const {root,write}=fixture(t);
  write("unrelated.txt","not part of this review");
  write("code.js","changed");
  const check=[
    "import runpy,sys",
    "mod=runpy.run_path(sys.argv[1])",
    "def guard(event,args):",
    "    if event=='open' and str(args[0]).endswith('unrelated.txt'): raise AssertionError(args[0])",
    "sys.addaudithook(guard)",
    "mod['add_finding'].__globals__['threads']=lambda request: request",
    "mod['add_finding'](['--space','s','code.js','1','Check this.'])"
  ];
  execFileSync("python3",["-I","-B","-c",check.join("\n"),script],{cwd:root,stdio:"pipe"});
});

test("a local agent can add a finding from its own Herdr Space without a thread or explicit ID",async t=>{
  const {root,write,parent}=fixture(t);
  write("test.md","Verify the output.\n");
  const submit=space=>execFileSync("python3",["-I","-B","-c",[
    "import json,os,runpy,sys,subprocess",
    "p=sys.argv.pop(1);m=runpy.run_path(p)",
    "m['main'].__globals__['DATA']=m['Path'](sys.argv.pop(1))",
    "space=sys.argv.pop(1);os.environ['HC_TERMINAL_ID']='t42'",
    "def get(args, **opts):",
    "    assert args==['hc','get','--json','t42']",
    "    return json.dumps({'address':'t42','labels':{'herdr.space':space}})",
    "subprocess.check_output=get",
    "m['main']()"
  ].join("\n"),script,join(parent,"db"),space,"finding","test.md","1","Show the expected output."],
    {cwd:root,stdio:"pipe",encoding:"utf8"});
  assert.equal(JSON.parse(submit("here")).ok,true);
  assert.throws(()=>submit(""),/--space/);
});

test("markr finding starts an independent review on a changed line in the selected Space and worktree",async t=>{
  const {root,git,write,parent}=fixture(t);
  const {copyFileSync,chmodSync}=await import("node:fs");
  const mod=join(parent,"mods","markr"),helper=join(mod,"review.py"),cli=join(parent,"markr");
  mkdirSync(mod,{recursive:true});
  copyFileSync(script,helper);
  chmodSync(helper,0o700);
  symlinkSync(helper,cli);
  const add=(...args)=>JSON.parse(execFileSync(cli,["finding","--space","s",...args],
    {cwd:root,stdio:"pipe",encoding:"utf8"}));
  write("demo.ts","before\nsame\n");
  git("add",".");git("commit","-qm","baseline");
  write("demo.ts","after\nsame\n");
  const tree=scan([root])[0],scope=scopeKey("s",tree);
  const get=(extra={})=>JSON.parse(execFileSync("python3",["-I","-B",helper,JSON.stringify({
    action:"threads",scope,findings:{head:tree.head,fork:tree.fork},...extra})],{encoding:"utf8"}));
  const one=add("demo.ts","1","Check this change.");
  assert.equal(one.ok,true);
  const result=get();
  assert.deepEqual(result.threads,{});
  assert.equal(result.findings.length,1);
  assert.equal(result.findings[0].id,one.id);
  assert.equal(result.findings[0].body,"Check this change.");
  assert.deepEqual(result.findings[0].anchor,{kind:"lines",side:"new",from:1,to:1,label:"new L1",quote:"after"});
  assert.deepEqual(get({scope:scopeKey("s2",tree)}).findings,[]);
  assert.deepEqual(get({scope:scopeKey("s",{...tree,branch:"other"})}).findings,[]);
  assert.deepEqual(get({findings:{head:"other",fork:tree.fork}}).findings,[]);
  assert.deepEqual(get({findings:{head:tree.head,fork:"other"}}).findings,[]);
  assert.equal(add("demo.ts","1","Check this change.").id,one.id);
  add("--old","demo.ts","1","Explain the removal.");
  write("new.md","untracked\nnew text\n");
  add("new.md","2","Clarify this plan.");
  const found=get().findings;
  assert.deepEqual(found.map(f=>f.anchor.quote),["after","before","new text"]);
  assert.equal(found[1].anchor.side,"old");
  write(".env","do not include");
  git("add",".env");
  symlinkSync("demo.ts",join(root,"link"));
  for (const [file,line] of [["demo.ts",2],["demo.ts",10],["new.md",0],[".env",1],["link",1],["../demo.ts",1]]) {
    assert.throws(()=>add(file,String(line),"wrong"),{status:1});
  }
  assert.equal(get().findings.length,3);
  assert.equal(get({dismiss:one.id}).findings.length,2);
  assert.deepEqual(get().findings.map(f=>f.id),found.slice(1).map(f=>f.id));
});

test("markr CLI replies to a shared note without exposing the internal request interface", async t => {
  const {parent,root} = fixture(t);
  const {copyFileSync,chmodSync}=await import("node:fs");
  const mod=join(parent,"mods","markr"), bin=join(parent,"bin");
  mkdirSync(mod,{recursive:true});
  mkdirSync(bin);
  const helper=join(mod,"review.py");
  copyFileSync(script,helper);
  chmodSync(helper,0o700);
  symlinkSync(helper,join(bin,"markr"));
  const invoke=(...args)=>execFileSync("markr",args,{cwd:root,env:{...process.env,PATH:bin+":"+process.env.PATH},
    stdio:"pipe",encoding:"utf8"});
  assert.match(invoke("--help"),/markr reply/);
  const request = JSON.stringify({action:"threads",scope:"demo",share:[
    {id:"one",body:"Where?",anchor:fileNote(),path:"notes.md"}]});
  assert.throws(()=>invoke(request),{status:2});
  const data = JSON.parse(execFileSync("python3",["-I","-B",helper,request],{encoding:"utf8"}));
  const {code,key}=data.threads.one;
  assert.equal(JSON.parse(invoke("read",code)).body,"Where?");
  assert.ok(JSON.parse(invoke("reply",code,"It's line 3.\nSee the list.")).ok);
  assert.throws(()=>invoke("reply",code,""),{status:1});
  assert.throws(()=>invoke("reply",code.slice(1),"bad"),{status:1});
  assert.ok(JSON.parse(invoke("addressed",code,"Updated.")).ok);
  const replies=JSON.parse(invoke("read",key)).replies;
  assert.equal(replies.length,2);
  assert.equal(replies[0].body,"It's line 3.\nSee the list.");
  assert.equal(replies[1].addressed,true);
});

test("an existing shared thread keeps its original reference and replies during upgrade", async t=>{
  const {parent}=fixture(t);
  const {copyFileSync}=await import("node:fs");
  const mod=join(parent,"mods","markr"), data=join(parent,"data","markr-threads");
  mkdirSync(data,{recursive:true});
  mkdirSync(mod,{recursive:true});
  const helper=join(mod,"review.py");
  copyFileSync(script,helper);
  const key="abcd".repeat(8), scope="old", id="existing", note={id,body:"test"};
  execFileSync("python3",["-I","-B","-c",[
    "import hashlib, sqlite3, sys",
    "db=sqlite3.connect(sys.argv[1])",
    "db.execute('CREATE TABLE threads (scope TEXT, id TEXT, ref TEXT UNIQUE, note TEXT, replies TEXT, PRIMARY KEY(scope,id))')",
    "db.execute('INSERT INTO threads VALUES(?,?,?,?,?)',(hashlib.sha256(sys.argv[2].encode()).hexdigest(), *sys.argv[3:]))",
    "db.commit()"
  ].join("\n"),join(data,"threads.db"),scope,id,key,JSON.stringify(note),'[{"time":1,"author":"Agent","body":"earlier"}]']);
  const run=(...args)=>JSON.parse(execFileSync("python3",["-I","-B",helper,...args],{encoding:"utf8"}));
  assert.equal(run("read",key).replies[0].body,"earlier");
  const shared=run(JSON.stringify({action:"threads",scope,share:[note]})).threads[id];
  assert.equal(shared.key,key);
  assert.ok(run("reply",shared.code,"after upgrade").ok);
  assert.deepEqual(run("read",key).replies.map(r=>r.body),["earlier","after upgrade"]);
});

test("agents can reply only to shared, open threads; replies keep their order and scope", t => {
  const { parent } = fixture(t);
  const invoke = args => JSON.parse(execFileSync("python3", ["-I", "-B", "-c",
    'import runpy,sys; p=sys.argv.pop(1);m=runpy.run_path(p);m["main"].__globals__["DATA"]=m["Path"](sys.argv.pop(1));m["main"]()',
    script, parent, ...args], {encoding:"utf8"}));
  const query = fields => invoke([JSON.stringify({action:"threads",...fields})]);
  const id = "topic17", scope = "space-one", note = {id, path:"note.md", body:"Fix this", anchor:fileNote()};
  assert.deepEqual(query({scope, ids:[id]}).threads, {});
  const shared = query({scope, share:[note]}).threads[id];
  const key = shared.key;
  assert.match(shared.code, /^[A-Z2-9]{10}$/);
  assert.equal(invoke(["read",shared.code]).body, "Fix this");
  const second = query({scope:"space-two", share:[{...note,body:"Separate note"}]}).threads[id];
  assert.notEqual(second.code, shared.code);
  assert.equal(invoke(["read",second.code]).body, "Separate note");
  assert.ok(invoke(["read",shared.code.slice(0,6)]).error);
  query({scope:"space-two", remove:[id]});
  assert.ok(invoke(["read",second.code]).error);
  assert.equal(invoke(["read",key]).body, "Fix this");
  assert.ok(invoke(["reply",key,"Done"]).ok);
  assert.deepEqual(query({scope:"space-two", ids:[id]}).threads, {});
  assert.equal(query({scope, ids:[id]}).threads[id].replies[0].body,"Done");
  assert.equal(query({scope, share:[{...note,body:"Next"}]}).threads[id].code,shared.code);
  assert.equal(invoke(["read",key]).replies.length,1);
  assert.ok(invoke(["addressed",shared.code,"Fixed the example"]).ok);
  assert.equal(invoke(["read",key]).replies[1].addressed,true);
  query({scope, close:[id]});
  assert.ok(invoke(["reply",key,"Late"]).error);
  assert.ok(invoke(["reply","../outside","Bad"]).error);
  assert.equal(query({scope, ids:[id]}).threads[id].replies.length,2);
  const reopened = query({scope, share:[note]}).threads[id];
  assert.notEqual(reopened.key,key);
  assert.notEqual(reopened.code,shared.code);
  assert.ok(invoke(["reply",shared.code,"Stale reply"]).error);
  assert.ok(invoke(["reply",reopened.code,"New reply"]).ok);
  assert.equal(invoke(["read",reopened.key]).replies.at(-1).body,"New reply");
  query({scope, remove:[id]});
  assert.deepEqual(query({scope, ids:[id]}).threads,{});
});

test("safe local figures and UTF-16 offsets across Markdown selections", async t => {
  const {root, parent, write} = fixture(t);
  const {pageBlocks, selectionIn} = await import("./mods/markr/model.js");
  write("shape.svg",'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 42 17"><rect width="42" height="17"/></svg>');
  write("unsafe.svg",'<svg width="20" height="20" onload="bad()"></svg>');
  const text = ["# ✨ 📌","~~~mermaid","flowchart LR","A[Input] --> B[Save]","~~~",
    "![icon](shape.svg)","![escape](../shape.svg)","![remote](https://bad.invalid/x.svg)","![x](unsafe.svg)",
    "```mermaid","sequenceDiagram","Editor->>Review: Open","Review-->>Editor: Ready","```",
    "```mermaid","pie","title No","```","Select **this** after diagrams."].join("\r\n");
  write("plan.md",text);
  const theme = ["#111111","#aaaaaa","#cccccc","#454545","#ddaabb"];
  const input = {action:"preview", root, plan:true,render:theme,file:{path:"plan.md",old:"plan.md"}};
  const preview = JSON.parse(execFileSync("python3", ["-I", "-B", "-c",
    'import runpy,sys; p=sys.argv.pop(1);m=runpy.run_path(p);m["main"].__globals__["DATA"]=m["Path"](sys.argv.pop(1))/"tmp";m["main"]()',
    script, parent, JSON.stringify(input)], {encoding:"utf8"}));
  assert.deepEqual(preview.figures.map(f => !!f.asset),[true,true,false,false,false,true,false]);
  assert.equal(preview.figures[1].width,42);
  const blocks = pageBlocks(text,preview.figures);
  const after = blocks.at(-1), i = after.text.indexOf("this");
  const anchor = selectionIn(text,after,{range:{start:i,end:i+4}});
  assert.equal(anchor.quote,"this");
  assert.equal(anchor.from,text.split("\r\n").findIndex(l => l.includes("Select **this")) + 1);
  assert.equal(blocks.map(b=>text.slice(b.start,b.end)).join(""),text);
});

test("Space pins survive reopening, stay local, and can be forgotten independently", async t => {
  const {root, parent} = fixture(t);
  const api = join(parent,"checkout-api");
  execFileSync("git", ["init","-q","-b","main",api]);
  const space = {id:"first", active:true, folder:parent, name:"Checkout", named:true, tabs:[]};
  const {open:create,cx,settle,requests,stored:saved} = await panelFixture({
    spaces:()=>[space], agents:()=>[], panes:()=>[], terminals:()=>[], focused:()=>null
  });
  const open = async () => {
    const p = create();
    p.switchView(spaceContext(space,null,[],[],[]),cx);
    await settle();
    assert.equal(p.error,null);
    return p;
  };
  const panel = await open();
  assert.equal(panel.suggestions?.length,2);
  assert.equal(saved.size,0);
  panel.attach(cx, root, false);
  await settle();
  assert.equal(panel.tree.root,root);
  assert.equal(saved.size,0);
  panel.attach(cx, root, true);
  await settle();
  panel.attach(cx, api, true);
  await settle();
  assert.equal(panel.tree.root,api);
  assert.equal(panel.repositories.length,2);
  panel.dirty.add(api);
  panel.scan(cx,false,true);
  await settle();
  assert.deepEqual(requests.at(-1).changed,[api]);
  assert.equal(requests.at(-1).pinned,undefined);
  assert.equal(panel.tree.root,api);
  assert.equal(requests.at(-1).names?.length || 0,0);
  assert.equal(panel.repositories.length,2);
  space.id = "second";
  assert.equal((await open()).repositories.length,0);
  space.id = "first";
  space.name = "Renamed";
  const reopened = await open();
  assert.deepEqual(Array.from(reopened.repositories,r=>r.root),[root,api]);
  reopened.forget(cx,root);
  await settle();
  assert.deepEqual(Array.from((await open()).repositories,r=>r.root),[api]);
  reopened.attach(cx,root,true);
  space.id = "other";
  await settle();
  assert.equal((await open()).repositories.length,0);
  space.id = "first";
  assert.deepEqual(Array.from((await open()).repositories,r=>r.root),[api]);
});

test("the optional toggle fits short tab rows and keeps an accessible action in narrow slots",async()=>{
  const heights=[],labels=[];
  let resize, name;
  const box=()=>new Proxy({}, {get:(_,key,el)=>(...args)=>{
    if (key==="when" && args[0]) args[1](el);
    if (key==="h") heights.push(args[0]);
    if (key==="child" && typeof args[0]==="string") labels.push(args[0]);
    if (key==="on_size_change") resize=args[0];
    if (key==="accessibility_label") name=args[0];
    return el;
  }});
  const {open,cx}=await panelFixture({props:()=>({role:"toggle"}),theme:()=>({}),layout:()=>({}),
    settings:()=>({zoom:1.5}),h_flex:box,svg:box});
  const toggle=open();
  toggle.render(cx);
  assert.ok(heights.every(h=>h<=30));
  assert.ok(labels.includes("Markr"));
  resize({width:60,height:45},cx);
  labels.length=0;
  toggle.render(cx);
  assert.ok(!labels.includes("Markr"));
  assert.match(name,/Markr/);
  resize({width:138,height:45},cx);
  toggle.render(cx);
  assert.ok(labels.includes("Markr"));
});

test("standalone control, idle scans, burst handling and foreground catch-up", async () => {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const model = await import("./mods/markr/model.js");
  const markrUI = await import("./mods/markr/ui/index.js");
  const source = readFileSync(new URL("./mods/markr/main.js",import.meta.url),"utf8");
  let tick, click, pending;
  let active = true;
  const calls = [], watches = [];
  const host = { ...model, ...markrUI, uiSizes:markrUI.sizes, View:class {}, theme:()=>({}),settings:()=>({}),
    layout:()=>({id:"root",children:[{id:"tabs"}]}),checking:()=>false,props:()=>null,
    home:()=>"/home/test", appHome:()=>"/herdr",window:()=>({active,visible:true}),
    localStorage:{getItem:()=>null}, InputState:{new:()=>({on(){}})},
    TextareaState:{new:()=>({})},VirtualListScrollHandle:{new:()=>({})},
    run:(...a)=>calls.push(a), watchFolder:dir=>{
      const w = {dir};
      const promise = new Promise(resolve=>w.resolve=resolve);
      promise.cancel = ()=>{w.closed=true;w.resolve([])};
      watches.push(w);
      return promise;
    }
  };
  const chain = new Proxy({}, {get:(_,key)=>(...args)=>{
    if (key==="on_click") click=args[0];
    if (key==="when" && args[0]) args[1](chain);
    return chain;
  }});
  host.div=host.svg=host.h_flex=()=>chain;
  const Panel = runInNewContext(source.slice(source.indexOf("const node =")).replace("export default class", "class") + "\nMarkr",host);
  const c = {notify(){},sleep:async()=>{},timer:{every:(ms,fn)=>tick=fn},spawn:fn=>pending=fn(c)};
  const button = new Panel();
  button.init({role:"toggle"},c);
  button.render(c);
  click({},c);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[["mod.open",{name:"markr"}]]);
  const panel = new Panel();
  panel.init({},c);
  panel.trees = [{root:"/home/test"},{root:"/sample"}];
  panel.repositories = [{root:"/sample",worktrees:[{root:"/sample"},{root:"/sample/links/draft"}]}];
  panel.retryAt = 0;
  let scans=0;
  panel.scan = () => { scans++; panel.dirty.clear(); panel.catchUp=false; };
  for (let i=0;i<100;i++) tick(c);
  assert.equal(scans,0);
  assert.equal(watches.length,1);
  watches[0].resolve(["/sample/node_modules/a","/sample/links/draft/plan.md"]);
  await new Promise(resolve=>setImmediate(resolve));
  tick(c);
  assert.equal(scans,0);
  watches[1].resolve(["/sample/plan.md","/sample/code","/sample/plan.md"]);
  await new Promise(resolve=>setImmediate(resolve));
  tick(c);
  assert.equal(scans,1);
  active=false;
  tick(c);
  assert.equal(watches.at(-1).closed,true);
  active=true;
  tick(c);
  assert.equal(scans,2);
  // The receiver may have answered before the first folder watch was installed.
  panel.scope = "session";
  panel.notes = [{id:"fast",shared:true}];
  let reads = 0;
  panel.refreshReplies = () => {
    assert.equal(watches.at(-1).dir,"/herdr/data/markr-threads");
    reads++;
  };
  tick(c);
  tick(c);
  assert.equal(reads,1);
  for (let i=0;i<100;i++) tick(c);
  assert.equal(reads,1);
  panel.fetching = panel.scope;
  watches.at(-1).resolve(["/herdr/data/markr-threads/reply"]);
  await new Promise(resolve=>setImmediate(resolve));
  tick(c);
  assert.equal(reads,1);
  panel.fetching = null;
  tick(c);
  assert.equal(reads,2);
  assert.equal(scans,2);
  panel.stopWatching();
  await pending;
});

test("selection capture reads only the original agent, handles wide cells, wraps and reverse ranges", async () => {
  const {captureQuote,selectedAgent} = await import("./mods/markr/model.js");
  const agent = {space:"s",tab:"tab",address:"t2",app:"codex"};
  const selection = {start:{row:8,col:0},end:{row:6,col:1}};
  const front = {space:"s",tab:"tab",terminal:"t2",selection};
  const target = selectedAgent({id:"s",agents:[agent]},front,[]);
  assert.equal(selectedAgent({id:"other",agents:[agent]},front,[]),undefined);
  const cells = s=>Array.from(s,text=>({text,wide:text==="文"}));
  const note = captureQuote(target,(id,start,count)=>{
    assert.deepEqual([id,start,count],["t2",6,3]);
    return {rows:[{cells:cells("a文o"),wrapped:true},{cells:cells("ne")},{cells:cells("x other")}]};
  });
  assert.equal(note.anchor.quote,"文one\nx");
  assert.throws(()=>captureQuote(target,()=>null),/moved/);
  assert.throws(()=>captureQuote({...target,selection:{start:{row:0,col:0},end:{row:128,col:1}}},()=>assert.fail()),/128/);
});

async function annotationHelper(t) {
  const {parent}=fixture(t);
  const {copyFileSync}=await import("node:fs");
  const mod=join(parent,"mods","markr"), helper=join(mod,"review.py");
  mkdirSync(mod,{recursive:true});
  copyFileSync(script,helper);
  return (...args)=>execFileSync("python3",["-I","-B",helper,...args],{encoding:"utf8"});
}

test("annotation button and shortcut share a private, selection-bound popup",async t=>{
  const invoke=await annotationHelper(t);
  const space = {id:"s",active:true,tabs:[{id:"tab",active:true}]};
  const agent = {space:"s",tab:"tab",address:"t1",pane:"p1",app:"codex",status:"idle",tab_name:"Local review title"};
  const focus = {space:"s",tab:"tab",terminal:"t1",selection:null};
  const selection = {start:{row:5,col:0},end:{row:5,col:3}};
  const events={}, clicks={}, labels=[], overlays=[], closed=[], notices=[], calls=[], timers=[], sends=[];
  const transitions=[],theme=()=>({foreground:"#fefefe",accent:"#aabbcc",ansi2:"#88aa66"});
  let reduced=true,now=1700000000000;
  let props={role:"toggle"}, reads=0;
  const stack={id:"review-body",type:"stack",active:"main",children:[
    {id:"main"},{id:"review",content:{mod:"markr",props:{role:"panel"}}}]};
  const el=()=>new Proxy({},{
    get:(node,k,chain)=>(...args)=>{
      if (k==="id") node.id=args[0];
      if (k==="when" && args[0]) args[1](chain);
      if (k==="on_click") clicks[node.id]=args[0];
      if (k==="on_mouse_down_out" || k==="on_window_mouse_up") events[k]=args.at(-1);
      if (k==="transition") transitions.push(args[0]);
      if (k==="child" && typeof args[0]==="string") labels.push(args[0]);
      return chain;
    }
  });
  const window=Object.assign(()=>({active:true,visible:true,platform:"macos"}),
    {viewport_size:()=>({width:800,height:640})});
  const {open,cx,stored,settle}=await panelFixture({
    div:el,h_flex:el,v_flex:el,svg:el,Textarea:{new:el},window,
    props:()=>props,layout:()=>stack,settings:()=>({zoom:1.25}),theme,
    Date:class extends Date {static now(){return now;}},
    spaces:()=>[space],agents:()=>[agent],terminals:()=>[],panes:()=>[],focused:()=>focus,
    keys:()=>[{section:"terminal",keys:"cmd-shift-a",action:"markr.annotate"}],
    openOverlay:spec=>{overlays.push(spec);return "overlay"+overlays.length;},
    closeOverlay:id=>closed.push(id),notify:n=>notices.push(n),
    terminalRows:(addr,from,count)=>{
      reads++;
      assert.deepEqual([addr,from,count],["t1",5,1]);
      return {rows:[{cells:Array.from("demo text",text=>({text}))}]};
    },
    run:(name,args)=>{calls.push(name);stack.active=args.child;},
    hc:async args=>{sends.push(args);return {code:0};},
    exec:async(cmd,args)=>{
      if (cmd==="/usr/bin/osascript") {
        assert.doesNotMatch(JSON.stringify(args),/demo/);
        return {code:0,stdout:String(reduced)};
      }
      const req=JSON.parse(args.at(-1));
      if (req.share) assert.doesNotMatch(JSON.stringify(req.share),/Local review title/);
      return {code:0,stdout:invoke(args.at(-1))};
    }
  });
  cx.timer.after=(_,fn)=>{timers.push(fn);return {cancel(){}};};
  const flush=()=>{while(timers.length) timers.shift()(cx);};
  const toggle=open();
  function drag() {
    toggle.render(cx);
    focus.selection=null;
    events.on_mouse_down_out({button:"left"},cx);
    focus.selection=selection;
    events.on_window_mouse_up({position:{x:793,y:4}},cx);
    flush();
  }
  const overlay=()=>{
    props={...overlays.at(-1).props,overlay:"overlay"+overlays.length};
    const view=open();
    view.render(cx);
    flush();
    return view;
  };
  toggle.annotate(cx);
  space.machine="remote";
  drag();
  assert.equal(overlays.length,0);
  delete space.machine;
  drag();
  await settle();
  assert.equal(overlays[0].kind,"window");
  const stale=overlay();
  assert.equal(stale.tip.animate,false);
  assert.equal(reads,0);
  focus.terminal="other";
  clicks["annotate-selection"]({},cx);
  assert.deepEqual(closed,["overlay1"]);
  assert.equal(reads,0);
  stale.close();
  focus.terminal="t1";
  reduced=false;
  now+=600000;
  drag();
  await settle();
  const tip=overlay();
  clicks["annotate-selection"]({},cx);
  tip.close();
  const form=overlay();
  assert.equal(overlays.at(-1).kind,"popup");
  assert.equal(overlays.at(-1).frame,"none");
  assert.ok(transitions.includes("width") && transitions.includes("height"));
  const {start,end}=form.popup.reveal;
  assert.ok(start.x>0 && start.x+start.width<=end.width);
  assert.equal(start.y,0);
  assert.equal(start.height,35);
  assert.ok(start.width<end.width);
  for (const o of overlays) {
    assert.ok(o.at.x>=0 && o.at.x+o.width*1.25<=800);
    assert.ok(o.at.y>=0 && o.at.y+o.height*1.25<=640);
    assert.doesNotMatch(JSON.stringify(o.props),/demo/);
  }
  assert.equal(reads,1);
  assert.ok(labels.includes("demo"));
  assert.equal(labels.some(l=>["Question","Replace","Reject","Approve","Suggest"].includes(l)),false);
  assert.equal(clicks["save-annotation"],undefined);
  assert.equal(clicks["send-annotation"],undefined);
  clicks["cancel-annotation"]({},cx);
  form.close();
  assert.equal(stored.size,0);
  assert.deepEqual(calls,[]);
  transitions.length=0;
  toggle.annotate(cx);
  assert.equal(overlays.at(-1).kind,"dialog");
  const second=overlay();
  assert.equal(transitions.length,0);
  second.comment.set_value("  Check this  ");
  second.render(cx);
  space.machine="remote";
  clicks["save-annotation"]({},cx);
  assert.equal(notices.length,1);
  assert.equal(stored.size,0);
  delete space.machine;
  clicks["save-annotation"]({},cx);
  second.saveSelection();
  second.close();
  assert.deepEqual(calls,["layout.select"]);
  props={role:"panel"};
  const panel=open();
  panel.handle={focus(){}};
  panel.body=el;
  panel.render(cx);
  flush();
  await settle();
  assert.equal(panel.notes.length,1);
  assert.equal(panel.notes[0].body,"Check this");
  assert.equal(panel.notes[0].sessionTitle,"Local review title");
  assert.equal(panel.notes[0].source.address,"t1");
  assert.equal(panel.notes[0].anchor.quote,"demo");
  assert.equal(panel.notes[0].shared,undefined);
  assert.equal(panel.notes[0].intent,undefined);
  assert.ok(panel.tree.session);
  assert.equal(sends.length,0);
  assert.ok(labels.includes("Save locally"));
  panel.ui().shell.footerBar(panel, theme(), {agents:[agent]});
  assert.ok(labels.includes("Send review"));
  panel.ui().inboxView.render(panel, theme(), {agents:[agent]});
  assert.ok(labels.includes("Not sent"));
  const id=panel.notes[0].id;
  clicks["send-"+id]({},cx);
  await settle();
  assert.equal(sends.length,1);
  assert.doesNotMatch(JSON.stringify(sends),/Local review title/);
  assert.equal(panel.notes[0].delivery.status,"Sent");
  assert.equal(stack.active,"review");
  panel.leave();
  panel.render(cx);
  calls.length=0;
  agent.status="working";
  toggle.annotate(cx);
  const direct=overlay();
  direct.comment.set_value("Please clarify");
  direct.render(cx);
  assert.ok(labels.includes("Send now"));
  clicks["send-annotation"]({},cx);
  assert.deepEqual(calls, [], "Send now must never switch to the review");
  await settle();
  assert.equal(closed.at(-1),direct.overlay);
  direct.close();
  assert.equal(sends.length,2);
  assert.deepEqual([...sends.at(-1).slice(0,4)],["send","--if","working","t1"]);
  assert.match(sends.at(-1)[4],/Please clarify/);
  assert.doesNotMatch(sends.at(-1)[4],/Check this/);
  assert.equal(stack.active,"main");
  assert.deepEqual(calls, []);
  agent.status="idle";
  toggle.annotate(cx);
  const keyboard=overlay();
  keyboard.comment.set_value("Only this note");
  keyboard.comment.emit("submit",{secondary:false},cx);
  assert.equal(stack.active,"main");
  keyboard.comment.emit("submit",{secondary:true},cx);
  keyboard.comment.emit("submit",{secondary:true},cx);
  await settle();
  assert.equal(closed.at(-1),keyboard.overlay);
  keyboard.close();
  assert.equal(sends.length,3);
  assert.match(sends.at(-1).at(-1),/Only this note/);
  assert.equal(stack.active,"main");
  assert.deepEqual(calls, [], "Cmd+Enter must not open the review either");
  props={role:"panel"};
  stack.active="review";
  panel.render(cx);
  flush();
  await settle();
  assert.equal(panel.notes[1].delivery.status,"Sent");
  assert.equal(panel.notes[2].delivery.status,"Sent");
  panel.comment.set_value("unrelated draft");
  panel.edit={id:"draft"};
  panel.acceptCapture({...panel.notes[0],id:"second"},cx);
  assert.equal(panel.notes.length,4);
  assert.equal(panel.comment.value(),"unrelated draft");
  assert.equal(panel.edit.id,"draft");
});

async function sendTestNote(overrides) {
  const space={id:"s",active:true,tabs:[]}, agent={space:"s",address:"t1",app:"codex",status:"idle"};
  const messages=[];
  const {open,cx,settle}=await panelFixture({
    spaces:()=>[space],agents:()=>[agent],focused:()=>null,terminals:()=>[],panes:()=>[],notify(){},
    hc:async args=>{messages.push(args.at(-1));return {code:0};},
    ...overrides
  });
  const p=open();
  p.switchView(spaceContext(space,null,[],[agent],[]),cx);
  await settle();
  p.acceptCapture({id:"one",source:agent,path:"codex t1",body:"Explain",
    anchor:{kind:"session",label:"Session",quote:"Why?"}},cx);
  p.sendSessionNote(cx,p.notes[0],"idle");
  await settle();
  return {p,cx,settle,messages};
}

test("inaccessible thread storage prevents sending and identifies the folder to check",async t=>{
  const {copyFileSync}=await import("node:fs");
  const {parent}=fixture(t), mod=join(parent,"mods","markr");
  mkdirSync(mod,{recursive:true});
  copyFileSync(script,join(mod,"review.py"));
  writeFileSync(join(parent,"data"),"blocked");
  const {p,messages}=await sendTestNote({appHome:()=>parent,
    exec:async(cmd,args)=>({code:0,stdout:execFileSync(cmd,args,{encoding:"utf8"})})
  });
  assert.equal(messages.length,0);
  assert.equal(p.notes[0].body,"Explain");
  assert.match(p.sendErrors.get("one"),/data\/markr-threads/);
});

test("WSL agent replies use the same helper and thread store as Markr",async t=>{
  const {copyFileSync}=await import("node:fs");
  const {parent}=fixture(t), guest=join(parent,"Pat's App"), mod=join(guest,"mods","markr");
  mkdirSync(mod,{recursive:true});
  const helper=join(mod,"review.py");
  copyFileSync(script,helper);
  const {p,cx,settle,messages}=await sendTestNote({
    window:()=>({platform:"windows",visible:true}), settings:()=>({wsl:"Ubuntu"}),
    appHome:()=>"D:\\Pat's App",home:()=>"/home/pat",
    exec:async(cmd,args)=>cmd==="wslpath" ? {code:0,stdout:guest+"\n"} :
      {code:0,stdout:execFileSync(cmd,args,{encoding:"utf8"})}
  });
  assert.equal(messages.length,1);
  const code=messages[0].match(/ reply ([A-Z2-9]{10}) /)[1];
  assert.ok(messages[0].includes("python3 -I -B '"+helper.replaceAll("'","'\\''")+"' reply "+code));
  const reply=execFileSync("python3",["-I","-B",helper,"reply",code,"Details"],{encoding:"utf8"});
  assert.equal(JSON.parse(reply).ok,true);
  p.refreshReplies(cx);
  await settle();
  assert.equal(p.replies(p.notes[0])[0].body,"Details");
});

test("popup send stays in standalone chat and restores the thread after a restart",async t=>{
  const invoke=await annotationHelper(t);
  const space={id:"s",active:true,tabs:[{id:"tab",active:true}]};
  const agent={space:"s",tab:"tab",address:"t1",app:"codex",status:"working",tab_name:"Example"};
  const focus={space:"s",tab:"tab",terminal:"t1",selection:{start:{row:1,col:0},end:{row:1,col:4}}};
  const navigation=[],sent=[],closed=[],notices=[];
  let props={role:"toggle"}, code=0;
  const host={spaces:()=>[space],agents:()=>[agent],focused:()=>focus,terminals:()=>[],panes:()=>[],
    layout:()=>({}),props:()=>props,settings:()=>({}),notify:n=>notices.push(n),
    terminalRows:()=>({rows:[{cells:Array.from("quote",text=>({text}))}]}),
    openOverlay:o=>{props={...o.props,overlay:"compose"};},closeOverlay:id=>closed.push(id),
    run:name=>navigation.push(name),hc:async args=>{sent.push(args);return {code};},
    exec:async(_,args)=>({code:0,stdout:invoke(args.at(-1))})};
  const {open,cx,settle}=await panelFixture(host), toggle=open();
  const submit=async body=>{
    toggle.annotate(cx);
    const form=open();
    form.comment.set_value(body);
    form.comment.emit("submit",{secondary:true},cx);
    form.comment.emit("submit",{secondary:true},cx);
    await settle();
    return form;
  };
  const first=await submit("Tell me more");
  assert.deepEqual(navigation,[]);
  assert.deepEqual(closed,["compose"]);
  first.close();
  assert.equal(sent.length,1);
  const thread=sent[0].at(-1).match(/(?:#|reply )([A-Z2-9]{10})/)[1];
  assert.equal(JSON.parse(invoke("read",thread)).sessionTitle,undefined);
  assert.ok(JSON.parse(invoke("reply",thread,"Here is why.")).ok);
  code=9;
  const failed=await submit("Second comment");
  assert.equal(sent.length,2);
  assert.match(notices.at(-1).body,/blocked/);
  failed.close();
  const changed=submit("Third comment");
  agent.status="blocked";
  (await changed).close();
  assert.equal(sent.length,2);
  assert.deepEqual(navigation,[]);
  props=null;
  const fresh=await panelFixture(host), review=fresh.open();
  const load=async()=>{
    review.switchView(spaceContext(space,focus,[],[agent],[]),fresh.cx);
    await fresh.settle();
  };
  space.id="another";
  await load();
  assert.equal(review.notes.length,0);
  space.id="s";
  await load();
  assert.equal(review.notes.length,3);
  const note=review.notes.find(n=>n.body==="Tell me more");
  assert.equal(note.anchor.quote,"quote");
  assert.equal(note.sessionTitle,"Example");
  assert.equal(note.delivery.status,"Sent");
  assert.equal(review.replies(note)[0].body,"Here is why.");
  assert.equal(review.notes.filter(n=>n.delivery?.status==="Sent").length,1);
  await load();
  assert.equal(review.notes.length,3);
  assert.equal(sent.length,2);
  assert.deepEqual(navigation,[]);
});

test("popup receipts import all batches once without overwriting an edited note",async t=>{
  const invoke=await annotationHelper(t);
  const {sessionTree}=await import("./mods/markr/model.js");
  const scope=scopeKey("s",sessionTree());
  const space={id:"s",active:true,tabs:[]};
  const share=Array.from({length:35},(_,i)=>({id:String(i),body:"Note "+i,
    source:{space:"s",address:"t1"},anchor:{kind:"session",quote:"text"}}));
  invoke(JSON.stringify({action:"threads",scope,share,annotation:"Example"}));
  const {open,cx,settle,stored}=await panelFixture({spaces:()=>[space],focused:()=>null,
    agents:()=>[],terminals:()=>[],panes:()=>[],exec:async(_,args)=>({code:0,stdout:invoke(args.at(-1))})});
  const review=open();
  stored.set("notes-v1:"+scope,JSON.stringify([{...share[0],body:"Edited"}]));
  review.switchView(spaceContext(space,null,[],[],[]),cx);
  await settle();
  assert.equal(review.notes.length,35);
  assert.equal(review.notes[0].body,"Edited");
  assert.equal(review.notes.at(-1).delivery.status,"Delivery unknown");
  const scan=JSON.parse(invoke(JSON.stringify({action:"scan",sessionScope:scope,folders:[]})));
  assert.deepEqual(scan.annotations,[]);
});

test("send one session note to its original agent without sending the rest",async()=>{
  const space={id:"s",active:true,tabs:[{id:"tab",active:true}]};
  const source={space:"s",tab:"tab",address:"t1",pane:"p1",app:"codex"};
  const a={...source,status:"idle"}, b={...a,address:"t2"};
  const calls=[],notices=[],shared=[];
  let code=0;
  let validCode=true;
  const {open,cx,settle}=await panelFixture({
    spaces:()=>[space],agents:()=>[a,b],focused:()=>({space:"s",tab:"tab",terminal:"t2"}),
    terminals:()=>[],panes:()=>[],notify:n=>notices.push(n),
    hc:async args=>{calls.push(args);return {code};},
    exec:async (_,args)=>{
      const req=JSON.parse(args.at(-1));
      if (req.share) shared.push(req.share.map(n=>n.id));
      const threads=Object.fromEntries((req.share||[]).map(n=>[n.id,{key:"ref",code:validCode?"ZXCVBN7654":null,replies:[]}]));
      return {code:0,stdout:JSON.stringify({threads,replyMode:req.recipient==="codex"?"skill":"cli",
        trees:[],repositories:[],missing:[],suggestions:[]})};
    }});
  const p=open();
  p.switchView(spaceContext(space,{space:"s",terminal:"t2"},[],[a,b],[]),cx);
  await settle();
  const note={id:"one",source,path:"codex t1",anchor:{kind:"session",label:"Session",quote:"quoted"},body:"Explain"};
  p.acceptCapture(note,cx);
  p.acceptCapture({...note,id:"two",body:"separate draft"},cx);
  p.sendSessionNote(cx,p.notes[0],"idle");
  p.sendSessionNote(cx,p.notes[0],"idle");
  await settle();
  assert.equal(calls.length,1);
  assert.deepEqual([...calls[0].slice(0,4)],["send","--if","idle","t1"]);
  assert.match(calls[0][4],/quoted[\s\S]*Explain[\s\S]*Reply via Markr.*#ZXCVBN7654/);
  assert.match(calls[0][4],/Markr: Session feedback[\s\S]*You highlighted: "quoted"/);
  assert.doesNotMatch(calls[0][4],/codex t1/);
  assert.doesNotMatch(calls[0][4],/python3|\.py|markr reply|reply ref/);
  assert.doesNotMatch(calls[0][4],/separate draft/);
  assert.deepEqual(shared,[["one"]]);
  assert.equal(p.notes[0].delivery.status,"Sent");
  assert.equal(p.notes[1].delivery,undefined);
  assert.equal(p.mode,null);
  p.sendSessionNote(cx,p.notes[0],"idle");
  a.status="working";
  p.sendSessionNote(cx,p.notes[1],"idle");
  p.sendSessionNote(cx,p.notes[1],"working");
  a.status="blocked";
  await settle();
  assert.equal(calls.length,1);
  assert.notEqual(p.notes[1].delivery?.status,"Sent");
  a.status="working";
  code=10;
  p.sendSessionNote(cx,p.notes[1],"working");
  await settle();
  assert.equal(calls.length,2);
  assert.equal(calls[1][2],"working");
  assert.notEqual(p.notes[1].delivery?.status,"Sent");
  assert.match(p.sendErrors.get("two"),/changed state/i);
  assert.equal(p.mode,null);
  code=0;
  validCode=false;
  p.sendSessionNote(cx,p.notes[1],"working");
  await settle();
  assert.equal(calls.length,2);
  assert.match(p.sendErrors.get("two"),/thread/i);
  validCode=true;
  p.sendSessionNote(cx,p.notes[1],"working");
  space.id="another-space";
  await settle();
  assert.equal(calls.length,2);
  assert.notEqual(p.notes[1].delivery?.status,"Sent");
  space.id="s";
  p.sendSessionNote(cx,p.notes[1],"working");
  a.pane="new-pane";
  await settle();
  assert.equal(calls.length,2);
  assert.notEqual(p.notes[1].delivery?.status,"Sent");
});

test("a seen done turn reaches its original agent; send errors survive a refresh",async()=>{
  const space={id:"s",active:true,tabs:[{id:"tab",active:true}]};
  const source={space:"s",tab:"tab",address:"t1",pane:"p1",app:"codex"};
  const a={...source,status:"idle"}, terminal={address:"t1",state:"live",status:"done",agent:"codex"};
  const calls=[],labels=[];
  const el=()=>new Proxy({}, {get:(_,key,chain)=>(...args)=>{
    if (key==="when" && args[0]) args[1](chain);
    if (key==="child" && typeof args[0]==="string") labels.push(args[0]);
    return chain;
  }});
  let code=0;
  const {open,cx,settle}=await panelFixture({
    spaces:()=>[space],agents:()=>[a],focused:()=>null,terminals:()=>[terminal],panes:()=>[],
    div:el,h_flex:el,v_flex:el,svg:el,Textarea:{new:el},settings:()=>({}),notify:()=>{},
    hc:async args=>{
      calls.push(args);
      if (args.includes("--if") && terminal.status==="done") return {code:10};
      return {code,stderr:"private error output"};
    },
    exec:async (_,args)=>{
      const req=JSON.parse(args.at(-1));
      const threads=Object.fromEntries((req.share||[]).map(n=>[n.id,{key:"ref",code:"ABCDEFGHJ3",replies:[]}]));
      return {code:0,stdout:JSON.stringify({threads,trees:[],repositories:[],missing:[],suggestions:[]})};
    }});
  const p=open();
  p.switchView(spaceContext(space,null,[],[a],[terminal]),cx);
  await settle();
  const note={id:"a",source,path:"codex t1",anchor:{kind:"session",label:"Session",quote:"quoted"},body:"Explain"};
  p.acceptCapture(note,cx);
  p.acceptCapture({...note,id:"b",body:"another"},cx);
  p.sendSessionNote(cx,p.notes[0],"idle");
  await settle();
  assert.equal(p.notes[0].delivery?.status,"Sent");
  assert.equal(calls.length,1);
  assert.deepEqual([...calls[0].slice(0,-1)],["send","t1"]);
  terminal.status="blocked";
  p.sendSessionNote(cx,p.notes[1],"idle");
  await settle();
  assert.equal(calls.length,1);
  terminal.status="idle";
  code=9;
  p.sendSessionNote(cx,p.notes[1],"idle");
  await settle();
  assert.equal(calls.length,2);
  assert.notEqual(p.notes[1].delivery?.status,"Sent");
  p.scan(cx,true);
  await settle();
  const colors={accent:"#6699cc",ansi2:"#aabbcc",foreground:"#eeeeee"};
  p.selectedInboxId="a";
  p.ui().inboxView.render(p,colors,{agents:[a]});
  assert.ok(labels.includes("Sent"));
  p.selectedInboxId="b";
  p.ui().inboxView.render(p,colors,{agents:[a]});
  p.ui().shell.footerBar(p,colors,{agents:[a]});
  for (const text of ["Not sent","Focus agent","Edit","Reply to thread…","Resolve","Delete","Send review"])
    assert.ok(labels.includes(text),text);
  assert.ok(labels.some(l=>/blocked/i.test(l)));
  assert.ok(!labels.some(l=>l.includes("private error output")));
  code=0;
  p.sendSessionNote(cx,p.notes[1],"idle");
  await settle();
  assert.equal(calls.length,3);
  assert.equal(p.notes[1].delivery.status,"Sent");
  labels.length=0;
  p.ui().inboxView.render(p,colors,{agents:[a]});
  assert.ok(!labels.some(l=>/blocked/i.test(l)));
  p.acceptCapture({...note,id:"third",body:"for first agent"},cx);
  p.acceptCapture({...note,id:"fourth",body:"also for first agent"},cx);
  p.acceptCapture({...note,id:"fifth",source:{...source,address:"t2"},body:"for another agent"},cx);
  p.ui().shell.footerBar(p,colors,{agents:[a]});
  assert.ok(labels.includes("Send review"));
  p.handoff(cx);
  assert.deepEqual([...p.included],["third","fourth"]);
  p.ui().overlays.sendView(p,colors,{agents:[a]});
  assert.ok(labels.includes("Send 2 to agent"));
  assert.equal(calls.length,3);
  p.send(cx);
  await settle();
  assert.equal(calls.length,4);
  assert.match(calls[3].at(-1),/also for first agent/);
  assert.doesNotMatch(calls[3].at(-1),/another agent|Explain/);
  assert.equal(p.notes.at(-1).delivery,undefined);
  p.mode=null;
  p.compose(note.anchor,cx,{path:note.path,anchor:note.anchor,replyTo:note.id});
  p.comment.set_value("Follow up");
  labels.length=0;
  p.composer({});
  assert.ok(labels.includes("Save locally"));
  assert.ok(labels.includes("Ctrl+Enter to send"));
  assert.ok(!labels.includes("Ctrl+Enter to save"));
  p.comment.emit("submit",{secondary:true},cx);
  await settle();
  assert.equal(calls.length,5);
  assert.match(calls.at(-1).at(-1),/Follow up/);
  assert.doesNotMatch(calls.at(-1).at(-1),/another agent/);
  assert.equal(p.notes[0].delivery.status,"Sent");
  p.compose(note.anchor,cx,p.notes[0]);
  p.comment.set_value("Updated question");
  a.status="blocked";
  labels.length=0;
  p.composer({});
  assert.ok(!labels.includes("Ctrl+Enter to send"));
  p.command("save",cx);
  await settle();
  assert.equal(calls.length,5);
  assert.equal(p.comment.value(),"Updated question");
  assert.ok(p.edit);
  a.status="idle";
  p.command("save",cx);
  await settle();
  assert.equal(calls.length,6);
  assert.match(calls.at(-1).at(-1),/Updated question/);
});

test("a stale panel cannot close a shared thread changed in another panel", async () => {
  const space={id:"s",active:true,tabs:[{id:"tab",active:true}]};
  const source={space:"s",tab:"tab",address:"t1",app:"codex",status:"idle"};
  const writes=[];
  const {open,cx,settle}=await panelFixture({spaces:()=>[space],agents:()=>[source],focused:()=>null,
    terminals:()=>[],panes:()=>[],hc:async()=>({code:0}),exec:async (_,args)=>{
      const req=JSON.parse(args.at(-1));
      if (req.share || req.close || req.remove) writes.push(req);
      return {code:0,stdout:JSON.stringify({trees:[],repositories:[],missing:[],suggestions:[],
        threads:Object.fromEntries((req.share || []).map(n=>[n.id,{key:"ref",code:"ABCDEFGHJ4",replies:[]}]))})};
    }});
  const context=spaceContext(space,null,[],[source],[]);
  const first=open();
  first.switchView(context,cx);
  await settle();
  first.acceptCapture({id:"local1",path:"codex t1",source,body:"Original",anchor:fileNote()},cx);
  first.sendSessionNote(cx,first.notes[0],"idle");
  await settle();
  const stale=open();
  stale.switchView(context,cx);
  await settle();
  stale.selectTree(stale.sessions,cx);
  await settle();
  first.change(first.notes[0],{...first.notes[0],body:"Updated"},cx);
  await settle();
  stale.change(stale.notes[0],{...stale.notes[0],resolved:true},cx);
  await settle();
  assert.equal(stale.notes[0].body,"Updated");
  assert.match(stale.error,/changed in another view/);
  assert.equal(writes.some(req=>req.close),false);
});

test("plan feedback reaches the helper, keeps the submitted revision, and closes on resolution", async t => {
  const {root,parent,write,call}=snapshots(t);
  const path="plan.md", initial="# Plan\n\nShip an example.\n";
  write(path,initial);
  const invoke=(...args)=>JSON.parse(execFileSync("python3",["-I","-B","-c",
    'import runpy,sys;p=sys.argv.pop(1);m=runpy.run_path(p);m["main"].__globals__["DATA"]=m["Path"](sys.argv.pop(1));m["main"]()',
    script,join(parent,"snapshots"),...args],{encoding:"utf8",stdio:"pipe"}));
  const space={id:"s",active:true,tabs:[{id:"tab",active:true}]};
  const agent={space:"s",tab:"tab",address:"t1",app:"codex",status:"idle"};
  const sent=[];
  const {open,cx,settle,stored}=await panelFixture({spaces:()=>[space],agents:()=>[agent],focused:()=>null,
    terminals:()=>[],panes:()=>[],pickFiles:async()=>[join(root,path)],theme:()=>new Proxy({},{get:()=>"#998877"}),
    hc:async args=>{sent.push([...args]);return {code:0};},
    exec:async (_,args)=>({code:0,stdout:JSON.stringify(call(JSON.parse(args.at(-1))))})});
  const p=open();
  p.switchView(spaceContext(space,null,[],[agent],[]),cx);
  await settle();
  p.choose(cx,true);
  await settle();
  assert.equal(p.preview.text,initial);
  p.compose(markdownAnchor(p.preview.text,{text:"Ship an example."}),cx);
  p.comment.set_value("Name the example.");
  p.finish(true,cx);
  p.handoff(cx);
  p.recipient=agent;
  p.send(cx);
  await settle();
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].slice(0,4),["send","--if","idle","t1"]);
  const message=sent[0][4];
  assert.match(message,/Ship an example\.[\s\S]*Name the example\./);
  const key=message.match(/\breply ([A-Z2-9]{10}) /)?.[1];
  assert.ok(key);
  assert.equal(message.split(key).length,2);
  assert.doesNotMatch(message,/ read | addressed |[a-f0-9]{32}|\/Users\//);
  assert.match(message,/Do not commit or publish/);
  assert.equal(invoke("read",key).body,"Name the example.");
  assert.equal(p.notes[0].delivery.status,"Sent");
  assert.ok(stored.has("feedback:"+p.scope));
  assert.equal(invoke("reply",key,"I will use a sample checkout.").ok,true);
  write(path,"# Plan\n\nShip a sample checkout.\n");
  assert.equal(invoke("addressed",key,"Named the sample checkout.").ok,true);
  p.refreshReplies(cx);
  await settle();
  assert.deepEqual([...p.replies(p.notes[0]).map(r=>r.body)],["I will use a sample checkout.","Named the sample checkout."]);
  assert.equal(p.threadStatus(p.notes[0]),"Addressed. Verify");
  const id=p.notes[0].id;
  p.compare(cx,"feedback");
  await settle();
  assert.match(p.preview.patch,/-Ship an example\.\n\+Ship a sample checkout\./);
  assert.equal(p.notes[0].id,id);
  assert.ok(!p.notes[0].resolved);
  p.change(p.notes[0],{...p.notes[0],resolved:true},cx);
  await settle();
  assert.equal(p.threadStatus(p.notes[0]),"Resolved");
  assert.equal(p.outgoing().length,0);
  assert.match(invoke("reply",key,"Late reply").error,/closed or unavailable/);
});

test("reopening a GitHub preview cannot retry an unconfirmed submission", async t => {
  const {root,git,write}=fixture(t);
  write("demo","old\n");
  git("add",".");
  git("commit","-qm","first");
  const baseRefOid=git("rev-parse","HEAD").toString().trim();
  write("demo","new\n");
  git("commit","-qam","second");
  const headRefOid=git("rev-parse","HEAD").toString().trim();
  const space={id:"s",folder:root,active:true,tabs:[]};
  const pr={number:1,url:"https://github.com/example/sample/pull/1",headRefOid,baseRefOid}, posts=[];
  const {open,cx,settle}=await panelFixture({spaces:()=>[space],agents:()=>[],focused:()=>null,
    terminals:()=>[],panes:()=>[],exec:async (cmd,args)=>{
      if (cmd==="python3") return {code:0,stdout:JSON.stringify(read(JSON.parse(args.at(-1))))};
      assert.equal(cmd,"gh");
      if (args[1]==="list") return {code:0,stdout:JSON.stringify([pr])};
      if (args[1]==="view") return {code:0,stdout:JSON.stringify(pr)};
      assert.equal(args[1],"review");
      posts.push([...args]);
      return {code:1};
    }});
  const p=open();
  p.switchView(spaceContext(space,null,[],[],[]),cx);
  await settle();
  p.listPulls(cx,root);
  await settle();
  p.compareCommit(null,cx,{root,action:"pull",url:pr.url,base:"main",name:"topic",from:baseRefOid,to:headRefOid});
  await settle();
  p.compose(fileNote(),cx);
  p.comment.set_value("Check this change.");
  p.finish(true,cx);
  const submit=async()=>{
    p.previewPost();
    p.post.selected.add(p.notes[0].id);
    p.submitPost(cx);
    await settle();
  };
  await submit();
  assert.equal(p.post.uncertain,true);
  p.mode=p.post=null;
  await submit();
  assert.equal(posts.length,1);
  assert.match(p.post.error,/Check GitHub before retrying/);
});

test("capturing another response during resolution preserves the closed thread and the new note", async () => {
  const space={id:"s",active:true,tabs:[{id:"tab",active:true}]};
  const source={space:"s",tab:"tab",address:"t1",app:"codex",status:"idle"};
  let releaseClose;
  const pendingClose=new Promise(resolve=>{releaseClose=resolve;});
  const {open,cx,settle}=await panelFixture({spaces:()=>[space],agents:()=>[source],focused:()=>null,
    terminals:()=>[],panes:()=>[],hc:async()=>({code:0}),notify:()=>{},exec:async (_,args)=>{
      const req=JSON.parse(args.at(-1));
      if (req.close) await pendingClose;
      return {code:0,stdout:JSON.stringify({trees:[],repositories:[],missing:[],suggestions:[],
        threads:Object.fromEntries((req.share || []).map(n=>[n.id,{key:"ref",code:"ABCDEFGHJ5",replies:[]}]))})};
    }});
  const p=open();
  p.switchView(spaceContext(space,null,[],[source],[]),cx);
  await settle();
  p.acceptCapture({id:"local1",path:"codex t1",source,body:"Original",anchor:fileNote()},cx);
  p.sendSessionNote(cx,p.notes[0],"idle");
  await settle();
  p.change(p.notes[0],{...p.notes[0],resolved:true},cx);
  p.acceptResponse({id:"response1",path:"codex t1",source,body:"Second note",anchor:{quote:"Captured text"}},cx);
  releaseClose();
  await settle();
  assert.equal(p.notes.find(n=>n.id==="local1").resolved,true);
  assert.equal(p.notes.find(n=>n.id==="response1").body,"Second note");
  assert.equal(p.error,null);
});

test("a session can receive feedback without Git, never redirects or retries", async () => {
  const space={id:"s",active:true,tabs:[{id:"tab",active:true}]};
  const a={space:"s",tab:"tab",address:"t1",app:"codex",status:"working"},b={...a,address:"t2",status:"idle"};
  const sent=[];
  const {open,cx,settle}=await panelFixture({spaces:()=>[space],agents:()=>[a,b],focused:()=>null,terminals:()=>[],panes:()=>[],
    hc:async args=>{sent.push(args);return {code:0};},
    exec:async (_,args)=>{
      const req=JSON.parse(args.at(-1));
      const threads=Object.fromEntries((req.share||[]).map(n=>[n.id,{key:"ref",code:"ABCDEFGHJ6",replies:[]}]));
      return {code:0,stdout:JSON.stringify({threads,trees:[],repositories:[],missing:[],suggestions:[]})};
    }});
  const p=open();
  p.switchView(spaceContext(space,null,[],[a,b],[]),cx);
  await settle();
  p.acceptCapture({id:"local1",path:"codex t1",source:{...a},body:"Explain",
    anchor:{kind:"session",label:"Session",quote:"rewrite"}},cx);
  assert.equal(p.edit,undefined);
  assert.equal(p.notes[0].body,"Explain");
  p.handoff(cx);
  assert.match(p.message,/rewrite/);
  p.recipient=b;
  p.send(cx);
  p.recipient={...a};
  const queue=()=>p.queued={agent:{...a},key:p.key,message:p.message,until:Date.now()+5000};
  queue();
  p.checkQueue(cx);
  a.status="blocked";
  p.checkQueue(cx);
  assert.equal(p.queued,null);
  assert.equal(sent.length,0);
  a.status="working";
  queue();
  a.status="idle";
  p.checkQueue(cx);
  await settle();
  p.checkQueue(cx);
  assert.equal(sent.length,1);
  assert.equal(sent[0][3],"t1");
  assert.equal(p.notes[0].delivery.status,"Sent");
  assert.ok(!p.notes[0].resolved);
});

function snapshots(t) {
  const fix=fixture(t);
  const call=req=>JSON.parse(execFileSync("python3",["-I","-B","-c",
    'import runpy,sys;p=sys.argv.pop(1);m=runpy.run_path(p);m["main"].__globals__["DATA"]=m["Path"](sys.argv.pop(1));m["main"]()',
    script,join(fix.parent,"snapshots"),JSON.stringify({space:"s",...req})],{encoding:"utf8",stdio:"pipe"}));
  return {...fix,call};
}

test("feedback compares dirty text, clean files, reversions, additions and removals without changing the index",t=>{
  const {root,write,git,call}=snapshots(t);
  write("staged","base\n");
  write("normal","a\n");
  write("revert","before\n");
  git("add",".");
  git("commit","-qm","fixture");
  write("staged","staged\n");
  git("add","staged");
  write("staged","first draft\n");
  write("revert","draft\n");
  write("added.md","first\n");
  const tree=scan([root])[0];
  const index=git("ls-files","-s");
  const snap=call({action:"snapshot",...tree});
  assert.equal(snap.skipped,0);
  write("staged","second draft\n");
  write("normal","b\n");
  write("revert","before\n");
  write("new","added\n");
  rmSync(join(root,"added.md"));
  const req={...tree,checkpoint:snap.id};
  const delta=call({action:"compare",...req});
  assert.deepEqual(delta.files.map(f=>[f.path,f.status]),[["added.md","D"],["new","A"],["normal","M"],["revert","M"],["staged","M"]]);
  const patch=path=>call({action:"preview",...req,...delta,file:delta.files.find(f=>f.path===path)}).patch;
  assert.match(patch("staged"),/-first draft\n\+second draft/);
  assert.match(patch("added.md"),/-first/);
  assert.match(patch("revert"),/-draft\n\+before/);
  assert.match(patch("normal"),/-a\n\+b/);
  assert.throws(()=>call({action:"compare",...req,space:"other"}),/belongs to another review/);
  assert.deepEqual(git("ls-files","-s"),index);
});

test("copy records the reviewed state, preserves the thread and compares the subsequent edit",async t=>{
  const {root,write,git,call}=snapshots(t);
  write("demo","original\n");
  git("add",".");
  git("commit","-qm","fixture");
  write("demo","draft\n");
  const space={id:"s",folder:root,active:true,tabs:[]};
  const {open,cx,settle,stored}=await panelFixture({spaces:()=>[space],agents:()=>[],focused:()=>null,
    terminals:()=>[],panes:()=>[],exec:async (_,args)=>({code:0,stdout:JSON.stringify(call(JSON.parse(args.at(-1))))})});
  let copied;
  cx.write_to_clipboard=s=>copied=s;
  const p=open();
  p.switchView(spaceContext(space,null,[],[],[]),cx);
  await settle();
  p.open(p.tree.files[0],cx);
  await settle();
  p.chooseLine(p.rows.findIndex(r=>r.kind==="+"),cx);
  p.comment.set_value("Please use the final copy");
  p.finish(true,cx);
  p.handoff(cx);
  p.send(cx,true);
  await settle();
  assert.match(copied,/Please use the final copy/);
  assert.ok(stored.has("feedback:"+p.scope));
  const id=p.notes[0].id;
  assert.equal(p.threadStatus(p.notes[0]),"Open");
  p.mode=null;
  write("demo","final\n");
  p.saveCheckpoint(cx,"review");
  await settle();
  const rounds=JSON.parse(stored.get("rounds:"+p.scope));
  assert.equal(rounds.length,2);
  assert.deepEqual(rounds[1].ids,[id]);
  p.compare(cx,"review",rounds[0]);
  await settle();
  assert.equal(p.tree.files.length,0);
  p.compare(cx,"feedback");
  await settle();
  assert.equal(p.tree.kind,"feedback");
  assert.match(p.preview.patch,/-draft\n\+final/);
  const preview=p.preview;
  p.compare(cx,p.tree.kind,p.tree.round,true);
  await settle();
  assert.equal(p.preview,preview);
  assert.equal(p.notes[0].id,id);
  assert.equal(p.linePosition(p.notes[0].anchor),null);
  assert.equal(p.threadStatus(p.notes[0]),"Diff changed. Verify");
  p.mail[id]={replies:[{author:"Agent",addressed:true,time:Date.now()+1}]};
  assert.equal(p.threadStatus(p.notes[0]),"Addressed. Verify");
  assert.ok(!p.notes[0].resolved);
  p.change(p.notes[0],{...p.notes[0],resolved:true,approved:true},cx);
  await settle();
  assert.equal(p.notes[0].approved,true);
  p.change(p.notes[0],{...p.notes[0],resolved:false,approved:false},cx);
  await settle();
  assert.equal(p.outgoing().length,1);
});

test("plan comparisons retain the submitted text and skip unchanged versions",t=>{
  const {root,write,call}=snapshots(t);
  write("doc.md","Plan A");
  const req={root,branch:"plan:doc.md",plan:true};
  const {stamp}=call({...req,action:"preview",file:{path:"doc.md",old:"doc.md"}});
  assert.match(stamp,/^[a-f0-9]{64}$/);
  const {id}=call({...req,action:"snapshot",approved:stamp});
  const compare=()=>call({...req,checkpoint:id,action:"compare"});
  assert.equal(compare().files.length,0);
  write("doc.md","Plan B");
  assert.throws(()=>call({...req,action:"snapshot",approved:stamp}),/plan changed/);
  const file=compare().files[0];
  assert.equal(file.add,1);
  assert.match(call({...req,checkpoint:id,file,action:"preview"}).patch,/-Plan A\n/);
});

test("branch browser finds local and remote refs and reviews committed changes without switching",t=>{
  const {root,parent,write,git}=fixture(t);
  write("doc.md","first\n");
  git("add",".");
  git("commit","-qm","start");
  git("switch","-qc","feature/item");
  write("doc.md","second\n");
  write("new.txt","one\ntwo\n");
  git("add",".");
  git("commit","-qm","feature");
  git("update-ref","refs/remotes/origin/feature/item","HEAD");
  git("switch","-q","main");
  write("base-only.txt","base\n");
  git("add",".");
  git("commit","-qm","base");
  git("update-ref","refs/remotes/origin/main","HEAD");
  git("symbolic-ref","refs/remotes/origin/HEAD","refs/remotes/origin/main");
  git("worktree","add","-q","-b","linked",join(parent,"other"));
  write("doc.md","local edits\n");
  write("loose.txt","not committed\n");
  const index=join(root,".git","index"),before=statSync(index).mtimeMs;
  const {branches,base}=read({action:"branches",root});
  assert.equal(base,"refs/remotes/origin/main");
  assert.equal(branches.length,5);
  const local=branches.find(b=>b.ref==="refs/heads/feature/item");
  const remote=branches.find(b=>b.ref==="refs/remotes/origin/feature/item");
  assert.equal(remote.head,local.head);
  assert.ok(local.updated>0);
  assert.equal(local.worktree,undefined);
  assert.equal(branches.find(b=>b.name==="linked").worktree,join(parent,"other"));
  assert.equal(branches.find(b=>b.name==="main").worktree,root);
  assert.equal(remote.worktree,undefined);
  const target=branches.find(b=>b.ref===base);
  const counts=read({action:"branchStats",root,base:target.head,heads:[local.head,target.head]}).stats;
  assert.deepEqual(counts[local.head],{ahead:1,behind:1,files:2,add:3,delete:1});
  assert.equal(counts[target.head].files,0);
  const req={action:"branch",root,ref:remote.ref,head:remote.head,baseRef:base,baseHead:target.head};
  const tree=read(req);
  assert.equal(tree.commit,remote.head);
  assert.equal(tree.base,"origin/main");
  assert.deepEqual(tree.files.map(f=>f.path),["doc.md","new.txt"]);
  assert.notEqual(scopeKey("s",tree),scopeKey("s",{...tree,ref:local.ref}));
  assert.notEqual(scopeKey("s",tree),scopeKey("s",{root,branch:tree.branch}));
  git("update-ref",remote.ref,"HEAD");
  assert.match(read(req).error,/changed/);
  const doc=show(tree,"doc.md");
  assert.equal(doc.text,"second\n");
  assert.match(doc.patch,/-first\n\+second/);
  assert.match(read({...req,ref:"HEAD~1"}).error,/branch/i);
  assert.equal(statSync(index).mtimeMs,before);
  assert.equal(git("branch","--show-current").toString().trim(),"main");
});


test("branch comparisons isolate missing history, protected files and committed images",t=>{
  const {root,git,write,call}=snapshots(t);
  assert.deepEqual(read({action:"branches",root}),{branches:[],base:null});
  const svg=w=>'<svg width="'+w+'" height="20"><rect width="15" height="15"/></svg>';
  write("shape.svg",svg(23));
  git("add",".");
  git("commit","-qm","start");
  const base=git("rev-parse","HEAD").toString().trim();
  git("switch","-qc","doc");
  write("shape.svg",svg(40));
  write("a.md","![sample](shape.svg)\n");
  write("b.bin",Buffer.from([0,5]));
  symlinkSync("shape.svg",join(root,"link"));
  git("add",".");
  git("commit","-qm","doc");
  const head=git("rev-parse","HEAD").toString().trim();
  const other=git("commit-tree","HEAD^{tree}","-m","unrelated").toString().trim();
  git("update-ref","refs/heads/another",other);
  write("shape.svg",svg(99));
  const stats=read({action:"branchStats",root,base,heads:[head,other]}).stats;
  assert.equal(stats[head].partial,true);
  assert.equal(stats[other].error,"No common ancestor");
  const req={action:"branch",root,baseRef:"refs/heads/main",baseHead:base};
  assert.match(read({...req,ref:"refs/heads/another",head:other}).error,/no common ancestor/);
  const review=read({...req,ref:"refs/heads/doc",head});
  assert.match(show(review,"link").error,/protected/);
  const render=["#111111","#aaaaaa","#cccccc","#454545","#ddaabb"];
  const doc=call({...review,action:"preview",file:review.files.find(f=>f.path==="a.md"),render});
  assert.equal(doc.figures[0].width,40);
  assert.match(feedback(review,[{path:"a.md",anchor:fileNote(),body:"review"}]),new RegExp(head));
});

test("branch picker loads on demand, reuses counts, and keeps pinned reviews separate",async()=>{
  const space={id:"s",active:true,tabs:[]},root="/fixture",requests=[],labels=[],clicks={};
  const branches=Array.from({length:16},(_,i)=>({name:"topic-"+i,ref:"refs/heads/topic-"+i,
    updated:16-i,head:String(i===2 ? 1 : i),remote:false}));
  const live={root,branch:"topic-1",files:[],folders:[]};
  const icons=new WeakMap(),glyphs={},tips={};
  const svg=path=>{const el=node();icons.set(el,path);return el;};
  const node=()=>new Proxy({}, {get:(target,key,chain)=>(...args)=>{
    if (key==="when" && args[0]) args[1](chain);
    if (key==="child" && typeof args[0]==="string") labels.push(args[0]);
    if (key==="child" && icons.has(args[0])) glyphs[target.id]=icons.get(args[0]);
    if (key==="id") target.id=args[0];
    if (key==="tooltip") tips[target.id]=args[0];
    if (key==="on_click") clicks[target.id]=args[0];
    return chain;
  }});
  const {open,cx,settle}=await panelFixture({
    spaces:()=>[space],agents:()=>[],focused:()=>null,terminals:()=>[],panes:()=>[],
    div:node,v_flex:node,h_flex:node,svg,Input:{new:node},Scrollbar:{vertical:node},v_virtual_list:()=>node(),settings:()=>({}),
    exec:async(_,args)=>{
      const req=JSON.parse(args.at(-1));
      requests.push(req);
      const data={
        scan:()=>({repositories:[{root,worktrees:[live]}],trees:[live],suggestions:[],missing:[]}),
        branches:()=>({branches,base:branches[0].ref}),
        branchStats:()=>({stats:Object.fromEntries(req.heads.map(head=>[head,{files:Number(head)}]))}),
        branch:()=>({...live,ref:req.ref,commit:req.head,baseRef:req.baseRef,baseHead:req.baseHead,fork:"fork",base:"topic-0",
          files:[{path:"a.js",old:"a.js",status:"M",stamp:[req.head]}]}),
        preview:()=>({patch:"@@ -1 +1 @@\n-old\n+new\n"})
      };
      return {code:0,stdout:JSON.stringify(data[req.action]())};
    }});
  const p=open();
  p.switchView(spaceContext(space,null,[],[],[]),cx);
  await settle();
  p.mode="worktrees";
  p.body({},space,cx);
  assert.deepEqual(requests.map(r=>r.action),["scan"]);
  clicks.branches0({},cx);
  await settle();
  assert.equal(p.mode,"branches");
  assert.equal(requests[2].heads.length,11);
  p.body({},space,cx);
  assert.ok(labels.includes("Base: topic-0"));
  assert.match(glyphs["branch-review-1"] || "",/chevron-right\.svg$/);
  assert.match(tips["branch-review-1"],/without switching/i);
  assert.match(tips["branch-review-0"],/different base/i);
  assert.ok(!clicks["branch-review-0"]);
  clicks["branch-next"]({},cx);
  await settle();
  assert.deepEqual(requests.at(-1).heads,["12","13","14","15"]);
  clicks["branches-sort-files"]({},cx);
  p.mode="worktrees";
  p.body({},space,cx);
  clicks["sort-0name"]({},cx);
  p.mode="branches";
  const second=open();
  assert.equal(second.branchSort.field,"files");
  assert.equal(second.branchSort.descending,true);
  assert.equal(second.tableSort.field,"name");
  assert.equal(second.tableSort.descending,false);
  assert.equal(p.branches.items[0].head,"15");
  p.branchSearch.set_value("TOPIC-15");
  p.branchSearch.emit("change",{},cx);
  assert.equal(p.branches.items.length,1);
  p.showBranches(cx,root);
  await settle();
  assert.equal(requests.length,4);
  p.branchSearch.emit("submit",{},cx);
  await settle();
  assert.equal(p.tree.commit,"15");
  assert.equal(requests.at(-1).commit,"15");
  assert.equal(p.preview.patch.includes("new"),true);
  assert.notEqual(p.scope,scopeKey("s",live));
  assert.equal(p.command("history",cx),false);
  assert.equal(p.command("turn",cx),false);
  p.ui().reviewView.filesPane(p,{},cx);
  clicks["back-branches"]({},cx);
  await settle();
  assert.equal(p.branches.query,"TOPIC-15");
  assert.equal(p.mode,"branches");
  p.showBranches(cx,root,true);
  await settle();
  assert.equal(requests.filter(r=>r.action==="branches").length,2);
  p.body({},space,cx);
  clicks["branch-base-0"]({},cx);
  await settle();
  assert.equal(p.branches.base.head,"15");
  assert.equal(requests.at(-1).base,"15");
  p.showBranches(cx,root,true);
  space.id="different";
  p.switchView(spaceContext(space,null,[],[],[]),cx);
  await settle();
  assert.equal(p.branches,null);
  assert.equal(p.mode,null);
});

test("local commit review stays on the selected revision, including the first commit",t=>{
  const {root,write,git,call}=snapshots(t);
  write("doc.md","first\n");
  git("add",".");
  git("commit","-qm","fixture");
  write("doc.md","second\n");
  git("commit","-qam","fixture");
  write("doc.md","later\n");
  const {commits}=call({action:"history",root});
  assert.equal(commits.length,2);
  for (const [i,{commit}] of commits.entries()) {
    const revision=call({action:"commit",root,commit});
    const {text,patch}=call({action:"preview",root,...revision,file:revision.files[0]});
    assert.equal(text,i ? "first\n" : "second\n");
    assert.doesNotMatch(patch,/later/);
    if (!i) assert.match(patch,/-first\n\+second/);
  }
});

test("search, navigation and comment shortcuts respect field focus and platform",async()=>{
  const {keyCommand,textHits,headings}=await import("./mods/markr/model.js");
  for (const field of ["comment","picker","search","find","patterns","base"]) {
    for(const key of "jkc[]?nv") assert.equal(keyCommand({key},field,true),undefined);
  }
  for(const [key,name] of Object.entries({j:"next",k:"prev",c:"comment","[":"prevHunk","]":"nextHunk","?":"help"}))
    assert.equal(keyCommand({key},null,true),name);
  assert.equal(keyCommand({key:"p",modifiers:{platform:true,shift:true}},null,true),"actions");
  assert.equal(keyCommand({key:"p",modifiers:{control:true}},null,false),"files");
  assert.equal(keyCommand({key:"enter",modifiers:{platform:true}},"comment",true),"save");
  assert.equal(keyCommand({key:"c",modifiers:{shift:true}},null,true),"whole");
  assert.equal(keyCommand({key:"c"},null,true,"modifiers"),undefined);
  assert.equal(textHits([],"aa [x]\n[x]","[X]").length,2);
  assert.equal(textHits([{text:"a"},{text:"X."}],null,".")[0].index,1);
  assert.deepEqual(headings("# Hello\n~~~js\n# fake\n~~~\n## Next").map(h=>h.name),["Hello","Next"]);
});

test("review state stays local and invalidates only edited files, filters never alter review totals",async()=>{
  const {open,cx}=await panelFixture();
  const p=open(),a={path:"a.js",stamp:["M",1]},b={path:"sub/b.g.dart",stamp:["A",2]};
  Object.assign(p,{scope:"one",tree:{fork:"head",files:[a,b]},file:a});
  p.toggleReviewed(cx);
  p.file=b;
  p.toggleReviewed(cx);
  p.tree.files=[a,{...b,stamp:["A",3]}];
  p.fileOptions({progress:"todo"});
  assert.equal(p.browser().done.size,1);
  assert.equal(p.browser().count,1);
  p.fileOptions({patterns:"*.g.dart,generated/"});
  assert.equal(p.browser().count,0);
  assert.equal(p.browser().total,2);
  p.notes=[{path:a.path},{path:b.path,resolved:true}];
  p.fileOptions({progress:"open",flat:true,compact:true});
  assert.deepEqual(p.browser().rows.map(r=>r.path),[a.path]);
  assert.equal(open().filter.compact,true);
});

test("review threads keep linear reading order with author dots, timestamps and readable body size",async()=>{
  const lines=[],dots=[];
  const box=()=>new Proxy({},{
    get:(node,k,el)=>(...args)=>{
      if (k==="when" && args[0]) args[1](el);
      if (k==="children") node.children=args[0];
      if (k==="child" && typeof args[0]==="string") lines.push(args[0]);
      if (k==="bg") { node.bg=args[0]; if (node.isDot) dots.push(args[0]); }
      if (k==="rounded_full") node.isDot=true;
      if (k==="text_size") node.text_size=args[0];
      if (k==="inspect") return node;
      if (k==="child" && typeof args[0]!=="string") (node.parts??=[]).push(args[0]);
      return el;
    }
  });
  const {open}=await panelFixture({v_flex:box,h_flex:box,div:box,settings:()=>({ui_font_size:16})});
  const p=open();
  const note={id:"t",body:"Did this change?",created:1700000000000,
    replies:[{author:"You",body:"Thanks",time:1700000200000}]};
  p.mail={t:{replies:[{author:"Agent",body:"Yes",time:1700000100000}]}};
  for (const [accent,ansi2] of [["#223344","#556677"],["#998877","#998877"]]) {
    lines.length=0;
    dots.length=0;
    const stack=p.messages({accent,ansi2,foreground:"#ffffff",dim:"#888888",border:"#333333"},note);
    const rows=stack.inspect().children.map(el=>el.inspect());
    assert.equal(rows.length,3);
    assert.deepEqual(dots,[accent,ansi2,accent]);
    for (const row of rows) {
      assert.equal(row.parts.at(-1).inspect().text_size,16);
    }
    assert.deepEqual(lines.filter(s=>!/^2023-/.test(s)),["You",note.body,"Agent","Yes","You","Thanks"]);
    assert.equal(lines.length,9);
  }
});

test("focused review sends shortcuts through the view, renders pickers, settings and a conversation",async()=>{
  const keys=[],labels=[],actions=new Map(),controls=new Map();
  let handleKey,focused=true;
  const node=()=>new Proxy({},{
    get:(o,k,el)=>(...args)=>{
      if (k==="when" && args[0]) args[1](el);
      if (k==="on_key_down" && o.id?.endsWith("-choices")) controls.get(o.id).key=key=>args[0]({key},cx);
      else if (k==="on_key_down" && (!o.id || o.id==="review-root")) handleKey=args[0];
      if (k==="on_action") actions.set(...args);
      if (k==="id") {o.id=args[0];controls.set(o.id,{});}
      if (o.id && k==="on_click") controls.get(o.id).click=()=>args[0]({},cx);
      if (o.id && k==="on_size_change") controls.get(o.id).resize=width=>args[0]({width},cx);
      if (o.id && k==="justify_end") controls.get(o.id).align="end";
      if (o.id && ["role","disabled","accessibility_label","tooltip","h","px","py","min_h","min_w"].includes(k)) controls.get(o.id)[k]=args[0];
      if (k==="child" && typeof args[0]==="string") labels.push(args[0]);
      return el;
    }
  });
  const space={id:"s",name:"QA Studio",named:true,tabs:[],active:true};
  const agent={space:"s",address:"t1",tab_name:"Review plan",status:"idle"};
  const tree={root:"/sample",branch:"main",fork:"abc",base:"main",folders:[],files:
    ["a.js","b.js"].map(path=>({path,old:path,status:"M",stamp:["M",1],add:1,delete:1}))};
  const {open,cx,settle}=await panelFixture({
    spaces:()=>[space],agents:()=>[agent],focused:()=>null,terminals:()=>[],panes:()=>[],
    shared:key=>key==="space.colors"?{s:"#ffeedd"}:{},
    settings:()=>({}),window:()=>({visible:true,active:false,platform:"macos"}),
    theme:()=>new Proxy({},{get:()=>"#998877"}),h_flex:node,v_flex:node,div:node,svg:node,
    Input:{new:node},Textarea:{new:node},Scrollbar:{vertical:node},Select:{new:node},Popup:{new:node},
    v_virtual_list:(_,end,h,id,rows)=>{rows({start:0,end});return node();},
    exec:async (_,args)=>{
      const request=JSON.parse(args.at(-1));
      const patch=request.file?.path==="b.js" ? (request.whitespace ? "" : "@@ -1 +1 @@\n-old\n+ old\n") :
        "@@ -1 +1 @@\n-old\n+new\n";
      const result=request.action==="scan" ? {trees:[tree],repositories:[],missing:[],suggestions:[]} : {patch};
      return {code:0,stdout:JSON.stringify(result)};
    }
  });
  cx.focus_handle=()=>({focus:()=>{focused=true;},is_focused:()=>focused});
  cx.stop_propagation=()=>{};
  cx.bind_keys=bindings=>keys.push(...bindings);
  const p=open();
  const draw=()=>{labels.length=0;actions.clear();controls.clear();p.render(cx);};
  const key=(key,modifiers)=>handleKey({key,modifiers},cx);
  p.width=1160;
  draw();
  await settle();
  draw();
  assert.ok(labels.includes("sample"));
  assert.ok(labels.includes("Review") && labels.includes("Inbox") && labels.includes("Repos"));
  assert.equal(controls.get("next-note").disabled,true);
  for (const width of [1380,540,810,1160]) {
    p.width=width;
    draw();
    assert.ok(controls.has("review-toolbar") && controls.has("review-footer"));
    assert.equal(controls.get("share").disabled,true,"Send review stays disabled with zero open notes");
    assert.equal(controls.get("file-controls")?.accessibility_label,"Filter changed files");
    assert.equal(controls.get("layer-options")?.accessibility_label,"Compare changes");
    assert.match(controls.get("commands").accessibility_label,/Commands/);
    assert.match(controls.get("refresh").accessibility_label,/Refresh/);
    for (const id of ["nav-review","inbox","folder","layer-staged","layer-unstaged","toggle-filters","next-note","commands","settings"]) {
      assert.equal(controls.get(id)?.role,"button",id);
      assert.ok(controls.get(id).accessibility_label,id);
    }
  }
  p.filtersOpen=true;
  draw();
  assert.equal(controls.get("review-tools")?.accessibility_label,"Review tools");
  for (const id of ["rounds","continuous","watch","progress-todo","progress-open","order-path"]) {
    assert.equal(controls.get(id)?.role,"button",id);
  }
  p.filtersOpen=false;
  assert.ok(keys.length && keys.every(k=>k.context==="MarkrReview"));
  actions.get("markr_files")({},cx);
  draw();
  p.picker.set_value("bj");
  p.pick(cx);
  await settle();
  draw();
  assert.equal(p.file.path,"b.js");
  const livePreview=p.preview;
  space.folder="/new-working-directory";
  draw();
  assert.equal(p.preview,livePreview);
  assert.equal(p.file.path,"b.js");
  await settle();
  draw();
  assert.equal(p.preview,livePreview);
  // Open unified Inbox workspace (agents strip starts collapsed to preserve reading space)
  controls.get("inbox").click();
  draw();
  assert.equal(p.mode,"inbox");
  assert.ok(!controls.has("review-footer"),"Review footer must not bleed into Inbox");
  controls.get("toggle-agents").click();
  draw();
  assert.ok(labels.includes("Review plan"));
  const first={id:"old",path:"test t1",source:{space:"s",address:"t1"},body:"Earlier",captured:1700000000000,
    anchor:{kind:"session",label:"Session selection",quote:"Original text"}};
  p.selectTree(p.sessions,cx);
  p.mode="inbox";
  p.notes=[{...first,delivery:{status:"Sent"}}];
  p.selectedInboxId="old";
  draw();
  assert.ok(labels.includes("Sent"));
  // Switch to Repos workspace and back
  controls.get("folder").click();
  draw();
  assert.ok(labels.includes("Repositories"));
  controls.get("inbox").click();
  draw();
  p.notes=[first,{...first,id:"new",body:"Most recent",captured:first.captured+60000}];
  p.mail={old:{replies:[{author:"Agent",body:"Done now",time:first.captured+120000}]}};
  p.selectedInboxId="old";
  draw();
  assert.ok(labels.includes("Replied"));
  assert.ok(labels.filter(s=>/2023-11-\d\d \d\d:\d\d/.test(s)).length>=2);
  controls.get("notes-order-trigger").click();
  draw();
  controls.get("notes-order-option-activity").click();
  draw();
  assert.equal(open().noteSort.field,"activity");
  controls.get("all-replyold").click();
  draw();
  assert.ok(labels.includes("Done now"),"Reply must keep the previous agent message visible");
  assert.ok(labels.includes("Cmd+Enter to send"));
  assert.ok(controls.get("submit-note").disabled);
  p.comment.set_value("Follow up");
  draw();
  assert.ok(!controls.get("submit-note").disabled);
  controls.get("cancel").click();
  draw();
  assert.ok(controls.has("all-replyold") && labels.includes("Done now"));
  assert.ok(!labels.includes("Follow up"));
  // Removing the thread mid-draft still keeps the composer & cancel button reachable
  controls.get("all-replyold").click();
  p.comment.set_value("Unsent text");
  p.notes=p.notes.filter(n=>n.id!=="old");
  draw();
  assert.ok(controls.has("cancel"),"A removed thread must not hide an open draft");
  assert.ok(!controls.get("submit-note")?.click && !controls.get("save")?.click);
  assert.equal(p.comment.value(),"Unsent text");
  controls.get("cancel").click();
  draw();
  // Return to Review workspace and inspect diff options & file header
  controls.get("nav-review").click();
  await settle();
  draw();
  assert.equal(p.file.path,"b.js");
  assert.ok(controls.get("whole")?.accessibility_label.includes("Shift+C"));
  p.diffOptionsOpen=true;
  for (const width of [540,810,1160]) {
    p.width=width;
    draw();
    assert.equal(controls.get("file-heading").accessibility_label,"File review");
    assert.equal(controls.get("diff-options")?.accessibility_label,"Diff display");
    assert.match(controls.get("reviewed").accessibility_label,/Mark as reviewed/);
    assert.match(controls.get("whole").accessibility_label,/whole file/);
    assert.match(controls.get("diff-split").accessibility_label,/Side by side/);
    assert.match(controls.get("diff-whitespace").accessibility_label,/Ignore whitespace/);
    assert.ok(controls.has("expand-diff"));
    assert.ok(controls.has("code-area"));
  }
  const fileScrolls=[];
  p.fileScroll.scroll_to_item=index=>fileScrolls.push(index);
  // Test Split/Unified toggle + diff options popover
  controls.get("diff-split").click();
  await settle();
  draw();
  assert.equal(controls.has("code-x"),false,"Split columns must fit inside the viewport");
  assert.ok(labels.includes("Original") && labels.includes("Changed"));
  p.scroll.offset=()=>({y:0});
  controls.get("split-diff").resize(340);
  draw();
  assert.ok(p.layoutRows().columns>=11,"Narrow split keeps space for code");
  controls.get("split-diff").resize(800);
  draw();
  assert.ok(p.layoutRows().columns>=30);
  controls.get("diff-unified").click();
  await settle();
  draw();
  assert.ok(controls.has("code-x"),"Unified lines still scroll horizontally");
  controls.get("diff-whitespace").click();
  await settle();
  draw();
  assert.ok(labels.some(text=>text.includes("Turn off Ignore whitespace")));
  controls.get("diff-whitespace").click();
  await settle();
  draw();
  assert.deepEqual(fileScrolls,[],"Changing the diff display must keep the file list in place");
  controls.get("diff-fold").click();
  draw();
  assert.match(controls.get("expand-diff").tooltip,/stay folded/);
  controls.get("diff-fold").click();
  p.diffOptionsOpen=false;
  draw();
  focused=false;
  key("j");
  assert.equal(p.file.path,"b.js");
  focused=true;
  key("j");
  await settle();
  draw();
  assert.equal(p.file.path,"a.js");
  key("]");
  assert.equal(p.rows[p.cursor].kind,"-");
  key("c");
  draw();
  assert.ok(labels.includes("Saved to review"));
  assert.ok(labels.includes("Cmd+Enter to save"));
  assert.ok(!labels.includes("Cmd+Enter to send"));
  p.comment.set_value("Was this intentional?");
  p.typing="comment";
  key("j");
  assert.ok(p.edit);
  key("enter",{platform:true});
  p.typing=null;
  draw();
  assert.ok(labels.includes("Was this intentional?"));
  assert.equal(controls.get("next-note").disabled,false);
  const thread=p.notes[0].id;
  const revealed=[];
  p.repliesScroll={scroll_to_item:i=>revealed.push(i)};
  p.mail[thread]={replies:[{author:"Agent",body:"I can change it.",time:Date.now()}]};
  controls.get("in-reply"+thread).click();
  draw();
  assert.ok(labels.includes("Was this intentional?"),"Keep the discussion next to the diff while replying");
  assert.equal(revealed.at(-1),1,"Bring the latest reply into view");
  assert.ok(controls.has("reply-"+thread) && controls.has("code-area"));
  assert.ok(!controls.has("submit-note"));
  assert.ok(!controls.get("hide-thread")?.click);
  p.comment.set_value("A saved draft");
  key("escape");
  draw();
  controls.get("in-reply"+thread).click();
  draw();
  assert.equal(p.comment.value(),"A saved draft","Reply resumes the draft for this discussion");
  controls.get("cancel").click();
  draw();
  assert.ok(controls.has("in-reply"+thread));
  // Open Threads inspector right beside the diff
  controls.get("toggle-inspector").click();
  draw();
  assert.equal(p.inspectorOpen,true);
  assert.ok(controls.has("inspector-pane") && controls.has("code-area"));
  controls.get("toggle-inspector").click();
  draw();
  // Reply from Inbox workspace
  controls.get("inbox").click();
  draw();
  p.selectedInboxId=thread;
  draw();
  controls.get("all-reply"+thread).click();
  draw();
  assert.ok(controls.has("notes-list") && labels.includes("Was this intentional?"));
  assert.ok(controls.get("save").disabled);
  assert.equal(p.comment.value(),"","Cancel discards the draft");
  p.comment.set_value("Follow up on the change");
  draw();
  controls.get("save").click();
  draw();
  assert.ok(controls.has("notes-list") && labels.includes("Follow up on the change"));
  controls.get("nav-review").click();
  draw();
  assert.ok(labels.includes("Mark reviewed"));
  key("v");
  draw();
  assert.ok(labels.includes("Reviewed"));
  assert.equal(p.browser().done.size,1);
  key("n");
  assert.equal(p.thread,p.notes[0].id);
  actions.get("markr_find")({},cx);
  p.find.set_value("new");
  p.findNext(cx,0);
  draw();
  assert.equal(p.rows[p.cursor].text,"new");
  key("escape");
  key("?");
  draw();
  assert.ok(labels.includes("Find changed file"));
  key("escape");
  draw();
  actions.get("markr_actions")({},cx);
  p.picker.set_value("settings");
  p.pick(cx);
  draw();
  assert.ok(labels.includes("Preview cache"));
  assert.ok(labels.includes("Git-ignored files"));
  assert.ok(labels.includes("Files & Source Control") && labels.includes("Review") && labels.includes("Performance"));
  assert.ok(controls.has("edit-shortcuts"));
  controls.get("cache-trigger").click();
  draw();
  controls.get("cache-choices").key("down");
  controls.get("cache-choices").key("enter");
  assert.equal(p.filter.cache,32);
  draw();
  controls.get("cache-trigger").click();
  draw();
  controls.get("cache-choices").key("escape");
  assert.equal(p.filter.cache,32);
  draw();
  controls.get("edit-shortcuts").click();
  draw();
  assert.ok(labels.includes("Herdr") && labels.includes("Markr"));
  assert.ok(labels.includes("Toggle Markr"));
  assert.ok(labels.includes("Annotate agent selection"));
  assert.ok(!controls.has("record-save"));
  controls.get("record-next").click();
  draw();
  assert.ok(labels.includes("Press a shortcut"));
  key("k");
  draw();
  assert.ok(labels.some(label=>label.includes("Previous file.")));
  assert.ok(controls.get("save-next").disabled);
  key("x");
  draw();
  controls.get("save-next").click();
  draw();
  assert.ok(controls.has("reset-next"));
  key("escape");
  draw();
  assert.ok(labels.includes("Preview cache"));
  key("escape");
  p.handoff(cx);
  draw();
  assert.ok(labels.includes(p.message));
});

test("inbox identifies the deepest checkout, explicit links, shared progress and session changes",async()=>{
  const {agentRef,associations}=await import("./mods/markr/model.js");
  const space={id:"s",active:true,tabs:[]};
  const a={space:"s",tab:"tab",address:"t2",app:"a",pane:"pane",status:"working"};
  const live=[{address:"t2",created_ms:123,foreground:{cwd:"/a/b/c"}}];
  const context=()=>spaceContext(space,null,[],[a],live);
  const tree={root:"/a",branch:"main",folders:[],files:[{path:"a",stamp:[1]}]};
  const repos=[{root:"/a",worktrees:[tree,{root:"/a/b",branch:"topic"}]}];
  let answered=false,tick;
  const {open,cx,settle,stored}=await panelFixture({spaces:()=>[space],agents:()=>[a],terminals:()=>live,panes:()=>[],focused:()=>null,
    window:()=>({visible:true,active:true}),
    exec:async()=>({code:0,stdout:JSON.stringify({trees:[tree],repositories:repos,missing:[],suggestions:[],
      threads:answered?{a:{replies:[{time:6}]}}:{}})})});
  cx.timer.every=(_,fn)=>tick=fn;
  const p=open();
  p.listen=()=>{};
  p.switchView(context(),cx);
  await settle();
  const link=associations(context(),repos,p.assigned)[0];
  assert.equal(link.checkout.branch,"topic");
  p.assigned.set(link.key,"/a");
  p.storeLinks();
  const source=agentRef(context().agents[0]);
  stored.set("notes-v1:"+scopeKey("s",p.sessions),JSON.stringify([{id:"a",shared:true,source,delivery:{target:source,time:5}}]));
  const q=open();
  q.listen=()=>{};
  q.switchView(context(),cx);
  await settle();
  q.showInbox(cx);
  await settle();
  const row=q.inboxRows(context())[0];
  assert.equal(row.linked,"/a");
  assert.equal(row.waiting,1);
  assert.equal(row.review.done,0);
  a.status="idle";
  answered=true;
  q.mailDirty = true;
  tick(cx);
  await settle();
  assert.equal(q.inboxRows(context())[0].agent.status,"idle");
  assert.equal(q.inboxRows(context())[0].waiting,0);
  live[0].created_ms++;
  assert.equal(q.inboxRows(context())[0].linked,undefined);
  assert.equal(q.inboxRows(context())[0].notes.length,0);
  assert.equal(q.matches(source,"idle"),false);
});

test("response review reads only selected rows, combines passages and file notes, and copies without submitting",async()=>{
  const {captureQuote}=await import("./mods/markr/model.js");
  const source={space:"s",address:"t1",tab:"tab",app:"codex"};
  const selection={start:{row:10,col:0},end:{row:139,col:9}};
  const calls=[];
  const selected=captureQuote({agent:source,selection},(target,row,n)=>{
    calls.push([target,row,n]);
    return {total:170,rows:Array.from({length:n},()=>({cells:[{text:"A"}]}))};
  },true);
  assert.deepEqual(calls,[["t1",10,128],["t1",138,2]]);
  assert.equal(selected.anchor.quote.length,259);
  const a={...source,status:"idle"},space={id:"s",active:true,tabs:[]};
  const tree={root:"/demo",branch:"main",base:"main",fork:"abc",files:[],folders:[]};
  const focused=[],shared=[];
  const {open,cx,settle,stored}=await panelFixture({spaces:()=>[space],agents:()=>[a],focused:()=>null,terminals:()=>[],panes:()=>[],
    run:(cmd,args)=>focused.push([cmd,args.terminal]),notify(){},hc:()=>assert.fail("sent"),
    exec:async (_,args)=>{
      const req=JSON.parse(args.at(-1));
      const start=shared.length;
      if(req.share) shared.push(...req.share);
      return {code:0,stdout:JSON.stringify({trees:[tree],repositories:[],missing:[],suggestions:[],id:"r",
        replyMode:req.recipient===null?"cli":"skill",
        threads:Object.fromEntries((req.share||[]).map((n,i)=>[n.id,{code:"ABCDEFGHJ"+(start+i+2),replies:[]}]))})};
    }});
  const p=open();
  let copy;
  cx.write_to_clipboard=s=>copy=s;
  p.switchView(spaceContext(space,null,[],[a],[]),cx);
  await settle();
  stored.set("notes-v1:"+p.scope,JSON.stringify([{id:"file",path:"a.js",anchor:fileNote(),body:"File note"}]));
  p.acceptCapture({...selected,id:"other",source:{...source,address:"t2"},body:"Other agent"},cx);
  p.scan(cx,true);
  assert.equal(p.busy,true);
  selected.anchor.quote="# Start\n\nFirst\n\nPrivate paragraph\n\nLast";
  p.acceptResponse({...selected,id:"text"},cx);
  await settle();
  assert.equal(p.response.id,"text");
  assert.equal(p.markdown,true);
  for (const text of ["First","Last"]) {
    p.compose(markdownAnchor(p.preview.text,{text}),cx);
    p.comment.set_value("Check "+text);
    p.finish(true,cx);
  }
  p.handoff(cx);
  assert.equal(p.included.size,2);
  assert.equal(p.recipient.address,"t1");
  p.included.add("file");
  p.prepare();
  p.send(cx,"focus");
  await settle();
  assert.match(copy,/Check First[\s\S]*Check Last[\s\S]*File note/);
  assert.deepEqual([...copy.matchAll(/markr reply ([A-Z2-9]{10})/g)].map(m=>m[1]),
    ["ABCDEFGHJ2","ABCDEFGHJ3","ABCDEFGHJ4"]);
  assert.doesNotMatch(copy,/Other agent|Private paragraph/);
  assert.doesNotMatch(JSON.stringify(shared),/Private paragraph/);
  assert.deepEqual(focused,[["agent.focus","t1"]]);
});

test("a reply draft follows its thread across Spaces and cannot go to a closed thread",async()=>{
  const {open,cx,stored}=await panelFixture();
  const p=open();
  p.space="s";
  p.selectTree(p.sessions,cx);
  const scope=p.scope;
  const n={id:"one",path:"codex t1",source:{space:"s",address:"t1"},body:"Question",
    anchor:{kind:"session",label:"Session selection",quote:"Original text"}};
  p.acceptCapture(n,cx);
  p.compose(n.anchor,cx,{path:n.path,anchor:n.anchor,source:n.source,replyTo:n.id});
  p.comment.set_value("My follow-up");
  p.space="other";
  p.selectTree(p.sessions,cx);
  assert.ok(!p.edit);
  p.space="s";
  p.selectTree(p.sessions,cx);
  assert.equal(p.edit.replyTo,n.id);
  assert.equal(p.comment.value(),"My follow-up");
  p.notes[0].resolved=true;
  p.submitComment(cx);
  assert.equal(p.comment.value(),"My follow-up");
  assert.ok(!p.notes[0].replies);
  assert.match(p.error,/closed|resolved/i);
  assert.ok(stored.has("draft:"+scope));
  p.finish(false,cx);
  assert.ok(!stored.has("draft:"+scope));
});

test("a new panel restores only its own draft and clears storage after cancel",async()=>{
  const {open,cx,stored}=await panelFixture();
  const tree={root:"/a",branch:"main",fork:"abc",files:[]};
  const p=open();
  p.space="s";
  p.selectTree(tree,cx);
  p.file={path:"a.js"};
  p.compose(fileNote(),cx);
  p.comment.set_value("local only");
  p.comment.emit("change",{},cx);
  const q=open();
  q.space="other";
  q.selectTree(tree,cx);
  assert.equal(q.drafts.size,0);
  q.space="s";
  q.selectTree(tree,cx);
  q.resumeDraft(cx);
  assert.equal(q.comment.value(),"local only");
  assert.equal(q.outgoing().length,0);
  q.finish(false,cx);
  assert.ok(!stored.has("draft:"+p.scope));
});

test("a new panel restores Markdown drafts in their original review mode",async()=>{
  const text="# Plan\n\nReview this paragraph.\n";
  const patch="@@ -1 +1 @@\n-Old plan\n+New plan\n";
  const {open,cx,settle}=await panelFixture({
    theme:()=>({surface:"#000",foreground:"#eee",muted:"#ccc",raised:"#111",accent:"#def"}),
    exec:async (_,args)=>({code:0,stdout:JSON.stringify(JSON.parse(args.at(-1)).render ? {text,patch} : {patch})})
  });
  const file={path:"plan.md",status:"M",stamp:["M",1]};
  const tree={root:"/sample",branch:"main",fork:"abc",files:[file]};
  const visit=(space,version=tree)=>{
    const panel=open();
    panel.space=space;
    panel.selectTree(version,cx);
    return panel;
  };
  const p=visit("preview");
  p.open(file,cx,true);
  await settle();
  p.compose(markdownAnchor(p.preview.text,{text:"Review this paragraph."}),cx);
  p.comment.set_value("Preview draft");
  p.comment.emit("change",{},cx);

  const revised={...tree,files:[{...file,stamp:["M",2]}]};
  const q=visit("preview",revised);
  await settle();
  assert.equal(q.markdown,true);
  assert.equal(q.edit.anchor.quote,"Review this paragraph.");
  assert.equal(q.comment.value(),"Preview draft");
  assert.equal(q.draftChanged,true);
  q.finish(false,cx);
  q.compose(fileNote(),cx);
  q.comment.set_value("Whole file in Preview");
  q.comment.emit("change",{},cx);
  const whole=visit("preview",revised);
  await settle();
  assert.equal(whole.markdown,true);
  assert.equal(whole.comment.value(),"Whole file in Preview");

  const d=visit("diff");
  d.open(file,cx,false);
  await settle();
  d.chooseLine(d.rows.findIndex(row=>row.kind==="+"),cx);
  d.comment.set_value("Diff draft");
  d.comment.emit("change",{},cx);
  const restored=visit("diff");
  await settle();
  assert.equal(restored.markdown,false);
  assert.equal(restored.edit.anchor.kind,"lines");
  assert.equal(restored.comment.value(),"Diff draft");
  assert.equal(restored.draftChanged,false);
});

test("split view wraps both sides without moving anchors onto blank padding",async()=>{
  const {diffLayout,fragments,displayRuns}=await import("./mods/markr/model.js");
  const before="const old = 123456789;",after="const x = 1;";
  const rows=diffRows({patch:"@@ -1,2 +1,3 @@\n-"+before+"\n+"+after+"\n+added\n end\n"});
  const {view,positions,wraps}=diffLayout(rows,true,false,-1,12);
  assert.equal(positions.get(2),1);
  assert.equal(positions.get(3),3);
  assert.equal(view[2].left,1);
  assert.equal(view[2].right,null);
  assert.equal(view[3].left,null);
  assert.equal(view[3].right,3);
  const runs=fragments(before,after,true);
  const pieces=view.filter(pair=>pair.left===1).flatMap(pair=>displayRuns(runs,wraps.get(1),pair.part));
  assert.equal(pieces.map(run=>run.text).join(""),before);
  assert.ok(pieces.at(-2).changed);
  const {open,cx}=await panelFixture();
  const p=open();
  p.tree={};p.file={path:"a"};p.rows=rows;
  p.diffClick(view[2],true,cx);
  assert.ok(!p.edit);
  p.diffClick(view[2],false,cx);
  assert.equal(p.edit.anchor.side,"old");
  assert.equal(p.edit.anchor.from,1);
  assert.equal(p.edit.anchor.quote,before);
  p.finish(false,cx);
  p.filter.split=true;
  const end=view.at(-1), active=[{a:{side:"new",from:3,to:3},n:{id:"other"}}];
  p.diffClick(end,false,cx,active);
  assert.equal(p.edit?.anchor.side,"old");
  assert.equal(p.edit.anchor.from,2);
  p.finish(false,cx);
  p.diffClick(end,true,cx,active);
  assert.equal(p.thread,"other");
});

test("split view wraps at spaces and keeps wide characters, tabs and joined emoji intact",async()=>{
  const {diffLayout,codeText,displayRuns}=await import("./mods/markr/model.js");
  const text=["class Markr extends View", "a\tb", "abc東👨‍💻de\u0301f", "aaaaaaa", "a".repeat(4000)];
  const rows=text.map(text=>({kind:" ",text}));
  const lines=(i,columns)=>{
    const {view,wraps}=diffLayout(rows,true,false,-1,columns);
    return view.filter(p=>p.left===i).map(p=>{
      assert.equal(p.right,p.left);
      return displayRuns([{text:codeText(text[i])}],wraps.get(i),p.part)[0].text;
    });
  };
  assert.deepEqual(lines(0,21),["class Markr extends ","View"]);
  assert.deepEqual(lines(1,5),["a    ","b"]);
  assert.deepEqual(lines(2,4),["abc","東👨‍💻","de\u0301f"]);
  assert.deepEqual(lines(3,3),["aaa","aaa","a"]);
  assert.equal(lines(4,40).join(""),"a".repeat(3600)+"...");
  assert.equal(diffLayout(rows,false,false,-1,4).view.length,rows.length);
});

test("split view preserves source lines, word spans and hidden context on navigation",async()=>{
  const {diffLayout,fragments}=await import("./mods/markr/model.js");
  const rows=diffRows({patch:"@@ -1,4 +1,5 @@\n a\n b\n c\n-const x = 1;\n+const x = 2;\n+added\n"});
  const split=diffLayout(rows,true,true);
  assert.equal(split.view[1].gap,3);
  assert.equal(split.view[2].left,4);
  assert.equal(split.view[2].right,5);
  assert.equal(split.positions.get(5),2);
  assert.equal(split.view[3].left,null);
  assert.equal(diffLayout(rows,true,true,2).positions.get(2),2);
  const runs=fragments(rows[4].text,rows[5].text,true);
  assert.equal(runs.map(s=>s.text).join(""),"const x = 1;");
  assert.equal(runs[0].color,"ansi5");
  assert.deepEqual(runs.filter(s=>s.changed).map(s=>s.text),["1"]);
  const {open,cx}=await panelFixture();
  const p=open();
  p.tree={};p.file={path:"a"};p.rows=rows;
  p.diffClick(split.view[2],false,cx);
  assert.equal(p.edit.anchor.side,"old");
  p.finish(false,cx);
  p.diffClick(split.view[2],true,cx);
  assert.equal(p.edit.anchor.side,"new");
  assert.equal(p.edit.anchor.from,4);
});

test("index, tracked working edits and arbitrary commit pairs never mix content or write Git",t=>{
  const {root,git,write}=fixture(t);
  write("demo.md","one\n");
  git("add",".");git("commit","-qm","first");
  const from=git("rev-parse","HEAD").toString().trim();
  write("demo.md","two\n");
  git("commit","-qam","second");
  const to=git("rev-parse","HEAD").toString().trim();
  write("demo.md","three\n");
  git("add","demo.md");
  write("demo.md","  three\n");
  write("other","untracked");
  const before=git("ls-files","-s");
  const layer=name=>read({action:"layer",root,layer:name,branch:"main",head:to});
  const staged=layer("staged"),working=layer("unstaged");
  assert.notEqual(scopeKey("s",staged),scopeKey("s",working));
  assert.equal(working.files.length,1);
  assert.equal(show(staged,"demo.md").text,"three\n");
  assert.match(show(staged,"demo.md").patch,/-two\n\+three/);
  assert.match(show(working,"demo.md").patch,/-three\n\+  three/);
  assert.equal(show({...working,whitespace:true},"demo.md").patch,"");
  const pair=read({action:"range",root,from,to});
  assert.equal(show(pair,"demo.md").text,"two\n");
  assert.match(show(pair,"demo.md").patch,/-one\n\+two/);
  assert.ok(read({action:"range",root,from:"--help",to}).error);
  assert.deepEqual(git("ls-files","-s"),before);
  git("add","demo.md");
  assert.ok(show(staged,"demo.md").error);
});

test("image review compares committed SVGs with local or staged copies and refuses unsafe assets",t=>{
  const {root,git,write,call}=snapshots(t);
  const icon=w=>'<svg width="'+w+'" height="8" xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8"/></svg>';
  write("demo.svg",icon(8));
  git("add",".");git("commit","-qm","first");
  write("demo.svg",icon(9));git("add","demo.svg");
  write("demo.svg",icon(10));
  const tree=scan([root])[0];
  const images=view=>call({action:"images",...view,file:view.files[0]});
  const data=images(tree);
  assert.equal(data.before.width,8);
  assert.equal(data.after.width,10);
  const staged=read({action:"layer",root,head:tree.head,branch:"main",layer:"staged"});
  assert.equal(images(staged).after.width,9);
  write("demo.svg",icon(10).replace("<rect","<script/><rect"));
  assert.ok(images(tree).after.error);
});

test("continuous review includes folded files, but follows an explicit file role filter",async()=>{
  const {open,cx}=await panelFixture({exec:async()=>({code:0,stdout:'{"items":[]}'})});
  const p=open();
  p.tree={root:"/repo",files:[{path:"a.js"},{path:"dist/a.js"}]};
  p.continuous(cx);
  assert.deepEqual(p.stream.files.map(f=>f?.path),["a.js","dist/a.js"]);
  p.fileOptions({role:"generated"});
  p.continuous(cx);
  assert.deepEqual(p.stream.files.map(f=>f?.path),["dist/a.js"]);
});

test("continuous review honors filters and patch files stay isolated from the checkout",async t=>{
  const {root,git,write,parent}=fixture(t);
  write("keep","old\n");git("add",".");git("commit","-qm","fixture");
  write("keep","new\n");
  write("hidden","skipped\n");write("more","added\n");
  const path=join(parent,"sample.diff");
  const diff=git("diff").toString();
  writeFileSync(path,diff);
  const space={id:"s",folder:root,active:true,tabs:[]};
  const {open,cx,settle,requests}=await panelFixture({spaces:()=>[space],agents:()=>[],focused:()=>null,
    pickFiles:async()=>[path],terminals:()=>[],panes:()=>[]});
  const p=open();
  p.switchView(spaceContext(space,null,[],[],[]),cx);
  await settle();
  p.fileOptions({patterns:"hidden"});
  p.continuous(cx);
  await settle();
  assert.equal(p.stream.files.length,2);
  assert.ok(p.stream.rows.some(r=>r.kind==="+" && r.text==="new"));
  assert.ok(p.stream.rows.some(r=>r.file.path==="more"));
  assert.equal(requests.filter(r=>r.action==="sequence").length,1);
  p.mode=null;
  p.command("patch",cx);
  await settle();
  assert.equal(p.tree.patch,true);
  assert.ok(p.rows.some(r=>r.kind==="-" && r.text==="old"));
  const stamp=p.file.stamp;
  writeFileSync(path,"bad");
  assert.ok(read({action:"patch",path,stamp}).error);
  assert.equal(git("diff").toString(),diff);
  assert.ok(read({action:"sequence",files:Array(9).fill({})}).error);
});

test("GitHub is explicit, pins both commits, checks for drift and posts only the selected text once",async t=>{
  const {root,git,write}=fixture(t);
  write("demo","old");git("add",".");git("commit","-qm","first");
  const baseRefOid=git("rev-parse","HEAD").toString().trim();
  write("demo","new");git("commit","-qam","second");
  const headRefOid=git("rev-parse","HEAD").toString().trim();
  const space={id:"s",folder:root,active:true,tabs:[]},calls=[];
  const pr={number:1,url:"https://github.com/example/sample/pull/1",headRefName:"topic",baseRefName:"main",headRefOid,baseRefOid};
  let changed=true;
  const {open,cx,settle}=await panelFixture({spaces:()=>[space],agents:()=>[],focused:()=>null,
    terminals:()=>[],panes:()=>[],exec:async(cmd,args)=>{
      if(cmd==="python3") return {code:0,stdout:JSON.stringify(read(JSON.parse(args.at(-1))))};
      assert.equal(cmd,"gh");
      calls.push(args);
      return {code:0,stdout:JSON.stringify(args[1]==="list"?[pr]:changed?{...pr,headRefOid:"other"}:pr)};
    }});
  const p=open();
  p.switchView(spaceContext(space,null,[],[],[]),cx);
  await settle();
  assert.equal(calls.length,0);
  p.listPulls(cx,root);
  await settle();
  assert.equal(p.pulls.items.length,1);
  p.compareCommit(null,cx,{root,action:"pull",url:pr.url,base:"main",name:"topic",from:baseRefOid,to:headRefOid});
  await settle();
  assert.equal(p.tree.commit,headRefOid);
  for (const body of ["Share this","Private"]) {
    p.compose(fileNote(),cx);
    p.comment.set_value(body);
    p.finish(true,cx);
  }
  p.previewPost();
  assert.equal(p.postText(p.post),"");
  p.post.selected.add(p.notes[0].id);
  p.submitPost(cx);
  await settle();
  assert.match(p.post.error,/changed/);
  assert.deepEqual(calls.map(c=>c[1]),["list","view"]);
  changed=false;
  p.submitPost(cx);
  p.submitPost(cx);
  await settle();
  p.submitPost(cx);
  assert.equal(p.post.done,true);
  assert.equal(calls.length,4);
  assert.deepEqual([...calls.at(-1)],["pr","review",pr.url,"--comment","--body","demo (Whole file)\nShare this"]);
});

test("snapshot diffs keep Git line numbers when a line contains Unicode separators",t=>{
  const {root,git,write,call}=snapshots(t);
  write("demo","base\nnext\n");
  git("add","demo");git("commit","-qm","fixture");
  write("demo","before\u2028+first\nnext\n");
  const tree=scan([root])[0];
  const snap=call({action:"snapshot",...tree});
  write("demo","after\u2028+second\nnext\n");
  const req={...tree,checkpoint:snap.id};
  const delta=call({action:"compare",...req});
  assert.deepEqual([delta.files[0].add,delta.files[0].delete],[1,1]);
  const preview=call({action:"preview",...req,...delta,file:delta.files[0]});
  assert.equal(preview.patch,"--- \n+++ \n@@ -1,2 +1,2 @@\n-before\u2028+first\n+after\u2028+second\n next\n");
});

test("Git review refuses executable filters for working files but still shows staged changes",t=>{
  const {root,git,write,parent}=fixture(t);
  write(".gitattributes","demo.md filter=fixture\n");
  write("demo.md","original\n");
  git("add",".");git("commit","-qm","fixture");
  write("demo.md","staged\n");git("add","demo.md");
  write("demo.md","working copy\n");
  const before=scan([root])[0];
  const config=join(parent,"filters");
  git("config","--file",config,"filter.fixture.clean","false");
  git("config","--file",config,"filter.fixture.required","true");
  git("config","include.path",config);
  const error=/executable Git filters/;
  assert.match(scan([root])[0].error,error);
  assert.match(show(before,"demo.md").error,error);
  assert.match(read({action:"layer",...before,layer:"unstaged"}).error,error);
  const staged=read({action:"layer",...before,layer:"staged"});
  assert.equal(show(staged,"demo.md").text,"staged\n");
});

test("rendering a new figure does not evict a figure used in the same preview",async t=>{
  const {root,write,call,parent}=snapshots(t);
  const {readdirSync,utimesSync}=await import("node:fs");
  const render=["#ffffff","#000000","#111111","#222222","#333333"];
  const icon=w=>`<svg width="${w}" height="8"><rect width="8" height="8"/></svg>`;
  const path="demo.md";
  const preview=()=>call({action:"preview",root,plan:true,file:{path,old:path},render});
  write(path,icon(8)+"\n");
  const asset=preview().figures[0].asset.split("/").at(-1);
  const cache=join(parent,"markr-images");
  utimesSync(join(cache,asset),1,1);
  for(let i=0;i<95;i++) writeFileSync(join(cache,i.toString(16).padStart(64,"0")+".svg"),icon(9));
  write(path,icon(8)+"\n"+icon(10)+"\n");
  const figures=preview().figures;
  const cached=readdirSync(cache);
  assert.equal(figures.length,2);
  assert.equal(cached.length,96);
  for(const figure of figures) assert.ok(cached.includes(figure.asset.split("/").at(-1)));
});

test("working review allows unused local and inherited global Git filters",t=>{
  const {root,git,write,parent}=fixture(t);
  write(".gitattributes","*.asset filter=unused\ndemo.md filter=global\n");
  write("demo.md","original\n");
  git("add",".");git("commit","-qm","fixture");
  git("config","filter.unused.clean","false");
  git("config","filter.unused.required","true");
  const global=join(parent,"global-config");
  git("config","--file",global,"filter.global.clean","false");
  git("config","--file",global,"filter.global.required","true");
  write("untracked.asset","not in the index\n");
  write("demo.md","working copy\n");
  const readWithGlobal=req=>JSON.parse(execFileSync("python3",["-I","-B",script,JSON.stringify(req)],{
    encoding:"utf8",env:{...process.env,GIT_CONFIG_GLOBAL:global}
  }));
  const tree=readWithGlobal({action:"scan",folders:[root],bases:[]}).trees[0];
  assert.equal(tree.error,undefined);
  const file=tree.files.find(f=>f.path==="demo.md");
  assert.equal(readWithGlobal({action:"preview",...tree,file}).text,"working copy\n");
});

test("worktree management requires confirmation, preserves branches, and refuses dirty or unmerged folders",t=>{
  const {root,git,write,parent}=fixture(t);
  write("demo","base");write(".gitignore","cache/");
  git("add",".");git("commit","-qm","fixture");
  const head=git("rev-parse","HEAD").toString().trim();
  const target=join(parent,"new-folder");
  const add={action:"createWorktree",root,head,ref:"refs/heads/main",name:"topic",target};
  assert.ok(read(add).error);
  assert.ok(read({...add,confirmed:target}).ok);
  const remove={action:"removeWorktree",root,head,name:"topic",target,confirmed:target};
  assert.ok(read({...remove,target:root,confirmed:root}).error);
  mkdirSync(join(target,"cache"));
  writeFileSync(join(target,"cache","important"),"local");
  assert.match(read(remove).error,/ignored/);
  rmSync(join(target,"cache","important"));
  writeFileSync(join(target,"local"),"untracked");
  assert.match(read(remove).error,/untracked/);
  rmSync(join(target,"local"));
  for (const flag of ["assume-unchanged","skip-worktree"]) {
    git("-C",target,"update-index","--"+flag,"demo");
    assert.match(read(remove).error,/index flags/);
    git("-C",target,"update-index","--no-"+flag,"demo");
  }
  assert.ok(read(remove).ok);
  assert.equal(git("rev-parse","refs/heads/topic").toString().trim(),head);
  assert.ok(read({...add,ref:"refs/heads/topic",confirmed:target}).ok);
  writeFileSync(join(target,"demo"),"edited");
  assert.ok(read(remove).error);
  git("-C",target,"commit","-qam","change");
  const unmerged=git("-C",target,"rev-parse","HEAD").toString().trim();
  assert.ok(read(remove).error);
  assert.match(read({...remove,head:unmerged}).error,/Merge it first/);
  assert.equal(git("rev-parse","HEAD").toString().trim(),head);
});

test("recorded panel shortcuts replace defaults and stay out of text input",async()=>{
  const {keyCommand,shortcutKey,shortcutLabel}=await import("./mods/markr/model.js");
  const map={files:"cmd-shift-g",next:"f6",prev:"",outline:"alt-shift-o"};
  const event={key:"g",modifiers:{shift:true,platform:true}};
  assert.equal(keyCommand(event,null,true,"all",map),"files");
  assert.equal(keyCommand({key:"p",modifiers:{platform:true}},null,true,"all",map),undefined);
  assert.equal(keyCommand({key:"j"},null,true,"all",map),undefined);
  assert.equal(keyCommand({key:"k"},null,true,"all",map),undefined);
  assert.equal(keyCommand({key:"f6"},null,true,"all",map),"next");
  assert.equal(keyCommand({key:"o",modifiers:{alt:true,shift:true}},null,true,"modifiers",map),"outline");
  for (const field of ["picker","patterns","comment","search","field"])
    assert.equal(keyCommand(event,field,true,"all",map),undefined);
  assert.equal(keyCommand(event,null,true,"off",map),undefined);
  assert.equal(keyCommand({key:"enter",modifiers:{platform:true}},"comment",true,"off",map),"save");
  assert.equal(keyCommand({key:"v",is_held:true},null,true,"all",map),undefined);
  assert.equal(shortcutKey(event),"cmd-shift-g");
  assert.equal(shortcutLabel("files",true,map),"Cmd+Shift+G");
  assert.equal(shortcutLabel("files",false,{}),"Ctrl+P");
  assert.equal(shortcutLabel("prev",true,map),"");
  assert.equal(keyCommand({key:"/",key_char:"?",modifiers:{shift:true}},null,true),"help");
});

test("Markr records, cancels and restores shortcuts without double dispatch or host collisions",async()=>{
  const keys=[{section:"global",keys:"cmd-w",action:"tab.close"},{section:"terminal",keys:"cmd-shift-a",action:"markr.annotate"}];
  const {open,cx}=await panelFixture({window:()=>({platform:"macos"}),keys:()=>keys});
  let down,stops=0;
  const actions=new Map();
  const view={track_focus(){return this;},on_key_down(f){down=f;},key_context(){},on_action(k,f){actions.set(k,f);}};
  cx.focus_handle=()=>({focus(){},is_focused:()=>true});
  cx.stop_propagation=()=>stops++;
  cx.bind_keys=()=>{};
  const p=open();
  p.command("settings",cx);
  p.keys(view);
  const type=(key,modifiers={},is_held=false)=>down({key,modifiers,is_held},cx);
  const start=(id)=>p.startRecording(id);
  start("settings");
  type("j");
  assert.match(p.recording.error,/Next file/);
  type("w",{platform:true});
  assert.match(p.recording.error,/Herdr/);
  type("a",{platform:true,shift:true});
  assert.match(p.recording.error,/Herdr/);
  type("escape");
  assert.equal(p.tool,"settings");
  assert.ok(!p.recording);
  start("settings");
  type("x",{},true);
  assert.ok(!p.recording.key);
  type("x");
  assert.equal(p.recording.key,"x");
  assert.equal(p.shortcut("settings"),"");
  p.saveRecording(cx);
  assert.equal(stops,6);
  assert.equal(p.shortcut("settings"),"X");
  assert.ok(!p.recording);
  const reopened=open();
  reopened.keys(view);
  type("x");
  assert.equal(reopened.tool,"settings");
  reopened.startRecording("files");
  type("g",{platform:true});
  reopened.saveRecording(cx);
  reopened.dismiss(cx);
  reopened.tree={files:[]};
  reopened.keys(view);
  actions.get("markr_files")?.({},cx);
  assert.ok(!reopened.tool);
  type("p",{platform:true});
  assert.ok(!reopened.tool);
  type("g",{platform:true});
  assert.equal(reopened.tool,"files");
  reopened.dismiss(cx);
  reopened.command("help",cx);
  assert.equal(reopened.choices().find(o=>o.id==="files").key,"Cmd+G");
  reopened.dismiss(cx);
  reopened.command("settings",cx);
  reopened.startRecording("files","");
  reopened.saveRecording(cx);
  assert.equal(open().shortcut("files"),"");
  reopened.startRecording("files","cmd-p");
  reopened.saveRecording(cx);
  assert.equal(open().shortcut("files"),"Cmd+P");
});

test("Herdr shortcuts need explicit save, preserve other keys and refuse stale writes",async()=>{
  let content=JSON.stringify({global:{"cmd-w":"tab.close"},terminal:{"cmd-shift-a":"markr.annotate"},
    "mod:example":{"ctrl-alt-k":"command"}},null,2)+"\n";
  const original=content;
  let writes=0;
  const {open,cx,settle}=await panelFixture({window:()=>({platform:"macos"}),keys:()=>[],
    readTextFile:async path=>{assert.equal(path,"/sample/keys.json");return content;},
    writeTextFile:async (path,next,expected)=>{
      assert.equal(path,"/sample/keys.json");
      if (content!==expected) throw Error("changed");
      writes++;
      content=next;
    }});
  cx.focus_handle=()=>({focus(){}});
  const p=open();
  p.command("settings",cx);
  p.openShortcuts(cx);
  await settle();
  assert.equal(p.hostKeys.annotate,"cmd-shift-a");
  assert.equal(p.hostKeys.toggle,"");
  for (const key of ["a","ctrl-c","cmd-w","alt-ctrl-k","cmd-shift-a","cmd-p","cmd-enter"]) {
    p.startRecording("toggle",key);
    assert.ok(p.recording.error,key);
    p.saveRecording(cx);
  }
  p.startRecording("toggle","cmd-shift-r");
  assert.equal(content,original);
  p.saveRecording(cx);
  await settle();
  assert.equal(writes,1);
  assert.deepEqual(JSON.parse(content),{...JSON.parse(original),global:{"cmd-w":"tab.close","cmd-shift-r":"mod.open:markr"}});
  p.startRecording("toggle","");
  p.saveRecording(cx);
  await settle();
  assert.equal(content,original);
  p.startRecording("annotate","cmd-shift-b");
  content=original+" ";
  p.saveRecording(cx);
  await settle();
  assert.match(p.recording.error,/changed|reload/i);
  assert.equal(content,original+" ");
});

test("markr.toggle switches the dock directly in both directions without an overlay",async()=>{
  const stack={id:"review-body",type:"stack",active:"main",children:[{id:"main"},
    {id:"review",content:{mod:"markr",props:{role:"panel"}}}]};
  const button={mod:"markr",props:{role:"toggle"}};
  const root={children:[{id:"review-toggle",content:button},stack]};
  let send;
  const actions=[];
  const {open,cx}=await panelFixture({props:()=>button.props,layout:()=>root,
    nextCommand:()=>new Promise(resolve=>{send=resolve;}),
    run:(name,args)=>actions.push([name,args.stack,args.child])});
  cx.timer.after=()=>assert.fail("the toggle must not defer a redirect");
  open();
  send("toggle");
  await new Promise(setImmediate);
  assert.deepEqual(actions,[["layout.select","review-body","review"]]);
  stack.active="review";
  send("toggle");
  await new Promise(setImmediate);
  assert.deepEqual(actions,[["layout.select","review-body","review"],["layout.select","review-body","main"]]);
});

test("the recorder pairs a dock shortcut with a global fallback, then rebinds and clears both",async()=>{
  const root={children:[{id:"review-toggle",content:{mod:"markr",props:{role:"toggle"}}},
    {id:"review-body",type:"stack",active:"review",children:[{id:"main"},
      {id:"review",content:{mod:"markr",props:{role:"panel"}}}]}]};
  let text='{"global":{"cmd-r":"mod.open:markr"},"layout:desk":{"cmd-w":"tab.close"}}';
  const {open,cx,settle}=await panelFixture({window:()=>({platform:"macos"}),
    layout:()=>root,shared:k=>k==="layout"?"desk":null,
    readTextFile:async()=>text,writeTextFile:async (_,v)=>{text=v;}});
  cx.focus_handle=()=>({focus(){}});
  const p=open();
  p.openShortcuts(cx);
  await settle();
  for (const key of ["cmd-shift-r","cmd-alt-r",""]) {
    p.startRecording("toggle",key);
    p.saveRecording(cx);
    await settle();
    assert.deepEqual(JSON.parse(text),{global:key?{[key]:"mod.open:markr"}:{},
      "layout:desk":{"cmd-w":"tab.close",...key?{[key]:"markr.toggle"}:{}}});
    assert.equal(p.hostKeys.toggle,key);
  }
});

test("opening Markr from Herdr toggles a matching review stack in both directions",async()=>{
  let active="main";
  const selected=[],closed=[];
  const {open,cx}=await panelFixture({props:()=>({overlay:"dialog"}),
    layout:()=>({id:"review-body",type:"stack",active,children:[{id:"main"},
      {id:"review",content:{mod:"markr",props:{role:"panel"}}}]}),
    run:(name,args)=>{assert.equal(name,"layout.select");selected.push(args.child);},
    closeOverlay:id=>closed.push(id)});
  cx.timer.after=(_,f)=>f();
  open();
  active="review";
  open();
  assert.deepEqual(selected,["review","main"]);
  assert.deepEqual(closed,["dialog","dialog"]);
});

test("Herdr shortcuts keep other sections, formatting and typed arguments intact",async()=>{
  const terminal='"terminal": {"cmd-shift-a": "markr.annotate", "ctrl-a": "terminal"}';
  const original='{\r\n\t"global": {"cmd-w": "tab.close"},\r\n\t'+terminal+'\r\n}';
  let text=original;
  const {open,cx,settle}=await panelFixture({window:()=>({platform:"macos"}),
    readTextFile:async()=>text,writeTextFile:async (_,v)=>{text=v;}});
  cx.focus_handle=()=>({focus(){}});
  const p=open();
  p.command("settings",cx);
  p.openShortcuts(cx);
  await settle();
  p.startRecording("annotate","cmd-shift-y");
  p.saveRecording(cx);
  await settle();
  assert.equal(text,original.replace("cmd-shift-a","cmd-shift-y"));
  const type='{"command":"mod.open", "args":{"name":"markr"}}';
  text=text.replace('"cmd-w": "tab.close"','"cmd-alt-v": '+type);
  const old=text;
  p.openShortcuts(cx);
  await settle();
  p.startRecording("toggle","cmd-shift-r");
  p.saveRecording(cx);
  await settle();
  assert.equal(text,old.replace("cmd-alt-v","cmd-shift-r"));
});

test("host shortcut edits reject duplicate keys and handle escaped and nested action data",async()=>{
  const {editHostKey}=await import("./mods/markr/model.js");
  const typed={command:"layout.set",args:{layout:{children:[{id:'}, "key"'}]}}};
  for (const data of [{global:{a:typed,b:2}},{global:{}},{terminal:{a:typed}}]) {
    const source=JSON.stringify(data,null,2);
    const v=editHostKey(source,"global","","cmd-shift-r","mod.open:markr");
    assert.deepEqual(JSON.parse(v).global,{...data.global,"cmd-shift-r":"mod.open:markr"});
    assert.deepEqual(JSON.parse(editHostKey(v,"global","cmd-shift-r","","")).global,data.global || {});
  }
  assert.throws(()=>editHostKey('{"global":{"cmd-a":"one","cmd-a":"two"}}',"global","","cmd-shift-r","mod.open:markr"));
  const text='{"global":{"cmd-r":"mod.open:markr","b":"keep"}}';
  assert.equal(editHostKey(text,"global","cmd-r","",""),'{"global":{"b":"keep"}}');
});

test("agent handoff excludes resolved comments", () => {
  const note = { path:"plan.md", anchor:fileNote(), body:"Review item" };
  const text = feedback({root:"repo",branch:"topic",base:"main",fork:"abc"},
    [note, {...note, body:"closed", resolved:true}]);
  assert.match(text, /Whole file/);
  assert.match(text, /Review item/);
  assert.doesNotMatch(text, /closed/);
});

test("comment lifecycle, moved selection and handoff without a live terminal", async () => {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const model = await import("./mods/markr/model.js");
  const markrUI = await import("./mods/markr/ui/index.js");
  const source = readFileSync(new URL("./mods/markr/main.js", import.meta.url), "utf8");
  const saved = new Map(), sent = [];
  let active = "s", status = "idle";
  const host = {
    ...model, ...markrUI, uiSizes:markrUI.sizes, View: class {}, spaces: () => [{ id:active, active:true, tabs:[] }],
    agents: () => [{ space:"s", address:"t1", tab:"tab", status, app:"app" }],
    focused: () => null, panes: () => [], terminals: () => [],
    appHome:()=>"/sample",window:()=>({visible:true}),
    exec: async (cmd,args) => {
      const input = JSON.parse(args.at(-1));
      assert.equal(input.action, "threads");
      return {code:0,stdout:JSON.stringify({replyMode:"cli",threads:{[input.share[0].id]:{key:"fake",code:"K7M9T89YZZ",replies:[]}}})};
    },
    localStorage: { getItem:k => saved.get(k), setItem:(k,v) => saved.set(k,v) },
    hc: async args => { sent.push(args); return {code:0}; }
  };
  const Panel = runInNewContext(source.slice(source.indexOf("const node =")).replace("export default class", "class") + "\nMarkr", host);
  let pending;
  const cx = {notify(){}, timer:{after(){}},spawn:fn=>pending=fn(cx)};
  const panel = new Panel();
  const tree = {root:"/sample",branch:"a",fork:"abc",base:"main"};
  const file = {path:"plan.md"};
  const comment = { blur(){}, value:()=>"Suggest B",set_value(){} };
  const text = "a\nb\nc";
  Object.assign(panel, {file, tree, scope:scopeKey("s",tree), key:JSON.stringify(["s",null,[]]),
    drafts:new Map(),expanded:new Set(),foldedNotes:new Set(),notes:[],noteInput:comment,preview:{text:"line\n"+text}});
  panel.compose(markdownAnchor(text, {text:"b"}), cx);
  panel.finish(true);
  assert.equal(panel.notes.length,1);
  assert.equal(JSON.parse([...saved.values()][0])[0].body,"Suggest B");
  assert.ok(panel.notes[0].created);
  panel.foldedNotes.add(panel.notes[0].id);
  panel.openThread(panel.notes[0].id);
  assert.equal(panel.foldedNotes.size,0);
  panel.handoff(cx);
  assert.match(panel.message,/new L3/);
  panel.preview.text = "other";
  panel.handoff(cx);
  assert.match(panel.message,/original selection changed/);
  assert.equal(sent.length,0);
  panel.recipient = host.agents()[0];
  active = "other";
  panel.send(cx);
  active = "s"; status = "working";
  panel.send(cx);
  assert.equal(sent.length,0);
  status = "idle";
  panel.send(cx);
  await pending;
  assert.deepEqual([...sent[0].slice(0,4)],["send","--if","idle","t1"]);
  assert.match(sent[0][4],/markr reply K7M9T89YZZ/);
  assert.doesNotMatch(sent[0][4],/python3|review\.py|fake/);
  assert.equal(panel.notes[0].shared,true);
  const n = panel.notes[0];
  panel.updateNote(n.id,{...n,resolved:true});
  assert.equal(panel.notes[0].resolved,true);
  panel.updateNote(n.id,null);
  assert.equal(panel.notes.length,0);
});

test("Git stage, unstage, and commit actions validate paths, protect secrets, and update summary flags", t => {
  const { root, git, write } = fixture(t);
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  write("tracked.txt", "before\n");
  git("add", "tracked.txt");
  git("commit", "-m", "base");
  git("checkout", "-q", "-b", "feature");
  write("tracked.txt", "after\n");
  write("new.txt", "hello\n");
  write(".env", "SECRET=1\n");

  const branch = git("symbolic-ref", "--short", "HEAD").toString().trim();
  const head = git("rev-parse", "HEAD").toString().trim();
  const scan0 = read({ action: "scan", folders: [root], bases: [], names: [], pinned: [] });
  const files0 = new Map(scan0.trees[0].files.map(f => [f.path, f]));
  assert.equal(files0.get("tracked.txt").unstaged, true);
  assert.equal(files0.get("tracked.txt").staged, undefined);
  assert.equal(files0.get("new.txt").unstaged, true);

  // Protected secrets cannot be staged explicitly, and stage all skips them.
  const denied = read({ action: "stage", root, branch, head, paths: [".env"] });
  assert.match(denied.error, /Protected/);

  const stagedOne = read({ action: "stage", root, branch, head, paths: ["tracked.txt"] });
  assert.equal(stagedOne.ok, true);
  const scan1 = read({ action: "scan", folders: [root], bases: [], names: [], pinned: [] });
  const files1 = new Map(scan1.trees[0].files.map(f => [f.path, f]));
  assert.equal(files1.get("tracked.txt").staged, true);

  const stagedAll = read({ action: "stage", root, branch, head, all: true });
  assert.equal(stagedAll.ok, true);
  assert.equal(git("diff", "--cached", "--name-only").toString().trim().split("\n").sort().join(","), "new.txt,tracked.txt");

  // Unstage one file, then commit the remaining staged file.
  const unstagedOne = read({ action: "unstage", root, branch, head, paths: ["new.txt"] });
  assert.equal(unstagedOne.ok, true);
  assert.equal(git("diff", "--cached", "--name-only").toString().trim(), "tracked.txt");

  const emptyMsg = read({ action: "commitStaged", root, branch, head, message: "   " });
  assert.match(emptyMsg.error, /commit message/i);

  const committed = read({ action: "commitStaged", root, branch, head, message: "Update tracked" });
  assert.equal(committed.ok, true);
  assert.notEqual(committed.commit, head);
  assert.equal(git("log", "-1", "--format=%s").toString().trim(), "Update tracked");

  // Nothing staged now -> commit refuses cleanly.
  const emptyIdx = read({ action: "commitStaged", root, branch, head: committed.commit, message: "Empty" });
  assert.match(emptyIdx.error, /No staged changes/);

  // Stale head -> stage refuses cleanly.
  const stale = read({ action: "stage", root, branch, head, paths: ["new.txt"] });
  assert.match(stale.error, /branch changed/i);
});

test("inline diff mounts comment cards and line composer directly beneath anchored lines", async () => {
  const ids = [], labels = [], clicks = {};
  const node = () => new Proxy({}, {
    get: (o, k, el) => (...args) => {
      if (k === "when" && args[0]) args[1](el);
      if (k === "id") { o.id = args[0]; ids.push(args[0]); }
      if (o.id && k === "on_click") clicks[o.id] = () => args[0]({}, cx);
      if (k === "child" && typeof args[0] === "string") labels.push(args[0]);
      return el;
    }
  });
  const tree = { root: "/sample", branch: "feat", head: "a".repeat(40), fork: "b".repeat(40), base: "main", folders: [],
    files: [{ path: "app.js", old: "app.js", status: "M", stamp: ["M", 1], add: 2, delete: 1, unstaged: true }] };
  const { open, cx, settle, stored } = await panelFixture({
    spaces: () => [{ id: "s", name: "Dev", named: true, tabs: [], active: true }],
    agents: () => [], focused: () => null, terminals: () => [], panes: () => [], home: () => "/home",
    settings: () => ({}), window: () => ({ visible: true, active: false, platform: "macos" }),
    theme: () => new Proxy({}, { get: () => "#445566" }),
    h_flex: node, v_flex: node, div: node, svg: node,
    Input: { new: node }, Textarea: { new: node }, Scrollbar: { vertical: node }, Select: { new: node }, Popup: { new: node },
    v_virtual_list: (id, end, h, key, rows) => {
      if (id === "code") throw new Error("Small diff should render eagerly for inline comments");
      rows({ start: 0, end });
      return node();
    },
    exec: async (_, args) => {
      const req = JSON.parse(args.at(-1));
      if (req.action === "scan") return { code: 0, stdout: JSON.stringify({ trees: [tree], repositories: [], missing: [], suggestions: [] }) };
      return { code: 0, stdout: JSON.stringify({ patch: "@@ -1,2 +1,3 @@\n line1\n-old\n+new1\n+new2\n" }) };
    }
  });
  cx.stop_propagation = () => {};
  const p = open();
  p.width = 1200;
  p.render(cx);
  await settle();
  p.open(tree.files[0], cx, false);
  await settle();

  // Click line row to open inline composer right inside code-area (between diff rows and file-actions).
  ids.length = 0; labels.length = 0;
  p.chooseLine(3, cx);
  p.render(cx);
  assert.equal(p.inlineEdit, true);
  assert.ok(ids.includes("code-area"));
  assert.ok(ids.includes("save"));
  assert.ok(ids.indexOf("diff-row-3") < ids.indexOf("save"));
  assert.ok(ids.indexOf("save") < ids.indexOf("diff-row-4"));

  // Save comment -> renders inline thread card right under line 3 with Edit/Reply/Resolve/Delete.
  p.comment.set_value("Check null case");
  p.finish(true, cx);
  ids.length = 0; labels.length = 0;
  p.render(cx);
  const tid = p.notes[0].id;
  assert.equal(p.inlineThreads.has(tid), true);
  assert.ok(ids.indexOf("diff-row-3") < ids.indexOf("conversation-" + tid));
  assert.ok(ids.indexOf("conversation-" + tid) < ids.indexOf("diff-row-4"));
  assert.ok(ids.includes("in-edit" + tid));
  assert.ok(ids.includes("in-remove" + tid));
  assert.ok(ids.includes("stage-file"));
  assert.ok(labels.includes("Check null case"));
});

test("quick-action selectionTip presets prefill Annotate or jump to Markdown response review", async () => {
  const clicks = {}, overlays = [];
  const node = () => new Proxy({}, {
    get: (o, k, el) => (...args) => {
      if (k === "when" && args[0]) args[1](el);
      if (k === "id") o.id = args[0];
      if (o.id && k === "on_click") clicks[o.id] = () => args[0]({}, cx);
      return el;
    }
  });
  let currentProps = null;
  const { open, cx } = await panelFixture({
    props: () => currentProps,
    spaces: () => [{ id: "s", name: "Dev", tabs: [{ id: "tb", active: true }], active: true }],
    agents: () => [{ space: "s", tab: "tb", address: "t1", app: "claude", pane: "p1", status: "idle" }],
    focused: () => ({ space: "s", tab: "tb", agent: "t1", selection: { start: { row: 0, col: 0 }, end: { row: 0, col: 4 } } }),
    terminals: () => [{ address: "t1", created_ms: 1 }],
    panes: () => [],
    terminalRows: () => ({ total: 1, rows: [{ cells: [..."hello"].map(text => ({ text })), wrapped: false }] }),
    keys: () => [], settings: () => ({}), window: () => ({ visible: true, active: true, platform: "macos" }),
    theme: () => new Proxy({}, { get: () => "#334455" }),
    h_flex: node, v_flex: node, div: node, svg: node, Textarea: { new: node },
    openOverlay: o => { overlays.push(o); return "ov" + overlays.length; },
    closeOverlay: () => {}
  });
  cx.stop_propagation = () => {};
  const tipView = open();
  const key = JSON.stringify([{ address: "t1", tab: "tb", space: "s", app: "claude", pane: "p1", created: 1 }, { row: 0, col: 0 }, { row: 0, col: 4 }]);
  tipView.constructor.tip = { key, token: "tok1", position: { x: 100, y: 100 }, hint: "⌘⇧A", overlay: "tip-ov" };
  tipView.tip = tipView.constructor.tip;
  tipView.render(cx);
  assert.ok(clicks["quick-good"] && clicks["quick-fix"] && clicks["quick-read"]);
  clicks["quick-good"]();
  assert.equal(tipView.constructor.popup?.preset, "Looks good.");
  currentProps = { overlay: "ov1", role: "annotation", token: tipView.constructor.popup.token };
  const formView = open();
  assert.equal(formView.comment.value(), "Looks good.");
});

test("formatPromptSnippet cleans terminal indentation, blockquotes selections, and stacks consecutive additions", async () => {
  const { cleanQuote, formatPromptSnippet } = await import("./mods/markr/model.js");
  assert.equal(cleanQuote("\n\n    const a = 1;\n      return a;\n  \n"), "const a = 1;\n  return a;");
  const first = formatPromptSnippet("    const a = 1;\n\n    return a;", "Handle null input");
  assert.equal(first, "> const a = 1;\n>\n> return a;\n\nHandle null input");
  assert.ok(!first.endsWith("\n"), "Must never end with trailing newline");
  const second = formatPromptSnippet("  retry(3)", "Cap at 2 retries", { append: true });
  assert.equal(second, "\n\n> retry(3)\n\nCap at 2 retries");
  const quoteOnly = formatPromptSnippet("  error: ECONNREFUSED", "");
  assert.equal(quoteOnly, "> error: ECONNREFUSED");
});

test("Add to prompt pastes formatted quote+comment without sending, tracks multi-item count, restores clipboard, and auto-resets on working", async () => {
  const space = { id: "s", active: true, tabs: [{ id: "tb", active: true }] };
  const agent = { space: "s", tab: "tb", address: "t1", pane: "p1", app: "claude", status: "idle", created: 1 };
  const focus = { space: "s", tab: "tb", terminal: "t1", selection: { start: { row: 0, col: 0 }, end: { row: 0, col: 9 } } };
  let clipboard = "user-original-clip";
  const runs = [], sends = [], notices = [], closed = [], overlays = [], timers = [], clicks = {}, labels = [];
  let currentProps = { role: "toggle" };
  const el = () => new Proxy({}, {
    get: (o, k, chain) => (...args) => {
      if (k === "id") o.id = args[0];
      if (k === "when" && args[0]) args[1](chain);
      if (k === "on_click" && o.id) clicks[o.id] = args[0];
      if (k === "child" && typeof args[0] === "string") labels.push(args[0]);
      return chain;
    }
  });
  const { open, cx } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Textarea: { new: el },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    props: () => currentProps,
    layout: () => null,
    spaces: () => [space], agents: () => [agent], terminals: () => [{ address: "t1", state: "live", created_ms: 1 }],
    panes: () => [], focused: () => focus, keys: () => [{ section: "terminal", keys: "cmd-shift-a", action: "markr.annotate" }],
    terminalRows: () => ({ rows: [{ cells: Array.from("hello code", text => ({ text })) }] }),
    openOverlay: o => { overlays.push(o); return "ov" + overlays.length; },
    closeOverlay: id => closed.push(id),
    notify: n => notices.push(n),
    run: (name, args) => runs.push({ name, args }),
    hc: async args => { sends.push(args); return { code: 0 }; },
  });
  cx.read_from_clipboard = () => clipboard;
  cx.write_to_clipboard = text => { clipboard = text; };
  cx.focus_handle = () => ({ focus() {}, is_focused: () => false });
  cx.timer.after = (_, fn) => { timers.push(fn); return { cancel() {} }; };
  const flush = () => { while (timers.length) timers.shift()(cx); };

  const toggle = open();
  // First selection -> Add to prompt
  toggle.annotate(cx);
  currentProps = { overlay: "ov1", role: "annotation", token: toggle.constructor.popup.token };
  const form1 = open();
  form1.comment.set_value("Explain this line");
  form1.render(cx);
  assert.ok(labels.includes("Add to prompt"));
  assert.ok(clicks["append-prompt"]);
  let pasted1 = null;
  const origRun = runs.push.bind(runs);
  runs.push = item => { if (item.name === "terminal.paste") pasted1 = clipboard; return origRun(item); };
  clicks["append-prompt"]({}, cx);
  flush();
  assert.equal(sends.length, 0, "Add to prompt must NEVER call hc send");
  assert.equal(pasted1, "> hello code\n\nExplain this line");
  assert.equal(clipboard, "user-original-clip", "Original clipboard must be restored after paste");
  assert.equal(closed.at(-1), "ov1");
  assert.ok(runs.some(r => r.name === "agent.focus" && r.args.terminal === "t1"));
  assert.ok(runs.some(r => r.name === "terminal.clear_selection" && r.args.terminal === "t1"));
  assert.ok(runs.some(r => r.name === "terminal.paste"));
  form1.close();

  // Second selection in same turn -> no internal prompt-outbox callout, still prepends \n\n on Cmd+Shift+Enter
  toggle.annotate(cx);
  currentProps = { overlay: "ov2", role: "annotation", token: toggle.constructor.popup.token };
  const form2 = open();
  labels.length = 0;
  form2.comment.set_value("Also add tests");
  form2.render(cx);
  assert.ok(!labels.some(l => /in current prompt/.test(l)), "Internal prompt-outbox callout must be removed; literal terminal prompt is the outbox");
  let pasted2 = null;
  runs.push = item => { if (item.name === "terminal.paste") pasted2 = clipboard; return origRun(item); };
  form2.comment.emit("submit", { secondary: true, shift: true }, cx);
  flush();
  assert.equal(pasted2, "\n\n> hello code\n\nAlso add tests");
  assert.equal(sends.length, 0);
  form2.close();

  // Agent transitions to working -> prompt draft count resets automatically (next paste starts fresh without leading \n\n)
  agent.status = "working";
  toggle.annotate(cx);
  currentProps = { overlay: "ov3", role: "annotation", token: toggle.constructor.popup.token };
  const form3 = open();
  form3.comment.set_value("Fresh turn note");
  let pasted3 = null;
  runs.push = item => { if (item.name === "terminal.paste") pasted3 = clipboard; return origRun(item); };
  form3.appendToPrompt(cx);
  flush();
  assert.equal(pasted3, "> hello code\n\nFresh turn note", "Prompt count must auto-reset once agent starts working");
  form3.close();
  toggle.close();
});

test("Overdrive floating picker keeps workspace mounted underneath and diff minimap rail jumps with flash HUD", async () => {
  const space = { id: "s", active: true, folder: "/repo", tabs: [{ id: "tb", active: true }] };
  const rows = [];
  for (let i = 1; i <= 20; i++) {
    rows.push({
      section: 0,
      kind: i === 6 ? "-" : i === 7 || i === 15 ? "+" : " ",
      old: i === 7 || i === 15 ? null : i,
      next: i === 6 ? null : i,
      text: "line " + i,
    });
  }
  const ids = [], clicks = {}, timers = [];
  const el = () => new Proxy({}, {
    get: (o, k, chain) => (...args) => {
      if (k === "id") { o.id = args[0]; ids.push(args[0]); }
      if (k === "when" && args[0]) args[1](chain);
      if (k === "on_click" && o.id) clicks[o.id] = args[0];
      return chain;
    }
  });
  const { open, cx } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Input: { new: el }, Textarea: { new: el },
    Scrollbar: { vertical: el }, Select: { new: el }, Popup: { new: el },
    v_virtual_list: () => { const l = { size_full: () => l, track_scroll: () => l, role: () => l, on_item_click: () => el() }; return l; },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    spaces: () => [space], agents: () => [], terminals: () => [], panes: () => [], focused: () => null,
    props: () => ({}),
    layout: () => ({ id: "review-body", type: "stack", active: "review", children: [{ id: "main" }, { id: "review", content: { mod: "markr", props: { role: "panel" } } }] }),
  });
  cx.focus_handle = () => ({ focus() {}, is_focused: () => false });
  cx.timer.after = (_, fn) => { timers.push(fn); return { cancel() {} }; };
  const p = open();
  p.width = 1200; p.height = 800; p.space = "s";
  p.tree = { root: "/repo", branch: "main", base: "origin/main", head: "abc", fork: "abc", files: [{ path: "a.js", status: "M", add: 2, delete: 1 }] };
  p.scope = "scope-a";
  p.file = p.tree.files[0];
  p.preview = { text: "" };
  p.rows = rows;
  p.columns = 20;

  // Render Review with diff minimap
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("diff-minimap"), "Diff minimap rail must render for diffs >= 12 rows");
  assert.ok(clicks["mm-14"] || clicks["mm-10"], "Minimap buckets must be clickable");
  (clicks["mm-14"] || clicks["mm-10"])({}, cx);
  assert.ok(p.flashRow && p.hunkHud, "Clicking minimap must flash landed row and show HUD");
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("hunk-hud"), "Transient Hunk HUD pill must render after jump");
  while (timers.length) timers.shift()(cx);
  assert.equal(p.flashRow, null);
  assert.equal(p.hunkHud, null);

  // Open floating Command Palette -> underlying diff stays mounted!
  p.tool = "actions";
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("floating-picker-backdrop") && ids.includes("floating-picker-dialog"));
  assert.ok(ids.includes("diff-minimap"), "Live diff workspace must remain visible beneath floating picker");
});

test("Round 2 polish: roundsView uses rounds() and r.ids, commitInput notifies on change, and error boundary recovers", async () => {
  const clicks = {};
  const disabled = {};
  const labels = [];
  const el = () => {
    const o = {};
    let myId = null;
    const proxy = new Proxy(o, {
      get: (_, k) => {
        if (k === "then") return undefined;
        return (...a) => {
          if (k === "id") myId = a[0];
          else if (k === "disabled" && myId) disabled[myId] = Boolean(a[0]);
          else if (k === "on_click" && myId) clicks[myId] = a[0];
          else if (k === "child" && typeof a[0] === "string") labels.push(a[0]);
          else if (k === "when" && a[0]) a[1](proxy);
          return proxy;
        };
      },
    });
    return proxy;
  };
  const space = { id: "s", active: true, folder: "/repo", tabs: [] };
  let notified = 0;
  const { open, cx } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Input: { new: el }, Textarea: { new: el },
    Scrollbar: { vertical: el }, Select: { new: el }, Popup: { new: el },
    v_virtual_list: () => { const l = { size_full: () => l, track_scroll: () => l, role: () => l, accessibility_label: () => l, on_item_click: () => el() }; return l; },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    spaces: () => [space], agents: () => [], terminals: () => [], panes: () => [], focused: () => null,
    props: () => ({}),
    layout: () => ({ id: "review-body", type: "stack", active: "review", children: [{ id: "main" }, { id: "review", content: { mod: "markr", props: { role: "panel" } } }] }),
  });
  cx.focus_handle = () => ({ focus() {}, is_focused: () => false });
  cx.notify = () => { notified++; };
  const p = open();
  p.width = 1200; p.height = 800; p.space = "s";
  p.scan = () => {};
  p.render(cx);
  p.tree = { root: "/repo", branch: "main", base: "origin/main", head: "abc", fork: "abc", files: [{ path: "a.js", status: "M", staged: true, add: 1, delete: 0 }] };
  p.scope = "scope-rounds";
  p.notes = [{ id: "n1", path: "a.js", body: "Check edge case", anchor: { kind: "lines", side: "new", from: 1, to: 1, label: "L1" } }];

  // 1. rounds() & roundsView render related comment from r.ids and wire compare(cx, r.kind, r)
  p.recordRound(p.scope, "feedback", { id: "snap-1", time: Date.now() }, p.notes);
  assert.equal(p.rounds().length, 1);
  p.mode = "rounds";
  let compared = null;
  p.compare = (_, kind, round) => { compared = { kind, round }; };
  labels.length = 0;
  p.render(cx);
  assert.ok(labels.includes("Check edge case"), "roundsView must read related comments from r.ids");
  assert.ok(clicks["round-since-0"], "Changes since button must render");
  assert.equal(clicks["round-at-0"], undefined, "Broken duplicate At this round button must be removed");
  clicks["round-since-0"]({}, cx);
  assert.equal(compared.kind, "feedback");
  assert.equal(compared.round.id, "snap-1");

  // 2. commitInput notifies on change to enable Commit CTA immediately
  p.mode = null;
  notified = 0;
  p.render(cx);
  assert.equal(disabled["commit-staged"], true);
  p.commitInput.set_value("fix: polish commit box");
  p.commitInput.emit("change", {}, cx);
  assert.ok(notified > 0, "commitInput change must trigger cx.notify()");
  p.render(cx);
  assert.equal(disabled["commit-staged"], false);

  // 3. render() error boundary exposes Reset view recovery
  const origBody = p.body;
  p.body = () => { throw new Error("boom"); };
  p.mode = "rounds";
  p.render(cx);
  assert.ok(clicks["reset-view"], "Error boundary must render Reset view button");
  p.body = origBody;
  clicks["reset-view"]({}, cx);
  assert.equal(p.mode, null);
  assert.equal(p.tool, null);
});

test("Top context bar shows canonical repo + branch, opens worktrees/branches popover, and switches without teleporting to Repos", async () => {
  const ids = [], clicks = {}, listClicks = {}, labels = [], keyHandlers = [], timers = [];
  const el = () => {
    const o = {};
    let myId = null;
    const proxy = new Proxy(o, {
      get: (_, k) => {
        if (k === "then") return undefined;
        return (...a) => {
          if (k === "id") { myId = a[0]; ids.push(a[0]); }
          else if (k === "on_click" && myId) clicks[myId] = a[0];
          else if (k === "on_key_down" && myId === "review-root") keyHandlers.push(a[0]);
          else if (k === "child" && typeof a[0] === "string") labels.push(a[0]);
          else if (k === "when" && a[0]) a[1](proxy);
          return proxy;
        };
      },
    });
    return proxy;
  };
  const space = { id: "s", active: true, folder: "/dev/launch", tabs: [{ id: "tb", active: true }] };
  const branchCalls = [];
  const branchData = {
    base: "refs/remotes/origin/main",
    branches: [
      { ref: "refs/heads/design/launch-journeys", name: "design/launch-journeys", remote: false, head: "aaa111".padEnd(40, "0"), updated: 2000, worktree: "/dev/launch-wt1" },
      { ref: "refs/heads/feat/pricing-v2", name: "feat/pricing-v2", remote: false, head: "bbb222".padEnd(40, "0"), updated: 1900 },
      { ref: "refs/remotes/origin/main", name: "origin/main", remote: true, head: "ccc333".padEnd(40, "0"), updated: 1800 },
    ],
  };
  const { open, cx, settle, stored } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Input: { new: el }, Textarea: { new: el },
    Scrollbar: { vertical: el }, Select: { new: el }, Popup: { new: el },
    v_virtual_list: (id, count, _h, keyFn, renderRange) => {
      if (count > 0) renderRange({ start: 0, end: count });
      const l = {
        size_full: () => l, track_scroll: () => l, role: () => l, accessibility_label: () => l,
        on_item_click: fn => { listClicks[id] = fn; return el(); },
      };
      return l;
    },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    spaces: () => [space], agents: () => [], terminals: () => [], panes: () => [], focused: () => null,
    props: () => ({}),
    layout: () => ({ id: "review-body", type: "stack", active: "review", children: [{ id: "main" }, { id: "review", content: { mod: "markr", props: { role: "panel" } } }] }),
    exec: async (_, args) => {
      const req = JSON.parse(args.at(-1));
      branchCalls.push(req);
      if (req.action === "branches") return { code: 0, stdout: JSON.stringify(branchData) };
      if (req.action === "branch") {
        return {
          code: 0,
          stdout: JSON.stringify({
            root: req.root, branch: "feat/pricing-v2", ref: req.ref, head: req.head, commit: req.head,
            fork: req.baseHead, base: "origin/main", baseRef: req.baseRef, baseHead: req.baseHead,
            reason: "Committed changes", folders: [], files: [{ path: "pricing.ts", status: "M", add: 12, delete: 2 }],
          }),
        };
      }
      return { code: 0, stdout: JSON.stringify({ trees: [], repositories: [], missing: [], suggestions: [] }) };
    },
  });
  cx.focus_handle = () => ({ focus() {}, is_focused: () => true });
  cx.stop_propagation = () => {};
  cx.timer.after = (_, fn) => { timers.push(fn); return { cancel() {} }; };

  const p = open();
  p.width = 1280; p.height = 800; p.space = "s"; p.key = JSON.stringify(["s", undefined, ["/dev/launch"]]);
  const scannedTargets = [];
  p.scan = (_, _m, _p, target) => scannedTargets.push(target);
  p.repositories = [{
    root: "/dev/launch",
    worktrees: [
      { root: "/dev/launch", branch: "main", updated: 1000 },
      { root: "/dev/launch-wt1", branch: "design/launch-journeys", updated: 2000 },
    ],
  }];
  p.trees = [{
    root: "/dev/launch-wt1", branch: "design/launch-journeys", base: "origin/main",
    head: "aaa111".padEnd(40, "0"), fork: "ccc333".padEnd(40, "0"), folders: [],
    files: [{ path: "hero.tsx", status: "M", add: 5, delete: 1 }],
  }];
  p.tree = p.trees[0];
  p.scope = scopeKey("s", p.tree);

  // 1. Compound pill displays canonical repo name ("launch", NOT "launch-wt1") + branch + base
  p.render(cx);
  assert.ok(ids.includes("context-bar"));
  assert.ok(ids.includes("repo-context"));
  assert.ok(ids.includes("base-chip"));
  assert.ok(labels.includes("launch"), "Must display canonical repo name instead of worktree folder");
  assert.ok(labels.includes("design/launch-journeys"));
  assert.ok(!labels.includes("launch-wt1"), "Top bar must not show linked worktree folder as repo name");

  // 2. Clicking #repo-context opens #context-popover (never teleports to Repos)
  clicks["repo-context"]({}, cx);
  assert.equal(p.topPopover, "context");
  assert.ok(!p.mode, "Must stay in Review and open popover instead of jumping to Repos");
  ids.length = 0; labels.length = 0;
  p.render(cx);
  assert.ok(ids.includes("context-popover"));
  assert.ok(ids.includes("ctx-row-0"), "Unscanned sibling worktree must appear in Worktrees tab");
  assert.ok(ids.includes("ctx-row-1"));

  // 3. Clicking unscanned sibling worktree triggers scan(cx, true, false, "/dev/launch") and closes popover
  clicks["ctx-row-0"]({}, cx);
  assert.equal(p.topPopover, null);
  assert.equal(scannedTargets.at(-1), "/dev/launch");

  // 4. Searching a non-worktree branch on Worktrees offers cross-tab jump, and Tab switches to Branches lazily
  p.openTopPopover("context", cx);
  p.contextSearch.set_value("pricing");
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("ctx-jump-branches"), "Empty worktree search must offer cross-tab branch search");
  // Simulate Tab key switching to Branches tab while keeping query
  keyHandlers.at(-1)({ key: "tab", modifiers: {} }, cx);
  await settle();
  assert.equal(p.contextTab, "branches");
  assert.equal(p.contextSearch.value(), "pricing");
  assert.ok(branchCalls.some(r => r.action === "branches" && r.root === "/dev/launch"));

  // 5. Clicking unchecked-out branch opens read-only branch diff via openBranchDiff without leaving Review
  p.render(cx);
  assert.ok(listClicks["context-branches"]);
  listClicks["context-branches"]("0", cx);
  await settle();
  assert.equal(p.topPopover, null);
  assert.equal(p.mode, null);
  assert.equal(p.tree.branch, "feat/pricing-v2");
  assert.equal(p.tree.ref, "refs/heads/feat/pricing-v2");
  assert.equal(p.tree.baseRef, "refs/remotes/origin/main");

  // 6. Esc closes open popover without closing Markr
  p.openTopPopover("context", cx);
  let left = false;
  p.leave = () => { left = true; };
  p.dismiss(cx);
  assert.equal(p.topPopover, null);
  assert.equal(left, false, "Esc must close popover before leaving Markr");
});

test("Base popover supports 1-click worktree base change, tree.error recovery, read-only branch re-diff, and Staged sub-view menu", async () => {
  const ids = [], clicks = {}, listClicks = {}, labels = [];
  const el = () => {
    const o = {};
    let myId = null;
    const proxy = new Proxy(o, {
      get: (_, k) => {
        if (k === "then") return undefined;
        return (...a) => {
          if (k === "id") { myId = a[0]; ids.push(a[0]); }
          else if (k === "on_click" && myId) clicks[myId] = a[0];
          else if (k === "child" && typeof a[0] === "string") labels.push(a[0]);
          else if (k === "when" && a[0]) a[1](proxy);
          return proxy;
        };
      },
    });
    return proxy;
  };
  const space = { id: "s", active: true, folder: "/dev/app", tabs: [{ id: "tb", active: true }] };
  const branchReqs = [];
  const branchesPayload = {
    base: "refs/remotes/origin/main",
    branches: [
      { ref: "refs/remotes/origin/main", name: "origin/main", remote: true, head: "111".padEnd(40, "0"), updated: 2000 },
      { ref: "refs/heads/develop", name: "develop", remote: false, head: "222".padEnd(40, "0"), updated: 1900 },
      { ref: "refs/heads/feat/x", name: "feat/x", remote: false, head: "333".padEnd(40, "0"), updated: 1950 },
    ],
  };
  const { open, cx, settle, stored } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Input: { new: el }, Textarea: { new: el },
    Scrollbar: { vertical: el }, Select: { new: el }, Popup: { new: el },
    v_virtual_list: (id, count, _h, _k, renderRange) => {
      if (count > 0) renderRange({ start: 0, end: count });
      const l = {
        size_full: () => l, track_scroll: () => l, role: () => l, accessibility_label: () => l,
        on_item_click: fn => { listClicks[id] = fn; return el(); },
      };
      return l;
    },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    spaces: () => [space], agents: () => [], terminals: () => [], panes: () => [], focused: () => null,
    props: () => ({}),
    layout: () => ({ id: "review-body", type: "stack", active: "review", children: [{ id: "main" }, { id: "review", content: { mod: "markr", props: { role: "panel" } } }] }),
    exec: async (_, args) => {
      const req = JSON.parse(args.at(-1));
      branchReqs.push(req);
      if (req.action === "branches") return { code: 0, stdout: JSON.stringify(branchesPayload) };
      if (req.action === "branch") {
        return {
          code: 0,
          stdout: JSON.stringify({
            root: req.root, branch: "feat/x", ref: req.ref, head: req.head, commit: req.head,
            fork: req.baseHead, base: "develop", baseRef: req.baseRef, baseHead: req.baseHead,
            reason: "Committed changes", folders: [], files: [],
          }),
        };
      }
      return { code: 0, stdout: JSON.stringify({ trees: [], repositories: [], missing: [], suggestions: [] }) };
    },
  });
  cx.focus_handle = () => ({ focus() {}, is_focused: () => true });

  const p = open();
  p.width = 1100; p.height = 800; p.space = "s"; p.key = JSON.stringify(["s", undefined, ["/dev/app"]]);
  const scans = [];
  p.scan = (_, _m, _p, target) => scans.push(target);
  p.repositories = [{ root: "/dev/app", worktrees: [{ root: "/dev/app", branch: "feat/x" }] }];
  p.tree = { root: "/dev/app", branch: "feat/x", base: "origin/main", error: "Bad base ref: typo-branch", folders: [], files: [] };
  p.bases = [{ root: "/dev/app", branch: "feat/x", base: "typo-branch" }];
  p.scope = scopeKey("s", p.tree);

  // 1. Base chip remains visible and clickable on tree.error ("Base error") and 1-click Automatic recovers!
  p.render(cx);
  assert.ok(ids.includes("base-chip"), "Base chip must stay visible when tree.error is set");
  assert.ok(labels.includes("Base error"));
  clicks["base-chip"]({}, cx);
  await settle();
  assert.equal(p.topPopover, "base");
  p.render(cx);
  assert.ok(ids.includes("base-popover"));
  // Row 0 is Automatic (value: "")
  listClicks["base-options"]("0", cx);
  assert.equal(p.topPopover, null);
  assert.deepEqual(JSON.parse(stored.get("bases-v1")), [], "Automatic must clear the broken saved base");
  assert.equal(scans.at(-1), "/dev/app");

  // 2. Read-only branch diff allows switching base branch in 1 click!
  p.tree = {
    root: "/dev/app", branch: "feat/x", ref: "refs/heads/feat/x", head: "333".padEnd(40, "0"),
    commit: "333".padEnd(40, "0"), base: "origin/main", baseRef: "refs/remotes/origin/main",
    baseHead: "111".padEnd(40, "0"), folders: [], files: [],
  };
  p.openTopPopover("base", cx);
  await settle();
  const baseList = p.baseItems();
  const devIdx = baseList.findIndex(b => b.label === "develop");
  assert.ok(devIdx >= 0, "Base popover must list repo branches for read-only branch diff");
  p.render(cx);
  listClicks["base-options"](String(devIdx), cx);
  await settle();
  assert.ok(branchReqs.some(r => r.action === "branch" && r.baseRef === "refs/heads/develop"));
  assert.equal(p.tree.base, "develop");

  // 3. Staged layer shows sub-view menu in base popover
  p.tree = { root: "/dev/app", branch: "feat/x", base: "HEAD", layer: "staged", folders: [], files: [] };
  ids.length = 0; labels.length = 0;
  p.render(cx);
  assert.ok(labels.includes("Staged"));
  clicks["base-chip"]({}, cx);
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("sub-full"), "Staged sub-view must offer Return to full branch diff");
  assert.ok(ids.includes("sub-unstaged"));
});

test("Add to prompt uses multi-tick pane.focus before terminal.paste and preserves clipboard with warning when focus fails", async () => {
  const space = { id: "s", active: true, folder: "/repo", tabs: [{ id: "tab", active: true }] };
  const agent = { space: "s", tab: "tab", address: "t1", app: "antigravity", pane: "p7", status: "idle" };
  let focusObj = { space: "s", tab: "tab", pane: "p7", terminal: "t1", selection: { start: { row: 0, col: 0 }, end: { row: 0, col: 5 } } };
  let clipboard = "original-clip";
  const events = [], notices = [], timers = [];
  let currentProps = { role: "toggle" };
  const el = () => new Proxy({}, { get: (_, __, chain) => () => chain });
  const { open, cx } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Textarea: { new: el },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    props: () => currentProps,
    layout: () => null,
    spaces: () => [space], agents: () => [agent],
    terminals: () => [{ address: "t1", state: "live", created_ms: 1 }],
    panes: () => [{ pane: "p7", terminal: "t1", tab: "tab", focused: true }],
    focused: () => focusObj,
    keys: () => [],
    terminalRows: () => ({ rows: [{ cells: Array.from("hello!", text => ({ text })) }] }),
    openOverlay: () => "ov-paste",
    closeOverlay: id => events.push({ kind: "close", id }),
    notify: n => notices.push(n),
    run: (name, args) => events.push({ kind: "run", name, args }),
    hc: async () => ({ code: 0 }),
  });
  cx.read_from_clipboard = () => clipboard;
  cx.write_to_clipboard = text => { clipboard = text; };
  cx.focus_handle = () => ({ focus() {}, is_focused: () => false });
  cx.timer.after = (ms, fn) => { timers.push({ ms, fn }); return { cancel() {} }; };

  const toggle = open();
  // Case 1: Target pane focuses cleanly across separate ticks -> pane.focus fires before terminal.paste, clipboard restored
  toggle.annotate(cx);
  currentProps = { overlay: "ov-paste", role: "annotation", token: toggle.constructor.popup.token };
  const form1 = open();
  timers.length = 0;
  form1.comment.set_value("Fix this");
  form1.appendToPrompt(cx);
  assert.equal(timers.length, 1, "Must schedule overlay-close settle tick before pasting");
  assert.ok(!events.some(e => e.name === "terminal.paste"), "Must NOT paste in same tick as closeOverlay/pane.focus");
  // Tick 1: refocus pane
  timers.shift().fn(cx);
  assert.ok(events.some(e => e.name === "pane.focus" && e.args?.pane === "p7"), "Must issue pane.focus with explicit pane id");
  assert.ok(!events.some(e => e.name === "terminal.paste"), "Must wait one tick after pane.focus before pasting");
  // Tick 2: verify focused() and paste
  timers.shift().fn(cx);
  assert.ok(events.some(e => e.name === "terminal.paste"), "Must run terminal.paste once focus is verified");
  assert.equal(clipboard, "> hello!\n\nFix this", "Clipboard must stay populated until restore delay");
  assert.equal(notices.at(-1)?.level, "success");
  // Tick 3: restore clipboard
  timers.shift().fn(cx);
  assert.equal(clipboard, "original-clip", "Original clipboard restored after paste delay");
  form1.close();

  // Case 2: Focus stays stuck on another terminal -> never paste into wrong target, keep chunk on clipboard & warn honestly
  events.length = 0; notices.length = 0; timers.length = 0;
  toggle.annotate(cx);
  currentProps = { overlay: "ov-paste", role: "annotation", token: toggle.constructor.popup.token };
  const form2 = open();
  form2.comment.set_value("Second note");
  // Simulate focus landing on a different terminal after closeOverlay
  form2.appendToPrompt(cx);
  focusObj = { space: "s", tab: "tab", pane: "p99", terminal: "t99" };
  while (timers.length) timers.shift().fn(cx);
  assert.ok(!events.some(e => e.name === "terminal.paste"), "Must NOT call terminal.paste when target terminal is not focused");
  assert.equal(clipboard, "\n\n> hello!\n\nSecond note", "Must preserve chunk on clipboard so user can press Cmd+V");
  assert.equal(notices.at(-1)?.level, "warning");
  assert.match(notices.at(-1)?.title || "", /Copied to clipboard/);
  form2.close();
  toggle.close();
});

test("Annotate popup anchors directly to the Annotate button and animates smoothly upward, downward, and when viewport-clamped", async () => {
  const space = { id: "s", active: true, folder: "/repo", tabs: [{ id: "tab", active: true }] };
  const agent = { space: "s", tab: "tab", address: "t1", app: "codex", pane: "p1", status: "idle" };
  let viewport = { width: 1400, height: 900 };
  const selection = { start: { row: 0, col: 0 }, end: { row: 0, col: 4 } };
  const focus = { space: "s", tab: "tab", pane: "p1", terminal: "t1", selection: null };
  let currentProps = { role: "toggle" };
  const overlays = [], events = {}, timers = [], transitions = [];
  const el = () => {
    const o = {};
    const proxy = new Proxy(o, {
      get: (_, k) => {
        if (k === "then") return undefined;
        return (...a) => {
          if (k === "on_mouse_down_out" || k === "on_window_mouse_up") events[k] = a.at(-1);
          if (k === "transition") transitions.push(a[0]);
          if (k === "when" && a[0]) a[1](proxy);
          return proxy;
        };
      },
    });
    return proxy;
  };
  const { open, cx, settle, stored } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Textarea: { new: el },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => viewport }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    props: () => currentProps,
    layout: () => null,
    spaces: () => [space], agents: () => [agent],
    terminals: () => [{ address: "t1", state: "live", created_ms: 1 }],
    panes: () => [{ pane: "p1", terminal: "t1", tab: "tab", focused: true }],
    focused: () => focus,
    keys: () => [{ section: "terminal", keys: "cmd-shift-a", action: "markr.annotate" }],
    terminalRows: () => ({ rows: [{ cells: Array.from("hello", text => ({ text })) }] }),
    exec: async () => ({ code: 0, stdout: "false\n" }),
    openOverlay: o => { overlays.push(o); return "ov" + overlays.length; },
    closeOverlay: () => {},
    notify: () => {},
    run: () => {},
  });
  cx.focus_handle = () => ({ focus() {}, is_focused: () => false });
  cx.timer.after = (_, fn) => { timers.push(fn); return { cancel() {} }; };
  const flush = () => { while (timers.length) timers.shift()(cx); };

  const toggle = open();
  toggle.render(cx);

  const openFromSelection = async (x, y) => {
    overlays.length = 0;
    transitions.length = 0;
    focus.selection = null;
    events.on_mouse_down_out({ button: "left" }, cx);
    focus.selection = selection;
    events.on_window_mouse_up({ position: { x, y } }, cx);
    flush();
    await settle();
    const tipOverlay = overlays.at(-1);
    toggle.annotate(cx);
    const editorOverlay = overlays.at(-1);
    currentProps = { ...editorOverlay.props, overlay: "ov-ed" };
    const form = open();
    form.render(cx);
    const reveal = form.popup.reveal;
    form.close();
    toggle.constructor.popup = null;
    currentProps = { role: "toggle" };
    return { tipOverlay, editorOverlay, reveal, transitions: [...transitions] };
  };

  // 1. Upper half (not enough room above, room below): editor anchors at tip's top edge (NO downward jump) & animates downward
  const down = await openFromSelection(400, 220);
  assert.equal(down.tipOverlay.at.y, 175);
  assert.equal(down.editorOverlay.at.y, 175, "Downward popup must open directly at the Annotate button, not displaced below the selection");
  assert.equal(down.editorOverlay.frame, "none", "Downward popup must use frameless reveal animation");
  assert.ok(down.reveal, "Downward popup must compute a valid reveal geometry");
  assert.equal(down.reveal.start.y, 0);
  assert.equal(down.reveal.start.height, 35);
  assert.ok(down.transitions.includes("height") && down.transitions.includes("width"));

  // 2. Lower half (room above): editor shares tip's bottom edge & animates upward
  const up = await openFromSelection(400, 600);
  assert.equal(up.tipOverlay.at.y, 555);
  assert.equal(up.editorOverlay.at.y + up.editorOverlay.height, up.tipOverlay.at.y + up.tipOverlay.height);
  assert.equal(up.editorOverlay.frame, "none");
  assert.ok(up.reveal);
  assert.equal(up.reveal.start.y + up.reveal.start.height, up.reveal.end.height);

  // 3. Short viewport clamping: editor clamps cleanly inside viewport while still containing tip and animating smoothly
  viewport = { width: 1200, height: 400 };
  const clamped = await openFromSelection(300, 220);
  assert.equal(clamped.tipOverlay.at.y, 175);
  assert.equal(clamped.editorOverlay.height, 304, "1-line selection must use compact 304px height");
  assert.equal(clamped.editorOverlay.at.y, 88);
  assert.equal(clamped.editorOverlay.frame, "none");
  assert.ok(clamped.reveal, "Viewport-clamped popup must still animate out of the Annotate button");
  assert.equal(clamped.reveal.start.y, 87);
  assert.ok(clamped.reveal.start.y + clamped.reveal.start.height <= clamped.reveal.end.height);

  toggle.close();
});

test("J1 toggle command-bus paste runner survives overlay teardown, handles stale focus.agent, pastes cleanly, and fires success toast", async () => {
  const space = { id: "s", active: true, folder: "/repo", tabs: [{ id: "tab", active: true }] };
  const agent = { space: "s", tab: "tab", address: "t1", app: "antigravity", pane: "p7", status: "idle" };
  // Real Herdr quirk: focused().agent can still hold another agent while focused().terminal is the active terminal!
  const focus = { space: "s", tab: "tab", pane: "p7", terminal: "t1", shown: null, agent: "t_other", selection: { start: { row: 0, col: 0 }, end: { row: 0, col: 4 } } };
  let clipboard = "prev-clip";
  const events = [], notices = [];
  const cmdWaiters = [];
  const deliverCmd = name => {
    const w = cmdWaiters.shift();
    if (w) w(name);
  };
  let currentProps = { role: "toggle" };
  const el = () => new Proxy({}, { get: (_, __, chain) => () => chain });
  const { open, cx } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Textarea: { new: el },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1400, height: 900 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    props: () => currentProps,
    layout: () => null,
    spaces: () => [space], agents: () => [agent],
    terminals: () => [{ address: "t1", state: "live", created_ms: 1 }],
    panes: () => [{ pane: "p7", terminal: "t1", tab: "tab", focused: true }],
    focused: () => focus,
    keys: () => [],
    nextCommand: () => new Promise(resolve => cmdWaiters.push(resolve)),
    terminalRows: () => ({ rows: [{ cells: Array.from("hello", text => ({ text })) }] }),
    openOverlay: () => "ov-worker",
    closeOverlay: id => events.push({ kind: "close", id }),
    notify: n => notices.push(n),
    run: (name, args) => {
      events.push({ kind: "run", name, args, clip: clipboard });
      if (name === "markr.paste") setTimeout(() => deliverCmd("paste"), 0);
    },
  });
  cx.read_from_clipboard = () => clipboard;
  cx.write_to_clipboard = text => { clipboard = text; };
  cx.sleep = async ms => { events.push({ kind: "sleep", ms }); };
  cx.focus_handle = () => ({ focus() {}, is_focused: () => false });

  const toggle = open();
  assert.equal(toggle.pasteCommandListener, true, "Toggle must register as persistent command-bus paste runner");
  // Simulate selection capture when focus.agent === "t1" (normal selection state)
  focus.agent = "t1";
  toggle.annotate(cx);
  // After overlay opens, simulate Herdr leaving stale focus.agent on another agent while terminal === "t1"
  focus.agent = "t_other";
  currentProps = { overlay: "ov-worker", role: "annotation", token: toggle.constructor.popup.token };
  const form = open();
  form.comment.set_value("Fix paste");
  form.appendToPrompt(cx);
  // Immediately destroy overlay BEFORE markr.paste arrives at toggle -> must NOT have started c.sleep synchronously!
  assert.equal(events.some(e => e.kind === "sleep"), false, "Must NOT run c.sleep synchronously inside dying overlay frame");
  form.close();
  await new Promise(r => setTimeout(r, 25));

  const pasteEv = events.find(e => e.kind === "run" && e.name === "terminal.paste");
  assert.ok(pasteEv, "Toggle-owned worker must execute terminal.paste even after overlay closes");
  assert.equal(pasteEv.clip, "> hello\n\nFix paste");
  assert.equal(notices.at(-1)?.title, "Added to prompt");
  assert.equal(clipboard, "prev-clip", "Original clipboard restored after paste delay");
  toggle.close();
});

test("J2-J8 journeys: auto-open, Next unreviewed, Plan full-bleed footer, Inbox Open + Send reply, Findings badge, and narrow-screen tiling", async () => {
  const ids = [], clicks = {}, labels = [], hcCalls = [], timers = [];
  const el = () => {
    const o = {};
    let myId = null;
    const proxy = new Proxy(o, {
      get: (_, k) => {
        if (k === "then") return undefined;
        return (...a) => {
          if (k === "id") { myId = a[0]; ids.push(a[0]); }
          else if (k === "on_click" && myId) clicks[myId] = a[0];
          else if (k === "child" && typeof a[0] === "string") labels.push(a[0]);
          else if (k === "when" && a[0]) a[1](proxy);
          return proxy;
        };
      },
    });
    return proxy;
  };
  const space = { id: "s", active: true, folder: "/dev/app", tabs: [{ id: "tb", active: true }] };
  const idleAgent = { space: "s", tab: "tb", address: "t5", app: "codex", pane: "p5", status: "idle" };
  const { open, cx, settle, stored } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Input: { new: el }, Textarea: { new: el }, TextView: { markdown: el },
    Scrollbar: { vertical: el }, Select: { new: el }, Popup: { new: el },
    v_virtual_list: (id, count, _h, _k, renderRange) => {
      if (count > 0) renderRange({ start: 0, end: count });
      const l = { size_full: () => l, track_scroll: () => l, role: () => l, accessibility_label: () => l, on_item_click: () => el() };
      return l;
    },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    spaces: () => [space], agents: () => [idleAgent], terminals: () => [{ address: "t5", state: "live", created_ms: 1 }],
    panes: () => [{ pane: "p5", terminal: "t5", tab: "tb", focused: true }], focused: () => null,
    props: () => ({}),
    layout: () => ({ id: "review-body", type: "stack", active: "review", children: [{ id: "main" }, { id: "review", content: { mod: "markr", props: { role: "panel" } } }] }),
    notify: () => {},
    hc: async args => { hcCalls.push(args); return { code: 0 }; },
    exec: async (_, args) => {
      const req = JSON.parse(args.at(-1));
      if (req.action === "threads" && req.share) {
        return { code: 0, stdout: JSON.stringify({ threads: Object.fromEntries(req.share.map(n => [n.id, { code: "ABCDEFGHJ2", replies: [] }])), replyMode: "cli" }) };
      }
      if (req.action === "snapshot") return { code: 0, stdout: JSON.stringify({ id: "snap", skipped: 0, time: Date.now() }) };
      if (req.action === "preview") return { code: 0, stdout: JSON.stringify({ patch: "@@ -1 +1 @@\n-a\n+b", text: "# Plan" }) };
      return { code: 0, stdout: JSON.stringify({ trees: [], repositories: [], missing: [], suggestions: [] }) };
    },
  });
  cx.focus_handle = () => ({ focus() {}, is_focused: () => true });
  cx.timer.after = (_, fn) => { timers.push(fn); return { cancel() {} }; };

  const p = open();
  p.width = 1200; p.height = 800; p.space = "s"; p.key = JSON.stringify(["s", "t5", ["/dev/app"]]);
  p.scan = () => {};
  assert.equal(p.inboxFilter, "open", "Inbox must default to Open filter");
  assert.equal(p.inspectorScope, "all", "Right Inspector must default to All files scope");

  // 1. Auto-open first file on first render + Findings passive badge + Next unreviewed chip + S stage shortcut
  const f1 = { path: "a.js", status: "M", unstaged: true, stamp: ["1"], add: 1, delete: 0 };
  const f2 = { path: "b.js", status: "M", unstaged: true, stamp: ["2"], add: 2, delete: 0 };
  p.tree = { root: "/dev/app", branch: "feat", base: "origin/main", head: "aaa", fork: "bbb", findingCount: 3, folders: [], files: [f1, f2] };
  p.scope = scopeKey("s", p.tree);
  p.render(cx);
  while (timers.length) timers.shift()(cx);
  await settle();
  assert.equal(p.file?.path, "a.js", "Review must auto-open first unreviewed file on initial render");
  assert.ok(labels.includes("3"), "Passive findingCount badge must render on Findings button before clicking");

  // Mark a.js reviewed -> Next unreviewed button appears and jumps to b.js
  p.toggleReviewed(cx);
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("next-unreviewed"), "Next unreviewed button must appear after marking file reviewed");
  clicks["next-unreviewed"]({}, cx);
  await settle();
  assert.equal(p.file?.path, "b.js");

  // S shortcut triggers gitStage on unstaged file
  let stagedPaths = null;
  p.gitStage = (_, paths) => { stagedPaths = paths; };
  assert.equal(p.command("stage", cx), true);
  assert.deepEqual([...stagedPaths], ["b.js"]);

  // 2. Responsive narrow-screen (<860px) mutual exclusion between Files and Inspector
  p.width = 780;
  p.setFilesOpen(true);
  p.setInspectorOpen(true);
  assert.equal(p.inspectorOpen, true);
  assert.equal(p.filesOpen, false, "Opening Inspector on narrow split (<860px) must collapse Files sidebar");
  p.setFilesOpen(true);
  assert.equal(p.filesOpen, true);
  assert.equal(p.inspectorOpen, false, "Opening Files on narrow split (<860px) must collapse Inspector");

  // 3. Plan reading mode auto-hides Files sidebar and puts Approve plan / Request changes in Footer
  p.width = 1200;
  p.tree = { root: "/dev/app", branch: "plan:spec.md", plan: true, folders: [], files: [{ path: "spec.md", status: "P", stamp: "sha1" }] };
  p.scope = scopeKey("s", p.tree);
  p.file = p.tree.files[0];
  p.preview = { text: "# Spec", stamp: "sha1" };
  p.markdown = true;
  ids.length = 0;
  p.render(cx);
  assert.ok(!ids.includes("files-pane"), "Single-file Markdown plan must auto-hide left Files sidebar for full reading width");
  assert.ok(ids.includes("approve"), "Approve plan must live in Review footer bar");
  assert.ok(ids.includes("request"), "Request changes must live in Review footer bar");

  // 4. Read-only branch contextual bar has Back to worktree + Worktree... + Compare commits in Base popover
  p.tree = {
    root: "/dev/app", branch: "feat/ro", ref: "refs/heads/feat/ro", head: "aaa".padEnd(40, "0"),
    commit: "aaa".padEnd(40, "0"), base: "origin/main", baseRef: "refs/remotes/origin/main",
    baseHead: "bbb".padEnd(40, "0"), folders: [], files: [f1],
  };
  p.scope = scopeKey("s", p.tree);
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("back-worktree"), "Read-only branch must offer Back to worktree");
  assert.ok(ids.includes("ref-create-wt"), "Read-only branch must offer Worktree...");
  assert.ok(ids.includes("back-branches"), "Read-only branch must retain back-branches button");

  // 5. Empty Space suggestions surface directly inside #context-popover
  p.tree = null; p.trees = []; p.repositories = [];
  p.suggestions = [{ root: "/dev/suggested-repo", count: 2 }];
  p.openTopPopover("context", cx);
  ids.length = 0; labels.length = 0;
  p.render(cx);
  assert.ok(ids.includes("ctx-suggest-0"), "Suggested repos must appear inside #context-popover for empty Spaces");
  assert.ok(ids.includes("ctx-pin-0"));
  p.closeTopPopover(cx);

  // 6. Inbox Open default + ready Reply bar (R) + direct Send reply on file thread
  p.tree = { root: "/dev/app", branch: "feat", base: "origin/main", head: "aaa", fork: "bbb", folders: [], files: [f1] };
  p.scope = scopeKey("s", p.tree);
  p.notes = [
    { id: "open-1", path: "a.js", body: "Check null", anchor: { kind: "lines", side: "new", from: 1, to: 1, label: "L1" }, created: 10 },
    { id: "done-1", path: "a.js", body: "Fixed", resolved: true, anchor: { kind: "lines", side: "new", from: 2, to: 2, label: "L2" }, created: 5 },
  ];
  stored.set("notes-v1:" + p.scope, JSON.stringify(p.notes));
  p.mode = "inbox";
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("inbox-row-open-1"), "Open thread must show under default Open filter");
  assert.ok(!ids.includes("inbox-row-done-1"), "Resolved thread must be hidden under default Open filter");
  assert.ok(p.startSelectedInboxReply(cx), "R shortcut must open reply composer for selected open thread");
  p.comment.set_value("Please also handle empty string");
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("send-file-reply"), "File-thread reply in Inbox must expose direct Send reply CTA");
  clicks["send-file-reply"]({}, cx);
  await settle();
  assert.equal(hcCalls.length, 1, "Send reply on file thread must deliver directly via hc send");
  assert.equal(hcCalls[0][0], "send");
});

test("Codex P0/P1 hardening: strict paste targeting, FIFO queue, clipboard ownership, and working-cycle reset", async () => {
  const space = { id: "s", active: true, folder: "/repo", tabs: [{ id: "tab", active: true }] };
  let agent = { space: "s", tab: "tab", address: "t1", app: "antigravity", pane: "p7", status: "idle" };
  let focus = { space: "s", tab: "tab", pane: "p7", terminal: "t1", shown: "t2", selection: { start: { row: 0, col: 0 }, end: { row: 0, col: 4 } } };
  let clipboard = "user-clip";
  const events = [], notices = [];
  let currentProps = { role: "toggle" };
  const el = () => new Proxy({}, { get: (_, __, chain) => () => chain });
  const { open, cx } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Textarea: { new: el },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    props: () => currentProps,
    layout: () => null,
    spaces: () => [space], agents: () => [agent],
    terminals: () => [{ address: "t1", state: "live", created_ms: 1 }, { address: "t2", state: "live", created_ms: 2 }],
    panes: () => [{ pane: "p7", terminal: "t1", tab: "tab", focused: true }],
    focused: () => focus,
    keys: () => [],
    terminalRows: () => ({ rows: [{ cells: Array.from("hello", text => ({ text })) }] }),
    openOverlay: () => "ov-p0",
    closeOverlay: () => {},
    notify: n => notices.push(n),
    run: (name, args) => events.push({ name, args, clip: clipboard }),
  });
  cx.read_from_clipboard = () => clipboard;
  cx.write_to_clipboard = text => { clipboard = text; };
  cx.sleep = async () => {};
  cx.focus_handle = () => ({ focus() {}, is_focused: () => false });

  const toggle = open();
  // Case 1 (P0): terminal=t1 but shown=t2 MUST NOT paste into t2 (never accept pane match or stale terminal alone)
  const source = { space: "s", tab: "tab", address: "t1", pane: "p7", app: "antigravity", created: 1 };
  toggle.schedulePaste(source, "> hello", "user-clip", 1, "idle");
  await new Promise(r => setTimeout(r, 15));
  assert.equal(events.filter(e => e.name === "terminal.paste").length, 0, "Must refuse paste when focus.shown is a different terminal");
  assert.equal(notices.at(-1)?.title, "Copied to clipboard");

  // Case 2 (P1): Two queued annotations execute in FIFO order without dropping the first paste
  events.length = 0; notices.length = 0;
  focus = { space: "s", tab: "tab", pane: "p7", terminal: "t1", shown: "t1", selection: focus.selection };
  clipboard = "orig-clip";
  toggle.constructor.pasteSavedClip = "orig-clip";
  toggle.constructor.pasteLastWritten = "first";
  clipboard = "first";
  toggle.schedulePaste(source, "first", "orig-clip", 1, "idle");
  toggle.schedulePaste(source, "second", "orig-clip", 2, "idle");
  await new Promise(r => setTimeout(r, 25));
  const pasted = events.filter(e => e.name === "terminal.paste").map(e => e.clip);
  assert.deepEqual(pasted, ["first", "second"], "FIFO worker must deliver both queued pastes in order");
  assert.equal(clipboard, "orig-clip", "Original clipboard must restore once FIFO queue drains");

  // Case 3 (P1): Clipboard changed by user during focus delay cancels paste without clobbering user text
  events.length = 0; notices.length = 0;
  cx.sleep = async () => { clipboard = "user-copied-elsewhere"; };
  toggle.constructor.pasteLastWritten = "third";
  toggle.schedulePaste(source, "third", "orig-clip", 3, "idle");
  await new Promise(r => setTimeout(r, 20));
  assert.equal(events.filter(e => e.name === "terminal.paste").length, 0, "Must cancel paste if user overwrote clipboard");
  assert.equal(clipboard, "user-copied-elsewhere", "User clipboard text must be preserved");
  assert.equal(notices.at(-1)?.title, "Paste cancelled");

  // Case 4 (P1): syncPromptDrafts runs on toggle render so an idle -> working -> idle cycle resets draft
  toggle.recordPromptPaste(source, "idle", 2);
  assert.equal(toggle.promptDraftFor(source)?.count, 2);
  agent = { ...agent, status: "working" };
  toggle.render(cx);
  agent = { ...agent, status: "idle" };
  assert.equal(toggle.promptDraftFor(source), null, "Observed working transition must clear prompt draft even if agent returned to idle");
});

test("Codex P0/P1 Git hardening: stagedCount includes index files matching base, expectedIndexHash rejects drift, trackedOnly skips untracked", t => {
  const { root, git, write } = fixture(t);
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  write("a.txt", "base\n");
  write("b.txt", "base\n");
  git("add", "."); git("commit", "-m", "init");
  const branch = git("symbolic-ref", "--short", "HEAD").toString().trim();
  const head = git("rev-parse", "HEAD").toString().trim();
  // Stage a.txt and b.txt, then revert a.txt working copy back to base -> a.txt vanishes from `git diff HEAD` yet stays staged!
  write("a.txt", "staged-change\n");
  write("b.txt", "staged-b\n");
  git("add", "a.txt", "b.txt");
  write("a.txt", "base\n");
  write("untracked.txt", "new\n");

  const scanned = read({ action: "scan", folders: [root], bases: [], names: [], pinned: [], selected: [] }).trees[0];
  assert.equal(scanned.stagedCount, 2, "stagedCount must count all files staged in index including reverted-to-base paths");
  assert.equal(scanned.trackedUnstagedCount, 1, "trackedUnstagedCount must match tracked unstaged files only (excluding untracked)");
  assert.ok(scanned.indexHash, "scan must expose read-only indexHash");

  // Staging with trackedOnly=true must NOT stage untracked.txt
  const stageRes = read({ action: "stage", root, branch, head, all: true, trackedOnly: true });
  assert.equal(stageRes.ok, true);
  const cachedAfterTracked = git("diff", "--cached", "--name-only").toString().trim().split("\n").filter(Boolean);
  assert.ok(!cachedAfterTracked.includes("untracked.txt"), "trackedOnly Stage all must never stage invisible untracked files");

  // Out-of-band index change must be rejected by expectedIndexHash on commitStaged
  git("add", "untracked.txt");
  const commitErr = read({ action: "commitStaged", root, branch, head, message: "stale", expectedIndexHash: scanned.indexHash });
  assert.match(commitErr.error || "", /Staged files changed/, "commitStaged must refuse commit when index changed since scan");
});

test("Codex P1 review/inbox/responsive hardening: folder reveal, filtered groups, no silent reply redirect, plan document open, shared forget, and narrow single-pane", async () => {
  const space = { id: "s", active: true, folder: "/dev/app", tabs: [{ id: "tab", active: true }] };
  const agentA = { space: "s", tab: "tab", address: "t1", app: "claude", status: "idle", title: "A" };
  const agentB = { space: "s", tab: "tab", address: "t2", app: "codex", status: "idle", title: "B" };
  let liveAgents = [agentA, agentB];
  const ids = [], labels = [], clicks = {};
  const stored = new Map();
  const mkEl = () => {
    let curId = null;
    const proxy = new Proxy({}, {
      get(_, prop) {
        if (prop === "id") return v => { curId = v; ids.push(v); return proxy; };
        if (prop === "on_click") return fn => { if (curId) clicks[curId] = fn; return proxy; };
        if (prop === "child") return v => { if (typeof v === "string") labels.push(v); return proxy; };
        if (prop === "when") return (cond, fn) => { if (cond) fn(proxy); return proxy; };
        return () => proxy;
      },
    });
    return proxy;
  };
  let lastReq = null;
  const { open, cx } = await panelFixture({
    div: mkEl, h_flex: mkEl, v_flex: mkEl, svg: mkEl, Scrollbar: mkEl, v_virtual_list: mkEl,
    Input: { new: mkEl }, Textarea: { new: mkEl }, TextView: { markdown: mkEl },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    props: () => ({}),
    layout: () => null,
    spaces: () => [space], agents: () => liveAgents,
    terminals: () => liveAgents.map((a, i) => ({ address: a.address, state: "live", created_ms: i + 1 })),
    panes: () => [{ pane: "p1", terminal: "t1", tab: "tab", focused: true }],
    focused: () => ({ space: "s", tab: "tab", pane: "p1", terminal: "t1" }),
    keys: () => [],
    localStorage: {
      getItem: k => stored.has(k) ? stored.get(k) : null,
      setItem: (k, v) => stored.set(k, String(v)),
      removeItem: k => stored.delete(k),
    },
    exec: async (_, args) => {
      const req = JSON.parse(args[args.length - 1]);
      lastReq = req;
      if (req.action === "preview") return { code: 0, stdout: JSON.stringify(req.plan ? { text: "# Plan", stamp: "sha1" } : { patch: "@@ -1 +1 @@\n-a\n+b\n" }) };
      if (req.action === "history") return { code: 0, stdout: JSON.stringify({ commits: [] }) };
      if (req.action === "stage") return { code: 0, stdout: JSON.stringify({ ok: true }) };
      return { code: 0, stdout: JSON.stringify({ trees: [], repositories: [], suggestions: [], missing: [] }) };
    },
  });
  const p = open();
  p.render(cx);
  await new Promise(r => setTimeout(r, 5));
  p.space = "s"; p.width = 1200; p.height = 800;

  // 1. Collapsed folder expands when auto-opening / revealFileInTree + grouped view respects search filter
  const fDeep = { path: "dir/sub/a.js", old: "dir/sub/a.js", status: "M", add: 2, delete: 0, unstaged: true, stamp: [1] };
  const fOther = { path: "src/b.js", old: "src/b.js", status: "M", add: 1, delete: 0, unstaged: true, stamp: [2] };
  p.tree = { root: "/dev/app", branch: "feat", head: "aaa", fork: "bbb", folders: [], files: [fDeep, fOther] };
  p.scope = scopeKey("s", p.tree);
  p.filter = { ...p.filter, flat: false, collapsed: true, closed: new Set() };
  p.revealFileInTree("dir/sub/a.js");
  assert.ok(p.filter.closed.has("dir") && p.filter.closed.has("dir/sub"), "revealFileInTree must open ancestor folders when collapsed=true");
  p.filter = { ...p.filter, flat: true, query: "b.js" };
  const grouped = p.ui().reviewView.buildSourceControlRows(p, p.browser());
  assert.deepEqual(grouped.rows.filter(r => r.file).map(r => r.file.path), ["src/b.js"], "Grouped Source Control must filter by search query");

  // 2. Next unreviewed must not skip index 0 when active file is filtered out
  p.filter = { ...p.filter, query: "", progress: "todo" };
  p.file = fDeep;
  p.toggleReviewed(cx);
  assert.equal(p.nextUnreviewed(cx), true);
  assert.equal(p.file?.path, "src/b.js", "Next unreviewed must pick first remaining file instead of skipping index 0");

  // 3. Compare commits allowed from Staged/Unstaged layers; gitBusy resets even if scope changes mid-stage
  p.tree = { ...p.tree, layer: "staged" };
  assert.equal(p.command("range", cx), true, "Compare commits must work from Staged layer");
  p.tool = null;
  p.tree = { root: "/dev/app", branch: "feat", head: "aaa", fork: "bbb", folders: [], files: [fDeep] };
  p.scope = scopeKey("s", p.tree);
  p.gitStage(cx, ["dir/sub/a.js"]);
  p.scope = "switched-scope";
  await new Promise(r => setTimeout(r, 10));
  assert.equal(p.gitBusy, false, "gitBusy must always reset in finally even if worktree scope changed");

  // 4. Reply target must NEVER silently redirect to unrelated agent when original recipient is unavailable
  liveAgents = [agentB]; // original agentA is gone!
  const threadWithOriginal = { id: "n1", path: "a.js", body: "Fix", delivery: { status: "Sent", target: { space: "s", address: "t1", app: "claude" } } };
  assert.equal(p.replyTargetFor(threadWithOriginal), null, "Must never silently redirect reply to unrelated agent when original recipient is unavailable");

  // 5. Ordinary plan opened via Show in diff (rendered=false) still opens in Markdown document mode
  p.tree = { root: "/dev/app", branch: "plan:spec.md", plan: true, folders: [], files: [{ path: "spec.md", status: "P", stamp: "sha1" }] };
  p.scope = scopeKey("s", p.tree);
  p.open(p.tree.files[0], cx, false);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(p.markdown, true, "Ordinary plan must always open in Markdown document mode");

  // 6. Shared forgetCapturedResponse clears both storage and active memory response
  stored.set("responses:s", JSON.stringify([{ id: "r1", text: "# Captured", captured: 1 }]));
  p.response = { id: "r1", text: "# Captured" };
  p.file = { path: "Response.md" };
  p.mode = "inbox";
  p.forgetCapturedResponse("r1", cx);
  assert.equal(p.response, null, "Forgetting a captured response must clear active self.response from memory");
  assert.deepEqual(JSON.parse(stored.get("responses:s")), []);

  // 7. Responsive resize <860 drops Inspector when Files open, and <580 switches to single-pane navigation
  p.width = 1200; p.filesOpen = true; p.inspectorOpen = true;
  p.reconcilePanes(760);
  assert.equal(p.inspectorOpen, false, "Resizing below 860px must collapse Inspector so 3 panes never overflow");
  p.width = 480; p.mode = "inbox"; p.narrowInboxView = "list";
  ids.length = 0;
  p.render(cx);
  assert.ok(ids.includes("inbox-list-pane") && !ids.includes("inbox-detail-pane"), "Inbox below 580px must render single pane");
});

test("Add to prompt preserves terminal scrollback offset when scrolled up, corrects prompt growth, and skips bottom/alt-screen", async () => {
  const space = { id: "s", active: true, folder: "/repo", tabs: [{ id: "tab", active: true }] };
  const agent = { space: "s", tab: "tab", address: "t1", app: "antigravity", pane: "p7", status: "idle" };
  const focus = { space: "s", tab: "tab", pane: "p7", terminal: "t1", shown: null, agent: "t1", selection: { start: { row: 0, col: 0 }, end: { row: 0, col: 5 } } };
  let paneScroll = { total: 460, offset: 300, len: 40, from_bottom: 120 };
  let clipboard = "orig-clip";
  const events = [], cmdWaiters = [];
  let sleepCount = 0;
  let onSleep = null;
  let currentProps = { role: "toggle" };
  const el = () => new Proxy({}, { get: (_, __, chain) => () => chain });
  const { open, cx } = await panelFixture({
    div: el, h_flex: el, v_flex: el, svg: el, Textarea: { new: el },
    window: Object.assign(() => ({ active: true, visible: true, platform: "macos" }), { viewport_size: () => ({ width: 1200, height: 800 }) }),
    settings: () => ({ zoom: 1 }),
    theme: () => new Proxy({}, { get: () => "#888888" }),
    props: () => currentProps,
    layout: () => null,
    spaces: () => [space], agents: () => [agent],
    terminals: () => [{ address: "t1", state: "live", created_ms: 1 }],
    panes: () => [{ pane: "p7", terminal: "t1", tab: "tab", focused: true, scroll: paneScroll }],
    focused: () => focus,
    keys: () => [],
    nextCommand: () => new Promise(resolve => cmdWaiters.push(resolve)),
    terminalRows: () => ({ rows: [{ cells: Array.from("hello!", text => ({ text })) }] }),
    openOverlay: () => "ov-scroll",
    closeOverlay: () => {},
    notify: () => {},
    run: (name, args) => {
      events.push({ name, args });
      if (name === "markr.paste") {
        setTimeout(() => { const w = cmdWaiters.shift(); if (w) w("paste"); }, 0);
      } else if (name === "terminal.paste" && paneScroll) {
        // Simulate Ghostty snapping viewport to bottom on paste
        paneScroll = { ...paneScroll, offset: paneScroll.total - paneScroll.len, from_bottom: 0 };
      } else if (name === "terminal.scroll" && paneScroll && typeof args?.lines === "number") {
        const maxOff = Math.max(0, paneScroll.total - paneScroll.len);
        const nextOff = Math.max(0, Math.min(maxOff, paneScroll.offset + args.lines));
        paneScroll = { ...paneScroll, offset: nextOff, from_bottom: maxOff - nextOff };
      }
    },
  });
  cx.read_from_clipboard = () => clipboard;
  cx.write_to_clipboard = text => { clipboard = text; };
  cx.sleep = async ms => {
    sleepCount++;
    if (onSleep) onSleep(ms, sleepCount);
  };
  cx.focus_handle = () => ({ focus() {}, is_focused: () => false });

  const toggle = open();

  // Case 1: Scrolled up + prompt grows by 4 lines after paste -> restores exact top offset 300
  toggle.annotate(cx);
  currentProps = { overlay: "ov-scroll", role: "annotation", token: toggle.constructor.popup.token };
  const form1 = open();
  form1.comment.set_value("Check this");
  onSleep = ms => {
    if (ms === 80 && paneScroll) {
      // Simulate agent CLI redrawing taller prompt (+4 lines) and shifting offset by +4
      paneScroll = { total: 464, offset: 304, len: 40, from_bottom: 120 };
    }
  };
  form1.appendToPrompt(cx);
  await new Promise(r => setTimeout(r, 30));
  const scrolls1 = events.filter(e => e.name === "terminal.scroll");
  assert.ok(scrolls1.length >= 2, "Must immediately restore scroll after paste and correct prompt-growth drift");
  assert.deepEqual({ ...scrolls1[0].args }, { terminal: "t1", lines: -120 });
  assert.equal(paneScroll.offset, 300, "Final viewport offset must stay locked to original reading line");

  // Case 2: User manually scrolls during the 80ms follow-up window -> must NOT yank user back
  events.length = 0;
  paneScroll = { total: 460, offset: 300, len: 40, from_bottom: 120 };
  onSleep = ms => {
    if (ms === 80 && paneScroll) {
      // User manually scrolls up 50 more lines while total stays unchanged
      paneScroll = { total: 460, offset: 250, len: 40, from_bottom: 170 };
    }
  };
  toggle.annotate(cx);
  currentProps = { overlay: "ov-scroll", role: "annotation", token: toggle.constructor.popup.token };
  const form2 = open();
  form2.comment.set_value("Second note");
  form2.appendToPrompt(cx);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(paneScroll.offset, 250, "Must never override manual user scrolling when total did not grow and not at bottom");

  // Case 3: Already at bottom (from_bottom === 0) -> must NOT call terminal.scroll
  events.length = 0; onSleep = null;
  paneScroll = { total: 460, offset: 420, len: 40, from_bottom: 0 };
  toggle.annotate(cx);
  currentProps = { overlay: "ov-scroll", role: "annotation", token: toggle.constructor.popup.token };
  const form3 = open();
  form3.appendToPrompt(cx);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(events.filter(e => e.name === "terminal.scroll").length, 0, "Must not call terminal.scroll when already at bottom");

  // Case 4: Alternate screen (scroll === null) -> must NOT call terminal.scroll
  events.length = 0;
  paneScroll = null;
  toggle.annotate(cx);
  currentProps = { overlay: "ov-scroll", role: "annotation", token: toggle.constructor.popup.token };
  const form4 = open();
  form4.appendToPrompt(cx);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(events.filter(e => e.name === "terminal.scroll").length, 0, "Must not call terminal.scroll on alternate screen");
});
