import json
import os
import unittest
from unittest.mock import patch

import refresh as r

REPO = next(
    name
    for name in r.TARGETS
    if name in {"lykomi/ui", "iLoveAgents/foundry-voice-live"}
)
BASE = "b" * 40
HEAD = "a" * 40
PR = dict(number=14, changed_files=2, head=dict(sha=HEAD, ref="weekly/topic"))
CONTEXT = dict(
    GITHUB_REPOSITORY=r.CALLER,
    GITHUB_RUN_ATTEMPT="1",
    GITHUB_REF="refs/heads/main",
    GITHUB_EVENT_NAME="schedule",
    APP_SLUG=r.APP,
    HEAD=HEAD,
    BASE=BASE,
    BRANCH="weekly/topic",
    NUMBER="14",
    COUNT="2",
)


@patch.dict(os.environ, CONTEXT)
class Refresh(unittest.TestCase):
    @patch("draft.report")
    @patch("refresh.subprocess.check_output")
    def test_scoped_tokens(self, run, report):
        good = dict(
            id=r.TARGETS[REPO][0],
            full_name=REPO,
            private=False,
            default_branch="main",
            archived=False,
        )
        for changes in [
            dict(id=0),
            dict(full_name="another/repo"),
            dict(private=True),
            dict(archived=True),
            dict(default_branch="other"),
        ]:
            run.return_value = json.dumps(
                dict(total_count=1, repositories=[good | changes])
            )
            with patch.dict(os.environ, CONTEXT), self.assertRaises(RuntimeError):
                r.profile(REPO, "publish")
        run.return_value = json.dumps(dict(total_count=2, repositories=[good, good]))
        with patch.dict(os.environ, CONTEXT), self.assertRaises(RuntimeError):
            r.profile(REPO, "inspect")
        run.return_value = json.dumps(dict(total_count=1, repositories=[good]))
        self.assertEqual(r.profile(REPO, "inspect")["repo"], REPO)

    def test_context(self):
        for changes in [
            dict(GITHUB_REPOSITORY="other/repo"),
            dict(GITHUB_EVENT_NAME="workflow_dispatch"),
            dict(GITHUB_EVENT_NAME="pull_request_target"),
            dict(GITHUB_REF="refs/heads/other"),
            dict(GITHUB_RUN_ATTEMPT="2"),
            dict(APP_SLUG="foreign"),
        ]:
            with patch.dict(os.environ, changes), self.assertRaises(RuntimeError):
                r.profile(REPO, "publish")
        with self.assertRaises(KeyError):
            r.profile("other/repo", "inspect")
        if "lykomi/lykomi" in r.TARGETS:
            with self.assertRaises(RuntimeError):
                r.profile("lykomi/lykomi", "publish")

    @patch("refresh.output")
    @patch("draft.api")
    @patch("draft.inspect_draft")
    @patch("draft.eligible", return_value=True)
    def test_preview_has_no_outputs(self, eligible, inspect, api, output):
        api.return_value = [PR]
        inspect.return_value = PR, "refresh", []
        with (
            patch.dict(os.environ, GITHUB_EVENT_NAME="workflow_dispatch"),
            patch("draft.report"),
        ):
            r.inspect(dict(suite="public"))
        output.assert_not_called()

    @patch("refresh.confirm")
    @patch("refresh.update_branch")
    @patch("draft.api")
    @patch("draft.inspect_draft")
    def test_publish_rechecks_evidence(self, inspect, api, update, confirm):
        cfg = dict(suite="public")
        api.return_value = {"sha": BASE}
        for item in [
            None,
            (PR, "repair", []),
            (PR, "hold", []),
            (PR | dict(changed_files=3), "refresh", []),
            (PR | dict(head=dict(sha="c" * 40, ref="weekly/topic")), "refresh", []),
        ]:
            inspect.return_value = item
            with self.assertRaises(RuntimeError):
                r.publish(cfg)
        inspect.return_value = PR, "refresh", []
        api.return_value = {"sha": "c" * 40}
        with self.assertRaises(RuntimeError):
            r.publish(cfg)
        update.assert_not_called()
        api.return_value = {"sha": BASE}
        r.publish(cfg)
        update.assert_called_once_with(14, HEAD)
        confirm.assert_called_once_with(cfg, 14, "weekly/topic", HEAD, BASE)

    def test_offline_job_without_oidc(self):
        y = (r.ROOT.parent / "workflows" / "weekly-app-project.yml").read_text()
        verify = y.split("  verify:\n", 1)[1].split("  publish:\n", 1)[0]
        self.assertNotIn("id-token", verify)
        self.assertNotIn("GH_TOKEN", verify)
        self.assertNotIn("secrets.", y)
        self.assertEqual(y.count("id-token: write"), 2)
        self.assertEqual(y.count("permission-contents: write"), 1)

    @patch("draft.report")
    @patch("draft.api")
    def test_running_review_is_neither_a_verdict_nor_a_new_request(self, api, report):
        for sha, message in [(HEAD, "Review activity"), (BASE, "::warning::")]:
            note = dict(
                user=dict(id=r.draft.CODEX),
                body="<!-- codex-review-state:v1 " + sha + " -->",
            )
            api.side_effect = [[note], []]
            r.review_status(14, HEAD)
            self.assertTrue(report.call_args.args[0].startswith(message))
            self.assertEqual(api.call_count, 2)
            api.reset_mock()
