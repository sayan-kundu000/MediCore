# Assessment 10 — Git Workflow, Protected Branches & Clinical Change Review

## Branch Strategy
- **`main`**: Production-ready branch protected against direct force-pushes and direct commits.
- **`develop`**: Integration branch validated by `.github/workflows/ci.yml`.
- **`feat/*` / `fix/*` / `migration/*`**: Short-lived feature branches opened via Pull Requests.

## Recommended GitHub Branch Protection Rules for `main`
1. Require a pull request before merging (at least 1 approving review).
2. Require review from **Code Owners** (`.github/CODEOWNERS`) whenever changes touch:
   - `apps/api/src/db/migrations/` (database schema & clinical triggers)
   - `apps/api/src/modules/auth/` (JWT & session lifecycle)
   - `apps/api/src/modules/consent/` (patient privacy & consent enforcement)
   - `apps/api/src/middleware/` (RBAC & error sanitization)
   - `apps/api/src/modules/labs/` and `apps/api/src/modules/encounters/`
3. Require status checks to pass before merging (`api-and-web`, `python-analytics`, `docker-build-verify`).
4. Dismiss stale pull request approvals when new commits are pushed.
5. Disallow force pushes and branch deletions.

## Clinical Migration Review Policy
Every SQL migration file is immutable once merged, verified via `npm run db:migrate`, and reviewed against `.github/PULL_REQUEST_TEMPLATE.md` for backward compatibility, indexing, and non-overlapping constraint safety.
