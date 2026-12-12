# Decisions log (slim lean-down, PR-01 onward)

Decisions are recorded here as they are made, with evidence. PR-01 seeds
this file; later PRs append.

## PR-01 §11 — Branch protection on `main` (2026-12-13)

Attempted once via the GitHub API (account `not-wowmagic`, scopes include
`repo`; no secrets printed or stored):

```
gh api -X PUT repos/not-wowmagic/Saan-Punta/branches/main/protection \
  --input <payload: required_status_checks {strict: true, contexts:
  ["quality", "build", "e2e"]}, enforce_admins: false,
  required_pull_request_reviews: null, restrictions: null,
  allow_force_pushes: false, allow_deletions: false>
```

Result: **success (exit 0)**. Response confirmed
`required_status_checks.strict=true` with contexts `quality`, `build`,
`e2e`; force pushes and deletions disabled; admins not enforced.
Verified independently with `GET .../branches/main/protection --jq
'.required_status_checks.contexts'` → `["quality","build","e2e"]`.
Wave-0 had found `main` unprotected (404); it is protected from PR-01
except that the three required contexts only start reporting once the
split `ci.yml` (PR-01 commit 10) runs on the PR.
