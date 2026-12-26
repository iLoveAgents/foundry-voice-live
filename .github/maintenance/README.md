# Hosted SDK maintainer

The daily GitHub-hosted run checks `@azure/ai-voicelive` for a stable patch in the
currently locked major and minor, at least seven days old. It keeps existing
manifest ranges and dependency snapshots. A changed graph needs manual review.
A dedicated update can isolate the SDK from an unrelated grouped upgrade.

The trial uses a read-only token for GitHub metadata. The frozen install skips
lifecycle scripts. A fresh job independently reconstructs the lock from main
and compares its SHA-256 with the tested result before creating a new branch
and a draft. It never pushes to an existing branch. Check the Actions log if
a draft fails after branch creation. Existing or closed proposals for the
same version suppress retries. Normal review and PR CI still apply.

A separate job can answer one unassigned, unlabeled, unanswered setup question
with a fixed documentation pointer. It sends no issue text to external services.
It skips ambiguous matches and never closes issues.

Run **Hosted SDK maintainer** manually on main for a read-only preview.
Set the repository variable `SDK_MAINTAINER=off` to suspend processing.
PRs run offline policy tests only. Run them locally with Python 3.11 or newer.

```sh
python3 -B -m unittest discover -s .github/maintenance
```
