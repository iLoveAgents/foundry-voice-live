## Maintainer App

The `weekly-app.yml` workflow on main uses GitHub Actions workload federation.
Allow only schedule and manual dispatch with the reusable job in
`weekly-app-project.yml` on main. Keep the private key out of the repository.
Manual dispatch checks the installation and reports eligible drafts without
updating them. Set `MAINTAINER_APP_SCHEDULE=true` after a successful preview.
Unset the variable to stop automatic updates.

Each installation token is limited to one listed repository. Only the scheduled
run can refresh an eligible public draft. The test job runs without OIDC or app
credentials. The publisher checks the draft and base again, requests a
non-rewriting update at the tested head and verifies the signed merge before
reporting review status. An app mention cannot start Codex. Check the
review warning and use a connected account if a review is missing. Inspect unexpected parents before intervening. Concurrent
base changes can occur while GitHub processes the update. Never grant a bypass,
approve or merge a PR, or publish a release through this workflow.
