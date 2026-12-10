---
name: push
description: >-
  Commit working tree changes, rebase onto the latest tip of the current branch,
  run CI locally, and push the branch to origin. Use when the user asks to push,
  ship, or run the push workflow.
---

# Push Workflow Skill

Follow these four steps in order whenever asked to push changes. Do not skip CI or push if any step fails.

## 1. Review and Commit Local Changes

1. Run `git status` and `git diff --stat` to inspect all modified and untracked files.
2. Verify no secrets, `.env*` files, temporary scratch outputs, or unintended artifacts are staged.
3. If there are uncommitted changes:
   - Stage the relevant files (`git add <files>`).
   - Write a concise, descriptive commit message summarizing the changes and commit (`git commit -m "..."`).
4. If the working tree is already clean and there are local commits ahead of upstream, proceed directly to Step 2.

## 2. Rebase onto the Latest Tip of Your Branch

1. Determine the active branch:
   ```bash
   branch=$(git rev-parse --abbrev-ref HEAD)
   ```
   (On Windows PowerShell: `$branch = git rev-parse --abbrev-ref HEAD`)
2. Fetch the latest remote refs:
   ```bash
   git fetch origin
   ```
3. Check whether `origin/$branch` exists:
   - If `origin/$branch` exists, rebase onto it:
     ```bash
     git rebase "origin/$branch"
     ```
   - If the branch is brand new on origin (no `origin/$branch`), rebase onto `origin/main` (unless the user explicitly requested a different base):
     ```bash
     git rebase origin/main
     ```
4. If a rebase conflict occurs:
   - Resolve the conflict carefully, stage the resolved files, and run `git rebase --continue`.
   - If the conflict is ambiguous or high-risk, abort (`git rebase --abort`) and ask the user before proceeding.

## 3. Run CI Locally

Run the local CI checks before pushing:

1. **Primary (GitHub Actions via `nektos/act`, per `AGENTS.md`):**
   ```bash
   act pull_request -W .github/workflows/ci.yml -j checks
   ```
   If any Rust files under `crates/` were modified, also run:
   ```bash
   act pull_request -W .github/workflows/ci.yml -j rust
   ```
2. **Fallback (if `act` or Docker is unavailable in the local environment):**
   Run the exact CI commands from `.github/workflows/ci.yml` directly:
   ```bash
   npm run check:secrets
   npm run typecheck
   npm run lint
   npm test
   npm run build
   ```
   And if `crates/` changed:
   ```bash
   cargo fmt --all --check
   cargo clippy --workspace --all-targets -- -D warnings
   cargo test --workspace
   ```
3. **If any check fails:**
   - Stop before pushing, fix the issue, commit the fix (or amend the local commit before pushing), and re-run the failing CI step until everything passes cleanly.

## 4. Push the Branch

1. Push to `origin`:
   ```bash
   git push -u origin "$branch"
   ```
2. If the push is rejected because Step 2 rebased commits that had already been pushed to a feature branch (and `$branch` is **not** `main`):
   - Confirm with the user or use `--force-with-lease` only on non-`main` branches:
     ```bash
     git push --force-with-lease -u origin "$branch"
     ```
   - Never force-push `main`.
3. Report the pushed branch name, latest commit SHA (`git rev-parse --short HEAD`), and a brief summary of the CI results.
