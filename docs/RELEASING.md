# Releasing

The runbook for cutting a version. It exists because the same three mistakes have already cost
this repository a release each: a transplant that linearized public `main` over an unpublished
commit, a GitHub release whose asset was a 21-byte JSON error, and a publish that ran after the
catalog rebuild and stayed invisible for a day. Every step below is copy-pasteable, and the
checks are the ones that would have caught them.

`AGENTS.md` states the rules; this file is the procedure.

## 0. Is it time?

```sh
npm run release:check     # 0 = go, 10 = hold (cadence), 20 = nothing to release
```

At most **one release a day**, and publish **before 04:2x UTC** (Beijing 12:2x) — that is when the
market's catalog rebuilds, so a version published after it waits a full day.

The escape hatch is `workflow_dispatch` with `force: true`, and it has exactly three legitimate
uses. The third was added on 2026-11-04, after it was needed and the rule did not describe it:

| Why | What it looks like |
|---|---|
| A **data-loss or security** fix | the fix is worth more than the interval |
| **Retrying** a publish that failed | the interval is measured from npm's own publish times, and a failed run published nothing |
| **Retracting a mis-shipped version** | the published version contains something that should never have been public, and leaving it as `latest` for a day is worse than shipping twice — 0.23.1 removed an experimental branch's work that had gone out inside 0.23.0 |

The last one is the case where the interval works *against* the reader: every catalog pins the
version it lists, so leaving the bad one as `latest` means the 04:2x rebuild promotes it. Publishing
the correction first is the only way to make the rebuild pick the good one.

Two consequences of using the hatch, both expected:

- **The tag run is not the one that publishes.** A tag push cannot carry `force`, so it runs
  `release-check` and holds; the version-presence step then skips the publish because the version is
  already on the registry, so the run ends green with nothing published.
- **Dispatch from the tagged tree.** `workflow_dispatch` checks out the branch, so push first and
  dispatch second — otherwise the workflow publishes whatever `package.json` says on the branch.

## 1. The tree that will be published

```sh
git status --short          # must be empty
node -e 'console.log(require("./package.json").version)'   # X.Y.Z
grep -n "VERSION = " lib/index.js                          # the same X.Y.Z
npm run verify              # static checks, render check, the full suite
node tools/contracts-check.mjs
npm run check:live          # against the running Host, if there is one
```

`prepack` runs `verify` again on publish, so a broken tree fails in CI rather than on npm.

## 2. Commit, tag, push (private)

```sh
git -c user.name=LUgABeEEE -c user.email=LUgABeEEE@users.noreply.github.com commit -m "chore(release): X.Y.Z — <one line>"
git -c user.name=LUgABeEEE -c user.email=LUgABeEEE@users.noreply.github.com tag -a vX.Y.Z -F /tmp/tag-message.txt
git push origin main
git push origin vX.Y.Z
```

`git tag -a` needs the identity flags too: an annotated tag is a commit, and this machine has no
global `user.name`.

## 3. Transplant to the public repository — **preflight first**

The public repository is the trusted publisher; the private one is where work happens. A transplant
pushes one tree as a single new commit, so the two histories are unrelated and can drift silently.

**The public default branch has been protected since 2026-11-08** (rulesets `protect-default-branch`
and `require-ci`): direct pushes are refused with `push declined due to repository rule violations`,
and **ten required checks** must pass before anything can land — the six `verify` jobs (ubuntu /
windows / macOS × Node 22.19.0 / 24.x) and the four `timezones` jobs (UTC / America/Los_Angeles /
Asia/Shanghai / Pacific/Kiritimati). The transplant therefore goes through a branch and a
squash-merged PR — a push to `main` is no longer an option, and that is why the shape below
differs from older releases:

```sh
# build the transplanted commit exactly as before (one tree, one parent = current public main)
NEW=$(git -c user.name=LUgABeEEE -c user.email=LUgABeEEE@users.noreply.github.com commit-tree \
  HEAD^{tree} -p "$(git rev-parse refs/remotes/public/main)" -F /tmp/public-commit.txt)
test -n "$NEW" || { echo "empty sha, refusing"; exit 1; }
git push pub "$NEW:refs/heads/release/X.Y.Z"        # a branch, not main
~/.local/bin/gh pr create --repo LUgABeEEE/dsh-global-todo \
  --base main --head release/X.Y.Z --title "release: X.Y.Z — <one line>" --body-file /tmp/pr-body.md
~/.local/bin/gh pr checks <n> --repo LUgABeEEE/dsh-global-todo      # six verify + four timezone jobs
~/.local/bin/gh pr merge <n> --squash --delete-branch \
  --subject "release: X.Y.Z — <one line>"
```

Squash keeps public history one commit per release, and the tree survives the squash: check
`git rev-parse refs/remotes/public/main^{tree}` against `git rev-parse "$NEW"^{tree}` before tagging.

**Tag the merged commit, not the private one.** A tag pushed from the private history drags that
history's commit object into the public repository and points the release page at a commit that
public `main` does not contain — that happened on 0.23.3, and the fix is a delete + retag:

```sh
git fetch pub main:refs/remotes/public/main
git tag -f -a vX.Y.Z "$(git rev-parse refs/remotes/public/main)" -F /tmp/tag-message.txt
git push pub vX.Y.Z
```

`git tag -a` needs the identity flags too; without them it fails with
`unable to auto-detect email address`, leaves the *old* tag in place, and the following
`git push pub vX.Y.Z` silently pushes the wrong object. Check `git rev-parse vX.Y.Z^{commit}`
against the public `main` sha before pushing.

**Public-only merges must come back into the private tree first.** PRs merged directly on the
public repository (the GitHub Packages workflow, the README FAQ sentence) exist only there; a
transplant would delete them, because it pushes one tree. Pull them in — usually by copying the
files or the one-line edit — and commit `chore(sync): ...` before Transplating. That is what the
tree compare above is for: after the sync, `git diff --stat refs/remotes/public/main main` should
list only this release's changes, with no deletions of files the private tree lacks.

```sh
PUBLIC=https://github.com/LUgABeEEE/dsh-global-todo
git fetch "$PUBLIC" main:refs/remotes/public/main
# 1. What does public main hold now?
git log --oneline -3 refs/remotes/public/main
# 2. Does its tree equal the tree of the private commit the LAST transplant published?
git rev-parse refs/remotes/public/main^{tree}
git rev-parse <last-transplanted-private-commit>^{tree}
```

**When the two differ, stop.** One of the two repositories already moved — a half-finished release,
or another session — and pushing now linearizes public `main` over commits nobody transplanted.
Name the missing commits and decide about each one; never publish a union.

Then push the tree, with the empty-sha guard (an empty source ref *deletes* the branch):

```sh
NEW=$(git -c user.name=LUgABeEEE -c user.email=LUgABeEEE@users.noreply.github.com commit-tree HEAD^{tree} -p "$(git rev-parse refs/remotes/public/main)" -F /tmp/public-commit.txt)
test -n "$NEW" || { echo "empty sha, refusing"; exit 1; }
git push "$PUBLIC" "$NEW:refs/heads/main"
git push "$PUBLIC" "$NEW:refs/tags/vX.Y.Z"
```

The tag push triggers `publish.yml` (OIDC, no token). `gh run list --repo LUgABeEEE/dsh-global-todo`
shows it; a red run means nothing was published.

## 4. Wait for the registry, then build the release asset from it

**`npm publish` may answer `E409 Cannot publish over previously staged version`.** Newer npm stages
a publish instead of putting it live immediately (the version is invisible on the registry, and the
staged entry carries the running workflow's OIDC identity). A cancelled or overlapping run leaves
one behind, and the next run's publish collides with it. Observed on 0.23.3: the staged version
became public about two minutes later, with no maintainer approval, and the run that "failed" was
the redundant one. So: **check the registry for two to three minutes before deciding anything.** If
the version appears, the release happened — say so and leave the red run alone (`npm view
dsh-global-todo version`). Only if it stays invisible for ~20 minutes is there something for a
maintainer to approve on npmjs.com, and only they can do it.

Metadata can appear minutes before the tarball, and the tarball is what the release must carry:

```sh
curl -s https://registry.npmjs.org/dsh-global-todo/X.Y.Z | grep -o '"version":"[^"]*"'
curl -sI https://registry.npmjs.org/dsh-global-todo/-/dsh-global-todo-X.Y.Z.tgz | head -1   # 200
curl -sL -o /tmp/dsh-global-todo-X.Y.Z.tgz https://registry.npmjs.org/dsh-global-todo/-/dsh-global-todo-X.Y.Z.tgz
ls -l /tmp/dsh-global-todo-X.Y.Z.tgz        # a few MB, never a few hundred bytes
gh release create vX.Y.Z /tmp/dsh-global-todo-X.Y.Z.tgz --title "X.Y.Z — <one line>" --notes-file /tmp/notes.md
gh release view vX.Y.Z --json assets --jq '.assets[] | .name + " " + (.size|tostring)'
```

A 21-byte asset is npm's `{"error":"Not found"}` saved as a file: it happened on 0.20.0, and the fix
is `gh release delete-asset` + `gh release upload` once the tarball exists.

## 5. The market index — after the version is on npm

Built from the registry, so it is always one commit behind the tag:

```sh
npm run market          # regenerate docs/market/index.json
npm run market:fresh    # compare with the registry; must say "current"
git add docs/market/index.json
git -c user.name=LUgABeEEE -c user.email=LUgABeEEE@users.noreply.github.com commit -m "chore(market): index X.Y.Z"
git push origin main
# then the same guarded transplant as step 3, against the new public main
```

## 6. Afterwards

- `gh run list` — CI and Pages green on public `main`.
- The landing page: `https://lugabeeee.github.io/dsh-global-todo/` — the new version in the install
  block, and whatever section this release is about actually present.
- The plugin runs the *old* version until `dsh-web` restarts. **Restarting is not part of
  publishing**; report it and let the user pick the moment, after the restart guard
  (`dsh-restart-guard.sh`, described in `AGENTS.md`) exits 0.

## When `gh` or the SSH push does not work (2026-11-05)

Two environment traps bit a release on this machine; both are cheap to check and neither is a
credential problem — **do not re-authenticate over them**.

**`gh` answers `this installation has no GitHub account`.** It is not the token: `~/.config/gh/
hosts.yml` holds a working one. The `gh` on PATH is a stub written by dsh-superagent
(`$DSH_HOME/state/superagent-web/worker-bin/gh`, rewritten on every start) so that a worker cannot
reach GitHub. A session that inherits the worker's PATH therefore sees it. Call the real binary:

```sh
~/.local/bin/gh run list --repo LUgABeEEE/dsh-global-todo
```

Do not prepend `.local/bin` for everything: that disables the guard for the worker it was written
for. Absolute path for this one command is the whole fix.

**`git push` asks for a username on an https URL** although the remote is `git@github.com:…`.
A global rewrite maps SSH to HTTPS:

```sh
git config --global --get-all url.https://github.com/.insteadOf   # git@github.com: , ssh://git@github.com/
```

Bypass it for one command, without touching the user's config:

```sh
GIT_CONFIG_GLOBAL=/dev/null git -c core.sshCommand='ssh -o StrictHostKeyChecking=no' \
  push git@github.com:LUgABeEEE/dsh-global-todo-private.git main
```

And judge the push by its own exit code (`> out 2>&1; rc=$?`), never through a pipe: `| tail`
returns tail's status and reports every failed push as a success.
## What each guard is for

| Step | The failure it prevents |
|---|---|
| `release:check` | a version published after the catalog rebuild, invisible for a day |
| tree compare | public `main` linearized over an unpublished commit (2026-10-25) |
| `test -n "$NEW"` | `git push "":refs/heads/main` deleting the default branch (2026-10-23) |
| tarball size | the release asset being npm's error JSON (0.20.0) |
| version presence | a forced dispatch followed by its tag publishing the same version twice, or a re-run failing with `E409` |
| `market:fresh` | an index that offers a version the registry does not have |
