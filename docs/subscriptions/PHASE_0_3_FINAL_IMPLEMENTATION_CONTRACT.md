# HantiRaad Subscription and Financial Architecture
## Phase 0.3 Final Implementation Contract

**Status:** Final approved policy baseline for implementation planning
**Scope:** Design only. This document authorizes no application, database, migration, or deployment changes.

This contract carries forward the Phase 0.2 implementation contract and resolves its approved policy gaps using the Phase 0.3 decisions. Existing Agent approval, Admin moderation, property lifecycle, private document authorization, Cloudinary protections, customer contact behavior, and legacy financial functionality remain in force.

## 1. Plans and entitlements

| Plan | Price | Active listings | Images/property | Video | Featured credits/period | Accounts |
|---|---:|---:|---:|---|---:|---:|
| Free | $0/month | 3 | 5 | No | 0 | 1 personal account |
| Pro | $10/month | 20 | 10 | Yes | 2 | 1 personal account |
| Agency | $25/month | 100 | 10 | Yes | 5 | 5 total, Owner included |

Use a versioned server-side plan catalog. Persist plan, version, price, and exact charged amount on each immutable subscription payment. Client input never defines a plan price, limit, entitlement, or payment result.

The global image cap is 10 per property, with the existing 5 MB per-image limit. Free has a five-image entitlement; Pro and Agency have ten. Video remains one MP4/QuickTime file per property, at most 50 MB, with current signature validation and authenticated Cloudinary storage/delivery. Free cannot upload or publicly play video. Preserve current private document access and storage protections.

## 2. Account, subscription, payment, and audit data

### `AgentAccount`

The billing and entitlement boundary. Existing Agents retain a personal account and may separately join an Agency account. Agency membership never takes ownership of personal properties.

Suggested fields: type (`personal`/`agency`), owner user ID, plan/subscription reference, lifecycle/version fields, and timestamps. Index account owner/type for lookup and enforce the intended unique personal-account relationship.

### `AccountMembership`

Suggested fields: account ID, user ID, normalized email, status (`invited`, `active`, `revoked`), role (`owner`, `admin`, `member`), invite expiry, and timestamps.

Indexes: unique `{ accountId, userId }`; partial unique active/invited membership by user; partial unique active invitation by `{ accountId, normalizedEmail }`; `{ accountId, status }` for seat checks. Reserve an Agency seat while an invitation is pending. Use a transaction or conditional account-version update to prevent concurrent invitations exceeding five accounts.

Invitees must have an existing registered account with a matching normalized email. Invitations expire seven days after creation. Agency consists of one Owner and up to four members.

### `AgentSubscription`

One current subscription per billing account. Suggested fields: account ID, plan code/version, status, `periodStartAt`, `periodEndAt`, `graceEndsAt`, fixed billing anchor day, cancellation flag, optional scheduled plan/effective date/payment reference, version, and timestamps.

Indexes: unique `{ accountId }`; `{ status, periodEndAt }` for reconciliation.

### `SubscriptionPayment`

Separate from `FinancialTransaction`. Suggested fields: account/subscription IDs, provider (`zaad`/`edahab`), final outcome (`success`/`failed`/`cancelled`), exact amount/currency, source and target plan/version/price snapshots, idempotency key, request hash, remaining/total period seconds and calculated fraction for prorated upgrades, safe provider reference, `mode: "MOCK/DEMO"`, and timestamps.

Indexes: unique idempotency key; unique provider reference where present; `{ accountId, createdAt }`; `{ outcome, createdAt }`.

Payment records are immutable after creation. Never recalculate historical amounts from the current plan catalog. No PIN, OTP, real credentials, pending payment state, or asynchronous callback is stored or used.

### Featured credits

Use an append-only credit ledger with account, billing-period ID, event type, credit amount, related property, actor, idempotency key, and timestamp. Unique grant per `{ accountId, billingPeriodId, eventType }`; unique idempotency key; `{ accountId, billingPeriodId, createdAt }` for reads. Unused credits expire at period end; removing a featured listing does not refund a consumed credit.

### Verification and Agency contact audit

Preserve `User.isVerified=true` values. Add verification request/review metadata or an audit collection. Only an explicit Admin action can approve or remove a badge.

Store append-only Agency property contact reassignment events with property, old contact, new contact, actor, and timestamp. A current public contact cannot be removed/revoked until every property referencing that member as contact is reassigned to another active Agency member. Reject removal if any remain. Never leave an active public listing without a valid contact.

## 3. Personal and Agency account context

Keep `Property.agent` as the public contact and preserve customer phone/WhatsApp behavior. Add `Property.accountId` for entitlement ownership. Do not repurpose `Property.agent` as Agency owner. Record the authenticated property creator separately if necessary; do not overwrite existing creator/contact references during backfill.

Expose available account contexts to an Agent. On property create or management/edit, require explicit `accountId` when the user has more than one available account. If exactly one account is available, the backend may resolve it automatically. In either case, the backend validates the selected account against current active membership, Agent approval, account status, and the requested operation’s role permission. Frontend selection is never authoritative.

On edit, require the selected context to match the property’s stored `accountId` when the user has multiple contexts; with one available account, resolve it automatically. Require active access and the relevant membership role. Do not allow ordinary property edits to transfer `accountId`. Reject a missing, mismatched, or unauthorized account ID. Personal properties remain personal even when their Agent joins an Agency.

Agency roles:

- **Owner:** billing, invitations, membership and role management, and all Agency administration.
- **Admin:** permitted team/property operations, but no billing or membership control.
- **Member:** permitted property operations only.

Agency roles never grant global Admin privileges. Keep the five-total-account limit, count the Owner, and reserve seats for pending invitations.

The listing creator is the default `Property.agent` contact. The Agency Owner may explicitly choose another active Agency member as contact. Contact changes are validated server-side and audited. Member removal must first reassign every property contact for that member, including non-public property records.

## 4. Listing, media, and visibility entitlements

Use shared backend entitlement services for create, edit, moderation/relisting, media, featured actions, and Agency APIs. Frontend checks only provide user feedback.

### Active listing quota

Count a property when availability is `available` and status is `pending` or `approved`. Do not count rejected, sold, or rented properties. Pending listings reserve a slot. Check create and any edit/transition that increases the counted set. Use atomic/conditional checks so concurrent writes cannot exceed the account quota.

### Downgrade visibility

Never delete excess listings or media. Never change `Property.status` or `Property.availability` to apply a subscription limit.

Add separate entitlement visibility and reason fields. Rank eligible listings oldest-first with a deterministic ID tie-breaker. Keep the oldest within quota visible and mark excess hidden by plan limit. Public list, detail, and video endpoints exclude hidden records. Owner and Admin views retain all records. Upgrade reconciliation restores the next eligible records in the same order. Reconciliation is idempotent, and Admin moderation does not clear a subscription-hidden marker.

Admin APIs/UI must support visible vs hidden-by-plan-limit filters, a clear hidden indicator and reason, owning account and effective plan, and current quota/usage. Admin visibility is for management only; it never bypasses the public endpoints’ hidden-property restriction.

### Image/video behavior after downgrade

Raise the backend hard image cap, model validation, multipart count, and UI selection cap to 10. Enforce both hard and plan limits on create and edit using retained plus new images after explicit removals.

Preserve all old images even when they exceed a downgraded entitlement. Public responses expose only the number of images currently entitled, in stable stored order. A non-media edit must not fail solely because a legacy property retains excess images. A media edit may remove excess images; it may not add/replace in a way that increases beyond the current entitlement. The owner can still see retained media in management UI.

Free video upload and public playback are denied. Existing videos remain stored after downgrade, and no cleanup is queued due to downgrade. Pro/Agency keep one video, 50 MB maximum, MP4/QuickTime signature checks, authenticated Cloudinary storage, short-lived secure delivery, and owner/Admin private access. Existing documents remain private and are unaffected by subscription state.

## 5. Billing periods, upgrades, downgrades, cancellation, and grace

Use exact UTC instants and half-open intervals:

- Paid period: `[periodStartAt, periodEndAt)`.
- Grace: `[periodEndAt, graceEndsAt)`, with `graceEndsAt = periodEndAt + 72 hours` exactly.
- At `graceEndsAt` and later, effective plan is Free unless a new successful paid period is active.

Paid entitlements remain effective during grace. A delayed worker cannot extend access: every request computes effective plan from persisted period timestamps. Expiry reconciliation may persist state but must condition on subscription version and observed period end so stale work cannot overwrite a renewal.

Use a fixed billing anchor day and UTC boundaries. Calculate each monthly anniversary from that anchor, clamping to the month’s last day where necessary; do not drift by repeatedly adding a month to a clamped date. Store all actual period boundaries.

### Free to paid

Free to Pro or Agency charges the full target monthly price. On successful mock payment, start a new period at the exact payment timestamp and establish its monthly anchor. Failed/cancelled outcomes leave plan and billing dates unchanged.

### Upgrade during an active paid period

Calculate with exact UTC timestamps:

```text
remaining_fraction = remaining_seconds / total_current_period_seconds
amount = (target_monthly_price - current_monthly_price) * remaining_fraction
```

Use the exact remaining/total seconds in the current paid period; clamp the fraction to `[0, 1]`. Round the final amount to two decimal places. Store the exact resulting amount, source/target plan and price snapshots, period timestamps, seconds, and fraction in the immutable payment record.

Only a successful mock payment applies higher entitlements immediately. Preserve the current period end and billing anchor. At the next renewal, charge the full target plan monthly price. Failed/cancelled upgrades do not change effective plan, period dates, or anchor.

### Upgrade during grace

Charge the full target monthly price. On success, begin a new period at payment time and apply the higher tier. Failed/cancelled outcomes leave the account’s effective Free-after-grace state and billing dates unchanged.

### Paid-tier downgrade

Schedule a Pro/Agency downgrade for the current paid period end. The lower tier becomes effective only if a successful mock payment for that target tier exists. Charge the full target monthly price synchronously; start the target paid period at the existing period end and preserve the billing anchor and remaining current paid time. Failed/cancelled attempts do not change current plan or erase a previously valid schedule.

This is simulated payment behavior only. It is not real payment collection, provider authorization, or settlement. No pending payments/callbacks are introduced.

A downgrade to Free is scheduled for the end of the paid period. Existing paid entitlements continue through the 72-hour grace, then effective plan is Free. No property/media is removed.

### Renewal and cancellation

Successful early renewal extends from the existing period end, preserving remaining paid days and the anchor where possible. A failed/cancelled payment does not change the current effective plan.

Cancellation stops renewal, clears any scheduled paid-tier downgrade, and preserves the current paid plan through the paid period and 72-hour grace. After grace the effective plan is Free. A failed/cancelled payment request must not cancel or otherwise alter the current subscription.

After grace expiry an account can buy Pro or Agency immediately using a new successful synchronous mock payment. There is no waiting period. Failed/cancelled attempts leave it Free.

## 6. Payment idempotency and APIs

Every mock result and record is explicitly marked `MOCK/DEMO`. The user selects Success, Failed, or Cancelled; the backend resolves the result synchronously. ZAAD/eDahab are labels for simulated providers only; do not add real APIs or collect credentials.

Require an idempotency key and request hash. Same key and same payload returns the original immutable payment and does not repeat subscription or credit side effects. Same key with a different payload returns conflict. Use a unique index plus atomic/transactional subscription update and unique credit grant. Process the final selected outcome in one synchronous request; do not create a pending state.

Recommended endpoints:

**Account/subscription**

- `GET /api/agent/accounts` — available account contexts and roles.
- `GET /api/subscription?accountId=...` — effective plan, billing/grace dates, quota/usage, cancellation and scheduled change state.
- `GET /api/subscription/plans` — catalog.
- `POST /api/subscription/payments` — provider, target plan, selected outcome, and idempotency key; synchronous final result. Server validates that the action matches allowed plan-change rules and stores exact amount/snapshots.
- `GET /api/subscription/payments?accountId=...` — history for an authorized account only.
- `POST /api/subscription/cancel` — Owner for Agency, account owner for personal.
- `POST /api/subscription/downgrade` — schedule Free or target paid tier; paid target requires successful mock payment.

**Agency**

- `GET /api/agency` and `GET /api/agency/members`.
- `POST /api/agency/invitations` — Owner only; registered matching email; reserve seat for seven days.
- `POST /api/agency/invitations/:id/accept` — authenticated matching invitee.
- `DELETE /api/agency/invitations/:id` — Owner revoke.
- `PATCH /api/agency/members/:id` — Owner-only role management.
- `DELETE /api/agency/members/:id` — Owner-only; reject while member remains public contact on any property.
- Owner-only property contact assignment — validate active account membership and append audit event.

**Verification/Admin**

- `POST /api/verification-requests` — Pro/Agency account only.
- `GET /api/admin/verification-requests` and `PATCH /api/admin/users/:id/verification` — Admin review/approve/remove with audit metadata.
- `GET /api/admin/subscriptions`, `GET /api/admin/subscription-payments`, and bounded `GET /api/admin/subscription-payments/export`.
- Admin property endpoints expose all records and support entitlement-visibility filtering and plan/usage context, without changing public route visibility.

All routes require authentication as appropriate. Retain existing Agent approval checks. Agency membership roles never grant global Admin access. Admin endpoints use the existing global Admin authorization.

## 7. Legacy financial module

Preserve every existing `FinancialTransaction` and its meaning. Do not infer paid subscriptions from legacy records with type `subscription`. Keep legacy reads, summaries, CSV export, and manual create/verify/reject actions available. Keep new subscription payments in their own collection and export.

Before any later legacy write retirement, inventory and reconcile all pending transactions and require an explicit Admin-approved cutoff date. Until that approval and cutoff, keep existing legacy behavior. Preserve the records and read/export access afterward.

## 8. Migration and backfill

Use new, versioned, dry-run-first migration scripts; do not modify existing migrations or the property-availability script.

1. Back up and report counts for Agents, properties by status/availability, media, verified users, existing account memberships, and legacy transactions by status.
2. Create a personal Free account for each existing Agent without changing approval status or `isVerified`.
3. Backfill each existing property’s `accountId` from its current `agent`; leave `agent`, creator/contact values, status, availability, and all media unchanged.
4. Never auto-attach an existing personal property to an Agency when its Agent joins one. Users with multiple account contexts must choose the account for new/manage operations; a sole available context may be resolved server-side.
5. For Free accounts exceeding three active listings, set entitlement visibility only, oldest-first. Preserve all properties and media.
6. Check duplicate keys before unique indexes. Stop for manual review rather than silently merging/dropping records.
7. Run entitlement and visibility calculations in shadow mode, compare outputs, then enable enforcement gradually.
8. Maintain rollback for new references/visibility state without deleting existing property, media, or financial records.

## 9. Test matrix

| Area | Required coverage |
|---|---|
| Plans | Exact prices and limits; immutable plan/price snapshots; no client authority over entitlements. |
| Upgrade pricing | Free-to-Pro/Agency full charge and start time; active paid prorated exact UTC seconds and two-decimal amount; higher tier immediate; existing end/anchor preserved; full target price next renewal; grace upgrade full charge/new start. |
| Payment failures/idempotency | Failed/cancelled never change plan/dates; synchronous result; duplicate same payload is one effect; key/payload mismatch conflicts; concurrent success changes subscription and grants credits once. |
| Downgrade/cancel/grace | Paid downgrade scheduled at current end; requires success; failed attempt preserves valid schedule; Free downgrade and 72-hour grace; cancellation clears paid-tier schedule; worker delay/stale version; exact grace boundary. |
| Listing/visibility | Pending/approved available count; rejected/sold/rented excluded; create/edit race; deterministic downgrade hide/upgrade restore; status and availability unchanged; public routes block hidden records. |
| Media | Hard image cap 10, Free 5/paid 10, 5 MB; create/edit retained/new/removal; preserve excess images and cap public response; Free video denied/hidden without deletion; paid video validation/security; private documents owner/Admin only. |
| Account context | Sole account auto-resolution; multiple-account selection required; unauthorized/inactive membership denied; personal properties remain personal; edit cannot transfer account; no frontend-only trust. |
| Agency/contact | Five total seats; existing matching invitee; seven-day expiry; reserved/revoked seats; role restrictions; only Owner assigns contact; contact audit append-only; removal blocked until all contacts reassigned; public phone/WhatsApp preserved; no global Admin grant. |
| Badge/credits | Pro/Agency requests only; Admin approval/removal; old verified users preserved; no payment auto-badge; correct credit amount, period grant idempotency, unused expiry, unfeature no refund. |
| Legacy/regression | Legacy data meaning and all existing operations preserved; no subscription inference; current CSV safety; Agent approval, Admin moderation, lifecycle, inquiries, favorites, Cloudinary cleanup and customer contact. |

Use existing Node test runner, Supertest, and MongoDB Memory Server. Use a replica set for transactional concurrency coverage.

## 10. Rollout sequence

1. Implement/test UTC billing-period, pricing, account-resolution, and effective-entitlement helpers.
2. Add account, membership, subscription, payment, credit, visibility, and audit models/indexes; verify indexes against dry-run counts.
3. Add synchronous MOCK/DEMO payment processing with immutable snapshots and idempotency.
4. Add expiry/renewal reconciliation and featured-credit ledger.
5. Backfill personal accounts and property account IDs without changing existing ownership/contact/lifecycle/media values.
6. Run listing/media entitlement and visibility logic in shadow mode; compare; then enforce gradually.
7. Add multi-account selector and Agency membership/property scope, contact reassignment audit, and Admin hidden-listing controls.
8. Add badge requests/Admin review while preserving existing verified users.
9. Add user/Admin UI with mock labeling and plan/usage explanations.
10. Keep legacy financial functionality available. Any future write retirement requires pending reconciliation and an explicit Admin-approved cutoff.
11. Roll out with monitoring and reversible migration controls.

## 11. Remaining technical clarifications

The business decisions are final. These narrow implementation details should be settled before coding because the policies do not specify them:

1. **Two-decimal tie rounding:** The contract requires two-decimal rounding but does not specify half-up versus another rule. Choose and test one deterministic decimal rounding rule; do not use binary floating-point for persisted money.
2. **Same-tier renewal during grace:** The policy specifies upgrades during grace and early renewal, but not whether a same-tier renewal completed during grace starts at payment time or at the prior period end. Define this before implementation.
3. **Mock outcome trust boundary:** The UI lets a user select an outcome. Confirm that this intentionally models a self-selected demo result and is not intended to simulate a provider-authenticated result. All outcomes must remain explicitly MOCK/DEMO.
4. **Featured credits on a mid-period upgrade:** The policies define each plan’s period allowance but not how credits change when Pro upgrades to Agency during an already credited period. Decide whether to grant only the allowance difference immediately, defer the higher allowance to renewal, or use another rule. Ledger operations still must be idempotent.
5. **Agency membership and account capacity:** Confirm the application-level one-Agency-membership-per-user rule if an Agent must not join multiple Agencies. Personal plus Agency membership is supported either way.
6. **Admin quota presentation:** Confirm the precise Admin UI placement of effective plan and quota/usage fields; the requirement to display/filter them is fixed.

---

# Phase 3 Property Transactions and Revenue — Locked Implementation Contract

**Status:** Approved implementation contract for Phase 3 property transactions and revenue. The decisions in this addendum are fixed. This addendum does not authorize implementation by itself.

**Scope boundary:** This section governs manual property payment records, adjustments, refunds, property archive/transfer integration, and account dashboard revenue. It does not replace or change the subscription, featured-credit, verification, or global Admin financial-ledger contracts above. `FinancialTransaction` and `SubscriptionPayment` remain separate systems.

## 12. Financial permissions and trusted account context

Financial access is an explicit backend permission, separate from generic `read` and `property` access:

| Account context | Financial transaction access | Revenue/report access |
|---|---|---|
| Personal Agent Owner | Full | Full, subject to plan dashboard fields |
| Agency Owner | Full | Full, subject to plan dashboard fields |
| Agency Admin | Full | Full, subject to plan dashboard fields |
| Agency Member | None | None |
| Global Admin | Existing global Admin ledger only | Existing global Admin ledger only |

Use an explicit financial permission check on every property-transaction, adjustment, refund, and financial-report route. Do not use generic `read` as the financial authorization boundary. Do not rely on frontend hiding. Agency Members may continue to receive existing property metrics, but their raw metrics responses must contain no financial fields, including unavailable/status flags.

Resolve the selected account using the authenticated user and existing account-context resolver. The backend must verify the user’s active role and account membership. Never accept client-supplied `accountId` or `recordedBy` as authority. Set immutable transaction account and actor fields from the resolved context and authenticated user.

Every transaction read or mutation must query by both transaction ID and resolved account ID. Before payment creation, verify the property belongs to the resolved account using account ownership rules. A transaction’s `accountId` is immutable. Keep this model and API separate from `FinancialTransaction` and `SubscriptionPayment`.

## 13. Property transaction records

Use a separate `PropertyTransaction` model. Store one record per event with `recordType` equal to `payment`, `adjustment`, or `refund`; do not edit or delete confirmed records. Every create request, including adjustment and refund creation, requires a tenant-scoped idempotency key.

### Common fields

| Field | Contract |
|---|---|
| `_id` | MongoDB ObjectId. |
| `accountId` | Required immutable `AgentAccount` ObjectId. Assigned only from trusted backend account context. |
| `propertyId` | Required immutable `Property` ObjectId. The referenced property must be authorized for this account at payment creation. Keep the reference for history after archival or transfer. |
| `recordType` | Required enum: `payment`, `adjustment`, `refund`. |
| `amountCents` | Required integer. USD cents; no floating-point amounts. Payment/refund amounts are positive. Adjustment amounts are non-zero signed integers and may be positive or negative. Apply a documented safe integer/range bound consistently in model and API. |
| `currency` | Required and fixed to `USD`; reject every other value. No conversion. |
| `recordedBy` | Required immutable User ObjectId set from authenticated user. |
| `idempotencyKey` | Required bounded string. Unique compound index `{ accountId: 1, idempotencyKey: 1 }`. |
| `requestHash` | Required immutable hash of canonical validated request fields, excluding server-generated timestamps/IDs. Used to distinguish safe replay from key misuse. |
| `reference` | Optional trimmed, length-bounded string. |
| `notes` | Optional trimmed, length-bounded string. |
| timestamps | Mongoose `createdAt` and `updatedAt`; normal timestamps, not the business payment/adjustment/refund dates. |

All records are immutable after creation. `updatedAt` is not a mechanism for editing a financial event. No generic update/delete transaction endpoint is allowed.

### Payment fields and validation

- `transactionType`: required enum `sale` or `rent`.
- `amountCents`: positive integer.
- `paymentMethod`: required enum `ZAAD`, `eDahab`, `Bank Account`, `Cash`. No other value.
- `paymentDate`: required date-only string in strict `YYYY-MM-DD` format; validate syntax and calendar validity without timezone conversion.
- `rentalPeriod`: optional. Allowed only for rent payments. Strict `YYYY-MM` format such as `2027-01`; validate month 01–12. Do not infer from `paymentDate`.
- `status`: server-set `confirmed` immediately on successful creation. Confirmed means the authorized Owner/Admin self-reports receipt. It does not mean HantiRaad or a payment provider verified it. The client cannot set a different status.
- Multiple independent payment records and installments are allowed for a property. Each record represents money already received; do not record unpaid future amounts.

### Adjustment fields and validation

- `originalPaymentId`: required direct reference to the original `payment` record; adjustments cannot reference another adjustment.
- `adjustmentDate`: required strict date-only `YYYY-MM-DD` string, independently supplied and validated without timezone conversion.
- `amountCents`: required non-zero signed integer; positive or negative.
- `reason`: required non-empty trimmed bounded string.
- An authorized Owner/Admin’s adjustment takes effect immediately and is immutable. It must be scoped to the same account as its original payment. It changes net revenue, but never changes the refund cap.

### Refund fields and validation

- `originalPaymentId`: required direct reference to the original `payment` record, not an adjustment or refund.
- `refundDate`: required strict date-only `YYYY-MM-DD` string, independently supplied and validated without timezone conversion.
- `amountCents`: required positive integer.
- `paymentMethod`: required enum `ZAAD`, `eDahab`, `Bank Account`, `Cash` (method used for refund recording/return).
- `reason`: required non-empty trimmed bounded string.
- Partial and full refunds are supported. Cumulative refund cents for an original payment must not exceed that payment’s original `amountCents`. Adjustment records do not change this cap.
- Refund records are immutable and reduce net revenue. They are categorized using the original payment’s Sale/Rent type.

### Indexes

At minimum:

- Unique `{ accountId: 1, idempotencyKey: 1 }` for all record types.
- `{ accountId: 1, paymentDate: -1, _id: -1 }` for payment listing.
- `{ accountId: 1, transactionType: 1, currency: 1, paymentDate: -1 }` for revenue aggregation.
- `{ accountId: 1, propertyId: 1, createdAt: -1, _id: -1 }` for property history.
- `{ accountId: 1, originalPaymentId: 1, recordType: 1 }` for adjustment/refund history and cap checks.

Indexes must be verified against actual query plans and existing data before deployment. Unique-key index creation must fail visibly on duplicates; never silently merge or delete records.

## 14. Property eligibility, archive, and ownership transfer

### Eligibility

Only `approved` properties may receive new payments. `pending` and `rejected` properties are ineligible. An approved property may receive a payment while availability is `available`, `sold`, or `rented`, only when the payment relates to the legitimate agreement. A Sale listing accepts only a Sale transaction; a Rent listing accepts only a Rent transaction. Land remains Sale-only. Archived properties cannot receive new payments.

Check eligibility server-side at creation. Do not infer agreement legitimacy solely from the availability field. Validate the property/account association and transaction/listing type match in the same create flow. Existing `Property.status`, `availability`, categories, and account ownership are defined in `backend/models/Property.js`; archive state is additional and must not be overloaded onto moderation status or availability.

### Archive and delete behavior

Add a separate archive state to Property, recommended as `archivedAt`, `archivedBy`, and optional bounded archive reason. Do not repurpose `status` or `availability` for archive.

- A property with one or more property transaction records must never be hard-deleted.
- A delete request for a property with transaction history automatically archives it and preserves the property and all financial records.
- Archived properties are excluded from normal marketplace listings, public detail access, active-listing quota counting, and new transaction creation.
- Authorized financial users retain access to transaction history for archived properties through transaction/account-scoped queries.
- A property with no transaction history may be hard-deleted using existing media cleanup behavior. This distinction must be tested atomically so a concurrent payment cannot race with deletion/archive.
- Archive must not delete transaction records or their audit links. Archiving must not trigger cleanup that removes data required by the archived property/history policy.

Normal query paths must explicitly exclude archived records. Administrative/account management views may show archived properties with an explicit state.

### Ownership transfer

Transfer requires two-party confirmation:

1. The original account Owner initiates a transfer to a specified target account.
2. The target account Owner accepts it.
3. Backend completes transfer only after both confirmations and revalidates both accounts, membership, property, and current source ownership atomically.
4. On completion, update the property’s current `accountId` to the new account. New account users may record new payments only after completion and subject to normal eligibility.
5. Existing transaction records retain their original immutable `accountId`; history never moves to the new account.

Use an append-only ownership-transfer audit record or event history containing property ID, source/target account IDs, initiating Owner, accepting Owner, initiation/acceptance/completion timestamps, and outcome. Store actor IDs and immutable account references sufficient to prove both confirmations. Every transfer action must be authorized against the relevant account context; an Agency Admin or Member cannot substitute for either Owner. Prevent duplicate/stale transfer completion with a version/conditional update or transaction.

Legacy personal properties without `accountId` must first be attached to the correct original personal account after verifying original Agent ownership. Only then may transfer start. Do not attach a legacy property directly to the target account or rewrite historical transaction ownership.

**Technical detail to confirm during Stage 2 planning:** whether properties with transaction history may be transferred while archived, and whether transfer is limited to approved properties. The approved contract defines account confirmations and financial-history behavior, but not those lifecycle eligibility conditions.

## 15. Idempotency and concurrent refund enforcement

For every create endpoint:

1. Authenticate and reauthorize the caller for the selected account and operation before looking up or returning an idempotent replay.
2. Resolve the account from trusted context and build a canonical request hash from validated client fields plus server-resolved ownership/type context.
3. Look up or insert by `{ accountId, idempotencyKey }`.
4. If the key exists with the same hash, return the original record/result without creating a record or repeating side effects.
5. If the key exists with a different hash, return HTTP `409 IDEMPOTENCY_KEY_REUSED`; do not create a record.
6. Use the unique compound database index as the final concurrency guard. Handle duplicate-key races by loading and comparing the existing record after reauthorization.

Refund total enforcement must be safe under concurrent requests. Recommended approach: in a MongoDB transaction, lock/conditionally increment a refund-version field on the original payment (or use an equivalent compare-and-set serialization point), calculate the sum of existing refund records for that original payment, verify `existingRefundCents + requestedRefundCents <= originalPayment.amountCents`, and insert the refund under the same session. Retry only transaction conflicts; never allow a partial write. Adjustments are excluded from this calculation. Use replica-set-backed integration tests for concurrent refund attempts.

## 16. Revenue accounting and dashboard contract

All values are integer USD cents internally and serialized as integer cents or exact two-decimal USD amounts consistently. Do not mix currencies or use floating point for accounting sums.

For an account or Sale/Rent scope, include only property transaction records belonging to the resolved immutable account. Exclude `SubscriptionPayment`, global `FinancialTransaction`, property asking prices, unconfirmed records, and unrelated amounts.

```text
Gross Payments = SUM(amountCents for payment records)
Adjustments    = SUM(signed amountCents for adjustment records linked to those payments)
Refunds        = SUM(positive amountCents for refund records linked to those payments)
Net Revenue    = Gross Payments + Adjustments - Refunds
```

Sale/Rent breakdowns apply the same formula independently, assigning each payment, adjustment, and refund to the original payment’s `transactionType`. Adjustments are summed with their sign. Refund totals are displayed as positive refunded amounts and subtracted only in Net Revenue. Refund caps remain based on original payment amount less prior refunds; adjustments never alter the cap. Use deterministic integer arithmetic and do not clamp a negative net result to zero without a separately approved accounting decision.

Dashboard response rules:

| Plan/context | Returned financial metrics |
|---|---|
| Free personal Agent | None; retain existing property counts only. |
| Pro personal Agent | `grossPaymentsCents`, `adjustmentsCents`, `refundsCents`, `netRevenueCents`; no Sale/Rent property or revenue breakdown. |
| Agency Owner | Agency totals for all four figures and Sale/Rent breakdowns for all four figures. |
| Agency Admin | Same Agency revenue fields as Agency Owner. |
| Agency Member | No financial fields whatsoever, while retaining permitted property metrics. |

Only return revenue once the property transaction source and aggregation are available. Do not fabricate zero totals when the source is unavailable. The plan and role are resolved server-side; client plan codes never authorize fields. Preserve the existing Phase 2 envelope and count semantics where possible. Existing Free counts include all account properties and Sale/Rent buckets use `listingType` (`backend/routes/propertyRoutes.js`, dashboard metrics handler); do not silently change those counts as part of revenue work. Agency Member metric tests must assert no financial keys while retaining property counts.

Example financial projections inside the existing `{ accountId, planCode, metrics }` response:

```json
// Free
{ "metrics": { "totalProperties": 4, "totalSaleProperties": 2, "totalRentProperties": 2 } }

// Pro
{ "metrics": {
  "totalProperties": 4,
  "grossPaymentsCents": 12500000,
  "adjustmentsCents": -5000,
  "refundsCents": 10000,
  "netRevenueCents": 12485000
} }

// Agency Owner/Admin; each Sale/Rent category uses the same four formulas
{ "metrics": {
  "totalProperties": 10,
  "totalSaleProperties": 6,
  "totalRentProperties": 4,
  "grossPaymentsCents": 20000000,
  "adjustmentsCents": 0,
  "refundsCents": 50000,
  "netRevenueCents": 19950000,
  "saleRevenue": {
    "grossPaymentsCents": 15000000,
    "adjustmentsCents": 0,
    "refundsCents": 50000,
    "netRevenueCents": 14950000
  },
  "rentRevenue": {
    "grossPaymentsCents": 5000000,
    "adjustmentsCents": 0,
    "refundsCents": 0,
    "netRevenueCents": 5000000
  }
} }

// Agency Member: property metrics only; no financial keys
{ "metrics": { "totalProperties": 10, "totalSaleProperties": 6, "totalRentProperties": 4 } }
```

These are shape examples, not fabricated values. In a real response, numbers come only from the scoped transaction aggregation. When that source is unavailable, do not include substitute zero-valued revenue fields.

## 17. Proposed property transaction API

All endpoints require authenticated Agent account context and explicit financial permission except ownership-transfer endpoints, which use explicit Owner checks for each side. Mount a separate property-transaction router using existing `/api` conventions in `backend/server.js`. No endpoint here changes `/api/financial` or `/api/subscription` semantics.

### Create payment

`POST /api/property-transactions` — requires `Idempotency-Key` header; body:

```json
{
  "propertyId": "<ObjectId>",
  "transactionType": "sale",
  "amountCents": 12500000,
  "currency": "USD",
  "paymentMethod": "ZAAD",
  "paymentDate": "2027-01-15",
  "rentalPeriod": null,
  "reference": "optional",
  "notes": "optional"
}
```

Response `201` for a new record or the original successful result for a same-payload replay:

```json
{
  "transaction": {
    "id": "<ObjectId>",
    "accountId": "<resolved account ObjectId>",
    "propertyId": "<ObjectId>",
    "recordType": "payment",
    "transactionType": "sale",
    "amountCents": 12500000,
    "currency": "USD",
    "paymentMethod": "ZAAD",
    "paymentDate": "2027-01-15",
    "status": "confirmed",
    "recordedBy": "<authenticated user ObjectId>",
    "createdAt": "<timestamp>",
    "updatedAt": "<timestamp>"
  },
  "replayed": false
}
```

The response/UI must explain that `confirmed` is the account user’s self-report of receipt, not independent verification by HantiRaad or a provider.

### Create adjustment and refund

- `POST /api/property-transactions/:paymentId/adjustments` body: `{ "amountCents": -5000, "adjustmentDate": "2027-01-16", "reason": "…", "reference": "…", "notes": "…" }`.
- `POST /api/property-transactions/:paymentId/refunds` body: `{ "amountCents": 5000, "refundDate": "2027-01-17", "paymentMethod": "Cash", "reason": "…", "reference": "…", "notes": "…" }`.
- Both require `Idempotency-Key`, reauthorize before replay, validate the original payment under the same account, and return the immutable created record plus replay indicator.

### List, detail, and reports

- `GET /api/property-transactions` — account-scoped, paginated list with validated filters for property, record type, Sale/Rent type, date range, and payment method.
- `GET /api/property-transactions/:id` — query by both `_id` and resolved `accountId`.
- `GET /api/property-transactions/revenue` — account/role/plan-scoped defined revenue totals; Agency Members are denied and never receive financial response fields.
- Archived property transaction history remains accessible to authorized financial users.
- No generic PATCH/PUT/DELETE transaction endpoints. Corrections/refunds are new records only.

### Ownership transfer

- `POST /api/property-transfers` — source Owner only; body `{ "propertyId": "…", "targetAccountId": "…" }`. Derive source account from the selected authorized context; do not accept it as an authoritative body field. Return a transfer ID, property ID, source/target account IDs, and `awaiting_target_acceptance` state.
- `POST /api/property-transfers/:id/accept` — target Owner only; body contains no account/actor authority. Resolve target account from authenticated context, verify it matches the transfer target, and atomically complete the transfer after confirming the source Owner’s initiation. Return the completed transfer record and current property account ID.
- `GET /api/property-transfers/:id` — only source/target Owners in their relevant contexts may read the transfer audit. Use ID plus authorized source/target account conditions in the query.
- Transfer and acceptance actions require idempotency protection or equivalent conditional versioning so retries cannot duplicate completion. Each actor is reauthorized before replay.

## 18. Error contract

Use stable machine-readable codes and do not reveal whether another tenant’s transaction exists.

| Condition | HTTP | Suggested code |
|---|---:|---|
| No/invalid authentication | 401 | Existing auth code (`AUTH_REQUIRED`/`TOKEN_INVALID`) |
| Non-Agent or invalid global role | 403 | `FORBIDDEN` |
| Selected account required/invalid | 400 | Existing `ACCOUNT_CONTEXT_REQUIRED` / `INVALID_ACCOUNT_ID` |
| Caller not active member/owner | 403 | Existing `ACCOUNT_FORBIDDEN` / `ACCOUNT_PERMISSION_DENIED` |
| Agency Member financial access | 403 | `ACCOUNT_PERMISSION_DENIED` or stable `FINANCIAL_ACCESS_DENIED` |
| Invalid transaction ID/date/amount/currency/method/type/rental period | 400 | `VALIDATION_ERROR` with field errors |
| Property absent in authorized account | 404 | `PROPERTY_NOT_FOUND` (do not disclose foreign-account existence) |
| Property not eligible, archived, or listing type mismatch | 409 | `PROPERTY_TRANSACTION_NOT_ALLOWED` with safe reason code |
| Transaction absent in authorized account | 404 | `TRANSACTION_NOT_FOUND` |
| Same idempotency key, different payload | 409 | `IDEMPOTENCY_KEY_REUSED` |
| Refund exceeds remaining original payment amount | 409 | `REFUND_LIMIT_EXCEEDED` |
| Transfer not in valid/authorized state | 409/403 | `TRANSFER_STATE_CONFLICT` / `TRANSFER_FORBIDDEN` |
| Unknown effective plan / unavailable revenue source | 503 | `PLAN_ENTITLEMENT_UNAVAILABLE` / `REVENUE_UNAVAILABLE` |

Do not return stack traces, other account IDs, or foreign transaction/property details in errors.

## 19. Frontend contract

- Use selected account ID for every property transaction, revenue, archive, and transfer request; backend resolution and authorization remain final authority.
- Clear or invalidate transaction/revenue state on account-context change and preserve existing dashboard account/revision stale-response checks.
- Show transaction controls to personal owners and Agency Owners/Admins; hide from Members as UX only. Still handle backend 403 responses.
- Explain that payment `confirmed` is user-recorded receipt, not provider verification.
- Display USD amounts with clear precision and show Gross Payments, Adjustments, Refunds, and Net Revenue distinctly. Agency breakdown applies the same four values for Sale and Rent.
- Never render a fake `$0` for unavailable metrics. If source is unavailable, use the existing localized unavailable/loading pattern.
- Add Somali and English translations for payment methods, record types, date/rental-period validation, permissions, archive/transfer states, and accounting labels.

## 20. Phase 3 test plan

### Unit/model validation

- USD-only and integer-cent validation; reject fractional cents, zero/negative payment or refund, zero adjustment, and unsafe ranges.
- Payment method enum; strict date-only calendar validation; optional strict rent period; rent-only rental period.
- Required original payment, reason, and own date for adjustments/refunds.
- Immutable account/property/actor/record fields and no update/delete operation for confirmed records.
- Unique `{ accountId, idempotencyKey }` and request-hash comparison.

### Authorization, integration, and tenant isolation

- Personal Owner, Agency Owner, and Agency Admin can create/list/read/revenue; Agency Member receives 403 for all financial routes.
- Member property metrics remain available, but raw response has no financial field keys.
- Global Admin ledger remains separate; global Admin role does not grant tenant transaction access by itself.
- Cross-account transaction ID, property ID, original-payment ID, and account substitution denied without foreign-record disclosure.
- Client-supplied `accountId`, `recordedBy`, or payment status cannot override trusted context.
- Reauthorize before idempotent replay; revoked membership cannot retrieve a previous result.

### Property lifecycle and transfer

- Pending/rejected denied; approved property accepts each permitted availability state when type matches.
- Sale/Rent mismatch and Land Rent denied; archived property cannot receive payment.
- Delete with history archives and preserves property/transactions; delete without history retains separately documented behavior.
- Normal public listing excludes archived; authorized account history includes archived property transactions.
- Transfer requires source Owner initiation and target Owner acceptance; both confirmations required; stale/double completion denied.
- Historical account IDs stay unchanged; new account can record after completion; legacy personal property first attaches to correct original account.
- Race test for simultaneous payment creation and delete/archive.

### Idempotency and concurrency

- Same key/same payload returns original result and creates one record.
- Same key/different payload returns 409 and creates no second record.
- Concurrent duplicate create requests create one record.
- Concurrent partial refunds cannot exceed original payment; test sequential, simultaneous, full, and over-cap cases on a replica set.
- Adjustments never affect refund cap; multiple partial refunds sum against original payment only.

### Accounting and dashboard

- Gross, signed adjustments, positive refunds, and net formula at account and Sale/Rent scopes.
- Refund and adjustment assigned to original payment’s Sale/Rent bucket.
- Records in another account excluded.
- Asking prices, subscription payment, Admin ledger rows, and unrelated records excluded.
- Free no financial fields; Pro total four figures without Sale/Rent breakdown; Agency Owner/Admin totals and Sale/Rent breakdown; Member no financial fields.
- Unavailable source is not a fabricated zero; a genuine available empty ledger returns actual zeros.
- Account switching never displays previous account transactions/revenue.

### Regression

- Existing Phase 1 subscription entitlements/payment idempotency tests remain unchanged and passing.
- Existing Phase 2 property metric counts and plan projection remain unchanged apart from the approved Agency Member financial-field omission.
- Existing Admin FinancialTransaction create/verify/reject/refund/report/export behavior remains unchanged.
- Existing property approval, availability, public listing, media cleanup, and account ownership tests pass.

## 21. Implementation order and acceptance gates

1. **Finalize contract/schema review:** settle only technical questions in §14 and §22 and confirm error/response serialization. Acceptance: model and accounting formulas are unambiguous.
2. **Permission and model:** add explicit financial permission and PropertyTransaction schema/indexes. Acceptance: model validation and role matrix tests pass; existing permission behavior is unchanged.
3. **Payment API and idempotency:** implement immutable confirmed payments with scoped property eligibility. Acceptance: duplicate/concurrent replay tests, cross-account denial, and approved-property tests pass.
4. **Adjustment/refund API:** implement immutable linked records and transactional refund cap. Acceptance: adjustment arithmetic, multiple partial refunds, full refund, over-cap, and concurrency tests pass.
5. **Archive and ownership transfer:** implement archive-on-delete-with-history and two-owner transfer audit lifecycle. Acceptance: no transaction-backed hard delete; legacy attachment and historical account isolation verified.
6. **Revenue aggregation/API:** implement defined totals from PropertyTransaction only. Acceptance: formula fixtures and source exclusion tests pass; no unauthorized financial keys.
7. **Dashboard/frontend/localization:** integrate plan/role projections and account switching. Acceptance: exact plan/role API shapes and stale-response tests pass in Somali and English UI.
8. **Regression and rollout review:** run relevant/full suites, lint/build, inspect indexes and migration/backfill reports. Acceptance: Admin ledger, subscription system, Phase 1 entitlements, and Phase 2 property counts preserve approved behavior.

## 22. Remaining technical issues (not policy decisions)

These implementation details should be resolved during Stage 2 design review without changing approved business rules:

1. Select bounded maximum `amountCents` and text lengths consistently with API limits and integer-safe arithmetic.
2. Choose whether transfer audit is one immutable transfer document with append-only events or separate immutable events; neither party’s confirmation evidence may be erased.
3. Define replay HTTP status/headers precisely while returning the original result and a replay indicator.
4. Confirm all public/account property query paths requiring `archivedAt: null` and choose indexes after inspecting actual query plans.
5. Establish replica-set requirements for transactional refund and transfer tests/deployment; existing subscription/Admin refund code uses sessions/transactions and can inform the implementation.
6. Define display timezone for date-only business dates. Storage and API values remain exact date strings with no timezone conversion.

No item here reopens approved role, currency, payment, property eligibility, archive, transfer confirmation, refund cap, date, idempotency, or dashboard rules.
