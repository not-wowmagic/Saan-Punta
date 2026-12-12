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

## PR-01 §12 — Vercel preview-per-PR verification (2026-12-13)

Verified as far as gh/repo visibility allows (no secrets accessed):

- `vercel.json` present: `{"buildCommand": "npm run build:vercel"}`.
- `GET repos/not-wowmagic/Saan-Punta/deployments?environment=Preview`
  returns deployments created by `vercel[bot]` (GitHub App), most recent
  id `8464443730` (2026-12-11). Its status is `success` with
  `target_url` `https://saan-punta-lx665wf4y-gmawong10-5302s-projects.vercel.app`.
- Production deployments also exist via the same bot.

Conclusion: the Vercel GitHub integration is live and creates Preview
deployments for branch pushes. Preview link pattern:
`https://saan-punta-<deployment-hash>-gmawong10-5302s-projects.vercel.app`
(the exact URL is per-deployment; the PR's Vercel deployment status /
check after opening carries the PR-01 preview link, pasted into the PR
body Preview section). PR-open verification happens during babysit and
any correction is recorded here before merge.
