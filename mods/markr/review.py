#!/usr/bin/env -S python3 -I -B
"""Local review helper. Only confirmed worktree actions change the checkout list."""

from functools import lru_cache
import difflib
import hashlib
import io
import json
import secrets
import shutil
import sqlite3
import time
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

DATA = Path(__file__).resolve().parents[2] / "data" / "markr-threads"
MAX_TEXT = 1024 * 1024
MAX_PATCH = 3 * MAX_TEXT
MAX_SCAN = 32 * MAX_TEXT
PRIVATE = re.compile(
    r"(^|/)(\.env[^/]*|\.git|\.ssh|\.aws|\.kube|\.gnupg|\.npmrc|\.pypirc|\.netrc|"
    r"\.docker|\.codex|\.claude|\.zsh_history|\.bash_history|\.config/(gcloud|gh)|"
    r"id_(rsa|ed25519|ecdsa|dsa)[^/]*|credentials?(\.[^/]*)?|secrets?(\.[^/]*)?|"
    r"service[-_]?account[^/]*\.json|[^/]*\.(pem|p12|pfx|key|keystore|jks|crt|cer))(/|$)", re.I
)
MARKDOWN = re.compile(r"\.(md|markdown|mdx|mdown|mkd)$", re.I)


def git(cwd, *args, optional=False, limit=MAX_SCAN, truncate=False, binary=False,
        stdin=subprocess.DEVNULL):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_LAZY_FETCH="1", GIT_TERMINAL_PROMPT="0",
               GIT_ALLOW_PROTOCOL="", GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
               LC_ALL="C")
    cmd = ["git", "--no-pager", "--literal-pathspecs", "-c", "core.fsmonitor=false",
           "-c", "diff.autoRefreshIndex=false", "-c", "core.hooksPath=" + os.devnull, *args]
    with subprocess.Popen(cmd, cwd=cwd, env=env, stdin=stdin,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        out = proc.stdout.read(limit + 1)
        if len(out) > limit:
            proc.kill()
            if truncate:
                return out[:limit].decode("utf-8", "replace")
            raise ValueError("Git output exceeds the review limit.")
        if proc.wait():
            if optional:
                return None
            raise ValueError("Git could not read this checkout or revision.")
    return out if binary else out.decode("utf-8", "replace")


def root_of(folder, seen=None):
    """Walk upward only. Git validates each nearest .git directory or gitfile once."""
    if not folder or not os.path.isabs(folder):
        return None
    seen = {} if seen is None else seen
    here = Path(folder).resolve()
    for path in (here, *here.parents):
        if path in seen:
            return seen[path]
        if (path / ".git").exists():
            top = git(path, "rev-parse", "--show-toplevel", optional=True)
            seen[path] = path if top and Path(top.rstrip("\r\n")).resolve() == path else None
            return seen[path]
    return None


def relative(path):
    if not path or os.path.isabs(path) or ".." in Path(path).parts or "\0" in path:
        raise ValueError("Choose a file inside the worktree.")
    return path


def agent_checkout(path):
    # Only a Git worktree link can qualify. Never enumerate agent folders.
    name = path.as_posix()
    cleaned = re.sub(r"/\.(?:claude|codex)/worktrees/(?=[^/])", "/", name, count=1)
    return cleaned != name and not PRIVATE.search(cleaned)


@lru_cache(maxsize=256)
def protected_root(root):
    if not PRIVATE.search(root.as_posix()):
        return False
    if not agent_checkout(root) or not (root / ".git").is_file() or (root / ".git").is_symlink():
        return True
    # The reader is a single request. Cache this validation across file checks.
    try:
        return not any(w["root"] == str(root) for w in checkouts(root))
    except (OSError, ValueError):
        return True


def private(root, path):
    return protected_root(root) or bool(PRIVATE.search(relative(path)))


def read_file(root, path, binary=False):
    target = root / relative(path)
    if private(root, path) or target.resolve() != target:
        raise ValueError("This path is protected or links to another file.")
    if not stat.S_ISREG(target.lstat().st_mode):
        raise ValueError("Only regular files have a text preview.")
    with target.open("rb") as stream:
        raw = stream.read(MAX_TEXT + 1)
    if len(raw) > MAX_TEXT:
        raise ValueError("The file is larger than 1 MiB.")
    if binary:
        return raw
    if b"\0" in raw:
        raise ValueError("Binary file. No text preview.")
    return raw.decode("utf-8")


def branch_at(root):
    name = git(root, "symbolic-ref", "-q", "HEAD", optional=True)
    head = git(root, "rev-parse", "--verify", "HEAD", optional=True)
    return (name.strip()[11:] if name else "detached@" + (head or "unknown")[:10],
            head.strip() if head else None)


def default_refs(root):
    default = git(root, "symbolic-ref", "-q", "refs/remotes/origin/HEAD", optional=True)
    if default:
        yield default.strip(), "Remote default"
    for name in ("main", "master", "development", "develop"):
        yield "refs/remotes/origin/" + name, "Inferred"
        yield "refs/heads/" + name, "Inferred"


def base_at(root, branch, head, requested):
    if not head:
        return "Empty tree", None, "No commits yet"
    if requested == "HEAD":
        return "HEAD", head, "Uncommitted"
    if requested:
        if requested.startswith("-") or git(root, "check-ref-format", "refs/heads/" + requested, optional=True) is None:
            raise ValueError("Enter a branch name or HEAD.")
        candidates = [("refs/heads/" + requested, "Selected"), ("refs/remotes/" + requested, "Selected")]
    else:
        candidates = default_refs(root)
    for ref, reason in candidates:
        sha = git(root, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}", optional=True)
        if not sha:
            continue
        fork = git(root, "merge-base", sha.strip(), head, optional=True)
        if fork:
            return re.sub(r"^refs/(heads|remotes)/", "", ref), fork.strip(), reason
        if requested:
            raise ValueError("The branch and HEAD have no common ancestor.")
    if requested:
        raise ValueError("That branch is not available locally.")
    return "HEAD", head, "No base found. Set a target."


DIFF = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--ignore-submodules=dirty",
        "--find-renames", "--no-relative", "--diff-algorithm=histogram"]


@lru_cache(maxsize=256)
def protect_worktree_filters(root, checkout=False):
    # Git can run clean filters even with external diff and text conversion off.
    modes = "clean|process|smudge" if checkout else "clean|process"
    raw = git(root, "config", "--includes", "--null", "--get-regexp",
              rf"^filter\..*\.({modes})$", optional=True, binary=True)
    filters = dict(entry.partition(b"\n")[::2] for entry in (raw or b"").split(b"\0") if entry)
    executable = {key.removeprefix(b"filter.").rsplit(b".", 1)[0] for key, value in filters.items() if value}
    if not executable:
        return
    if not checkout:
        paths = git(root, "ls-files", "--cached", "-z", "--", binary=True)
        if not paths:
            return
        # A file keeps input and bounded output from blocking each other on pipes.
        with tempfile.TemporaryFile() as tracked:
            tracked.write(paths)
            tracked.seek(0)
            attrs = git(root, "check-attr", "--stdin", "-z", "filter", binary=True, stdin=tracked)
        if executable.isdisjoint(attrs.split(b"\0")[2::3]):
            return
    raise ValueError("This checkout uses executable Git filters. Review staged or committed changes, or use Git for this worktree.")


def changes(raw,index=False):
    # With both formats requested, Git prints all raw records, then numstat.
    fields = iter(raw.split("\0"))
    files = {}
    for meta in fields:
        if not meta:
            continue
        if meta.startswith(":"):
            old_mode, mode, old_id, new_id, status = meta[1:].split()
            old = path = relative(next(fields))
            if status[0] in "RC":
                path = relative(next(fields))
            files[path] = dict(path=path, old=old, status=status[0], add=0, delete=0,
                               link="120000" in (old_mode, mode), binary=False)
            if index:
                files[path]["index_id"]=[old_id,new_id,old_mode,mode]
        else:
            add, delete, path = meta.split("\t", 2)
            if not path:
                next(fields)
                path = next(fields)
            files[path].update(add=None if add == "-" else int(add),
                               delete=None if delete == "-" else int(delete), binary=add == "-")
    return files


def created_ms(info):
    birth = getattr(info, "st_birthtime", None)
    return int(birth * 1000) if birth else None


def fingerprint(root, f):
    path = root / f["path"]
    f.update(created=None, updated=None)
    try:
        info = path.lstat()
        f.update(created=created_ms(info), updated=info.st_mtime_ns // 1_000_000)
        return [f["status"], f["old"], f["add"], f["delete"], str(info.st_mtime_ns), info.st_size,
                str(info.st_ctime_ns), info.st_mode]
    except OSError:
        return [f["status"], f["old"], f["add"], f["delete"], None]


def summary(root, branch, head, target, checkpoint=None, *, only=None):
    protect_worktree_filters(root)
    base, fork, reason = ("Snapshot", checkpoint["head"], "Since snapshot") if checkpoint else base_at(root, branch, head, target)
    if not fork:
        fork = git(root, "hash-object", "-t", "tree", "--stdin").strip()
    options = ["--no-renames"] if checkpoint else []
    # Keep both paths of a rename for protection checks. A finding needs no line totals.
    if only is None:
        options.append("--numstat")
    raw = git(root, *DIFF, *options, "--raw", "-z", fork, "--")
    files = changes(raw)
    if only is not None:
        files = {only: files[only]} if only in files else {}
    others = git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", *([only] if only else []))
    budget = 8 * MAX_TEXT if only is None else 0
    for name in filter(None, others.split("\0")):
        if only is not None and name != only:
            continue
        path = relative(name)
        entry = dict(path=path, old=path, status="A", add=None, delete=0, untracked=True)
        if path in files:
            entry.update(status="M", delete=files[path]["delete"], replaced=True)
        if not private(root, path) and budget > 0:
            try:
                size = (root / path).lstat().st_size
                budget -= max(1024, size)
                text = read_file(root, path)
                entry["add"] = text.count("\n") + int(bool(text) and not text.endswith("\n"))
            except (OSError, ValueError):
                pass
        files[path] = entry
    if checkpoint:
        compare_dirty(root, checkpoint, files)
    staged_paths, unstaged_paths = set(), set()
    index_hash = ""
    if not checkpoint and only is None:
        raw_status = git(root, "status", "--porcelain=v1", "-z", "--untracked-files=no",
                         "--ignore-submodules=dirty", optional=True) or ""
        entries = iter(raw_status.split("\0"))
        for rec in entries:
            if len(rec) < 4:
                continue
            x, y, rel = rec[0], rec[1], rec[3:]
            if x in "RC":
                next(entries, None)
            if x not in (" ", "?"):
                staged_paths.add(rel)
            if y not in (" ", "?"):
                unstaged_paths.add(rel)
        cached_paths, index_hash = index_state(root, head)
        staged_paths.update(cached_paths)
    for f in files.values():
        f["protected"] = private(root, f["path"]) or private(root, f["old"]) or f.get("link", False) or f.get("skipped", False)
        if f["protected"]:
            f.update(add=None, delete=None)
        if f["path"] in staged_paths:
            f["staged"] = True
        if f["path"] in unstaged_paths or f.get("untracked"):
            f["unstaged"] = True
        f["stamp"] = fingerprint(root, f)
    if branch_at(root) != (branch, head):
        raise ValueError("The branch changed. Refresh to load it.")
    out = dict(root=str(root), branch=branch, head=head, base=base, fork=fork,
               reason=reason, files=sorted(files.values(), key=lambda f: f["path"]))
    if not checkpoint and only is None:
        out["stagedCount"] = len(staged_paths)
        out["indexHash"] = index_hash
        out["trackedUnstagedCount"] = len(unstaged_paths)
        out["trackedStageableCount"] = sum(1 for p in unstaged_paths if not private(root, p))
        out["stageableCount"] = sum(1 for f in files.values() if f.get("unstaged") and not f.get("protected"))
    return out


def ignored_files(req):
    root = Path(req["root"]).resolve()
    if protected_root(root) or root_of(root) != root or branch_at(root) != (req["branch"], req["head"]):
        raise ValueError("The branch changed. Refresh first.")
    # Keep ignored output separate from review totals and snapshot contents.
    raw = git(root, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--",
              limit=MAX_TEXT, truncate=True)
    paths = raw.split("\0")[:-1]
    ignored = []
    for path in paths[:5000]:
        if not path or path.endswith("/") or private(root, path):
            continue
        try:
            if not stat.S_ISREG((root / path).lstat().st_mode):
                continue
        except OSError:
            continue
        entry = dict(path=path, old=path, status="!", add=None, delete=None, untracked=True)
        entry["stamp"] = fingerprint(root, entry)
        ignored.append(entry)
    return dict(ignored=ignored, partial=len(paths) > 5000 or len(raw.encode()) >= MAX_TEXT)


def checkouts(root):
    """Read the Git registry. Never diff every linked checkout."""
    raw = git(root, "worktree", "list", "--porcelain", "-z")
    result = []
    for index, record in enumerate(raw.split("\0\0")):
        fields = dict(line.partition(" ")[::2] for line in record.split("\0") if line)
        if "worktree" not in fields or "bare" in fields or "prunable" in fields:
            continue
        path = Path(fields["worktree"])
        if not path.is_absolute() or ".." in path.parts:
            continue
        if PRIVATE.search(path.as_posix()) and not (index and agent_checkout(path)):
            continue
        marker = path / ".git"
        if marker.is_symlink() or not marker.exists() or (index and not marker.is_file()):
            continue
        branch = fields.get("branch", "").removeprefix("refs/heads/")
        result.append(dict(root=str(path), branch=branch or "detached@" + fields.get("HEAD", "")[:10],
                           detached=not branch,
                           head=fields.get("HEAD")))
    return result


def suggest(folders, names, known):
    # Compare names in memory before accessing Git. Never treat a label as a path.
    def normalized(name):
        return "".join(c for c in name.casefold() if c.isalnum())

    keys = {normalized(n) for n in names if n}
    keys = {key for key in keys if len(key) >= 3}
    if not keys:
        return []
    matches = []
    for folder in folders[:3]:
        if not os.path.isabs(folder):
            continue
        parent = Path(folder).resolve()
        if parent == Path.home() or parent == parent.parent or PRIVATE.search(parent.as_posix()):
            continue
        try:
            with os.scandir(parent) as entries:
                for i, entry in enumerate(entries):
                    if i >= 2048:
                        break
                    if entry.name.startswith(".") or entry.name in ("node_modules", "vendor", "target"):
                        continue
                    words = re.split(r"[\s._-]+", entry.name.casefold())
                    exact = normalized(entry.name) in keys
                    if not exact and not any("".join(words[:j]) in keys for j in range(1, len(words))):
                        continue
                    if entry.is_dir(follow_symlinks=False) and not PRIVATE.search(entry.path):
                        matches.append((not exact, Path(entry.path)))
        except OSError:
            continue
    results = []
    for _, path in sorted(set(matches))[:12]:
        try:
            marker = path / ".git"
            if path in known or marker.is_symlink() or not marker.exists() or root_of(path) != path:
                continue
            items = checkouts(path)
            if items:
                results.append(dict(root=str(path), count=len(items)))
        except (OSError, ValueError):
            continue
    return results


def resolve(path, exact=False):
    """Persist the common checkout, even when the user chose a linked branch."""
    folder = Path(path)
    if not folder.is_absolute() or not folder.is_dir():
        raise ValueError("Choose a local Git folder.")
    root = root_of(folder)
    if not root or protected_root(root) or (exact and root != folder):
        raise ValueError("No matching checkout here. Choose a Git folder.")
    items = checkouts(root)
    if not any(w["root"] == str(root) for w in items):
        raise ValueError("Checkout unavailable.")
    return dict(root=items[0]["root"], selected=str(root))


def checkout_dates(root, items):
    heads = {w["head"] for w in items if w["head"] and re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", w["head"])
             and w["head"].strip("0")}
    dates = {}
    if heads:
        log = git(root, "log", "--no-walk", "--no-notes", "--no-show-signature",
                  "--format=%H %ct", *heads, "--", optional=True)
        for line in (log or "").splitlines():
            sha, _, seconds = line.partition(" ")
            if seconds.isdigit():
                dates[sha] = int(seconds) * 1000
    for item in items:
        item["updated"] = dates.get(item["head"])
        try:
            item["created"] = created_ms(Path(item["root"]).lstat())
        except OSError:
            item["created"] = None


def catalog(found, pinned, seen):
    """Group live folders and exact saved roots by Git's checkout list."""
    repos, by_path, missing = [], {}, []
    for path in dict.fromkeys([*found, *map(Path, pinned)]):
        if path in by_path:
            continue
        try:
            if path not in found and (not path.is_absolute() or protected_root(path)
                                      or not (path / ".git").exists() or root_of(path, seen) != path):
                missing.append(str(path))
                continue
            items = checkouts(path)
            if not any(w["root"] == str(path) for w in items):
                raise ValueError("Checkout unavailable.")
            checkout_dates(path, items)
            repo = dict(root=items[0]["root"], worktrees=items)
            repos.append(repo)
            for item in items:
                by_path[Path(item["root"])] = repo
        except (OSError, ValueError):
            if path not in found:
                missing.append(str(path))
    return repos, by_path, missing


def discover(request):
    found, missed, seen, parents = {}, 0, {}, []
    for folder in dict.fromkeys(request["folders"]):
        try:
            root = root_of(folder, seen)
            if root and not protected_root(root):
                found.setdefault(root, []).append(folder)
            elif not root:
                parents.append(folder)
        except (OSError, ValueError):
            missed += 1
    repos, by_path, missing = catalog(found, request.get("pinned", []), seen)
    selected = request.get("selected")
    if selected and Path(selected) in by_path and root_of(selected, seen) == Path(selected):
        found.setdefault(Path(selected), [])
    if not found and repos:
        found[Path(repos[0]["root"])] = []
    result = summaries(found, request)
    return dict(trees=result, missed=missed, repositories=repos, missing=missing,
                suggestions=suggest(parents, request.get("names", []), by_path))


def measure(root):
    """Count allocated blocks without following links or entering other checkouts."""
    if not root.is_absolute() or protected_root(root) or root_of(root) != root:
        raise ValueError("This checkout is no longer available.")
    stack, hardlinks = [root], set()
    size, updated, visited, partial = 0, None, 0, False
    device = root.stat().st_dev
    deadline = time.monotonic() + 6
    while stack:
        folder = stack.pop()
        try:
            if folder != root and ((folder / ".git").exists() or folder.is_symlink()):
                continue
            with os.scandir(folder) as entries:
                for entry in entries:
                    visited += 1
                    if visited % 256 == 0 and (visited >= 300000 or time.monotonic() > deadline):
                        return dict(bytes=size, modified=updated, partial=True)
                    if PRIVATE.search(entry.path[len(str(root))+1:]) or entry.is_symlink():
                        continue
                    try:
                        info = entry.stat(follow_symlinks=False)
                    except OSError:
                        partial = True
                        continue
                    if info.st_dev != device:
                        continue
                    if stat.S_ISDIR(info.st_mode):
                        stack.append(Path(entry.path))
                    elif stat.S_ISREG(info.st_mode):
                        if info.st_nlink > 1:
                            if info.st_ino in hardlinks:
                                continue
                            hardlinks.add(info.st_ino)
                        size += info.st_blocks * 512
                        updated = max(updated or 0, info.st_mtime_ns // 1_000_000)
        except OSError:
            partial = True
    return dict(bytes=size, modified=updated, partial=partial)


def refresh(request):
    found = {}
    for value in request["changed"]:
        root = Path(value)
        if not root.is_absolute() or protected_root(root) or root_of(root) != root:
            return dict(rescan=True)
        found[root] = []
    return dict(trees=summaries(found, request))


def count_findings(space, root, branch, head, fork):
    if not (space and root and branch and head and fork):
        return 0
    path = DATA / "threads.db"
    if DATA.is_symlink() or path.is_symlink() or not path.is_file():
        return 0
    try:
        db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.5)
        try:
            if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='findings'").fetchone():
                return 0
            scope = json.dumps([space, str(root), branch], ensure_ascii=False, separators=(",", ":"))
            scope_hash = hashlib.sha256(scope.encode()).hexdigest()
            review = json.dumps([scope_hash, head, fork])
            row = db.execute("SELECT COUNT(*) FROM findings WHERE review=?", (review,)).fetchone()
            return int(row[0]) if row else 0
        finally:
            db.close()
    except (OSError, sqlite3.Error, ValueError):
        return 0


def summaries(found, request):
    result = []
    space = None
    if request.get("sessionScope"):
        try:
            parsed = json.loads(request["sessionScope"])
            if isinstance(parsed, list) and parsed:
                space = parsed[0]
        except ValueError:
            space = None
    for root, folders in found.items():
        if request.get("changed") is not None and str(root) not in request["changed"]:
            result.append(dict(root=str(root), unchanged=True))
            continue
        branch = None
        try:
            branch, head = branch_at(root)
            override = next((b["base"] for b in request["bases"]
                             if b["root"] == str(root) and b["branch"] == branch), None)
            item = summary(root, branch, head, override)
            if space and not item.get("error"):
                fc = count_findings(space, root, branch, head, item.get("fork"))
                if fc:
                    item["findingCount"] = fc
        except (OSError, ValueError) as error:
            item = dict(root=str(root), branch=branch, files=[],
                        error=str(error) if isinstance(error, ValueError) else "Cannot read this worktree.")
        result.append(dict(item, folders=folders))
    return result


def current_text(root, path):
    try:
        return read_file(root, path)
    except FileNotFoundError:
        return None


def checkpoint_store(root, req, save=None):
    scope = hashlib.sha256(json.dumps([req["space"], str(root), req["branch"]]).encode()).hexdigest()
    os.umask(0o077)
    file = DATA / "checkpoints.db"
    if DATA.is_symlink() or file.is_symlink():
        raise ValueError("Invalid snapshot directory.")
    if save is None and not file.exists():
        raise ValueError("Snapshot unavailable.")
    DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(file, timeout=1)
    try:
        db.execute("PRAGMA secure_delete=ON")
        db.execute("CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, scope TEXT, data TEXT)")
        if save is not None:
            key = secrets.token_hex(16)
            db.execute("INSERT INTO snapshots VALUES (?,?,?)", (key,scope,json.dumps(save,ensure_ascii=False)))
            db.execute("""DELETE FROM snapshots WHERE scope=? AND rowid NOT IN
                       (SELECT rowid FROM snapshots WHERE scope=? ORDER BY rowid DESC LIMIT 12)""",(scope,scope))
            db.execute("DELETE FROM snapshots WHERE rowid NOT IN (SELECT rowid FROM snapshots ORDER BY rowid DESC LIMIT 48)")
            db.commit()
            return dict(id=key, skipped=len(save["skipped"]), time=int(time.time()*1000))
        data = db.execute("SELECT data FROM snapshots WHERE scope=? AND id=?", (scope,req["checkpoint"])).fetchone()
        if not data:
            raise ValueError("Snapshot expired or belongs to another review. Return to the branch view.")
        return json.loads(data[0])
    finally:
        db.close()


def take_snapshot(req):
    root = Path(req["root"]).resolve()
    if protected_root(root):
        raise ValueError("This folder is protected.")
    plan = req.get("plan")
    if plan:
        name = relative(req["branch"].removeprefix("plan:"))
        if "/" in name or not MARKDOWN.search(name):
            raise ValueError("Invalid document.")
        text=read_file(root,name)
        if req.get("approved") and hashlib.sha256(text.encode()).hexdigest()!=req["approved"]:
            raise ValueError("The plan changed. Refresh and review the new version.")
        return checkpoint_store(root,req,dict(head=None,plan=True,files={name:text},skipped=[]))
    if root_of(root) != root or branch_at(root) != (req["branch"],req["head"]):
        raise ValueError("The branch changed. Refresh first.")
    protect_worktree_filters(root)
    head = req["head"]
    paths = git(root,"diff","--no-ext-diff","--no-textconv","--no-renames","--name-only","-z",
                head or git(root,"hash-object","-t","tree","--stdin").strip(),"--")
    paths += git(root,"ls-files","-z","--others","--exclude-standard","--")
    budget, files, skipped = MAX_TEXT*8, {}, []
    for path in dict.fromkeys(filter(None,paths.split("\0"))):
        try:
            if budget <= 0 or private(root,path):
                raise ValueError()
            text = current_text(root,path)
            budget -= max(1024,len((text or "").encode()))
            if budget < 0:
                raise ValueError()
            files[path] = text
        except (OSError,ValueError):
            skipped.append(path)
    if branch_at(root) != (req["branch"],head):
        raise ValueError("The branch changed during capture.")
    return checkpoint_store(root,req,dict(head=head,files=files,skipped=skipped))

def text_patch(before, after, context=3):
    left = io.StringIO(before or "", newline="\n").readlines()
    right = io.StringIO(after or "", newline="\n").readlines()
    lines = difflib.unified_diff(left,right,n=context)
    return "".join(line if line.endswith("\n") else line+"\n\\ No newline at end of file\n" for line in lines)


def compare_dirty(root, snap, files):
    for path in snap["skipped"]:
        files[path] = dict(path=path, old=path, status="?", skipped=True)
    budget = 8*MAX_TEXT
    for path, before in snap["files"].items():
        try:
            if budget <= 0:
                raise ValueError()
            after = current_text(root,path)
            budget -= max(1024,len((after or "").encode()))
            if before == after:
                files.pop(path,None)
                continue
            status = "A" if before is None else "D" if after is None else "M"
            entry = dict(path=path,old=path,status=status,add=None,delete=None)
            if len(before or "") + len(after or "") < 120000:
                patch = text_patch(before,after,0).split("\n")[2:]
                entry.update(add=sum(x.startswith("+") for x in patch),delete=sum(x.startswith("-") for x in patch))
            files[path] = entry
        except (ValueError,OSError):
            files[path] = dict(path=path,old=path,status="?",skipped=True)


def comparison(req):
    root = Path(req["root"]).resolve()
    snap = checkpoint_store(root,req)
    if snap.get("plan"):
        files = {}
        compare_dirty(root,snap,files)
        for f in files.values():
            f["stamp"] = fingerprint(root,f)
            f["protected"] = f.get("skipped",False)
        return dict(files=list(files.values()),head=None,fork=None)
    if protected_root(root) or root_of(root)!=root:
        raise ValueError("Invalid checkout.")
    branch,head = branch_at(root)
    if branch != req["branch"]:
        raise ValueError("The branch changed. Refresh first.")
    return summary(root,branch,head,None,snap)


def oid(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", value):
        raise ValueError("Invalid revision.")
    return value


def branch_name(ref):
    return re.sub(r"^refs/(heads|remotes)/", "", ref)


def branch_list(root):
    raw = git(root, "for-each-ref", "--sort=-committerdate",
              "--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(symref)",
              "refs/heads/", "refs/remotes/")
    checked = {w["branch"]: w["root"] for w in checkouts(root) if not w["detached"]}
    rows = []
    for line in raw.split("\n"):
        if not line:
            continue
        ref, head, seconds, symref = line.split("\0")
        if symref or not seconds.isdigit():
            continue
        name = branch_name(ref)
        remote = ref.startswith("refs/remotes/")
        row = dict(ref=ref, name=name, remote=remote, head=head, updated=int(seconds)*1000)
        if not remote and name in checked:
            row["worktree"] = checked[name]
        rows.append(row)
    refs = {row["ref"] for row in rows}
    base = next((ref for ref, _ in default_refs(root) if ref in refs), None)
    if base is None:
        current = git(root, "symbolic-ref", "-q", "HEAD", optional=True)
        if current and current.strip() in refs:
            base = current.strip()
    return dict(branches=rows, base=base)


def committed_files(root, fork, head):
    files = changes(git(root, *DIFF, "--raw", "--numstat", "-z", fork, head, "--"))
    for f in files.values():
        f["protected"] = f["link"] or private(root, f["path"]) or private(root, f["old"])
        if f["protected"]:
            f.update(add=None, delete=None)
        f["stamp"] = [head]
    return list(files.values())


def branch_counts(root, base, head):
    if base == head:
        return dict(ahead=0, behind=0, files=0, add=0, delete=0)
    counts = git(root, "rev-list", "--left-right", "--count", base+"..."+head, "--")
    behind, ahead = map(int, counts.split())
    fork = git(root, "merge-base", base, head, optional=True)
    if not fork:
        return dict(ahead=ahead, behind=behind, error="No common ancestor")
    files = committed_files(root, fork.strip(), head)
    result = dict(ahead=ahead, behind=behind, files=len(files),
                  add=sum(f["add"] or 0 for f in files), delete=sum(f["delete"] or 0 for f in files))
    if any(f["add"] is None for f in files):
        result["partial"] = True
    return result


def verified_tip(root, ref, expected):
    if (not isinstance(ref, str) or not ref.startswith(("refs/heads/", "refs/remotes/"))
            or "\0" in ref or git(root, "check-ref-format", ref, optional=True) is None):
        raise ValueError("Select a local or remote-tracking branch.")
    tip = git(root, "rev-parse", "--verify", "--end-of-options", ref+"^{commit}", optional=True)
    if not tip or tip.strip() != oid(expected):
        raise ValueError("A branch changed. Refresh the list and select it again.")
    return tip.strip()


def branch_review(root, req):
    ref, base_ref = req["ref"], req["baseRef"]
    head = verified_tip(root, ref, req["head"])
    base = verified_tip(root, base_ref, req["baseHead"])
    fork = git(root, "merge-base", base, head, optional=True)
    if not fork:
        raise ValueError("These branches have no common ancestor here. Choose another base.")
    fork = fork.strip()
    return dict(root=str(root), branch=branch_name(ref), ref=ref, head=head, commit=head, fork=fork,
                base=branch_name(base_ref), baseRef=base_ref, baseHead=base,
                reason="Committed changes", folders=[], files=committed_files(root, fork, head))


def index_state(root, head=None):
    base = head or git(root, "hash-object", "-t", "tree", "--stdin").strip()
    raw = git(root, *DIFF, "--cached", "--raw", "--no-abbrev", "-z", base, "--", optional=True) or ""
    digest = hashlib.sha256(raw.encode("utf-8", "surrogateescape")).hexdigest()[:16] if raw else ""
    names = git(root, "diff", "--cached", "--name-only", "-z", base, "--", optional=True) or ""
    staged = [p for p in filter(None, names.split("\0"))]
    return staged, digest


def staged_changes(root, req, paths=()):
    branch,head=branch_at(root)
    if (branch,head)!=(req["branch"],req["head"]):
        raise ValueError("The branch changed. Refresh first.")
    staged=req["layer"]=="staged"
    if not staged:
        protect_worktree_filters(root)
    base=head or git(root,"hash-object","-t","tree","--stdin").strip()
    args=["--cached",base] if staged else []
    raw=git(root,*DIFF,"--no-abbrev","--raw","--numstat","-z",*args,"--",*paths)
    if git(root,"ls-files","-u","-z","--",*paths):
        raise ValueError("Resolve merge conflicts before comparing the index.")
    files=changes(raw,index=True)
    for f in files.values():
        f["protected"]=f["link"] or private(root,f["path"]) or private(root,f["old"])
        if f["protected"]:
            f.update(add=None,delete=None)
        f["stamp"]=[req["layer"],f.pop("index_id")]
        if not staged:
            f["stamp"].extend(fingerprint(root,f))
    cached_paths, index_hash = index_state(root, head) if not paths else ([], "")
    out = dict(root=str(root),branch=branch,head=head,fork=base,layer=req["layer"],folders=[],
               base="HEAD" if staged else "Index",files=list(files.values()),
               reason="Staged" if staged else "Unstaged tracked files")
    if not paths:
        out["stagedCount"] = len(cached_paths)
        out["indexHash"] = index_hash
        if not staged:
            out["trackedUnstagedCount"] = len(files)
            out["trackedStageableCount"] = sum(1 for f in files.values() if not f.get("protected"))
        else:
            raw_u = git(root, "diff", "--name-only", "-z", "--", optional=True) or ""
            u_paths = [p for p in filter(None, raw_u.split("\0"))]
            out["trackedUnstagedCount"] = len(u_paths)
            out["trackedStageableCount"] = sum(1 for p in u_paths if not private(root, p))
    return out


def index_preview(root, req, f, args):
    layer=req["layer"]
    if layer not in ("staged","unstaged"):
        raise ValueError("Unknown index comparison.")
    staged=layer=="staged"
    if not staged:
        protect_worktree_filters(root)
    base=oid(req["fork"])
    old,path=f["old"],f["path"]
    paths=list(dict.fromkeys([old,path]))
    refs=["--cached",base] if staged else []
    data=dict(patch=git(root,*args,*refs,"--",*paths,limit=MAX_PATCH))
    if MARKDOWN.search(path):
        deleted=f["status"]=="D"
        if deleted or staged:
            ref=base+":" if staged and deleted else ":"
            data.update(text=git(root,"cat-file","blob",ref+(old if deleted else path),limit=MAX_TEXT),deleted=deleted)
        else:
            data.update(text=read_file(root,path))
    actual=next((x for x in staged_changes(root,req,paths)["files"] if x["path"]==path),None)
    if not actual or actual["stamp"]!=f["stamp"] or actual["protected"]:
        raise ValueError("The index changed. Refresh this comparison.")
    return data


def manage_checkout(req):
    root=Path(req["root"])
    if (not root.is_absolute() or root.resolve()!=root or protected_root(root)
            or not (root/".git").is_dir() or (root/".git").is_symlink() or root_of(root)!=root):
        raise ValueError("Choose the main checkout.")
    registered=checkouts(root)
    if not registered or registered[0]["root"]!=str(root):
        raise ValueError("Refresh the worktree list.")
    target=Path(req["target"])
    if (not target.is_absolute() or target.resolve()!=target or target==root or target==Path.home()
            or target in root.parents or protected_root(target) or target.parent!=root.parent):
        raise ValueError("Choose a sibling of the main checkout.")
    head=oid(req["head"])
    create=req["action"]=="createWorktree"
    if create:
        ref=req["ref"]
        verified_tip(root,ref,head)
        name=req["name"]
        if (not name or name.startswith("-") or name=="HEAD" or name.startswith("refs/") or
                git(root,"check-ref-format","refs/heads/"+name,optional=True) is None):
            raise ValueError("Enter a valid local branch name.")
        if target.exists() or target.is_symlink() or target.name.startswith("."):
            raise ValueError("Choose an unused folder name.")
        protect_worktree_filters(root, checkout=True)
        if git(root,"config","--local","--name-only","--get-regexp",r"^filter\.",optional=True):
            raise ValueError("This checkout uses custom Git filters. Use Git to add it.")
        reuse=ref=="refs/heads/"+name
        if reuse and any(w["branch"]==name for w in registered):
            raise ValueError("This branch already has a worktree.")
        if not reuse and git(root,"show-ref","--verify","--quiet","refs/heads/"+name,optional=True) is not None:
            raise ValueError("That local branch already exists.")
        args=["add","--",str(target),name] if reuse else ["add","-b",name,"--",str(target),head]
    else:
        item=next((w for w in registered[1:] if w["root"]==str(target)),None)
        if (not item or item["detached"] or item["head"]!=head or item["branch"]!=req["name"]
                or root_of(target)!=target or not item["branch"]):
            raise ValueError("Only a linked checkout on the selected branch can be removed.")
        if git(root,"merge-base","--is-ancestor",head,"HEAD",optional=True) is None:
            raise ValueError("The main checkout does not contain this work. Merge it first.")
        if any(entry and not entry.startswith("H ") for entry in git(target,"ls-files","-v","-z").split("\0")):
            raise ValueError("Git index flags may hide changes. Check this worktree in Git first.")
        protect_worktree_filters(target)
        if git(target,"status","--porcelain=v1","-z","--untracked-files=all","--ignored","--ignore-submodules=none"):
            raise ValueError("Local, untracked or ignored files remain. Nothing removed.")
        args=["remove","--",str(target)]
    if not req.get("confirmed") or req["confirmed"]!=str(target):
        raise ValueError("Confirm the exact worktree path first.")
    if git(root,"worktree",*args,optional=True) is None:
        raise ValueError("Git declined this operation. Refresh and check the branch and worktree.")
    return dict(ok=True)


def git_write(cwd, *args, use_identity=False):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_LAZY_FETCH="1", GIT_TERMINAL_PROMPT="0",
               GIT_ALLOW_PROTOCOL="", LC_ALL="C")
    cmd = ["git", "--no-pager", "--literal-pathspecs", "-c", "core.fsmonitor=false"]
    if not use_identity:
        env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
        cmd.extend(["-c", "core.hooksPath=" + os.devnull])
    cmd.extend(args)
    proc = subprocess.run(cmd, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode:
        detail = proc.stderr.decode("utf-8", "replace").strip().splitlines()
        msg = detail[0][:220] if detail else "Git declined this operation."
        raise ValueError(msg)
    return proc.stdout.decode("utf-8", "replace")


def validated_write_root(req):
    root = Path(req["root"]).resolve()
    if protected_root(root) or root_of(root) != root:
        raise ValueError("Invalid checkout.")
    branch, head = branch_at(root)
    if (branch, head) != (req.get("branch"), req.get("head")):
        raise ValueError("The branch changed. Refresh first.")
    return root, branch, head


def stage_files(req):
    root, _, _ = validated_write_root(req)
    protect_worktree_filters(root)
    if req.get("all"):
        tracked_only = bool(req.get("trackedOnly"))
        untracked_flag = "--untracked-files=no" if tracked_only else "--untracked-files=all"
        raw = git(root, "status", "--porcelain=v1", "-z", untracked_flag, "--ignore-submodules=dirty")
        paths, entries = [], iter(raw.split("\0"))
        for rec in entries:
            if len(rec) < 4:
                continue
            x, y, rel = rec[0], rec[1], rec[3:]
            if x in "RC":
                old = next(entries, None)
                if old and not private(root, old):
                    paths.append(old)
            if (y != " " and y != "?") or (not tracked_only and x == "?"):
                if not private(root, rel):
                    paths.append(rel)
        paths = list(dict.fromkeys(paths))
        if not paths:
            raise ValueError("No unprotected unstaged changes to stage.")
    else:
        raw_paths = req.get("paths") or []
        if not isinstance(raw_paths, list) or not 0 < len(raw_paths) <= 500:
            raise ValueError("Choose at least one file to stage.")
        paths = []
        for p in raw_paths:
            rel = relative(p)
            if private(root, rel):
                raise ValueError("Protected paths cannot be staged from Markr.")
            paths.append(rel)
    for i in range(0, len(paths), 100):
        git_write(root, "add", "--", *paths[i:i + 100])
    return dict(ok=True, count=len(paths))


def unstage_files(req):
    root, _, head = validated_write_root(req)
    if req.get("all"):
        if head:
            git_write(root, "reset", "-q", "HEAD", "--")
        else:
            staged = list(filter(None, git(root, "diff", "--cached", "--name-only", "-z", "--").split("\0")))
            for i in range(0, len(staged), 100):
                git_write(root, "rm", "--cached", "-q", "--", *staged[i:i + 100])
        return dict(ok=True)
    raw_paths = req.get("paths") or []
    if not isinstance(raw_paths, list) or not 0 < len(raw_paths) <= 500:
        raise ValueError("Choose at least one file to unstage.")
    paths = []
    for p in raw_paths:
        rel = relative(p)
        if private(root, rel):
            raise ValueError("Protected paths cannot be unstaged from Markr.")
        paths.append(rel)
    for i in range(0, len(paths), 100):
        if head:
            git_write(root, "reset", "-q", "HEAD", "--", *paths[i:i + 100])
        else:
            git_write(root, "rm", "--cached", "-q", "--", *paths[i:i + 100])
    return dict(ok=True, count=len(paths))


def commit_staged(req):
    root, _, head = validated_write_root(req)
    message = (req.get("message") or "").strip()
    if not 0 < len(message) <= 4000:
        raise ValueError("Enter a commit message (up to 4,000 characters).")
    cached_paths, actual_hash = index_state(root, head)
    if not cached_paths:
        raise ValueError("No staged changes to commit.")
    expected = req.get("expectedIndexHash")
    if expected is not None and actual_hash != expected:
        raise ValueError("Staged files changed since the last refresh. Refresh before committing.")
    git_write(root, "commit", "-m", message, "--", use_identity=True)
    branch, head = branch_at(root)
    return dict(ok=True, commit=head, branch=branch)


def history(req):
    root = Path(req["root"]).resolve()
    if protected_root(root) or root_of(root)!=root:
        raise ValueError("Invalid checkout.")
    if req["action"] == "branches":
        return branch_list(root)
    if req["action"]=="layer" and req.get("layer") in ("staged","unstaged"):
        return staged_changes(root,req)
    if req["action"] in ("range","pull"):
        base,head=oid(req["from"]),oid(req["to"])
        for sha in (base,head):
            if (git(root,"cat-file","-t",sha,optional=True) or "").strip()!="commit":
                raise ValueError("Missing local commits. Markr does not fetch branches.")
        if req["action"]=="pull":
            fork=git(root,"merge-base",base,head).strip()
            return dict(root=str(root),branch=req["name"],head=head,commit=head,fork=fork,
                        base=req["base"],ref=req["url"],baseRef=req["base"],baseHead=base,
                        reason="GitHub pull request",folders=[],files=committed_files(root,fork,head))
        return dict(root=str(root),branch=head[:12],head=head,commit=head,fork=base,
                    base=base[:12],ref=head,baseRef=base,baseHead=base,
                    reason="Commit comparison",folders=[],files=committed_files(root,base,head))
    if req["action"] == "branch":
        return branch_review(root, req)
    if req["action"] == "branchStats":
        heads = req["heads"]
        if not isinstance(heads, list) or len(heads) > 12:
            raise ValueError("Too many branches in one request.")
        base = oid(req["base"])
        stats = {}
        for head in dict.fromkeys(map(oid, heads)):
            try:
                stats[head] = branch_counts(root, base, head)
            except ValueError:
                stats[head] = dict(error="Counts unavailable")
        return dict(stats=stats)
    if req["action"] == "history":
        log = git(root,"log","-50","--no-notes","--no-show-signature","--format=%H %cs","HEAD","--")
        return dict(commits=[dict(commit=line.split()[0],name=line[:12]+"  /  "+line.split()[1])
                             for line in log.splitlines()])
    sha = oid(req["commit"])
    base=git(root,"rev-parse","--verify",sha+"^1",optional=True)
    fork=base.strip() if base else git(root,"hash-object","-t","tree","--stdin").strip()
    return dict(files=committed_files(root,fork,sha),fork=fork,commit=sha,base=sha[:12],reason="Commit")


def patch_preview(req):
    file=Path(req["path"])
    if not file.is_absolute() or file.suffix.lower() not in (".diff",".patch"):
        raise ValueError("Choose a local .diff or .patch file.")
    text=read_file(file.parent,file.name)
    if not re.search(r"^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@",text,re.M):
        raise ValueError("No unified diff in this file.")
    stamp=hashlib.sha256(text.encode()).hexdigest()
    if req.get("stamp") and req["stamp"]!=stamp:
        raise ValueError("The patch changed. Open the file again.")
    return dict(patch=text,stamp=stamp,standalone=True)


def sequence(req):
    files=req["files"]
    if not 0<len(files)<=8:
        raise ValueError("Select up to eight files.")
    items=[]
    remaining=2*MAX_TEXT
    for f in files:
        try:
            if f.get("protected") or f.get("binary"):
                raise ValueError("No text preview.")
            data=preview(dict(req,file=f))
            if not (data.get("added") or data.get("appended")):
                data.pop("text",None)
            cost=len(json.dumps(data,ensure_ascii=False).encode())
            if cost>remaining:
                raise ValueError("Open the file separately to review this diff.")
            remaining-=cost
            items.append(data)
        except (ValueError,OSError):
            items.append(dict(error="Open the file separately to check this preview."))
    return dict(items=items)


def image_pair(req):
    root, f = Path(req["root"]).resolve(), req["file"]
    path,old=relative(f["path"]),relative(f["old"])
    if (private(root,path) or private(root,old) or f.get("protected") or root_of(root)!=root
            or not re.search(r"\.(svg|png|jpe?g)$",path,re.I) or req.get("checkpoint")):
        raise ValueError("This image cannot be previewed.")
    commit=req.get("commit")
    if not commit and branch_at(root)!=(req["branch"],req["head"]):
        raise ValueError("The branch changed. Refresh first.")
    layer=req.get("layer")
    if layer:
        actual=staged_changes(root,req,[old,path])["files"]
        if not any(a["path"]==path and a["stamp"]==f["stamp"] and not a["protected"] for a in actual):
            raise ValueError("The index changed. Refresh first.")
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from figures import image_preview
    cache=DATA.parent/"markr-images"
    def side(ref,name):
        try:
            raw=(read_file(root,name,binary=True) if ref is None else
                 git(root,"cat-file","blob",ref+":"+name,limit=MAX_TEXT,binary=True))
            return image_preview(cache,raw)
        except (ValueError,OSError):
            return {"error":"Cannot preview this image safely."}
    before="" if layer=="unstaged" else oid(req["fork"])
    after=oid(commit) if commit else "" if layer=="staged" else None
    return dict(before=None if f["status"] in ("A","!") else side(before,old),
                after=None if f["status"]=="D" else side(after,path))


def preview(request):
    root, f = Path(request["root"]).resolve(), request["file"]
    path, old = relative(f["path"]), relative(f["old"])
    if private(root, path) or private(root, old) or f.get("protected"):
        raise ValueError("This path is protected. Only file comments are available.")
    context = 20 if request.get("extend") else 3
    args = [*DIFF, f"--unified={context}", "--default-prefix"]
    if request.get("whitespace"):
        args.append("--ignore-all-space")
    if request.get("commit"):
        sha,fork=request["commit"],request["fork"]
        if root_of(root)!=root or not all(re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}",s) for s in (sha,fork)):
            raise ValueError("Invalid revision.")
        data=dict(patch=git(root,*args,fork,sha,"--",old,path,limit=MAX_PATCH))
        if MARKDOWN.search(path):
            rev=fork if f["status"]=="D" else sha
            data.update(text=git(root,"cat-file","blob",rev+":"+path,limit=MAX_TEXT),deleted=f["status"]=="D")
        return data
    if request.get("checkpoint"):
        snap = checkpoint_store(root,request)
        if path in snap["skipped"]:
            raise ValueError("No baseline for this file.")
        if not snap.get("plan") and (root_of(root) != root or branch_at(root) != (request["branch"],request["head"])):
            raise ValueError("The branch changed. Refresh first.")
        if path in snap["files"]:
            before, after = snap["files"][path], current_text(root,path)
            return dict(text=after if after is not None else before, deleted=after is None,
                        patch=text_patch(before,after,context))
    if request.get("plan"):
        if not MARKDOWN.search(path):
            raise ValueError("Choose a Markdown file.")
        text=read_file(root,path)
        return dict(text=text,stamp=hashlib.sha256(text.encode()).hexdigest())
    if root_of(root) != root or branch_at(root) != (request["branch"], request["head"]):
        raise ValueError("The branch changed. Refresh first.")
    if f.get("binary"):
        raise ValueError("Binary file. Only file comments are available.")
    if request.get("layer"):
        return index_preview(root,request,f,args)
    fork = request["fork"]
    if not re.fullmatch(r"[a-f0-9]{40}|[a-f0-9]{64}", fork):
        raise ValueError("Invalid comparison.")
    if f.get("untracked") and not f.get("replaced"):
        text = read_file(root, path)
        return dict(added=True, text=text)
    args.extend([fork,"--",old])
    if path != old:
        args.append(path)
    protect_worktree_filters(root)
    patch = git(root, *args, limit=MAX_PATCH)
    if f.get("replaced"):
        # The index deleted this path but the user put a new file in its place.
        text = read_file(root, path)
        return dict(text=text, patch=patch, appended=True)
    data = dict(patch=patch)
    if MARKDOWN.search(path):
        try:
            if f["status"] == "D":
                data["text"] = git(root, "cat-file", "blob", fork + ":" + path, limit=MAX_TEXT)
                data["deleted"] = True
            else:
                data["text"] = read_file(root, path)
        except (ValueError, OSError):
            data["textError"] = "The Markdown preview is unavailable. Use the diff."
    return data


def reply_mode(recipient):
    base = Path.home()
    launcher = base / ".local/bin/markr"
    helper = Path(__file__).resolve()
    if not os.access(launcher, os.X_OK) or launcher.resolve() != helper:
        return "bundled"
    found = shutil.which("markr")
    if not found or Path(found).resolve() != helper:
        return "local"
    target = {"codex": ".agents", "claude-code": ".claude", "claude": ".claude"}.get(recipient)
    if target and (base / target / "skills/markr/SKILL.md").is_file():
        return "skill"
    return "cli"


def assign_thread_code(db, ref):
    # Keep retired codes reserved so an old message cannot target a new thread.
    if db.execute("SELECT 1 FROM thread_codes WHERE ref=?", (ref,)).fetchone():
        return
    for _ in range(5):
        code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(10))
        if db.execute("INSERT OR IGNORE INTO thread_codes(code,ref) VALUES(?,?)", (code, ref)).rowcount:
            return
    raise ValueError("Could not allocate a reply code.")


def pending_annotations(scope):
    # The popup and review have separate Herdr storage. Read only the
    # annotations waiting for this Space, not the entire thread history.
    path = DATA / "threads.db"
    if DATA.is_symlink() or path.is_symlink() or not path.is_file():
        return []
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=1)
    try:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='annotations'").fetchone():
            return []
        rows = db.execute("""SELECT t.note, a.title, a.delivery FROM annotations a
                             JOIN threads t USING(scope,id) WHERE scope=? AND t.ref IS NOT NULL
                             ORDER BY a.rowid LIMIT 32""", (hashlib.sha256(scope.encode()).hexdigest(),))
        return [dict(json.loads(note), sessionTitle=title, shared=True, delivery=json.loads(delivery))
                for note, title, delivery in rows]
    finally:
        db.close()


def finding_quote(data, number, side):
    if side == "new" and (data.get("added") or data.get("appended")):
        lines = data["text"].removesuffix("\n").split("\n") if data["text"] else []
        if 0 < number <= len(lines):
            return lines[number - 1].removesuffix("\r")
    old = new = None
    for row in data.get("patch", "").split("\n"):
        if row.startswith("@@ "):
            header = re.match(r"@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", row)
            if header:
                old, new = map(int, header.groups())
        elif row.startswith("diff --git "):
            old = new = None
        elif old is not None and row and row[0] in " +-":
            if (side == "old" and row[0] == "-" and old == number) or (
                    side == "new" and row[0] == "+" and new == number):
                return row[1:].removesuffix("\r")
            old += row[0] != "+"
            new += row[0] != "-"
    raise ValueError("Choose a changed line. Use --old for a deleted line.")


def threads(req):
    try:
        return thread_request(req)
    except (OSError, sqlite3.Error) as error:
        raise ValueError("Cannot access the thread database. Check permissions and free space in data/markr-threads.") from error


def thread_request(req):
    # Only explicitly shared threads enter the mailbox. The UI owns resolutions.
    path = DATA / "threads.db"
    if not path.exists() and not req.get("share") and "findings" not in req:
        return {"error": "Thread unavailable."} if "key" in req else {"threads": {}}
    os.umask(0o077)
    DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
    if DATA.is_symlink() or path.is_symlink():
        raise ValueError("Invalid thread directory.")
    db = sqlite3.connect(path, timeout=1)
    try:
        db.execute("PRAGMA secure_delete=ON")
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("CREATE TABLE IF NOT EXISTS threads (scope TEXT, id TEXT, ref TEXT UNIQUE, note TEXT, replies TEXT, PRIMARY KEY(scope,id))")
        db.execute("""CREATE TABLE IF NOT EXISTS thread_codes (
            code TEXT PRIMARY KEY, ref TEXT UNIQUE REFERENCES threads(ref) ON UPDATE SET NULL ON DELETE SET NULL)""")
        if "key" in req:
            key = req["key"]
            body = req.get("reply")
            if body is not None:
                db.execute("BEGIN IMMEDIATE")
            if re.fullmatch("[A-Z2-9]{10}", key or ""):
                row = db.execute("SELECT ref FROM thread_codes WHERE code=?", (key,)).fetchone()
                if not row or not row[0]:
                    return {"error": "This thread is closed or unavailable."}
                key = row[0]
            elif not re.fullmatch("[a-f0-9]{32}", key or ""):
                return {"error": "Invalid thread."}
            row = db.execute("SELECT note,replies FROM threads WHERE ref=?", (key,)).fetchone()
            if not row:
                return {"error": "This thread is closed or unavailable."}
            replies = json.loads(row[1])
            if body is None:
                data = json.loads(row[0])
                return dict(data, replies=sorted(replies + data.get("replies", []), key=lambda r: r["time"]))
            if not 0 < len(body.strip()) <= 8000 or len(row[1]) > 128000:
                return {"error": "Empty or oversized reply or thread."}
            item = {"body": body.strip(), "time": int(time.time() * 1000), "author": "Agent"}
            if req.get("addressed"):
                item["addressed"] = True
            replies.append(item)
            db.execute("UPDATE threads SET replies=? WHERE ref=?", (json.dumps(replies), key))
            db.commit()
            return {"ok": True}

        scope = hashlib.sha256(req["scope"].encode()).hexdigest()
        if "findings" in req:
            target = req["findings"]
            review = json.dumps([scope, target["head"], target["fork"]])
            db.execute("""CREATE TABLE IF NOT EXISTS findings (
                review TEXT, id TEXT, note TEXT, PRIMARY KEY(review,id))""")
            if "finding" in req:
                note = req["finding"]
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT COUNT(*) FROM findings WHERE review=?", (review,)).fetchone()[0] >= 100:
                    if not db.execute("SELECT 1 FROM findings WHERE review=? AND id=?", (review, note["id"])).fetchone():
                        raise ValueError("This review has 100 findings. Dismiss some before adding more.")
                db.execute("INSERT OR IGNORE INTO findings VALUES(?,?,?)",
                           (review, note["id"], json.dumps(note)))
                db.commit()
                return {"ok": True, "id": note["id"]}
            if req.get("dismiss"):
                db.execute("DELETE FROM findings WHERE review=? AND id=?", (review, req["dismiss"]))
                db.commit()
            rows = db.execute("SELECT note FROM findings WHERE review=? ORDER BY rowid", (review,))
            return {"threads": {}, "findings": [json.loads(row[0]) for row in rows]}

        if "annotation" in req or "receipt" in req or req.get("imported"):
            db.execute("""CREATE TABLE IF NOT EXISTS annotations (
                scope TEXT, id TEXT, title TEXT, delivery TEXT, PRIMARY KEY(scope,id),
                FOREIGN KEY(scope,id) REFERENCES threads(scope,id) ON DELETE CASCADE)""")
        if "receipt" in req:
            receipt = req["receipt"]
            db.execute("UPDATE annotations SET delivery=? WHERE scope=? AND id=?",
                       (json.dumps(receipt["delivery"]), scope, receipt["id"]))
            db.commit()
            return {"saved": db.total_changes == 1}
        if req.get("imported"):
            db.executemany("DELETE FROM annotations WHERE scope=? AND id=?",
                           [(scope, i) for i in req["imported"]])
            db.commit()
            return {"annotations": pending_annotations(req["scope"])}
        for id_ in req.get("close", []):
            db.execute("UPDATE threads SET ref=NULL,note=NULL WHERE scope=? AND id=?", (scope, id_))
        for id_ in req.get("remove", []):
            db.execute("DELETE FROM threads WHERE scope=? AND id=?", (scope, id_))
        ids = set(req.get("ids", []))
        for n in req.get("share", []):
            ids.add(n["id"])
            db.execute("""INSERT INTO threads VALUES(?,?,?,?,'[]')
                ON CONFLICT(scope,id) DO UPDATE SET note=excluded.note,ref=coalesce(threads.ref,excluded.ref)""",
                       (scope, n["id"], secrets.token_hex(16), json.dumps(n)))
            ref, = db.execute("SELECT ref FROM threads WHERE scope=? AND id=?", (scope, n["id"])).fetchone()
            assign_thread_code(db, ref)
            if "annotation" in req:
                db.execute("INSERT INTO annotations VALUES(?,?,?,?)",
                           (scope, n["id"], req["annotation"], '{"status":"Delivery unknown"}'))
        db.commit()
        rows = db.execute("""SELECT id,ref,code,replies FROM threads
                             LEFT JOIN thread_codes USING(ref) WHERE scope=?""", (scope,))
        return {"threads": {i: {"key": k, "code": code, "replies": json.loads(r)}
                            for i, k, code, r in rows if i in ids}}
    finally:
        db.close()


def terminal_space():
    address = os.environ.get("HC_TERMINAL_ID", "")
    if re.fullmatch(r"t[0-9]+", address):
        try:
            data = json.loads(subprocess.check_output(["hc", "get", "--json", address],
                              stderr=subprocess.DEVNULL, timeout=3))
            if data["address"] == address and data["labels"].get("herdr.space"):
                return data["labels"]["herdr.space"]
        except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
            pass
    raise ValueError("Cannot identify the Herdr Space. Supply --space ID.")


def add_finding(args):
    import argparse
    parser = argparse.ArgumentParser(prog="markr finding", description="Leave a local finding on a changed line in the current Git worktree.")
    parser.add_argument("--space", help="Local Herdr Space ID (defaults to this terminal's Space)")
    parser.add_argument("--base", help="Target branch or HEAD, as selected in Markr")
    parser.add_argument("--old", action="store_true", help="Use a removed line from the original file")
    parser.add_argument("path", help="Path relative to the repository root")
    parser.add_argument("line", type=int)
    parser.add_argument("message")
    opts = parser.parse_args(args)
    if opts.space is None:
        opts.space = terminal_space()
    root = root_of(Path.cwd())
    path, body = relative(opts.path), opts.message.strip()
    if not root or private(root, path):
        raise ValueError("Choose an unprotected file in the current Git worktree.")
    if not opts.space.strip() or len(opts.space) > 256 or not 0 < len(body) <= 8000 or opts.line < 1:
        raise ValueError("Provide a Space ID, positive line number and a message of up to 8000 characters.")
    branch, head = branch_at(root)
    tree = summary(root, branch, head, opts.base, only=path)
    file = next((f for f in tree["files"] if f["path"] == path), None)
    if not file or file["protected"] or file.get("binary"):
        raise ValueError("Choose a changed text file in this review.")
    side = "old" if opts.old else "new"
    quote = finding_quote(preview(dict(tree, file=file)), opts.line, side)
    if len(quote) > 2000 or branch_at(root) != (branch, head) or fingerprint(root, file) != file["stamp"]:
        raise ValueError("The line is too long or the file changed. Check the diff and try again.")
    anchor = {"kind": "lines", "side": side, "from": opts.line, "to": opts.line,
              "label": f"{side} L{opts.line}", "quote": quote}
    note = dict(path=path, body=body, anchor=anchor)
    note["id"] = "finding-" + hashlib.sha256(json.dumps(note).encode()).hexdigest()[:32]
    note["created"] = int(time.time() * 1000)
    scope = json.dumps([opts.space, str(root), branch], ensure_ascii=False, separators=(",", ":"))
    return threads(dict(scope=scope, findings=dict(head=head, fork=tree["fork"]), finding=note))


USAGE = """markr read THREAD
markr reply THREAD "message"
markr addressed THREAD "summary"
markr finding [--space ID] [--base BRANCH] [--old] PATH LINE "message"
"""


def main():
    cli = Path(sys.argv[0]).name == "markr"
    args = sys.argv[1:]
    if not args or args[0] in ("--help", "-h"):
        print(USAGE)
        return
    action = args[0]
    if action == "finding":
        print(json.dumps(add_finding(args[1:])))
        return
    if action in ("read", "reply", "addressed"):
        if len(args) != (2 if action == "read" else 3):
            if cli:
                print(USAGE, file=sys.stderr)
                raise SystemExit(2)
            raise ValueError(USAGE)
        result = threads(dict(key=args[1], reply=args[2] if action != "read" else None,
                              addressed=action=="addressed"))
        print(json.dumps(result, ensure_ascii=False))
        if cli and "error" in result:
            raise SystemExit(1)
        return
    if cli:
        print(USAGE, file=sys.stderr)
        raise SystemExit(2)
    request = json.loads(sys.argv[1])
    action = request["action"]
    if action == "threads":
        response = threads(request)
        if request.get("share") and "recipient" in request:
            response["replyMode"] = reply_mode(request["recipient"])
    elif action == "snapshot":
        response = take_snapshot(request)
    elif action == "compare":
        response = comparison(request)
    elif action in ("history","commit","branches","branchStats","branch","layer","range","pull"):
        response = history(request)
    elif action in ("createWorktree","removeWorktree"):
        response=manage_checkout(request)
    elif action == "stage":
        response = stage_files(request)
    elif action == "unstage":
        response = unstage_files(request)
    elif action == "commitStaged":
        response = commit_staged(request)
    elif action == "measure":
        response = measure(Path(request["root"]))
    elif action == "ignored":
        response = ignored_files(request)
    elif action == "refresh":
        response = refresh(request)
    elif action == "resolve":
        response = resolve(request["path"], request.get("exact", False))
    elif action == "scan":
        if shutil.which("git"):
            response = discover(request)
        else:
            response = dict(trees=[], repositories=[], missing=[], suggestions=[],
                            gitError="Git is unavailable. Add git to PATH in the environment where Herdr runs commands.")
        if request.get("sessionScope"):
            try:
                response["annotations"] = pending_annotations(request["sessionScope"])
            except (OSError, sqlite3.Error):
                response["annotationError"] = True
    elif action == "patch":
        response=patch_preview(request)
    elif action == "sequence":
        response=sequence(request)
    elif action == "images":
        response=image_pair(request)
    elif action == "preview":
        response = preview(request)
        text = response.get("text", "")
        if request.get("render") and text and not response.get("deleted"):
            folder = Path(request["root"]).resolve()
            docdir = (folder / request["file"]["path"]).parent
            root = (root_of(folder) or folder) if request.get("plan") else folder
            palette = request["render"]
            if len(palette) != 5 or not all(re.fullmatch(r"#[a-fA-F0-9]{6}", s) for s in palette):
                raise ValueError("Invalid theme.")
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            from figures import render
            def asset(repo, path):
                if request.get("layer")=="staged":
                    if private(repo,path):
                        raise ValueError("Protected asset.")
                    return git(repo,"cat-file","blob",":"+relative(path),limit=MAX_TEXT)
                if not request.get("commit"):
                    return read_file(repo, path)
                if private(repo, path):
                    raise ValueError("Protected asset.")
                return git(repo, "cat-file", "blob", oid(request["commit"])+":"+relative(path), limit=MAX_TEXT)
            response["figures"] = render(text, docdir, root, DATA.parent / "markr-images", palette, asset)
    else:
        raise ValueError("Unknown review request.")
    data = json.dumps(response, ensure_ascii=False, separators=(",", ":"))
    if len(data.encode()) > 7 * MAX_TEXT:
        raise ValueError("This review is too large to load. Choose a narrower comparison.")
    print(data)


if __name__ == "__main__":
    try:
        main()
    except (OSError, UnicodeError, StopIteration, KeyError, sqlite3.Error):
        if Path(sys.argv[0]).name == "markr":
            raise SystemExit("Cannot access the local Markr thread.")
        print(json.dumps({"error": "The file or worktree is unavailable. Refresh and try again."}))
    except ValueError as error:
        if Path(sys.argv[0]).name == "markr":
            raise SystemExit(str(error))
        print(json.dumps({"error": str(error)}))
