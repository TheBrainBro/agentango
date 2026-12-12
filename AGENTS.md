# Agentango contributor instructions

Read `docs/PRODUCT_CONTEXT.md` before beginning development. It records the maintainer's product vision, latest UX requirements, agreed architecture, security boundaries, prior research, backlog and current limitations. Read `README.md` and the assigned GitHub issue as well.

- Work incrementally; preserve unrelated changes and use isolated work branches/worktrees where appropriate.
- Keep implementation, issues, PR descriptions and documentation in English. Communicate with Carlos in Spanish if requested.
- Do not duplicate the existing 31 GitHub issues or modify the previous ai-orchestration repository.
- Never silently merge, push protected branches, deploy or intercept provider credentials.
- Never delete SQLite `-wal` or `-shm` files while the backend is running. Stop the backend cleanly before handling SQLite sidecar files.
- Keep customer-specific data out of committed examples and public artifacts.
- Verify build, lint and tests; clearly distinguish simulated behavior from real integrations.
- The open-source license is not decided. Do not copy third-party or BrainBro source without verifying licensing and maintainer intent.

