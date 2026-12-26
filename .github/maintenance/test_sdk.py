import os
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
import sdk

NOW = datetime(2026, 1, 20, tzinfo=timezone.utc)


def release(v, letter):
    return {"name": sdk.SDK, "version": v, "dist": {"integrity": "sha512-" + letter * 86 + "=="}}


OLD = release("1.2.3", "A")
NEW = release("1.2.4", "B")
LOCK = f"""      '{sdk.SDK}':
        specifier: ^1.2.0
        version: 1.2.3(peer)
packages:
  '{sdk.SDK}@1.2.3':
    resolution: {{integrity: {OLD["dist"]["integrity"]}}}
snapshots:
  '{sdk.SDK}@1.2.3(peer)':
"""
REG = {
    "versions": {"1.2.3": OLD, "1.2.4": NEW},
    "time": {"1.2.4": "2026-01-02T00:00:00Z"},
    "dist-tags": {"latest": "1.2.4"},
}


class Patch(unittest.TestCase):
    def test_minimal_patch(self):
        old, new, content = sdk.propose(LOCK, REG, NOW)
        self.assertEqual(
            content,
            LOCK.replace(old, new).replace(OLD["dist"]["integrity"], NEW["dist"]["integrity"]),
        )
        with self.assertRaises(ValueError):
            sdk.propose(LOCK + LOCK, REG, NOW)
        with self.assertRaises(ValueError):
            sdk.propose(LOCK.replace("sha512", "other"), REG, NOW)

    def test_cooldown_graph_and_tags(self):
        for change in (
            {"time": {"1.2.4": "2026-01-19T00:00:00Z"}},
            {"dist-tags": {"latest": "1.2.3"}},
            {"versions": {"1.2.3": OLD, "1.2.4": NEW | {"deprecated": "avoid"}}},
            {"versions": {"1.2.3": OLD, "1.2.4": NEW | {"dependencies": {"dep": "1"}}}},
            {"versions": {"1.2.3": OLD, "1.3.0": {}, "2.0.0": {}, "1.2.4-beta": {}}},
        ):
            self.assertIsNone(sdk.propose(LOCK, REG | change, NOW))

    def test_caret_floor(self):
        def deps(v):
            return {"dependencies": {"dep": v}}

        self.assertTrue(sdk.compatible(deps("^7.0.1"), deps("^7.0.0")))
        for v in ("^7.0.2", "^6.0.0", "^8.0.0", "*"):
            self.assertFalse(sdk.compatible(deps("^7.0.1"), deps(v)))

    @patch.dict(os.environ, GITHUB_REF="refs/heads/main", GITHUB_REPOSITORY=sdk.REPO, TESTED="bad")
    @patch("sdk.plan", return_value=("1.2.3", "1.2.4", LOCK))
    @patch("sdk.publish")
    def test_publish_requires_exact_scheduled_result(self, publish, plan):
        with patch.dict(os.environ, GITHUB_EVENT_NAME="schedule"):
            with self.assertRaises(RuntimeError):
                sdk.main("publish")
        with patch.dict(os.environ, TESTED=sdk.hashlib.sha256(LOCK.encode()).hexdigest()):
            with patch.dict(os.environ, GITHUB_EVENT_NAME="workflow_dispatch"):
                with self.assertRaises(RuntimeError):
                    sdk.main("publish")
            publish.assert_not_called()
            with patch.dict(os.environ, GITHUB_EVENT_NAME="schedule"):
                sdk.main("publish")
            publish.assert_called_once_with(*plan.return_value)

    @patch.dict(os.environ, GITHUB_SHA="base", GITHUB_RUN_ID="1")
    @patch("sdk.api")
    def test_create_only_draft(self, api):
        prefix = [{"tree": {"sha": "tree"}}, {"sha": "updated"}, {"sha": "commit"}]
        api.side_effect = [*prefix, {"sha": "other"}]
        with self.assertRaises(RuntimeError):
            sdk.publish("1.2.3", "1.2.4", LOCK)
        self.assertEqual(api.call_count, 4)
        api.side_effect = [
            *prefix,
            {"sha": "base"},
            {},
            {"object": {"sha": "commit"}},
            {"number": 5},
        ]
        sdk.publish("1.2.3", "1.2.4", LOCK)
        path, body = api.call_args.args
        self.assertEqual(path, "pulls")
        self.assertTrue(body["draft"])
        self.assertEqual(body["base"], "main")

    @patch.dict(os.environ, GITHUB_SHA="base")
    @patch("sdk.api")
    def test_skip_existing_draft_or_changed_base(self, api):
        existing = {
            "title": "Test SDK",
            "head": {"repo": {"full_name": sdk.REPO}, "ref": sdk.BRANCH + "1.2.4"},
        }
        for data in ([{"sha": "base"}, [existing]], [{"sha": "later"}]):
            api.side_effect = data
            self.assertIsNone(sdk.plan())
