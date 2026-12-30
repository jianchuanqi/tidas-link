# Pull requests to main

Use a branch in this repository named `codex/issue-<number>-<topic>` based on
main. Target main and put one standalone closing line in the description,
for example:

    Closes jianchuanqi/tidas-link#28

GitHub must link exactly that open issue. Keep governance (.github and
AGENTS.md) separate from product changes, including intermediate commits.
Sync only from main. A stale base needs a new check.

The history job checks every new commit, including changes later removed,
and the final difference from main. It compares commits and stable Git
patch IDs with other open and closed unmerged PRs. A shared path alone
does not establish copying. Do not commit generated evaluations, archives,
backup locks, credentials, links or submodules. Files of 2,000,000 bytes or
more need a line already approved on main in .github/large-files.txt with
these space-separated fields:

    <lowercase SHA-256> https://github.com/jianchuanqi/tidas-link/issues/<number> <reason>

Use at least ten non-space characters for the reason. Reviewers verify the
linked rationale and source. The entry cannot override other checks.

The core job runs npm ci without lifecycle scripts, npm run validate and a
structured Node test report for both revisions. Original test files, names
and occurrence counts must remain present. Failures, skips, cancellations
and pending tests stop the check. The original Validate workflow remains
separate. To reproduce from a complete checkout of the exact PR commit,
use Node 24.20.0, set TIDAS_ROOT and PACT_ROOT to the absolute pinned Git
checkouts in docs/compatibility-baseline.json (include TIDAS history and
the PACT tag), then run:

    python3 -IB .github/scripts/test_sscm_pr_guard.py
    python3 -IB .github/scripts/sscm_pr_guard.py core <main-sha> <head-sha>

Only the history job uses a read-only token for PR metadata and Git history.
It does not run business code. The result job requires both jobs to succeed
and independently report the event’s exact main and head commits. Missing
or mismatched pairs fail the check. Changes to workflow files and the first installation
require independent inspection before merging. The script is read from
main when present. Initial installation is limited to this note, the
workflow, the script and its tests.

Review test semantics, potential secrets, rewritten patches and the origin
of the check separately. Pattern matching cannot establish those facts.
On a failure, correct the same PR and repeat the checks. Any rollback of
main protection requires separate authorization and the saved ruleset.
