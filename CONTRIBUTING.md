# Contributing to Agentango

Issues, pull requests, commits, code and documentation are written in English.

Agentango is licensed under [Apache-2.0](LICENSE). By contributing, you agree that your
contribution is licensed under the same terms, as the [sign-off](#sign-off) certifies.

Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains, never in a public issue.

Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Setup

Install the [requirements](README.md#requirements), then:

```sh
make install
make migrate
make dev
```

Open http://127.0.0.1:5173. `make dev` keeps its own database in `backend/db.sqlite3`, apart from
the data of `make start` in `~/.agentango`, so each worktree of Agentango has its own. Run
`make migrate` after pulling: `make dev` refuses to start with pending migrations.

To run each side in its own terminal, use `make dev-backend` and `make dev-frontend`. To check
that the backend answers:

```sh
curl http://127.0.0.1:8000/api/health/
```

The frontend always uses port 5173, because the API only accepts requests from that origin. If the
port is taken, free it instead of changing it.

## Workflow

1. Start from an issue. For something new, open or comment on one first.
2. Branch from an up-to-date `develop`: `<type>/<slug>`, for example `fix/session-cancel`. The
   type matches the commit type.
3. Keep the change small and focused, with its tests and docs.
4. Run `make check`.
5. Open a pull request to `develop`. The maintainer merges it, and later promotes `develop` to
   `main` in a release ([docs/releasing.md](docs/releasing.md)).

## Commits

```
fix(runtime): short summary

ref #123
```

- Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `ci`.
- One line, then the related issues. Use `ref`, not `closes`: issues are closed by hand when the
  change reaches `main`.
- Tests go in their own commit, such as `test(runtime): added tests`.

### Sign-off

Every commit from an outside contributor ends with a `Signed-off-by` line, which `git commit -s`
adds:

```
fix(runtime): short summary

ref #123

Signed-off-by: Your Name <you@example.com>
```

With it you certify the [Developer Certificate of Origin](https://developercertificate.org): that
you wrote the change, or have the right to submit it under the project's license. Use your real name
and an email you can be reached at. A pull request with unsigned commits is not merged until they
are signed, for example with `git rebase --signoff develop` and a force push to your branch.

Code copied from elsewhere needs a license compatible with Apache-2.0, and the pull request says
where it comes from. Logos follow [docs/branding.md](docs/branding.md).

## Pull requests

Start with `Ref #123`, then say what changes for the user, how it was tested and what is left
out. Say clearly which parts ran against a real provider and which ones used a simulator or a
mock.

## Tests

- **Backend:** Django's test runner, in `backend/agents/tests/`. The Codex tests run against
  `mock_codex_app_server.py`, and the Claude Code tests replace the SDK client. No test calls a
  real provider.
- **Frontend:** Vitest and Testing Library, next to the file they test.
- **Desktop app:** `cd desktop/src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D
  warnings && cargo test`. It needs [Rust](https://rustup.rs), so `make check` does not run it. Run
  it, and `make desktop`, when you change `desktop/`.
- CI runs these checks on every pull request, the desktop ones on macOS. It also scans the whole Git
  history for secrets with Gitleaks, and the Python packages for known vulnerabilities with
  `pip-audit`, also every week. CodeQL analyzes the code once the repository is public. A finding
  that is not a problem goes in `.gitleaksignore` or `.github/pip-audit/ignore.txt`, with the
  reason.
- Optionally, [pre-commit](https://pre-commit.com) runs Gitleaks and ruff on each commit:
  `pipx install pre-commit && pre-commit install`.

## Database changes

Create the migration with `cd backend && .venv/bin/python manage.py makemigrations` and commit it
with the model change. `make lint` fails when one is missing.

SQLite keeps recent writes in `db.sqlite3-wal` and `db.sqlite3-shm`. Never delete them while the
backend is running, because that can lose data.

## Dependencies

Frontend versions are pinned in `package.json` and `package-lock.json`. The backend lists its
direct dependencies in `requirements.txt` and `requirements-dev.txt`, and installs the complete
pinned list in `requirements.lock`. Update both together. Every month Dependabot proposes updates of the npm and
Cargo packages, the GitHub Actions and the tools of CI, and security updates as soon as an advisory
is published.
