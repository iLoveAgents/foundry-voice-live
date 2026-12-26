import os
import unittest
from unittest.mock import patch
import support

ISSUE = dict(
    title="How do I use WebRTC?",
    number=7,
    state="open",
    labels=[],
    comments=0,
    locked=False,
    user={"type": "User"},
    assignees=[],
    body=None,
    updated_at="now",
)


class Support(unittest.TestCase):
    def test_install_points_to_package_overview(self):
        for topic in ("the AG-UI bridge", "@iloveagents/foundry-voice-live-agui", "the React SDK"):
            message = support.reply(ISSUE | {"title": f"How do I install {topic}?"})
            self.assertIn("README.md#packages", message)
            self.assertNotIn("npm install", message)
        self.assertIsNone(support.reply(ISSUE | {"title": "How do I install the proxy?"}))

    def test_selective(self):
        self.assertIn("https://github.com/" + support.REPO, support.reply(ISSUE))
        for change in (
            dict(pull_request={}),
            dict(locked=True),
            dict(labels=["human-only"]),
            dict(comments=1),
            dict(assignees=[1]),
            dict(body="token"),
            dict(body="error"),
            dict(title="How do I use something else?"),
            dict(user={"type": "Bot"}),
        ):
            self.assertIsNone(support.reply(ISSUE | change))

    @patch.dict(os.environ, GITHUB_REF="refs/heads/main", GITHUB_REPOSITORY=support.REPO)
    @patch("support.api")
    def test_preview_race_and_reply(self, api):
        for event, comments, count in (
            ("workflow_dispatch", [], 3),
            ("schedule", [1], 3),
            ("schedule", [], 4),
        ):
            api.reset_mock()
            api.side_effect = [[ISSUE], ISSUE, comments, {}]
            with patch.dict(os.environ, GITHUB_EVENT_NAME=event):
                support.run()
            self.assertEqual(api.call_count, count)
            if count == 4:
                api.assert_called_with("issues/7/comments", {"body": support.reply(ISSUE)})
