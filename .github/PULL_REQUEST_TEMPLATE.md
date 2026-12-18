## Summary

<!-- What changed and why? -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Breaking change
- [ ] Refactor / cleanup
- [ ] Docs / tooling / CI

## Scope

<!-- Affected modules, files or packages. Keep it inside the agreed scope. -->

## Testing

<!-- Paste the commands you ran and their result. -->

- [ ] `cd backend && npm test`
- [ ] `cd frontend && npm run lint && npm run build`
- [ ] `bash scripts/preflight.sh`
- [ ] `python3 scripts/check-doc-links.py .` (if docs changed)
- [ ] `bash scripts/doc-counts.sh` + docs updated (if a count changed)

## Screenshots / recordings

<!-- Required for UI changes: before/after. -->

## Related issue / task

<!-- Closes #... or task id from TASK_TRACKER.md -->

## Checklist

- [ ] No secrets, credentials or `.env` values committed
- [ ] Tenant scoping respected (companyId / shared Prisma client)
- [ ] Docs updated (`okf/`, `PROGRESS.md`, `CHANGELOG.md` where relevant)
- [ ] Pre-commit hooks were not bypassed (`--no-verify`) without reason
