# Phase 1 Technical Decisions

This file records implementation clarifications approved for Phase 1. It supplements `PHASE_0_3_FINAL_IMPLEMENTATION_CONTRACT.md` without changing its business policies.

- Monetary calculations use integer cents and `BigInt` ratios. Proration uses exact UTC timestamp milliseconds (equivalent to the ratio of remaining seconds to total period seconds), rounds half up, and persists the exact amount in cents with the source and target plan price snapshots. Exact half-cent cases are tested.
- A successful same-tier renewal during grace starts a new period at the exact successful payment timestamp. Failed and cancelled attempts leave the effective plan Free after grace.
- ZAAD and eDahab are labels for a deliberately user-selected MOCK/DEMO simulation. They do not represent provider authorization, settlement, or funds received. No PIN, OTP, password, or payment credentials are collected. A server flag `MOCK_SUBSCRIPTIONS_ENABLED=true` is required, and production rejects mock processing regardless of that flag.
- Pro-to-Agency upgrade in an existing credited period adds only the allowance difference: three credits, yielding a total period allowance of five. Credit grant records are append-only and uniquely idempotent.
- A user may own one personal account and have membership in at most one active Agency. A partial unique database index and server-side validation enforce active Agency membership uniqueness.
- Phase 1 Admin property APIs expose all records and include entitlement visibility, reason, account ownership, effective plan, active-listing quota, and usage. They do not make hidden records public. Admin UI filtering remains Phase 3 work.

The planned migration remains dry-run-first and is not run in apply mode by Phase 1.

Example dry-run command for an exact, explicitly allowlisted local/non-production database. The same URI must be supplied as the target and its allowlist entry; credentials, if present in a local URI, must be kept in the local shell environment and never copied into reports:

```bash
MONGO_URI='mongodb://127.0.0.1:27017/hantiraad_dev' \
SUBSCRIPTION_MIGRATION_ALLOWED_URI='mongodb://127.0.0.1:27017/hantiraad_dev' \
SUBSCRIPTION_MIGRATION_TARGET=non-production \
node backend/scripts/backfill-subscription-accounts-v1.js
```

The script parses the actual URI, requires exact equality with `SUBSCRIPTION_MIGRATION_ALLOWED_URI`, rejects known/configured production hosts and production database names, and refuses non-local targets unless `SUBSCRIPTION_MIGRATION_NONPROD_HOSTS` explicitly lists the host. It disables Mongoose `autoCreate` and `autoIndex` before loading models and connecting. Dry-run runs read queries only. Any future write requires both `--apply` and `SUBSCRIPTION_MIGRATION_CONFIRM=APPLY_NON_PRODUCTION_BACKFILL_V1`; no apply command was run for Phase 1 or this remediation.
