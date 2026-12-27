# HantiRaad Phase 3 — Detailed Implementation Plan

**Status:** Planning only. No implementation is authorized by this document.
**Basis:** Locked Phase 3 addendum in `PHASE_0_3_FINAL_IMPLEMENTATION_CONTRACT.md` and verified source at `6ee2002`.

This plan makes technical choices for Stage 2 implementation planning without changing approved business decisions. `PropertyTransaction` remains separate from both `FinancialTransaction` and `SubscriptionPayment`. All transaction data and metrics are tenant-scoped; Agency Members receive no financial data.

## 1. Verified starting point

- Backend is CommonJS Express/Mongoose, mounted in `backend/server.js:186–195`. Tests use Node’s built-in test runner, Supertest, and MongoDB Memory Server. Tests requiring transactions use `MongoMemoryReplSet` (for example `backend/tests/agent-dashboard-metrics.test.js:1–8, 70–90`, `financial.test.js:1–8, 58–78`). Installed backend package versions verified from `backend/node_modules`: Mongoose `9.13.1`, MongoDB Node driver `7.9.1`, BSON `7.3.4`; Mongoose BigInt schema type and BSON `Long` are present. `backend/package-lock.json` records the same versions. No production MongoDB server version/topology was inspected, and no BigInt aggregation integration was run during this documentation-only task.
- `resolveAccountContext` resolves a user’s selected account from active personal/Agency contexts, checks role permissions, and calculates effective plan (`backend/services/agentAccountService.js:47–95`). Its current `PERMISSIONS` map has `read`/`property` for owner/admin/member and owner-only contact/billing/membership, but no finance permission (`:64–70`).
- `buildAccountOwnershipFilter` strictly scopes Agency properties by `accountId`; personal properties also include legacy missing/null account IDs where `agent` matches the personal owner (`backend/services/entitlementService.js:51–69`).
- `Property` has listing type, category, `accountId`, public/contact `agent`, moderation status and availability (`backend/models/Property.js:42–59, 161–189`). No archive state or transfer flow was found. `DELETE /:id` currently hard-deletes (`backend/routes/propertyRoutes.js:1544–1623`).
- Phase 2 metrics are in the route handler `GET /agent/dashboard/metrics`, not a separate metrics service (`backend/routes/propertyRoutes.js:845–900`). It resolves trusted account context and plan, scopes the aggregation, counts all statuses and availabilities, and returns the existing plan projection. It currently returns `revenueAvailable: false` to Agency Members because it authorizes via generic `read` (`:851–888`; test `backend/tests/agent-dashboard-metrics.test.js:145–180`).
- Frontend metrics flow is `frontend/src/api/agentDashboard.js`, `frontend/src/utils/agentDashboardData.js`, and `frontend/src/pages/AgentDashboard.jsx`. The component clears metrics on account switching and uses account ID plus revision to reject stale responses (`AgentDashboard.jsx:317–365, 438–465, 1129–1136`).
- `FinancialTransaction` is a global Admin ledger, has no `accountId`, and has platform/payment/refund semantics (`backend/models/FinancialTransaction.js:5–70`; `backend/routes/financialRoutes.js:14–22`). `SubscriptionPayment` is immutable, account-scoped subscription history with unique idempotency key (`backend/models/SubscriptionPayment.js:3–39`). Neither is a property revenue source.
- Repository currently has one maintenance script for property availability and subscription backfill scripts; no general migration framework was found (`backend/scripts/`). Mongoose models define indexes in source. Avoid assuming index creation in production is automatic or safe.

The Phase 0.2 contract remains applicable to subscriptions, quotas, membership, contact audit, media, verification, and legacy ledger behavior. This plan does not revise those policies.

## 2. Technical decisions

### 2.1 Amount bounds, integer storage, and validation

**Recommendation**

- Store monetary values as integer cents. Validate every incoming monetary value as a safe integer (`Number.isSafeInteger`) before conversion; reject fractional cents, exponent/dollar-decimal forms, unsafe values, and out-of-range values. Convert validated cents to `BigInt` for arithmetic so no financial operation uses floating-point arithmetic. Payment/refund minimum is 1 cent; adjustment must be non-zero and signed. Proposed maximum absolute amount per record: `10_000_000_000_000` cents (USD 100 billion), aligned with the current Admin ledger’s maximum dollar amount (`FinancialTransaction.js:19–33`) and safely representable as an ingress integer. Also check accumulated totals for signed 64-bit overflow.
- Store cents in BSON signed 64-bit integer form through Mongoose `BigInt` only after compatibility is proven against the actual MongoDB server version used by supported deployments. MongoDB aggregation must preserve integer/Long output; application code must convert aggregation values to `BigInt` without an intermediate `Number` conversion.
- API representation: because aggregated totals can exceed JavaScript’s safe JSON integer range, use canonical integer-cent decimal strings for all monetary request and response fields for consistency. For example, `"12500000"` means exactly USD 125,000.00. It has no decimal point, exponent, leading zeroes (except `"0"`), plus sign, or whitespace; negative adjustments use e.g. `"-5000"`. Parse directly to `BigInt`, then enforce `abs(value) <= BigInt(Number.MAX_SAFE_INTEGER)` and verify the equivalent integer with `Number.isSafeInteger` solely as a validation check. Never use that Number conversion in financial calculations. Aggregate with exact integer arithmetic and serialize the result as the same canonical string. No dollar-decimal API input.

**Why this fits**

The approved contract requires integer cents. The existing ledgers use JavaScript `Number` (`FinancialTransaction.js:19–33`; `SubscriptionPayment.js:11`), but that is not a safe pattern for accumulated financial totals. Installed Mongoose/driver/BSON versions expose BigInt/Long types; that package-level fact does not establish server aggregation behavior. BSON integer aggregation/round-trip must be proven using the supported MongoDB server and project dependency versions before selecting this storage path. Exact-cent strings at the JSON boundary avoid precision loss; the UI converts validated strings to `BigInt` and formats dollars from quotient/remainder, never `Number(cents) / 100`.

**Affected files/tests**

- New `backend/models/PropertyTransaction.js`, transaction service and routes.
- New backend model/route tests for boundaries, JSON serialization and aggregate precision.
- New frontend formatting utility or existing money formatter, plus tests for large integer-cent strings and negative adjustments.

**Risks/compatibility**

Do not alter the existing ledger’s Number/USD response contract. Aggregation results and JSON serialization must be explicitly tested because BSON Long/BigInt serialization is not transparent. Gate implementation on a disposable integration proof that persists individually safe positive/negative values, aggregates totals around and beyond the safe-integer boundary, returns BSON `Long`/BigInt exactly, and round-trips canonical JSON strings. If the actual server/driver/Mongoose combination fails this proof, select another exact integer-cent representation before implementing the model; never fall back to doubles.

### 2.2 Text limits and safe handling

**Recommendation**

- `reference`: optional, trim outer whitespace, max 120 Unicode code points, matching the existing financial reference bound (`FinancialTransaction.js:87–92`).
- `notes`: optional, trim, max 1,000 Unicode code points.
- `reason`: required for Adjustment and Refund, trim, 3–1,000 Unicode code points; use the existing Admin rejection reason upper bound as precedent (`propertyRoutes.js:1979–1988`).
- Reject NUL and disallowed control characters; normalize CRLF to LF in notes/reasons. Do not silently strip meaningful Somali/Unicode text. Store as plain text; escape at render time through React’s normal text rendering. Do not render user notes as HTML.
- `idempotencyKey`: trim; require 8–128 printable ASCII characters, matching the current subscription payment convention (`SubscriptionPayment.js:19–20`).
- Enforce the same limits at route and schema levels. Use a code-point-aware length helper, because JavaScript `.length` counts UTF-16 code units.

**Affected files/tests**

New validation/service helper and model; route tests for boundary lengths, control characters, Unicode text, whitespace and HTML-like text; frontend tests that display text as text.

**Risks/compatibility**

This is a new API, so no existing request contract is changed. Avoid modifying shared validators in ways that affect Phase 1/2 routes; add focused validators or reuse only a proven date parser with property tests.

### 2.3 Ownership transfer state machine and audit representation

**Recommendation**

Use a separate `PropertyOwnershipTransfer` model with immutable proposal facts plus append-only confirmation events. Keep the current `Property.accountId` as the single current ownership pointer. Only Approved and non-Archived properties are eligible; Available, Sold, and Rented availability are allowed. Pending, Rejected, and Archived properties are ineligible. Both source and target account Owners must confirm. State machine:

```text
awaiting_target_acceptance -- target Owner accepts and source still valid --> completed
```

No expiry, decline, cancellation, or arbitrary edit state is added because the approved contract does not define those actions. A source Owner can initiate only when the property is currently scoped to their source account and meets the eligibility rule above. A target account Owner can accept only when authenticated in the transfer’s target account. Completion atomically verifies both active accounts and Owner roles, the property’s unchanged source `accountId`, current Approved/non-Archived state, and transfer state; then sets `Property.accountId` to target and appends completion event. Transfer initiator and accepting Owner IDs/timestamps are immutable event facts. Use a `version`/conditional state update to block replay and races.

For legacy personal properties with missing/null `accountId`, first attach to the correct original personal account after checking `Property.agent` equals that account’s owner. Require this before creating a transfer.

**Affected files/tests**

- New `backend/models/PropertyOwnershipTransfer.js` and `backend/services/propertyOwnershipTransferService.js`.
- New transfer route, likely in `backend/routes/propertyTransferRoutes.js`, mounted from `backend/server.js`.
- Property edit/account tests plus new transfer tests: source non-owner, target non-owner, Agency Admin/Member denial, cross-account transfer IDOR, stale source ownership, repeat acceptance, concurrent accept, legacy attach, and historical transaction account scope.

**Risks/compatibility**

No regular property edit may change `accountId` (existing behavior). Transfer is the only explicit path. After transfer, historical transactions remain visible to their original account through their immutable transaction `accountId`; property detail population must not grant new-account users access to old transaction records. Transfer eligibility is Approved and non-Archived only; any availability value is permitted.

### 2.4 Idempotency fingerprint and replay behavior

**Recommendation**

- Require `Idempotency-Key` on payment, adjustment, refund, and transfer initiation/acceptance create actions.
- Scope uniqueness using `{ accountId, idempotencyKey }`; for transfer actions, the acting source/target account is the scope. Use separate model indexes for transaction and transfer keys.
- Canonicalize validated payload fields in a fixed key order and hash with SHA-256. Include endpoint/record type, original payment ID where applicable, property ID, transaction type, integer amount string, currency, payment method, date, rental period, reference, notes, and resolved account ID. Exclude idempotency key itself, actor ID, generated IDs, and timestamps. Actor/account authorization still runs before lookup or replay.
- Same account/key/hash returns the original response body and status with `replayed: true`; first creation returns `replayed: false`. Keep original resource and timestamps unchanged. Same key with different hash returns `409 IDEMPOTENCY_KEY_REUSED`, no new write. A duplicate-index race must reload, compare hash, and follow the same behavior.
- For a prior successful create, reauthorize the current caller before returning it. A revoked member is denied even if their request key matches. If the same account’s other authorized Owner/Admin retries, return the same immutable result, but do not rerun side effects.

**Why this fits**

`SubscriptionPayment` already stores a request hash and immutable idempotency key, and `subscription-service.test.js` covers replay, mismatch and concurrency. Reuse that pattern, but scope the new key per account as approved.

**Affected files/tests**

New model/service/routes; new tests for exact canonicalization, same/different payload, auth revocation, cross-account key collision, and concurrent duplicate requests. Do not change SubscriptionPayment’s global unique index or behavior.

**Risks/compatibility**

Canonicalization must be stable across retries; optional missing/null/empty values need a single normalization. Hash no secrets. Error responses must not reveal an existing key from another account.

### 2.5 Archive query behavior and indexes

**Recommendation**

- Add nullable `archivedAt` (null/missing means active) plus `archivedBy` and optional reason to Property. Add compound query indexes only after listing/filter query review.
- Centralize an “active property” predicate and apply it to public search/list, public detail, public video access, public related-property recommendations, and active-property list views. Provide an authorized archive view so account users can still manage archived properties and financial history.
- Keep `buildAccountOwnershipFilter` as the tenant predicate; combine it with `{ archivedAt: null }` using `$and` rather than weakening or reconstructing its legacy personal-account `$or`.
- Exclude archived properties from `totalProperties`, `totalSaleProperties`, and `totalRentProperties`. For counts, combine the existing account ownership filter with a not-archived condition. Preserve Phase 2 semantics for every non-archived property: all moderation/availability states remain counted, and Sale/Rent buckets use `listingType`.
- Financial history and revenue use a deliberately different archive rule: never filter transactions by current property archive state. Include eligible historical payment, adjustment, and refund records belonging to the resolved transaction account even when their property is archived. Archive blocks new payments; it does not erase or suppress history.
- Transfer eligibility is fixed: only Approved, non-Archived properties can transfer. Availability may be Available, Sold, or Rented. Pending, Rejected, and Archived properties are ineligible. Both account Owners still complete the approved two-party transfer process described in §2.3.
- Delete with transaction history means atomically set archive fields and never queue destructive media cleanup. Delete without transaction history follows current hard-delete/media cleanup behavior. Serialize archive/delete and payment create using a per-property conditional version or transaction so a payment cannot be inserted after a delete check while hard deletion proceeds.

**Index strategy**

- Retain existing indexes until query plans demonstrate a replacement: `Property` has public listing indexes and account/status/availability index (`Property.js:247–269`).
- Candidate public index: `{ status: 1, availability: 1, archivedAt: 1, createdAt: -1 }`, adjusted to actual search filters/sort.
- Candidate account index: `{ accountId: 1, archivedAt: 1, status: 1, availability: 1, createdAt: -1, _id: -1 }`.
- Legacy personal account queries still need the `agent` branch; retain/use the current agent index and test both branches. Do not assume a compound account index covers records with missing `accountId`.
- `PropertyTransaction` indexes are those in the locked contract: unique account/key, account/date, account/type/currency/date, account/property/date, and account/original/record type. Confirm list filter/sort explain plans before adding extras.

**Affected files/tests**

`Property.js`, relevant query builders and public/account routes in `propertyRoutes.js`, new transaction routes/service, possibly frontend property lists, and tests in `property-listing.test.js`, `property-video.test.js`, `property-edit.test.js`, dashboard metrics, and new transaction tests.

**Risks/compatibility**

Missing `archivedAt` must be treated as not archived for legacy documents. Every public query path must be found, or archived records may leak into a route. Do not change entitlement-hidden behavior or public visibility semantics for non-archived records.

### 2.6 Database/index deployment

**Recommendation**

- Use a new versioned, dry-run-first migration/index script under `backend/scripts/`; do not edit existing migration scripts. Do not make correctness depend on Mongoose automatic `autoIndex`.
- Before a unique index build, run an aggregation preflight grouping by the complete unique key and report all duplicate keys/counts. Abort on any duplicate; do not merge, delete, or choose a winner. For the initially empty transaction collection, still inspect its contents before creating the required unique index.
- Deploy in expand/verify/activate order: verify backup/recovery; deploy compatible model/read code with writes disabled; run duplicate/data preflights; create unique then secondary indexes through the operator’s planned online index process; verify exact `listIndexes` definitions and query plans; deploy readiness/capability checks; only then enable writes. Record index names, keys, uniqueness, collation/partial options and recovery steps. Never drop a required index as routine rollback.
- Required unique idempotency indexes must exist before any create route serves writes. Application startup/readiness must fail closed or mark the service unready when mandatory indexes are missing or misdefined. There must be no window where create routes accept writes without the uniqueness invariant.
- Refund cap and transfer completion use MongoDB transactions/conditional writes without weakening concurrency guarantees. Production must support replica-set or sharded-cluster transactions. Verify `hello`/topology reports a replica set (`setName`) or supported sharded topology, then perform a controlled read-only transaction capability probe against an existing collection and commit it without writes. Verify server version/FCV and transaction support with the database operator. Do not print connection strings or credentials. No production connection, migration, index build, or write is part of planning.
- Backups before migrations; dry-run reports counts and intended property archive/ownership changes; migrations are idempotent and have documented recovery. Never delete or rewrite financial history during rollback.

**Affected files/tests**

New migration/index verification script, possibly a small deployment readiness helper if project deployment currently has one (inspect before choosing), model index definitions, and migration safety tests modeled on `backend/tests/subscription-migration-safety.test.js`.

**Risks/compatibility**

This repository has no general migration framework, so do not invent a hidden startup migration. Index builds can impact a live database depending on MongoDB deployment/version; use the operator’s supported online index process and inspect explain plans. The server version/topology is not recorded in inspected package manifests, so deployment capability must be verified in a controlled environment without exposing secrets.

### 2.7 Date-only display timezone

**Recommendation**

- Store and transmit `paymentDate`, `adjustmentDate`, `refundDate` as exact validated strings (`YYYY-MM-DD`). Do not parse them into JavaScript `Date` for persistence or round-trip them via UTC/local conversion.
- Display the same calendar date in every locale. If a localized display is desired, parse year/month/day components and format a local calendar tuple without creating an instant. `createdAt`/`updatedAt` remain timestamp instants and may use the user’s browser timezone for display.
- Do not infer rental period from any business date. Rental period remains exact `YYYY-MM`.

**Affected files/tests**

New route/schema date validators; frontend date formatter; unit tests in UTC-negative and UTC-positive browser timezone simulations or pure formatter inputs, including leap day and invalid dates.

**Risks/compatibility**

Existing Admin ledger dates are timestamps and must not change. Do not reuse `parseStrictIsoDate` blindly: it returns a `Date` and is appropriate to existing timestamp semantics (`backend/utils/validators.js:55–65`), not the new date-only fields.

## 3. Repository-specific implementation stages

Stages are sequential. Each stage should be reviewed before proceeding to the next. Commands below are intended for implementation time; they were not run for this planning task.

### Stage 1 — Compatibility proof, model, validators, and explicit financial permission

**Objective:** first prove the selected Mongoose/driver/BSON integer path against a supported MongoDB server in a disposable integration test; then establish immutable records and authorization primitives without adding user-facing routes. Do not start schema implementation until the compatibility proof passes.

**Expected files:**

- New `backend/models/PropertyTransaction.js`.
- `backend/services/agentAccountService.js` for a new explicit `financial` permission allowing owner/admin only.
- New focused validation/service helper, e.g. `backend/services/propertyTransactionValidation.js`.
- New `backend/tests/property-transaction-model.test.js` and updates to `backend/tests/agent-account-service.test.js`.
- A disposable BigInt/BSON integration test using the installed dependencies and supported MongoDB server version; do not connect to production, run migrations, or create indexes for this proof.

**Database/model:** common fields, record-specific required fields, strict integer-cent values, dates as strings, immutable fields, timestamps and indexes. Add refund serialization version to the original payment only if its implementation design requires it; avoid exposing it in API responses.

**API/frontend:** no public route or UI in this stage.

**Tests:** personal owner/Agency Owner/Admin permission allowed; Member denied; generic `read` and `property` behaviors unchanged; model validations; safe-integer minimum/maximum/overflow; integer storage and JSON serialization; exact positive/negative aggregation around `Number.MAX_SAFE_INTEGER`; immutability hooks and index definitions. Verify the server returns exact integer BSON values and that Mongoose/driver does not coerce aggregation output through `Number`.

**Verification:** `cd backend && node --test --test-concurrency=1 tests/property-transaction-model.test.js tests/property-transaction-bigint.integration.test.js tests/agent-account-service.test.js`; `git diff --check`. Integration test must use a disposable local/test MongoDB replica set and clean up its own temporary database; no production connection or index build.

**Dependency:** none.

**Recovery:** no data migration. If exact aggregation/serialization fails, stop before implementing routes and select a different exact integer-cent representation. Revert only new schema/helper and permission-map change if tests expose regressions; do not alter existing role permissions.

### Stage 2 — Tenant-scoped payment API and idempotency

**Objective:** create/list/read confirmed payment records with account/property authorization.

**Expected files:** new `backend/services/propertyTransactionService.js`, new `backend/routes/propertyTransactionRoutes.js`, `backend/server.js` route mount, new `backend/tests/property-transactions.test.js`.

**Database/model:** unique account/key index; scoped indexes; payment record type; no edits/deletes.

**API:** POST payment; GET list and detail. Reauthorize before idempotency replay. Validate approved status, not archived, exact listing type, Land Sale-only, allowed availability, USD, methods, dates and optional rent period. Derive `accountId`, `recordedBy`, and `confirmed` in backend.

**Frontend:** none yet; API contract can be exercised via Supertest.

**Tests:** all account roles; Member denial; account/property/IDOR substitution; approved vs pending/rejected; all allowed availability values; Sale/Rent and Land; account scope immutable; exact replay, conflict, concurrent duplicate; no future/unpaid amount representation.

**Verification:** `cd backend && node --test --test-concurrency=1 tests/property-transactions.test.js tests/agent-account-service.test.js`; `git diff --check`.

**Dependency:** Stage 1.

**Recovery:** keep route disabled/unmounted until unique index verified. No existing ledger data is migrated. Any failed request must leave no partially created record.

### Stage 3 — Adjustment and refund APIs

**Objective:** append immutable linked adjustments/refunds and enforce refund cap under concurrency.

**Expected files:** `propertyTransactionService.js`, `propertyTransactionRoutes.js`, `PropertyTransaction.js`, transaction tests.

**Database/model:** direct original payment references; reason and own date required; signed adjustment cents; positive refund cents; refund method; concurrency/version field on original payment or equivalent lock mechanism.

**API/frontend:** add POST adjustment/refund endpoints; frontend remains later stage.

**Tests:** positive/negative adjustment, missing reason, wrong/cross-account original, multiple partial refunds, full refund, refund cap ignores adjustments, concurrent refunds cannot exceed original payment, idempotent retry does not duplicate child record.

**Verification:** `cd backend && node --test --test-concurrency=1 tests/property-transactions.test.js tests/financial.test.js`; run on replica-set test fixture. The Admin ledger tests are regression-only and must retain their existing semantics.

**Dependency:** Stage 2.

**Recovery:** transactionally roll back both lock/version and child insert on failure. Never compensate by editing/deleting a confirmed payment.

### Stage 4 — Property archive and safe delete integration

**Objective:** preserve transaction-backed properties and omit archived properties from normal/public surfaces.

**Expected files:** `backend/models/Property.js`, query helper/service as appropriate, `backend/routes/propertyRoutes.js`, property list/detail/video route tests, transaction tests.

**Database/model:** archive metadata and reviewed indexes; no hard deletion if history exists. With no history, preserve existing delete and media cleanup behavior. Archived properties are excluded from all three property count metrics; non-archived counts preserve Phase 2 status/availability semantics. Financial aggregation does not filter archived properties or their transactions.

**API/frontend:** existing DELETE behavior becomes archive when history exists; expose archive state in appropriate owner/admin views. New payment route rejects archive.

**Tests:** archived exclusion for every public list/detail/video/recommendation path; account management visibility; history access; no-history hard-delete cleanup regression; transaction-backed archive preserves property and records; concurrent delete/payment race; quota semantics. Explicitly assert Phase 2 total property counts stay as contractually decided.

**Verification:** `cd backend && node --test --test-concurrency=1 tests/property-listing.test.js tests/property-edit.test.js tests/property-video.test.js tests/property-moderation.test.js tests/property-transactions.test.js tests/agent-dashboard-metrics.test.js`.

**Dependency:** Stage 2 at minimum; Stage 3 may proceed in parallel only if both migrations are gated, but recommended after Stage 3.

**Recovery:** deploy additive archive fields first. Rollback must not hard-delete archived transaction-backed property; retain manual recovery procedure and existing transaction records.

### Stage 5 — Two-party ownership transfer

**Objective:** move only current property ownership after source initiation and target Owner acceptance, while retaining original transaction account scope.

**Expected files:** new transfer model/service/routes, `backend/server.js`, property account tests, new transfer tests, and any narrowly scoped ownership resolver helper.

**Database/model:** transfer audit record/events, state/version, source/target references, actor IDs and timestamps; atomic property account update on completion.

**API:** initiate, accept, and authorized transfer detail. Enforce Approved and non-Archived property state; allow Available, Sold, or Rented availability. Deny Pending, Rejected, and Archived properties. Require both account Owners.

**Frontend:** later UI in Stage 7; no control before API checks are complete.

**Tests:** Owner-only both sides; Agency Admin/Member denial; changed membership/account/property source; repeated/concurrent acceptance; legacy personal attach; old account history remains, new account sees only new transactions.

**Verification:** `cd backend && node --test --test-concurrency=1 tests/property-transfer.test.js tests/agent-account-service.test.js tests/property-transactions.test.js`.

**Dependency:** Stages 1 and 2; Stage 4 recommended so archive/lifecycle guards are present.

**Recovery:** failed transfer leaves property’s original `accountId` unchanged. A completed transfer is audited; no silent reverse transfer. If reversal is later needed, it must be a new two-party transfer.

### Stage 6 — Revenue aggregation and metrics data contract

**Objective:** calculate the four approved figures and Sale/Rent breakdowns only from scoped property records.

**Expected files:** `propertyTransactionService.js`, `backend/routes/propertyRoutes.js` (existing metrics handler), `agentAccountService.js` only if financial authorization helper needs refinement, `backend/tests/agent-dashboard-metrics.test.js`, transaction aggregation tests.

**Database/model:** indexes for account/record type/original payment and date; verify explain plans against aggregation filters.

**API:** preserve `{ accountId, planCode, metrics }`. Exclude archived properties from total/Sale/Rent counts; for non-archived properties retain Phase 2 semantics, including all moderation/availability states and `listingType` buckets. Pro gets four financial totals only. Agency Owner/Admin get totals and all four Sale/Rent values. Member property fields only, absolutely no financial keys. Financial aggregation includes historical transactions for archived properties. Source unavailable must not fabricate zero.

**Frontend:** none in this stage; backend contract first.

**Tests:** exact response keys for each role/plan; gross/adjustment/refund/net formula; type bucket attribution; exclude asking prices, subscription payments, Admin ledger, other accounts and unconfirmed records; archived properties excluded from all property counts while their eligible financial history remains included; non-archived Phase 2 count semantics; actual empty data vs unavailable source; unknown plan fail-closed.

**Verification:** `cd backend && node --test --test-concurrency=1 tests/agent-dashboard-metrics.test.js tests/property-transactions.test.js tests/financial.test.js tests/subscription-service.test.js`.

**Dependency:** Stages 2 and 3. Archive semantics from Stage 4 should be stable before final metrics.

**Recovery:** no changes to existing ledger routes. If aggregation fails, return an unavailable error/status and no misleading totals; do not ship partial plan fields.

### Stage 7 — Frontend transaction UX, dashboard and localization

**Objective:** expose the approved workflows to authorized account users and render role/plan-specific metrics without stale account data.

**Expected files:** new frontend transaction API module/component/page; `frontend/src/api/agentDashboard.js` as needed; `frontend/src/utils/agentDashboardData.js`; `frontend/src/pages/AgentDashboard.jsx`; `frontend/src/translations/translations.js`; focused frontend tests.

**Database/model:** none.

**API:** consume Stages 2–6 contracts only. Do not send authoritative account/actor/status fields. Always send account context and idempotency key.

**Frontend:** payment create/list/detail; adjustment/refund UI; archive/transfer controls after API is complete; correct self-reported confirmation copy; USD integer-cent formatter; date-only input preserving strings; optional strict `YYYY-MM` period; Somali/English error messages and labels. Hide Member controls as UX, while backend denial remains authoritative. Clear all finance data on account switch and key async updates to account ID/revision.

**Tests:** API serialization, amount formatting, date/rental period, member hidden controls, role-specific cards, unavailable versus genuine zero, Somali/English text, account switching and stale request suppression.

**Verification:** `cd frontend && npm test`; `npm run lint`; `npm run build`. Run relevant backend transaction/dashboard tests too.

**Dependency:** backend contract and routes from Stages 2–6.

**Recovery:** frontend can be feature-gated/rolled back without removing backend records. Do not roll back by deleting created financial history.

### Stage 8 — Controlled index deployment and full regression

**Objective:** verify production index prerequisites and all established behavior before enabling broadly.

**Expected files:** new migration/index verification script, its tests, deployment documentation/runbook; no changes to Admin ledger semantics.

**Database/model:** dry-run duplicate/count report; create and verify required indexes; validate archive filtering and transaction query plans; confirm replica set supports atomic refund/transfer flow.

**API/frontend:** staged enablement only after index and permission checks.

**Tests:** all new suites; full backend and frontend suites; regression for Phase 1 subscription, Phase 2 dashboard, Admin ledger, property lifecycle and media.

**Verification commands:**

```bash
cd backend && npm test
cd ../frontend && npm test
npm run lint
npm run build
cd .. && git diff --check
```

Run the commands from repository root with `npm --prefix backend test` and `npm --prefix frontend ...` only if the shell/current npm version handles prefixes as expected. Read the exact command output; do not claim tests pass unless they run successfully.

**Dependency:** all prior stages and deployment review.

**Recovery:** stop rollout if indexes are missing, duplicate-key preflight fails, or replica-set transactions are unavailable. Keep routes disabled until corrected. Never clean, reset or rewrite unrelated work.

## 4. Cross-stage security and backward-compatibility checklist

- Backend resolves account and membership on each request; client plan, account, property ownership and actor are not authority.
- Every transaction query scopes ID and account together. Every original-payment lookup also scopes to account.
- Agency Member gets no financial response key, amount, report, export, or record endpoint access.
- Existing property account ownership filter—including legacy personal fallback—is reused, not duplicated with weaker rules.
- Existing Phase 2 property metric counts and no-price-based-revenue behavior stay unchanged. Revenue fields are an additive projection only for entitled/authorized contexts.
- Existing global Admin financial routes remain `authorize("admin")`; Agency Admin membership does not become global Admin.
- `FinancialTransaction` and `SubscriptionPayment` schema, indexes, routes and business rules remain separate and unmodified for property revenue.
- No real ZAAD/eDahab integration, credentials, payment callbacks or external verification is introduced.
- Confirmed payment/adjustment/refund events are append-only. Refund cap uses original payment less refunds only; adjustment totals do not affect it.
- Archive hides from public listings but does not erase financial history. Transfer changes current property ownership only after two Owner confirmations and never rewrites historical transaction account IDs.
- Additive deployment first; unique index verified before any create route is enabled. Rollback preserves all transaction/transfer history.

## 5. Remaining blockers before implementation

The four approved decisions are incorporated and are no longer policy questions. Two technical gates remain before transaction schema/routes can be enabled:

1. **BigInt/BSON aggregation proof:** installed packages are Mongoose `9.13.1`, MongoDB Node driver `7.9.1`, and BSON `7.3.4`. Mongoose BigInt schema support and BSON `Long` are present. Actual server aggregation and serialization behavior has not been exercised. Stage 1 must prove exact integer persistence, aggregation and serialization using the supported MongoDB server version before choosing/locking the model representation. No floating-point fallback is allowed.
2. **Production transaction/index capability:** production MongoDB version/topology and planned index deployment process are not present in source/package metadata. An operator must verify replica-set/sharded transaction support and the safe online index process before enabling refund/transfer writes. No production database was contacted or changed for this plan.

The dashboard/archive and transfer-eligibility requirements are now fixed: archived properties are excluded from property counts but their financial history remains included; transfers require Approved/non-Archived status and allow any listed availability state.

## 6. Planning conclusion

The codebase provides reusable account-context authorization, property ownership scoping, subscription idempotency patterns, transaction/refund transaction patterns, dashboard plan projections, and stale-account protection. Phase 3 should add separate transaction and transfer modules, then make a narrow additive change to the existing metrics route. The principal compatibility hotspots are the current hard-delete route, public query filters, different archive filtering for counts versus revenue, Agency Member metrics response, legacy personal-property ownership fallback, exact integer aggregation, and production unique-index availability.

This document is a plan only. No application implementation is authorized until explicitly approved.
