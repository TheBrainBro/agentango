# Releasing

Versions follow `x.y.z`. A release promotes `develop` to `main`; a hotfix fixes `main` directly.
A release publishes a tag and a GitHub Release. It installs nothing: each user updates with
`git pull` and `make start`.

1. Fetch the remote and compare `develop` with `main`: what reached `develop` since the last
   release, the open pull requests to `develop` and the latest CI results.
2. Choose the next version. Create `release/x.y.z` from the latest `develop` and merge the latest
   `main` into it. A hotfix branches as `hotfix/x.y.z` from `main`.
3. Set the version in `frontend/package.json` and `frontend/package-lock.json` and commit it as
   `chore: release x.y.z`. The desktop app reads it from there.
4. Open a pull request to `main` titled `Release x.y.z`. Its first line lists every issue it
   brings for the first time, on one line: `Ref #123 #456`. Then add the sections below. Only
   `## Release notes` gets published.
5. Merging it runs [`.github/workflows/release.yml`](../.github/workflows/release.yml):
   [`scripts/release.sh`](../scripts/release.sh) tags `vx.y.z` at the merge commit and publishes
   the GitHub Release with those notes.
6. Merge `main` back into `develop`: branch `chore/merge-main-into-develop` from `develop`, merge
   `main` into it and open a pull request to `develop`. Otherwise `develop` keeps the old version.
7. Close the issues whose whole scope shipped, and comment on the partial ones with what remains.

## The pull request

```markdown
Ref #123 #456

## Release notes

(for the people who use Agentango, below)

## Release scope

Promotes all changes merged into develop since vx.y.z, plus the version bump.

- The main changes, grouped, with their issues and pull requests.

## Issue status

- Complete when this merges: every issue on the Ref line except #456.
- #456 stays open until ...

## Version and validation

- Version: x.y.z.
- CI passed on every pull request merged into develop for this release.
- Migrations: the new ones. `make start` backs up the database and applies them.
```

## Release notes

They are for the people who use Agentango: what they can do now, what works again and what to do
when updating. Leave out issue status, checks and version numbers. Start with one sentence that
sums up the release, and drop the headings you don't need:

```markdown
## Release notes

One sentence about the release.

### New

- **Feature**: what it lets you do (#123).

### Improved

### Fixed

### Updating

Thanks to [someone](https://github.com/someone) for the fix in #456.
```

- End a point with the issue it comes from, `(#123)`. Only points people notice get one; issues
  about CI or how releases are made go only on the `Ref` line.
- Thank outside contributors by their GitHub name, with the pull request each one made.

Without this section, the release lists the titles of the issues on the `Ref` line.

## When something fails

`scripts/release.sh <pr-number>` redoes the tag and the GitHub Release by hand. It is safe to
rerun: an existing tag or release is left as it is. `DRY_RUN=1` prints the notes and changes
nothing, `--not-latest` keeps an older line's release from being marked as latest, and `REMOTE`
changes the remote (default `origin`).
