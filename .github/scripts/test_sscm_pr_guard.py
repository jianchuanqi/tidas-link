"""Offline regression cases. All histories and credential-like examples are synthetic."""
from collections import Counter
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().with_name("sscm_pr_guard.py")
spec = importlib.util.spec_from_file_location("guard", SCRIPT)
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)

BASE = "1" * 40
HEAD = "2" * 40
FIELD = "api" + "_key"
VALUE = "syntheticExample1234567"
SECRET_LINE = FIELD + "=" + VALUE


def page(number, after):
    start = int(after or 0)
    result = {"nodes": [{"number": n, "headRefOid": HEAD if n == number else BASE,
                         "merged": False} for n in range(start + 1, min(start + 101, 202))],
              "totalCount": 201,
              "pageInfo": {"hasNextPage": start < 200, "endCursor": str(start + 100)}}
    repo = {"nameWithOwner": g.REPO}
    issue = {"number": 28, "state": "OPEN", "repository": repo}
    pr = {"headRepository": repo, "state": "OPEN", "headRefName": "codex/issue-28-test",
          "headRefOid": HEAD, "baseRefName": "main", "body": "Closes " + g.REPO + "#28",
          "closingIssuesReferences": {"totalCount": 1, "nodes": [issue]}}
    return {"pullRequest": pr, "pullRequests": result,
            "defaultBranchRef": {"name": "main", "target": {"oid": BASE}}}


class Pulls(unittest.TestCase):
    def test_pagination(self):
        self.assertEqual(set(g.inventory(3, BASE, HEAD, page)), set(range(1, 202)) - {3})

    def test_missing_or_duplicate_page(self):
        for mode in ("missing", "duplicate"):
            def bad(n, cursor):
                r = page(n, cursor)
                if cursor:
                    nodes = r["pullRequests"]["nodes"]
                    if mode == "missing":
                        nodes.pop()
                    else:
                        nodes[0]["number"] = 1
                return r
            with self.assertRaises(ValueError):
                g.inventory(3, BASE, HEAD, bad)

    def test_branch_and_target(self):
        for key, val in [("headRefName", "codex/issue-287"), ("baseRefName", "draft"),
                         ("headRefOid", BASE), ("headRepository", {"nameWithOwner": "other/fork"}),
                         ("body", "Closes #28"), ("state", "CLOSED")]:
            r = page(3, None)
            r["pullRequest"][key] = val
            with self.assertRaises(ValueError):
                g.check_pr(r, BASE, HEAD)

    def test_link(self):
        for key, value in [("state", "CLOSED"), ("number", 2),
                           ("repository", {"nameWithOwner": "other/repo"}), ("totalCount", 2)]:
            r = page(3, None)
            refs = r["pullRequest"]["closingIssuesReferences"]
            (refs if key == "totalCount" else refs["nodes"][0])[key] = value
            with self.assertRaises(ValueError):
                g.check_pr(r, BASE, HEAD)


class Files(unittest.TestCase):
    def test_size(self):
        data = b"x" * g.LIMIT
        g.inspect("a", data[:-1], [])
        line = g.hashlib.sha256(data).hexdigest() + " https://github.com/" + g.REPO + "/issues/8 "
        for approvals in ([], [line + "brief"], ["0" + line + VALUE]):
            with self.assertRaises(ValueError):
                g.inspect("a", data, approvals)
        g.inspect("a", data, [line + VALUE])
        with self.assertRaises(ValueError):
            g.inspect("dist/a", data, [line + VALUE])

    def test_artifacts(self):
        for path in ("src/node_modules/a", "x/dist/a", "out/a", "eval-12/part/rows.jsonl",
                     "results/evaluation/x/index.json", "a.tar.gz", ".cache/b", "a.zip", ".env"):
            self.assertTrue(g.generated(path), path)

    def test_locks(self):
        for path in ("package-lock.json", "v2/package-lock.json", "engine/v1/yarn.lock"):
            self.assertFalse(g.generated(path))
        for path in ("package-lock (1).json", "inputs/historical/2/package-lock.json",
                     "history/package-lock.json", "pkg/package-lock.json.2",
                     "2026-01-12/package-lock.json", "package-lock-old.json", "yarn.lock.bak"):
            self.assertTrue(g.generated(path), path)

    def test_variable_references(self):
        for text in (FIELD + " = configured", "const " + FIELD + " = secrets.key;",
                     "let x = 1; " + FIELD + " = anotherValue;", FIELD + ": str = example",
                     "const " + FIELD + ": string = readConfig()", "https://example.org/query",
                     FIELD + " === other", "function f(" + FIELD + ": SessionToken) {}",
                     FIELD + ": SessionToken = getToken()", FIELD + " = getToken(value)",
                     FIELD + ": SessionToken | undefined", FIELD + " = readToken()"):
            self.assertFalse(g.sensitive("src.js", text), text)

    def test_javascript_references(self):
        lhs = "const token" + " = "
        for expression in ("opts?.authToken", "await loadToken()", "process.env.API_TOKEN ?? fallback"):
            line = lhs + expression + ";"
            self.assertFalse(g.sensitive("source.js", line))
            self.assertTrue(g.sensitive("config.ini", line))
            self.assertTrue(g.sensitive("source.ts", line + " " + FIELD + " = '" + VALUE + "'"))
        for expression in ("'" + VALUE + "'", "process.env.API_TOKEN ?? '" + VALUE + "'",
                           "process.env.API_TOKEN ?? 123456789", "await loadToken('" + VALUE + "')"):
            self.assertTrue(g.sensitive("source.ts", lhs + expression + ";"))

    def test_sensitive_values(self):
        for path, text in [(".env.local", SECRET_LINE), ("config.yml", FIELD + ": " + VALUE),
                           ("test.js", FIELD + " = '" + VALUE + "'"),
                           ("x.py", FIELD + "=1234567890123456"), ("config.json", json.dumps({FIELD: VALUE})),
                           ("f.ts", FIELD + " = config; " + FIELD + "='" + VALUE + "'"),
                           ("doc", "gh" + "p_" + VALUE), ("f", "https://login:" + VALUE + "@example.org"),
                           ("f", "-----BEGIN " + "PRIVATE KEY-----")]:
            self.assertTrue(g.sensitive(path, text), path)


class Proof(unittest.TestCase):
    def test_names_and_multiplicity(self):
        expected = Counter([("a", "same"), ("a", "same"), ("b", "other")])
        g.compare(expected, expected + Counter([("b", "new")]))
        for key in [("a", "new"), ("b", "same")]:
            with self.assertRaises(ValueError):
                g.compare(expected, expected - Counter([("a", "same")]) + Counter([key]))

    def test_skip_or_incomplete(self):
        counts = dict(tests=1, passed=1, skipped=0, todo=0, cancelled=0, failed=0)
        row = json.dumps(["a", "case"]) + "\n"
        self.assertEqual(g.evidence(row + json.dumps(counts)), Counter([("a", "case")]))
        for k in ("skipped", "todo", "failed", "cancelled", "tests", "passed"):
            with self.assertRaises(ValueError):
                g.evidence(row + json.dumps({**counts, k: 2}))
        with self.assertRaises(ValueError):
            g.evidence(json.dumps(counts))

    def test_empty_test_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            reporter = d / "events.cjs"
            reporter.write_text(g.REPORTER)
            original = d / "original.test.js"

            def run():
                return subprocess.run(["node", "--test", "--test-reporter=" + str(reporter)],
                                      cwd=d, capture_output=True)

            original.write_text('require("node:test")("required", () => {})')
            expected = g.evidence(run().stdout)
            original.write_text("")
            replacement = run()
            with self.assertRaises(ValueError):
                g.compare(expected, g.evidence(replacement.stdout))
            original.write_text('require("node:test").skip("required", () => {})')
            self.assertNotEqual(run().returncode, 0)

    def test_result_job(self):
        workflow = SCRIPT.parents[1] / "workflows/sscm-pr-guard.yml"
        script = workflow.read_text().split("        run: |\n")[-1]
        self.assertIn("set -euo pipefail", script)
        pair = f"{BASE}:{HEAD}"
        evidence = dict(SSCM_BASE=BASE, SSCM_HEAD=HEAD, SSCM_HISTORY="success",
                        SSCM_TESTS="success", SSCM_HISTORY_PAIR=pair, SSCM_TEST_PAIR=pair)
        cases = [{}]
        for key in ("SSCM_HISTORY", "SSCM_TESTS"):
            cases.extend({key: status} for status in ("failure", "skipped", "cancelled"))
        for key in ("SSCM_HISTORY_PAIR", "SSCM_TEST_PAIR"):
            cases.extend({key: value} for value in ("", f"{HEAD}:{HEAD}", f"{BASE}:{BASE}"))
        for base, head in ((BASE[:-1], HEAD), (BASE, HEAD[:-1])):
            cases.append(dict(SSCM_BASE=base, SSCM_HEAD=head, SSCM_HISTORY_PAIR=f"{base}:{head}",
                              SSCM_TEST_PAIR=f"{base}:{head}"))
        for delta in cases:
            rc = subprocess.run(["bash", "-c", script], env={**evidence, **delta}).returncode
            self.assertEqual(rc == 0, not delta, delta)


class Branches(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tmp.name)
        g.git("init", "-q", "-b", "main")
        g.git("config", "user.name", "Synthetic")
        g.git("config", "user.email", "test@example.invalid")
        g.git("config", "commit.gpgsign", "false")
        self.base = self.commit(".github/scripts/sscm_pr_guard.py", "old")
        g.git("switch", "-qc", "candidate")

    def commit(self, name, value, message="example"):
        path = Path(name)
        path.parent.mkdir(parents=True, exist_ok=True)
        if value is None:
            path.unlink()
        else:
            path.write_text(value)
        g.git("add", "-A")
        g.git("commit", "-qm", message)
        return g.oid("HEAD")

    def check(self, *other):
        g.history(self.base, g.oid("HEAD"), other)

    def test_intermediate_deletion(self):
        self.commit("temp.ini", SECRET_LINE)
        self.commit("temp.ini", None)
        self.commit("source", "ok")
        with self.assertRaisesRegex(ValueError, "sensitive"):
            self.check()

    def test_message(self):
        self.commit("source", "ok", SECRET_LINE)
        with self.assertRaisesRegex(ValueError, "sensitive"):
            self.check()

    def test_long_history(self):
        for n in range(101):
            self.commit("sample", str(n))
        self.commit("order.zip", "synthetic")
        self.commit("order.zip", None)
        with self.assertRaisesRegex(ValueError, "generated"):
            self.check()

    def test_mixed_across_history(self):
        self.commit(".github/change", "ok")
        self.commit(".github/change", None)
        self.commit("code", "ok")
        with self.assertRaisesRegex(ValueError, "mixed"):
            self.check()

    def test_own_approval(self):
        data = "a" * g.LIMIT
        self.commit(g.ALLOW, g.hashlib.sha256(data.encode()).hexdigest() +
                    " https://github.com/" + g.REPO + "/issues/7 " + VALUE)
        self.commit(".github/data", data)
        with self.assertRaisesRegex(ValueError, "evidence"):
            self.check()

    def test_sync_and_lost_workflow(self):
        self.commit("code", "ok")
        g.git("switch", "main")
        self.base = self.commit(".github/workflows/required.yml", "required")
        g.git("switch", "candidate")
        with self.assertRaisesRegex(ValueError, "outdated"):
            self.check()
        g.git("merge", "--no-edit", "main")
        self.check()
        g.git("switch", "-c", "bad", "HEAD^1")
        g.git("merge", "-s", "ours", "--no-edit", "main")
        with self.assertRaisesRegex(ValueError, "mixed"):
            self.check()

    def test_sync_exact_main_blob(self):
        self.commit("source", "ok")
        g.git("switch", "main")
        self.base = self.commit("history/package-lock.json", "baseline")
        g.git("switch", "candidate")
        g.git("merge", "--no-edit", "main")
        self.check()
        self.commit("history/package-lock.json", "different")
        with self.assertRaisesRegex(ValueError, "generated"):
            self.check()

    def test_branch_from_merged_side(self):
        self.commit("side", "original")
        g.git("switch", "main")
        self.commit("new", "main")
        g.git("merge", "--no-edit", "candidate")
        self.base = g.oid("HEAD")
        g.git("switch", "candidate")
        self.commit("local", "own")
        g.git("merge", "--no-edit", "main")
        with self.assertRaisesRegex(ValueError, "start on main"):
            self.check()

    def test_foreign_merge(self):
        self.commit("code", "ok")
        g.git("switch", "-c", "other", self.base)
        self.commit("other", "example")
        g.git("switch", "candidate")
        g.git("merge", "--no-edit", "other")
        with self.assertRaisesRegex(ValueError, "non-main"):
            self.check()

    def test_shared_commit(self):
        other = self.commit("file", "draft")
        self.commit("local", "ok")
        with self.assertRaisesRegex(ValueError, "unmerged"):
            self.check(other)

    def test_patch_after_independent_changes(self):
        g.git("switch", "-c", "other")
        other = self.commit("file", "draft")
        g.git("switch", "candidate")
        self.commit("own", "original")
        g.git("cherry-pick", other)
        with self.assertRaisesRegex(ValueError, "unmerged"):
            self.check(other)

    def test_same_path_different_patch(self):
        g.git("switch", "-c", "other")
        other = self.commit("file", "independent")
        g.git("switch", "candidate")
        self.commit("file", "different")
        self.check(other)

    def test_squashed_draft(self):
        g.git("switch", "-c", "other")
        self.commit("file", "first")
        other = self.commit("second", "second")
        g.git("switch", "candidate")
        Path("file").write_text("first")
        self.commit("second", "second")
        with self.assertRaisesRegex(ValueError, "unmerged"):
            self.check(other)


if __name__ == "__main__":
    unittest.main()
