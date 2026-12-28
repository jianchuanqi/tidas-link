"""Read-only PR history checks and a separate, credential-free validation job."""
import base64
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import urllib.request

REPO = "jianchuanqi/tidas-link"
INSTALL = {
    ".github/workflows/sscm-pr-guard.yml",
    ".github/scripts/sscm_pr_guard.py",
    ".github/scripts/test_sscm_pr_guard.py",
    ".github/sscm-pr-guard.md",
}
ALLOW = ".github/large-files.txt"
LIMIT = 2_000_000


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def git(*args, data=None, env=None):
    return subprocess.run(["git", *args], input=data, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, check=True, env=env).stdout


def oid(ref):
    return git("rev-parse", "--verify", ref + "^{commit}").decode().strip()


def check_pr(repo, base, head):
    main = repo["defaultBranchRef"]
    pr = repo["pullRequest"]
    require(main["name"] == pr["baseRefName"] == "main" and
            main["target"]["oid"] == base and pr["headRefOid"] == head and
            pr["headRepository"]["nameWithOwner"] == REPO and pr["state"] == "OPEN",
            "wrong repository, target, state or revision")
    refs = pr["closingIssuesReferences"]
    require(refs["totalCount"] == len(refs["nodes"]) == 1, "need one linked issue")
    issue = refs["nodes"][0]
    n = issue["number"]
    require(issue["state"] == "OPEN" and issue["repository"]["nameWithOwner"] == REPO
            and re.fullmatch(rf"codex/issue-{n}(?:-[a-zA-Z0-9._-]+)?", pr["headRefName"])
            and pr["body"].splitlines().count(f"Closes {REPO}#{n}") == 1,
            "branch, open issue and closing line must match")
    return repo["pullRequests"]


QUERY = """
query($number:Int!, $after:String){
  repository(owner:"jianchuanqi", name:"tidas-link"){
    defaultBranchRef{name target{oid}}
    pullRequest(number:$number){
      state body baseRefName headRefName headRefOid headRepository{nameWithOwner}
      closingIssuesReferences(first:2){totalCount nodes{number state repository{nameWithOwner}}}
    }
    pullRequests(states:[OPEN,CLOSED], first:100, after:$after, orderBy:{field:CREATED_AT,direction:ASC}){
      totalCount pageInfo{hasNextPage endCursor} nodes{number headRefOid merged}
    }
  }
}
"""


def page(number, after):
    req = urllib.request.Request("https://api.github.com/graphql", json.dumps({
        "query": QUERY, "variables": {"number": number, "after": after}
    }).encode(), {"Authorization": "Bearer " + os.environ["GH_TOKEN"],
                  "Content-Type": "application/json"})
    result = json.load(urllib.request.urlopen(req, timeout=40))
    require(not result.get("errors"), "failed to read PR evidence")
    return result["data"]["repository"]


def inventory(number, base, head, read=page):
    seen, cursors = {}, set()
    cursor = total = None
    while True:
        result = check_pr(read(number, cursor), base, head)
        if total is None:
            total = result["totalCount"]
        require(result["totalCount"] == total, "PR inventory changed")
        for node in result["nodes"]:
            n, sha = node["number"], node["headRefOid"]
            require(type(n) is int and n > 0 and n not in seen and not node["merged"]
                    and re.fullmatch("[0-9a-f]{40}", sha), "invalid PR history")
            seen[n] = sha
        if not result["pageInfo"]["hasNextPage"]:
            break
        cursor = result["pageInfo"]["endCursor"]
        require(cursor and cursor not in cursors and result["nodes"], "incomplete page")
        cursors.add(cursor)
    require(len(seen) == total and seen.pop(number, None) == head, "incomplete inventory")
    return seen


def fetch_others(others):
    auth = base64.b64encode(("x-access-token" + ":" + os.environ["GH_TOKEN"]).encode()).decode()
    env = dict(os.environ, GIT_CONFIG_COUNT="1",
               GIT_CONFIG_KEY_0="http.https://github.com/.extraheader",
               GIT_CONFIG_VALUE_0="AUTHORIZATION: basic " + auth)
    numbers = list(others)
    for i in range(0, len(numbers), 80):
        group = numbers[i:i + 80]
        git("fetch", "--no-tags", "--no-recurse-submodules", "origin",
            *(f"refs/pull/{n}/head:refs/guard/{n}" for n in group), env=env)
        for n in group:
            require(oid(f"refs/guard/{n}") == others[n], "other PR changed")


def tree(commit):
    files = {}
    for row in git("ls-tree", "-rz", commit).split(b"\0"):
        if row:
            meta, path = row.split(b"\t", 1)
            mode, _, blob = meta.decode().split()
            files[path.decode()] = (mode, blob)
    return files


def patch(a, b):
    diff = git("diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--binary", a, b)
    ids = git("patch-id", "--stable", data=diff).split()
    return ids[0] if ids else None


def commits(base, head):
    return git("rev-list", "--parents", head, "^" + base).decode().splitlines()


def reject_drafts(base, head, rows, others):
    own = {row.split()[0] for row in rows}
    patches = {patch(base, head)}
    for row in rows:
        rev, parent, *extra = row.split()
        if not extra:
            patches.add(patch(parent, rev))
    patches.discard(None)
    for other in set(others):
        pending = commits(base, other)
        if not pending:
            continue
        fork = git("merge-base", base, other).decode().strip()
        require(patch(fork, other) not in patches, "matches an unmerged PR")
        for row in pending:
            rev, parent, *extra = row.split()
            require(rev not in own and (extra or patch(parent, rev) not in patches),
                    "contains a commit or patch from an unmerged PR")


KEY = re.compile(
    r"(?i)(?<![a-z0-9])(?:[a-z0-9]+[_-])*"
    r"(?:password|passwd|secret|token|(?:api|private|access|secret)[_-]?key|"
    r"(?:access|refresh|auth|github|bearer|id)[_-]?token|client[_-]?secret)"
    r"""['"]?\s*(?::\s*(?:string|str|bytes)\s*)?(?:=(?![=>])|:)\s*""")
MARKER = re.compile(
    r"(?i)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_)[\w]{20,}|"
    r"AKIA[A-Z0-9]{16}|(?:https?|postgres(?:ql)?|mysql|mongodb)://[^\s/@]+:[^\s/@]+@|"
    r"\bBearer\s+[A-Za-z0-9_.-]{12,}")


def sensitive(path, text):
    if MARKER.search(text):
        return True
    source = Path(path).suffix.lower() in {".js", ".ts", ".mjs", ".cjs", ".tsx", ".jsx", ".py"}
    for line in text.splitlines():
        for match in KEY.finditer(line):
            rhs = line[match.end():].strip()
            if not rhs or rhs.startswith(("#", "//", '""', "''")):
                continue
            if path.startswith(".github/workflows/") and re.fullmatch(
                    r"\$\{\{\s*(?:github\.token|secrets\.GITHUB_TOKEN)\s*\}\}", rhs):
                continue
            if source and "=" in match.group() and re.match(
                    r"[A-Za-z_$][\w$]*(?:\.[\w$]+)*(?=\s*(?:$|[;,(}\[)#]|//))", rhs):
                continue
            return True
    return False


def generated(path):
    parts = path.lower().split("/")
    name = parts[-1]
    if set(parts[:-1]) & {"node_modules", "dist", "build", "coverage", ".cache",
                          "__pycache__", "artifacts", "outputs", "out", ".pytest_cache"}:
        return True
    if name.endswith((".zip", ".tgz", ".gz", ".tar", ".7z", ".rar", ".pyc",
                      ".whl", ".jar", ".log", ".sqlite", ".db", ".dmg", ".exe")):
        return True
    if re.fullmatch(r"(?:results?|metrics|scores?|predictions|traces?)(?:[-_.].*)?\.(?:jsonl?|csv|tsv)", name):
        return True
    if any(re.search(r"(^|[-_.])(?:eval\w*|benchmarks?|reports?|runs?)(?:[-_.]|$)", s)
           for s in parts) and name.endswith((".json", ".jsonl", ".csv", ".tsv", ".html", ".xml")):
        return True
    locks = ("package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock",
             "bun.lock", "bun.lockb", "uv.lock", "poetry.lock", "cargo.lock")
    if re.search(r"package[-_]lock|npm-shrinkwrap|pnpm-lock|(?:yarn|bun|uv|poetry|cargo)(?:[-_. (]\d+\)?)?\.lock", name):
        return name not in locks or any(re.search(
            r"(^|[-_.])(old|backups?|archive[ds]?|history|historical|copies|copy|snapshots?|"
            r"20\d\d[-_]?\d\d[-_]?\d\d)([-_.]|$)", s) for s in parts[:-1])
    return name in {".ds_store", ".env"} or name.endswith((".bak", ".orig", "~"))


def inspect(path, data, approvals):
    require(not generated(path), "generated output or historical lock")
    if len(data) >= LIMIT:
        digest = hashlib.sha256(data).hexdigest()
        print("Large file requires prior evidence:", digest)
        require(any(re.fullmatch(digest + " https://github.com/" + REPO +
                                 r"/issues/[1-9]\d* (?=(?:\s*\S){10}).+", line)
                    for line in approvals), "missing large file evidence on main")
    require(not sensitive(path, path + "\n" + data.decode("utf-8", "replace")),
            "possible sensitive content")


def history(base, head, others):
    require(git("rev-parse", "--is-shallow-repository").strip() == b"false", "shallow history")
    require(git("merge-base", base, head).decode().strip() == base, "main is outdated")
    spine = set(git("rev-list", "--first-parent", base).decode().split())
    rows = commits(base, head)
    require(rows, "empty history")
    main = tree(base)
    approvals = git("cat-file", "blob", main[ALLOW][1]).decode().splitlines() if ALLOW in main else []
    touched = set()

    def changes(old, new, synced):
        for name in old.keys() | new.keys():
            if old.get(name) == new.get(name) or (synced is not None and
                                                  new.get(name) == synced.get(name)):
                continue
            touched.add(name)
            require(not sensitive("", name), "sensitive filename")
            if name not in new or new[name] == main.get(name):
                continue
            mode, blob = new[name]
            require(mode in {"100644", "100755"}, "link or submodule")
            inspect(name, git("cat-file", "blob", blob), approvals)

    for row in rows:
        rev, parent, *other = row.split()
        require(len(other) <= 1 and all(p in spine for p in other), "non-main merge")
        require(not sensitive("", git("show", "-s", "--format=%B", rev).decode()),
                "sensitive commit message")
        changes(tree(parent), tree(rev), tree(other[0]) if other else None)
    own = {r.split()[0] for r in rows}
    fork = next(c for c in git("rev-list", "--first-parent", head).decode().split()
                if c not in own)
    require(fork in spine, "branch did not start on main")
    final = tree(head)
    changes(main, final, None)
    scopes = {p.startswith(".github/") or p == "AGENTS.md" for p in touched}
    require(main != final and len(scopes) == 1, "empty or mixed scope")
    require(all(name in final for name in main if name.startswith(".github/workflows/")),
            "missing main workflow")
    if ".github/scripts/sscm_pr_guard.py" not in main:
        require(touched == INSTALL and INSTALL <= final.keys(), "installation scope changed")
    reject_drafts(base, head, rows, others)
    print(f"Checked {len(rows)} commits and {len(others)} other PRs")


# Stream only runner events. Test stdout and TAP-like strings are not evidence.
REPORTER = r"""
const path = require('node:path');
module.exports = async function* (events) {
  for await (const {type, data} of events) {
    if (type === 'test:pass' || type === 'test:fail') {
      if (type === 'test:fail' || 'skip' in data || 'todo' in data) throw Error('Incomplete test');
      if (data.details.type === 'test') {
        yield JSON.stringify([path.relative(process.cwd(), data.file), data.name]) + '\n';
      }
    } else if (type === 'test:summary' && !data.file) {
      if (!data.success) throw Error('Suite failed');
      yield JSON.stringify(data.counts) + '\n';
    }
  }
};
"""


def evidence(output):
    *events, summary = map(json.loads, output.splitlines())
    require(len(events) == summary["tests"] == summary["passed"] > 0 and
            all(summary[k] == 0 for k in ("skipped", "todo", "cancelled", "failed")),
            "missing, skipped or unsuccessful tests")
    return Counter((filename, name) for filename, name in events)


def compare(expected, actual):
    require(expected and not (expected - actual), "existing test missing or renamed")


def run_suite(rev, root, reporter):
    git("clone", "--quiet", "--no-checkout", "--no-hardlinks", ".", str(root))
    git("-C", str(root), "checkout", "--quiet", "--detach", rev)
    require(git("-C", str(root), "rev-parse", "HEAD").decode().strip() == rev, "wrong checkout")

    def run(*args):
        return subprocess.check_output(args, cwd=root, stderr=subprocess.PIPE)

    run("npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund")
    run("npm", "run", "validate")
    counts = evidence(run("node", "--test", "--test-reporter=" + str(reporter)))
    print(rev, "validate passed,", sum(counts.values()), "tests without skips")
    return counts


def core(base, head):
    require(oid("HEAD") == head, "wrong test revision")
    package = json.loads(git("show", base + ":package.json"))
    candidate = json.loads(git("show", head + ":package.json"))
    for key in ("validate", "validate:examples", "test", "validate:compatibility"):
        require(package["scripts"][key] == candidate["scripts"][key], "validation script changed")
    pins = json.loads(git("show", base + ":docs/compatibility-baseline.json"))
    for key in ("tidas", "pact"):
        directory = os.environ[key.upper() + "_ROOT"]
        require(git("-C", directory, "rev-parse", "HEAD").decode().strip() == pins[key]["commit"],
                "upstream checkout mismatch")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp).resolve()
        reporter = root / "events.cjs"
        reporter.write_text(REPORTER)
        expected = run_suite(base, root / "baseline", reporter)
        actual = run_suite(head, root / "candidate", reporter)
        compare(expected, actual)


def main():
    mode, base, head = sys.argv[1:]
    require(oid(base) == base and oid(head) == head and oid("HEAD") == head, "wrong revision")
    if mode == "history":
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        require(event["repository"]["full_name"] == REPO and
                event["pull_request"]["base"]["ref"] == "main" and
                event["pull_request"]["head"]["repo"]["full_name"] == REPO, "wrong event")
        others = inventory(event["number"], base, head)
        fetch_others(others)
        history(base, head, others.values())
    elif mode == "core":
        core(base, head)
    else:
        raise ValueError("unknown check")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        sys.exit(f"{exc.cmd[0]} failed ({exc.returncode}); check the exact revisions locally")
