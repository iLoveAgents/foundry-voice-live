"""Point unanswered setup questions to reviewed documentation."""

import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sdk import REPO, api

TOPICS = [
    (
        "\\bwebrtc\\b",
        "README.md#webrtc-transport-preview",
        "For voice-only WebRTC, set `connection.transport` to `webrtc`.",
    ),
    (
        "\\bproxy\\b",
        "README.md#production-proxy",
        "For production, keep credentials on the server and connect through the proxy.",
    ),
    (
        "\\binstall\\b",
        "README.md#packages",
        "Choose the React SDK, Node proxy or AG-UI bridge from the package table for setup instructions.",
    ),
]


def reply(item):
    if (
        item.get("pull_request") is not None
        or item["state"] != "open"
        or item["locked"]
        or item["comments"]
        or item["assignees"]
        or item["user"]["type"] != "User"
        or item["labels"]
        or item.get("state_reason")
        or item.get("active_lock_reason")
    ):
        return None
    title = item["title"].lower()
    text = title + " " + (item["body"] or "").lower()
    if not re.search(
        r"\b(how (can|do|to)|where (can|do)|wie (kann|installiere|nutze)|wo finde)\b", title
    ):
        return None
    if re.search(
        r"bug|error|fail|broken|doesn|cannot|can.t|unable|crash|not work|problem|fehler|nicht|security|vulnerab|password|token|key|secret|private|exploit|disclos|cve-|credential|no-ai|human-only",
        text,
    ):
        return None
    topics = [(url, hint) for pattern, url, hint in TOPICS if re.search(pattern, title)]
    if len(topics) != 1:
        return None
    url, hint = topics[0]
    return (
        f"Automated documentation suggestion — {hint} "
        f"[See the guide](https://github.com/{REPO}/blob/main/{url}). "
        "If that leaves a question open, please share the package version and a minimal "
        "example with credentials removed. A maintainer can follow up here."
    )


def run():
    if os.environ["GITHUB_REPOSITORY"] != REPO or os.environ["GITHUB_REF"] != "refs/heads/main":
        raise RuntimeError("Expected trusted main")
    for item in api("issues?state=open&per_page=100"):
        message = reply(item)
        if not message:
            continue
        path = f"issues/{int(item['number'])}"
        current = api(path)
        if (
            current["updated_at"] != item["updated_at"]
            or reply(current) != message
            or api(path + "/comments")
        ):
            continue
        print(f"Documentation match for #{item['number']}")
        if os.environ["GITHUB_EVENT_NAME"] == "schedule":
            api(path + "/comments", {"body": message})
        return
    print("No unanswered setup question matched.")


if __name__ == "__main__":
    run()
