"""One fixed SDK patch lane. Only main and public registry metadata are inputs."""

import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO = "iLoveAgents/foundry-voice-live"
SDK = "@azure/ai-voicelive"
LOCK = Path("pnpm-lock.yaml")
BRANCH = "maintenance/voice-sdk-"
VERSION = r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"
HASH = r"sha512-[A-Za-z0-9+/]{86}=="


def api(path, body=None):
    cmd = ["gh", "api", f"repos/{REPO}/{path}"]
    if body is not None:
        cmd.extend(["--input", "-"])
    return json.loads(
        subprocess.check_output(
            cmd, input=json.dumps(body).encode() if body is not None else None, timeout=30
        )
    )


def parts(v):
    if not re.fullmatch(VERSION, v):
        raise ValueError("Expected a stable version")
    return tuple(map(int, v.split(".")))


def compatible(old, new):
    # The existing snapshot must still satisfy all dependency constraints.
    for field in (
        "peerDependencies",
        "peerDependenciesMeta",
        "optionalDependencies",
        "engines",
        "os",
        "cpu",
        "libc",
        "bundledDependencies",
        "bundleDependencies",
    ):
        if old.get(field) != new.get(field):
            return False
    before, after = old.get("dependencies", {}), new.get("dependencies", {})
    if before.keys() != after.keys():
        return False
    for name, spec in before.items():
        target = after[name]
        if spec == target:
            continue
        # A lower caret floor within the same stable major only widens the range.
        if not (spec.startswith("^") and target.startswith("^")):
            return False
        a, b = parts(spec[1:]), parts(target[1:])
        if not (a[0] == b[0] > 0 and b < a):
            return False
    return True


def propose(lock, registry, now):
    name = re.escape(SDK)
    importer = rf"""(?m)^      ["']{name}["']:\n        specifier: \^({VERSION})\n        version: ({VERSION})(?=[(\n])"""
    matches = list(re.finditer(importer, lock))
    if len(matches) != 1:
        raise ValueError("Expected exactly one SDK importer")
    match = matches[0]
    floor, current = match.groups()
    old = parts(current)
    if (
        parts(floor) > old
        or (old[0] == 0 and parts(floor)[:2] != old[:2])
        or parts(floor)[0] != old[0]
    ):
        raise ValueError("Unexpected SDK range")
    latest = parts(registry["dist-tags"]["latest"])
    releases = registry["versions"]
    candidates = [
        v
        for v, info in releases.items()
        if re.fullmatch(VERSION, v)
        and parts(v)[:2] == old[:2]
        and old < parts(v) <= latest
        and not info.get("deprecated")
        and datetime.fromisoformat(registry["time"][v].replace("Z", "+00:00"))
        <= now - timedelta(days=7)
    ]
    if not candidates or old[:2] == (0, 0):
        return None
    target = max(candidates, key=parts)
    if not compatible(releases[current], releases[target]):
        print("::warning::SDK graph changed. Review manually.")
        return None
    for v in (current, target):
        info = releases[v]
        if (
            info["name"] != SDK
            or info["version"] != v
            or not re.fullmatch(HASH, info["dist"]["integrity"])
        ):
            raise ValueError("Unexpected npm metadata")
    digest = releases[current]["dist"]["integrity"]
    key = rf"""(?m)^  (["']{name}@){re.escape(current)}(?=["'(])"""
    if len(re.findall(key, lock)) != 2 or lock.count(SDK + "@") != 2 or lock.count(digest) != 1:
        raise ValueError("Unexpected SDK resolution or integrity")
    updated = lock[: match.start(2)] + target + lock[match.end(2) :]
    updated = re.sub(key, lambda m: "  " + m[1] + target, updated)
    updated = updated.replace(digest, releases[target]["dist"]["integrity"])
    return current, target, updated


def plan():
    if api("commits/main")["sha"] != os.environ["GITHUB_SHA"]:
        print("Main moved. Waiting for the next run.")
        return None
    pulls = api("pulls?state=open&per_page=100")
    if len(pulls) >= 100 or any(
        (
            p["head"]["repo"]
            and p["head"]["repo"]["full_name"] == REPO
            and p["head"]["ref"].startswith(BRANCH)
        )
        or (SDK in p["title"] and p["head"]["repo"] and p["head"]["repo"]["full_name"] == REPO)
        for p in pulls
    ):
        print("Open SDK work or incomplete PR inventory. Skipping.")
        return None
    with urllib.request.urlopen(f"https://registry.npmjs.org/{SDK}", timeout=30) as response:
        result = propose(LOCK.read_text(), json.load(response), datetime.now(timezone.utc))
    if not result:
        print("No eligible SDK patch.")
        return None
    old, new, content = result
    if api(f"pulls?state=all&head={REPO.split('/')[0]}:{BRANCH}{new}"):
        print("This patch was already proposed.")
        return None
    print(f"{SDK} {old} -> {new}")
    return result


def publish(old, new, content):
    base = os.environ["GITHUB_SHA"]
    branch = BRANCH + new
    title = f"Test {SDK} {new} in the workspace"
    tree = api(
        "git/trees",
        {
            "base_tree": api(f"git/commits/{base}")["tree"]["sha"],
            "tree": [
                {"path": "pnpm-lock.yaml", "mode": "100644", "type": "blob", "content": content}
            ],
        },
    )
    commit = api("git/commits", {"message": title, "parents": [base], "tree": tree["sha"]})
    if api("commits/main")["sha"] != base:
        raise RuntimeError("Base changed before publication")
    # Create only. Never update or reuse an existing branch.
    api("git/refs", {"ref": f"refs/heads/{branch}", "sha": commit["sha"]})
    if api(f"git/ref/heads/{branch}")["object"]["sha"] != commit["sha"]:
        raise RuntimeError("Branch changed")
    run = f"https://github.com/{REPO}/actions/runs/{os.environ['GITHUB_RUN_ID']}"
    pr = api(
        "pulls",
        {
            "base": "main",
            "head": branch,
            "title": title,
            "draft": True,
            "body": f"Isolated lockfile patch from {old} to {new}. [Validation]({run}) on {base}. "
            "Review the upstream changes and run normal PR CI before merging. Published ranges stay unchanged.",
        },
    )
    print(f"Created draft #{pr['number']}")


def main(mode):
    if os.environ["GITHUB_REPOSITORY"] != REPO or os.environ["GITHUB_REF"] != "refs/heads/main":
        raise RuntimeError("Expected trusted main")
    result = plan()
    if not result:
        return
    old, new, content = result
    digest = hashlib.sha256(content.encode()).hexdigest()
    if mode == "prepare":
        LOCK.write_text(content)
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print(f"digest={digest}", file=output)
    elif (
        mode == "publish"
        and os.environ["GITHUB_EVENT_NAME"] == "schedule"
        and digest == os.environ["TESTED"]
    ):
        publish(old, new, content)
    else:
        raise RuntimeError("Missing validation or changed patch")


if __name__ == "__main__":
    main(sys.argv[1])
