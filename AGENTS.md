# Project continuation rules

For any implementation, maintenance, or “continue” request, first read [docs/TASK_REGISTER.md](docs/TASK_REGISTER.md), then inspect the linked GitHub Issues (including closed issues), recent PRs and current main. GitHub Issues are the authoritative live task state; the register is an index, not a second backlog.

- Select the next unblocked issue, respecting dependencies and prior progress. Do not duplicate an existing issue or reimplement verified work. Inspect existing code and tests first.
- Record scope, starting SHA and branch in the issue before implementation. Use its MEMO identifier in branches, commits and PRs; reference the issue number. Update its checklist, evidence, blockers and exact next step after each work slice.
- Close only when the issue acceptance criteria are met, applicable CI/DB/React/security tests pass, and changes are merged into main. Explicitly report skips and unverified acceptance. Do not mark internal APIs as user-facing completion.
- Preserve the existing React visual identity, legacy business logic and modular architecture. Never modify the original .NET repository, delete real database volumes, enable Gitea, or deploy to production without explicit authorization.
- Follow docs/PROJECT_COMPLETION_ROADMAP.md and docs/FEATURE_PARITY_REGISTER.md for scope and technical acceptance.
