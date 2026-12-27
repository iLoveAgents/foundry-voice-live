"""OIDC maintenance of verified drafts. No target code runs in either token job."""

import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import check_patch as check
import draft
from followup import prepare, update_branch, output

ENV = os.environ
CALLER = "iLoveAgents/foundry-voice-live"
APP = "iloveagents-maintainer"
BOT = 374158203
TARGETS = {"iLoveAgents/foundry-voice-live": (1146626110, "profile.json")}


def profile(repo, phase):
    rid, filename = TARGETS[repo]
    cfg = json.loads((ROOT / filename).read_text())
    event = ENV["GITHUB_EVENT_NAME"]
    if (
        ENV["GITHUB_REPOSITORY"] != CALLER
        or ENV["GITHUB_RUN_ATTEMPT"] != "1"
        or ENV["GITHUB_REF"] != "refs/heads/main"
        or event not in {"workflow_dispatch", "schedule"}
        or cfg["repo"] != repo
        or cfg["branch"] != "main"
        or (phase != "inspect" and (event != "schedule" or cfg["suite"] == "native"))
    ):
        raise RuntimeError("Unexpected workflow context")
    ENV["GITHUB_REPOSITORY"] = repo
    if phase != "test":
        if ENV["APP_SLUG"] != APP:
            raise RuntimeError("Unexpected application")
        data = json.loads(
            subprocess.check_output(
                ["gh", "api", "installation/repositories"], timeout=30
            )
        )
        if data["total_count"] != 1 or len(data["repositories"]) != 1:
            raise RuntimeError("Expected a single-repository token")
        item = data["repositories"][0]
        if (
            item["id"] != rid
            or item["full_name"] != repo
            or item["archived"]
            or item["private"] != (cfg["suite"] == "native")
            or item["default_branch"] != "main"
        ):
            raise RuntimeError("Unexpected installation target")
        draft.report(f"Verified single-repository app token for {repo}.")
    return cfg


def candidate(cfg, n):
    item = draft.inspect_draft(n, cfg)
    if (
        not item
        or item[0]["number"] != n
        or item[1] != "refresh"
        or cfg["suite"] == "native"
    ):
        return None
    return item[0]


def inspect(cfg):
    pulls = draft.api("pulls?state=open&per_page=100")
    if len(pulls) >= 100:
        raise RuntimeError("Incomplete pull list")
    if cfg["suite"] == "native":
        draft.report("Platform drafts stay with the native agent.")
        return
    for p in sorted(pulls, key=lambda p: p["number"]):
        if not draft.eligible(p, cfg):
            continue
        pr = candidate(cfg, p["number"])
        if pr:
            draft.report(f"Eligible refresh for draft #{pr['number']}.")
            if ENV["GITHUB_EVENT_NAME"] == "schedule":
                output("number", str(pr["number"]))
                output("head", pr["head"]["sha"])
                output("branch", pr["head"]["ref"])
                output("base", draft.api("commits/main")["sha"])
                output("count", str(pr["changed_files"]))
            return
    draft.report("No eligible draft refresh.")


def test_patch(cfg):
    base = ENV["BASE"]
    if not draft.SHA.fullmatch(base) or not draft.SHA.fullmatch(ENV["HEAD"]):
        raise ValueError("Invalid revision")
    pr = dict(
        number=int(ENV["NUMBER"]),
        head=dict(sha=ENV["HEAD"]),
        changed_files=int(ENV["COUNT"]),
    )
    with tempfile.TemporaryDirectory() as work:
        start = Path.cwd()
        try:
            os.chdir(work)
            check.git("init", "--quiet")
            check.git(
                "remote", "add", "origin", "https://github.com/" + cfg["repo"] + ".git"
            )
            check.git("fetch", "--no-tags", "--depth=1", "origin", base)
            check.git("update-ref", "HEAD", base)
            ENV["GITHUB_SHA"] = base
            files = prepare(cfg, pr)
            check.verify(base, files, cfg["suite"])
        finally:
            os.chdir(start)


def publish(cfg):
    n = int(ENV["NUMBER"])
    head, base, ref = ENV["HEAD"], ENV["BASE"], ENV["BRANCH"]
    p = candidate(cfg, n)
    if (
        not p
        or p["head"]["sha"] != head
        or p["head"]["ref"] != ref
        or p["changed_files"] != int(ENV["COUNT"])
        or not draft.SHA.fullmatch(base)
        or draft.api("commits/main")["sha"] != base
    ):
        raise RuntimeError("Evidence changed after testing")
    update_branch(n, head)
    confirm(cfg, n, ref, head, base)


def confirm(cfg, n, ref, old, base):
    for _ in range(12):
        time.sleep(3)
        p = draft.api(f"pulls/{n}")
        head = p["head"]["sha"]
        if head == old:
            continue
        if not draft.eligible(p, cfg) or p["head"]["ref"] != ref:
            raise RuntimeError("Draft changed during the update")
        commit = draft.api(f"commits/{head}")
        if (
            [v["sha"] for v in commit["parents"]] != [old, base]
            or not commit["commit"]["verification"]["verified"]
            or (commit["author"] or {}).get("login") != APP + "[bot]"
            or (commit["author"] or {}).get("id") != BOT
        ):
            raise RuntimeError("Unexpected integration commit. Inspect the draft.")
        draft.report(f"Verified signed App refresh of draft #{n} at `{head}`.")
        output("updated", head)
        review(cfg, n, ref, head, commit["commit"]["committer"]["date"])
        return
    raise RuntimeError(
        "No confirmation from GitHub. Inspect the draft before retrying."
    )


def review(cfg, n, ref, head, timestamp):
    notes = draft.api(f"issues/{n}/comments?per_page=100")
    reviews = draft.api(f"pulls/{n}/reviews?per_page=100")
    if (
        max(len(notes), len(reviews)) >= 100
        or draft.verdict(notes, head)
        or any(
            r["commit_id"] == head
            and (
                r["user"]["id"] != draft.CODEX
                or r["state"] in {"PENDING", "CHANGES_REQUESTED", "APPROVED"}
                or (
                    r["state"] == "COMMENTED"
                    and re.search(
                        r"^#{1,6}[ \t]+(?:💡[ \t]+)?Codex Review[ \t]*\r?$",
                        r["body"] or "",
                        re.M,
                    )
                )
            )
            for r in reviews
        )
        or any(
            c["created_at"] >= timestamp
            and (
                c["user"]["type"] == "User"
                or c["body"].strip().startswith("@codex review")
            )
            for c in notes
        )
    ):
        return
    p = draft.api(f"pulls/{n}")
    if draft.eligible(p, cfg) and p["head"]["sha"] == head and p["head"]["ref"] == ref:
        draft.api(f"issues/{n}/comments", message="@codex review")
        draft.report("Requested one independent review of the new head.")


if __name__ == "__main__":
    phase = sys.argv[1]
    action = {"inspect": inspect, "test": test_patch, "publish": publish}[phase]
    action(profile(ENV["TARGET_REPO"], phase))
