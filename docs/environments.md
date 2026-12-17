# Environments file

A project in Agentango has environments: the stages its work goes through, like develop, staging and
production. Each environment is held by a Git branch, and promotions move work from one environment to
the next. Agentango keeps them per project, in Edit project, Environments.

To version them with your code, commit them as `.agentango/environments.yml` in the folder of the
project. Agentango never writes to that file. It reads it when Edit project opens:

- When the project has no saved environments, the Environments tab starts with the file loaded. Press
  Save to keep it.
- When the file differs from the saved environments, the tab says so, and Load it replaces what the tab
  shows.

Copy saved YAML in the same tab gives the file of what is saved, ready to commit. Import a YAML file
reads any other file with this format.

## Format

```yaml
version: 1
name: Delivery
environments:
  - key: develop
    name: Develop
    branch: develop
  - key: staging
    name: Staging
    branch: staging
  - key: production
    name: Production
    branch: main
transitions:
  - from: develop
    to: staging
    requiresApproval: false
  - from: staging
    to: production
    requiresApproval: true
```

| Field | Required | What it is |
| --- | --- | --- |
| `version` | No | The version of this format. Agentango reads version `1`, the default |
| `name` | No | The name of the flow. `Delivery` by default |
| `environments` | Yes | The environments, in order, from the one that receives the work first. Up to 20 |
| `environments[].name` | Yes | The name people see, up to 200 characters |
| `environments[].key` | No | How transitions refer to it: letters, numbers, `-` and `_`. It comes from the name when it is missing |
| `environments[].branch` | Yes | The Git branch that holds it. Two environments cannot share a branch |
| `transitions` | No | The promotions. Without them, work merges straight to the branch: trunk-based development |
| `transitions[].from`, `transitions[].to` | Yes | The keys of the environment the work leaves and the one it reaches |
| `transitions[].requiresApproval` | No | Whether a promotion waits for your approval. `true` by default |

## Rules

- A transition cannot go to its own environment, appear twice, or go back to an environment the work
  came from: promotions always move forward. Hotfixes that go straight to `main` are not promotions.
- Promotions to `main`, `master` or the default branch of a codebase always need your approval, so
  `requiresApproval: false` is rejected for them.
- Branch names follow the rules of Git: no spaces, `..`, `~`, `^`, `:`, `?`, `*`, `[` or `\`, and they
  cannot start with `-` or end with `/`, `.` or `.lock`.
- The file can be up to 64 KB. It is read as plain data: YAML tags that build objects are rejected.

When the file breaks a rule, Edit project shows why, and the saved environments do not change.

The Environments tab of each agent shows these promotions for its codebase: what each one would
move, its checks and its pull request, and asks for it. A promotion that needs approval waits for you
in the Inbox, and approving it opens its pull request. Agentango never merges it.

## Examples

Trunk-based development, one environment and no promotions:

```yaml
version: 1
environments:
  - {name: Production, branch: main}
```

Develop and main:

```yaml
version: 1
environments:
  - {key: develop, name: Develop, branch: develop}
  - {key: production, name: Production, branch: main}
transitions:
  - {from: develop, to: production}
```

## Without the file

While a project has no environments, Edit project offers templates to start from, the file, and the
`Branch flow:` line of `.claude/workflow.md` as
[dotclaude](https://github.com/CarlosLugones/dotclaude) writes it, such as
``- **Branch flow:** `develop` -> `staging` -> `main`.`` Neither file is needed.
