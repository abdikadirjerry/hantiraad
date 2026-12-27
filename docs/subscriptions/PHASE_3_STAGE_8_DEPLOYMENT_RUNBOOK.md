# HantiRaad Phase 3 — Stage 8 Deployment & Verification Runbook

**Scope:** Controlled deployment, index verification, MongoDB capability verification, and rollback procedures for Phase 3 (`properties` archive fields, `propertytransactions`, and `propertytransfers`).

> [!IMPORTANT]
> This runbook is **operator-controlled**. Application startup runs with `autoIndex: false` ([db.js](file:///home/abdikadir_jerry/repos/hantiraad/backend/config/db.js)) and must **never** create production indexes or run migrations automatically. Do not connect automated test suites or non-production audit commands to production databases.

> [!CAUTION]
> Never expose database connection strings, credentials, tokens, or raw MongoDB driver error messages in terminal logs, tickets, or reports.

---

## 1. Backup and Recovery Requirements

Before any production change:

1. Take a consistent database backup/snapshot using your MongoDB hosting provider or `mongodump` covering at minimum:
   - `properties`
   - `propertytransactions`
   - `propertytransfers`
   - `agentaccounts`
   - `accountmemberships`
   - `agentsubscriptions`
2. Record the backup timestamp, snapshot ID, and storage location **outside the Git repository**.
3. Verify the backup can be restored to an isolated disposable environment before proceeding.
4. Confirm point-in-time recovery (PITR) or oplog retention is active for the deployment window.
5. Confirm that **no** legacy `FinancialTransaction` or `SubscriptionPayment` collections are modified as part of Phase 3 rollout.

---

## 2. Compatible Application Deployment (Financial Writes Disabled)

Deploy in **expand → verify → activate** order:

1. Verify `backend/config/db.js` keeps `autoIndex: false` and models (`PropertyTransaction`, `PropertyTransfer`) keep `autoIndex: false`.
2. Deploy the compatible application build with traffic to Phase 3 write routes blocked at the API gateway/reverse proxy (or before pointing external clients at the new UI controls):
   - `POST /api/property-transactions`
   - `POST /api/property-transactions/:paymentId/adjustments`
   - `POST /api/property-transactions/:paymentId/refunds`
   - `POST /api/property-transfers`
   - `POST /api/property-transfers/:id/accept`
   - `POST /api/property-transfers/:id/reject`
3. Note that `GET /api/health` reports **database connectivity only** (`database: "connected"` and `financialWritesReady: "not_checked"`). Do **not** treat HTTP 200 from `/api/health` as proof that indexes or replica-set transactions are ready.

---

## 3. Non-Production Duplicate and Invalid-Data Preflight

Run the strictly read-only audit script against a **non-production** database or restored production snapshot (never directly against production with this script):

```bash
NODE_ENV=test \
MONGO_URI="mongodb://127.0.0.1:27017/hantiraad_stage8_preflight" \
PHASE3_INDEX_AUDIT_ALLOWED_URI="mongodb://127.0.0.1:27017/hantiraad_stage8_preflight" \
PHASE3_INDEX_AUDIT_TARGET="non-production" \
node backend/scripts/phase3-index-audit.js
```

For an approved remote non-production host, also set:

```bash
PHASE3_INDEX_AUDIT_NONPROD_HOSTS="staging-db.example.internal"
```

### Target Safety Controls (Fail-Closed)

`validateAuditTarget` rejects execution if any of the following fail:

- `MONGO_URI` and `PHASE3_INDEX_AUDIT_ALLOWED_URI` are missing or do not match identically.
- `PHASE3_INDEX_AUDIT_TARGET` is not literally `"non-production"`.
- `NODE_ENV` is `"production"`.
- URI protocol is not `mongodb:` or `mongodb+srv:`, or lacks a host or database name.
- Host matches a known or configured production host (`PHASE3_INDEX_AUDIT_PRODUCTION_HOSTS`).
- Database name is or contains a `prod`, `production`, or `live` token.
- Host is remote and not listed in `PHASE3_INDEX_AUDIT_NONPROD_HOSTS`.

### What the Preflight Checks (Strictly Read-Only)

- Collection existence for `properties`, `propertytransactions`, and `propertytransfers`.
- Exact index definitions (ordered keys, name, `unique`, `sparse`, `partialFilterExpression`, default `{ locale: "simple" }` collation only, no unexpected options such as `hidden` or `expireAfterSeconds`).
- Duplicate groups and excess duplicate documents (computed separately from invalid-document checks):
  - `propertytransactions`: `{ accountId, idempotencyKey }`
  - `propertytransfers`: `{ sourceAccountId, idempotencyKey }`
  - `propertytransfers`: `{ propertyId }` where `state: "awaiting_target_acceptance"`
- Invalid historical documents for both required fields and `idempotencyKey`:
  - Missing or `null` required fields (`accountId`, `sourceAccountId`, `propertyId`, `idempotencyKey`)
  - Non-string `idempotencyKey` values
  - Length `< 8` or `> 128` Unicode code points
  - Non-printable or non-ASCII characters (including control characters, `\n`, `\r`, `\t`, `\0`, DEL, Unicode)
  - Leading or trailing ASCII spaces (internal printable ASCII spaces remain valid)
- `summary.overallResult` is `"PASS"` **only** when all three hold:
  - `summary.indexAndDuplicatePreflightClear === true`
  - `capabilities.supportsTransactions === true`
  - `capabilities.transactionProbe.status === "passed"`
- Otherwise `summary.overallResult` is `"FAIL"` and the CLI exits with non-zero status (`1`). This includes missing collections, missing/misconfigured indexes, duplicate groups, invalid historical documents, `supportsTransactions !== true`, and any non-passing probe status (`failed`, `skipped_no_client`, `skipped_no_collection`, `unsupported_topology`, `not_run`, or any unknown status).

> [!WARNING]
> If the preflight reports **any** duplicate groups or invalid historical documents, **STOP**. Do not delete, merge, normalize, or pick winners automatically. Resolve anomalies under an explicit, audited data-remediation plan before building unique indexes.

---

## 4. Operator-Controlled Index Creation Procedure

Execute manually in `mongosh` during an approved maintenance window **only after** backups are verified and duplicate/invalid-data preflight is completely clear (`summary.overallResult === "PASS"`).

Use the exact index names, ordered key specifications, and options below (create **unique** indexes first, then secondary indexes). Do not add `hidden`, `expireAfterSeconds`, `sparse`, or custom collations.

### `propertytransactions` (5 indexes)

```javascript
db.propertytransactions.createIndex(
  { accountId: 1, idempotencyKey: 1 },
  { name: "uniq_account_idempotency", unique: true }
);
db.propertytransactions.createIndex(
  { accountId: 1, paymentDate: -1, _id: -1 },
  { name: "account_payment_date" }
);
db.propertytransactions.createIndex(
  { accountId: 1, transactionType: 1, currency: 1, paymentDate: -1 },
  { name: "account_revenue_type_date" }
);
db.propertytransactions.createIndex(
  { accountId: 1, propertyId: 1, createdAt: -1, _id: -1 },
  { name: "account_property_history" }
);
db.propertytransactions.createIndex(
  { accountId: 1, originalPaymentId: 1, recordType: 1 },
  { name: "account_original_record_type" }
);
```

### `propertytransfers` (5 indexes)

> [!NOTE]
> `propertytransfers` intentionally keeps **both** the ordinary `propertyId_1` index and the partial unique `uniq_pending_property_transfer` index. Do not drop `propertyId_1` unless production query-plan evidence confirms it is unused.

```javascript
db.propertytransfers.createIndex(
  { propertyId: 1 },
  { name: "uniq_pending_property_transfer", unique: true, partialFilterExpression: { state: "awaiting_target_acceptance" } }
);
db.propertytransfers.createIndex(
  { sourceAccountId: 1, idempotencyKey: 1 },
  { name: "uniq_transfer_source_idempotency", unique: true }
);
db.propertytransfers.createIndex(
  { propertyId: 1 },
  { name: "propertyId_1" }
);
db.propertytransfers.createIndex(
  { sourceAccountId: 1, createdAt: -1, _id: -1 },
  { name: "sourceAccountId_1_createdAt_-1__id_-1" }
);
db.propertytransfers.createIndex(
  { targetAccountId: 1, state: 1, createdAt: -1, _id: -1 },
  { name: "targetAccountId_1_state_1_createdAt_-1__id_-1" }
);
```

### `properties` (12 indexes)

Verify which indexes already exist before running `createIndex` (only create missing ones):

```javascript
db.properties.createIndex({ accountId: 1 }, { name: "accountId_1" });
db.properties.createIndex({ archivedAt: 1 }, { name: "archivedAt_1" });
db.properties.createIndex({ entitlementVisibility: 1 }, { name: "entitlementVisibility_1" });
db.properties.createIndex({ isFeatured: 1 }, { name: "isFeatured_1" });
db.properties.createIndex({ agent: 1 }, { name: "agent_1" });
db.properties.createIndex({ status: 1 }, { name: "status_1" });
db.properties.createIndex({ availability: 1 }, { name: "availability_1" });
db.properties.createIndex(
  { status: 1, availability: 1, createdAt: -1 },
  { name: "status_1_availability_1_createdAt_-1" }
);
db.properties.createIndex(
  { status: 1, availability: 1, propertyCategory: 1, listingType: 1, price: 1 },
  { name: "status_1_availability_1_propertyCategory_1_listingType_1_price_1" }
);
db.properties.createIndex(
  { agent: 1, createdAt: -1 },
  { name: "agent_1_createdAt_-1" }
);
db.properties.createIndex(
  { accountId: 1, status: 1, availability: 1, createdAt: 1, _id: 1 },
  { name: "accountId_1_status_1_availability_1_createdAt_1__id_1" }
);
db.properties.createIndex(
  { accountId: 1, archivedAt: 1, status: 1, availability: 1 },
  { name: "accountId_1_archivedAt_1_status_1_availability_1" }
);
```

On MongoDB 4.2+, `createIndex` builds indexes using an optimized hybrid build that permits concurrent reads and writes. Monitor replica-set lag and IOPS during creation.

---

## 5. Exact Index Verification After Creation

1. In non-production / restored snapshot, re-run `node backend/scripts/phase3-index-audit.js` and confirm:
   - `summary.missingCollections === 0`
   - `summary.missingOrMisconfiguredIndexes === 0`
   - `summary.duplicateGroups === 0`
   - `summary.excessDuplicateDocuments === 0`
   - `summary.invalidDocuments === 0`
   - `summary.indexAndDuplicatePreflightClear === true`
   - `capabilities.supportsTransactions === true`
   - `capabilities.transactionProbe.status === "passed"`
   - `summary.overallResult === "PASS"` (CLI exit code `0`)
2. In production `mongosh`, inspect `getIndexes()` directly for all three collections (read-only):

```javascript
db.properties.getIndexes();
db.propertytransactions.getIndexes();
db.propertytransfers.getIndexes();
```

Confirm for every index:

- Exact ordered `key` document.
- Exact `name`.
- Exact `unique` flag (`true` only where specified).
- `sparse` absent or `false`.
- Exact `partialFilterExpression` (`{ state: "awaiting_target_acceptance" }` only on `uniq_pending_property_transfer`; absent on all others).
- `collation` absent or exactly `{ locale: "simple" }`.
- No `hidden`, `expireAfterSeconds`, or other unexpected options.

---

## 6. Query-Plan Verification (`explain("executionStats")`)

Run read-only `explain("executionStats")` checks with representative account/property ObjectIds (replace placeholders with non-sensitive test or sampled IDs) and confirm `IXSCAN` (not unintended `COLLSCAN` at scale) and reasonable `totalDocsExamined` vs `nReturned`:

### A. Transaction list and idempotency lookup

```javascript
db.propertytransactions.find({
  accountId: ObjectId("<ACCOUNT_ID>"),
  idempotencyKey: "<SAMPLE_KEY>",
}).explain("executionStats"); // Expect IXSCAN on uniq_account_idempotency

db.propertytransactions.find({
  accountId: ObjectId("<ACCOUNT_ID>"),
  recordType: "payment",
}).sort({ paymentDate: -1, _id: -1 }).limit(25).explain("executionStats"); // Expect IXSCAN on account_payment_date
```

### B. Property payment history and refund cap lookup

```javascript
db.propertytransactions.find({
  accountId: ObjectId("<ACCOUNT_ID>"),
  propertyId: ObjectId("<PROPERTY_ID>"),
}).sort({ createdAt: -1, _id: -1 }).limit(25).explain("executionStats"); // Expect IXSCAN on account_property_history

db.propertytransactions.find({
  accountId: ObjectId("<ACCOUNT_ID>"),
  originalPaymentId: ObjectId("<PAYMENT_ID>"),
  recordType: "refund",
}).explain("executionStats"); // Expect IXSCAN on account_original_record_type
```

### C. Revenue aggregation

```javascript
db.propertytransactions.explain("executionStats").aggregate([
  { $match: { accountId: ObjectId("<ACCOUNT_ID>"), recordType: "payment", status: "confirmed", currency: "USD" } },
  { $group: { _id: "$transactionType", grossPaymentsCents: { $sum: { $toDecimal: "$amountCents" } } } },
]); // Expect IXSCAN on account_revenue_type_date
```

### D. Transfer lookups and pending uniqueness

```javascript
db.propertytransfers.find({
  sourceAccountId: ObjectId("<SOURCE_ACCOUNT_ID>"),
}).sort({ createdAt: -1, _id: -1 }).limit(25).explain("executionStats"); // Expect IXSCAN on sourceAccountId_1_createdAt_-1__id_-1

db.propertytransfers.find({
  targetAccountId: ObjectId("<TARGET_ACCOUNT_ID>"),
  state: "awaiting_target_acceptance",
}).sort({ createdAt: -1, _id: -1 }).limit(25).explain("executionStats"); // Expect IXSCAN on targetAccountId_1_state_1_createdAt_-1__id_-1

db.propertytransfers.find({
  propertyId: ObjectId("<PROPERTY_ID>"),
  state: "awaiting_target_acceptance",
}).explain("executionStats"); // Compare uniq_pending_property_transfer vs propertyId_1
```

### E. Archive and active property queries

```javascript
db.properties.find({
  accountId: ObjectId("<ACCOUNT_ID>"),
  archivedAt: null,
  status: "approved",
  availability: "available",
}).explain("executionStats"); // Expect IXSCAN on accountId_1_archivedAt_1_status_1_availability_1

db.properties.find({
  status: "approved",
  availability: "available",
  archivedAt: null,
}).sort({ createdAt: -1 }).limit(20).explain("executionStats"); // Observe plan; confirm latency is acceptable
```

> [!TIP]
> For legacy personal properties missing `accountId`, verify the `agent` branch uses `agent_1` or `agent_1_createdAt_-1`.

---

## 7. Replica-Set and Transaction Capability Verification

Multi-document ACID transactions are **mandatory** for:

- Atomic payment/adjustment/refund writes with archive/transfer version guards (`financialVersion`).
- Refund cap serialization (`refundVersion` compare-and-set).
- Two-owner ownership transfer initiation and completion.

Run read-only operator checks in `mongosh` (do **not** paste credentials or raw connection strings into reports):

```javascript
// 1. Topology & sessions (must be replica set with setName OR sharded with msg: "isdbgrid",
//    and logicalSessionTimeoutMinutes present).
const h = db.adminCommand({ hello: 1 });
printjson({
  msg: h.msg || null,
  setName: h.setName || null,
  isWritablePrimary: h.isWritablePrimary,
  maxWireVersion: h.maxWireVersion,
  logicalSessionTimeoutMinutes: h.logicalSessionTimeoutMinutes,
});

// 2. Server version.
printjson({ version: db.adminCommand({ buildInfo: 1 }).version });

// 3. Feature compatibility version (may require clusterMonitor role).
printjson(db.adminCommand({ getParameter: 1, featureCompatibilityVersion: 1 }));

// 4. Read-only transaction probe (no writes, no collection creation).
const session = db.getMongo().startSession();
try {
  session.startTransaction({ readConcern: { level: "local" } });
  session.getDatabase(db.getName()).properties.findOne({}, { _id: 1 });
  session.commitTransaction();
  print("READ_ONLY_TRANSACTION_PROBE: PASSED");
} finally {
  session.endSession();
}
```

Requirements to pass:

- MongoDB server version **4.2+** (recommended **6.0+** / **7.0+**) with matching FCV.
- Topology is **replica set** (`setName` non-empty) or **sharded cluster** (`msg === "isdbgrid"`). Standalone deployments are **not supported** and fail closed.
- `logicalSessionTimeoutMinutes` is a number (sessions enabled).
- Read-only transaction probe commits without error.
- Driver BSON int64 (`Long` / `BigInt`) aggregation verified in disposable integration tests ([property-transaction-bigint.integration.test.js](file:///home/abdikadir_jerry/repos/hantiraad/backend/tests/property-transaction-bigint.integration.test.js)).

---

## 8. Readiness Checks Before Enabling Writes

Confirm **all** items before lifting the write gate:

- [ ] Backup snapshot taken, verified, and stored outside Git.
- [ ] Preflight audit passed with `overallResult: "PASS"` (zero missing collections, zero missing/misconfigured indexes, zero duplicate groups, zero invalid historical records).
- [ ] Production `getIndexes()` matches all 12 `properties`, 5 `propertytransactions`, and 5 `propertytransfers` definitions exactly.
- [ ] `explain("executionStats")` plans reviewed and acceptable.
- [ ] Topology, server version, FCV, sessions, and read-only transaction probe passed.
- [ ] Verified fail-closed behavior:
  - Payment, adjustment, and refund writes return `503 PAYMENT_STORAGE_UNAVAILABLE` if `uniq_account_idempotency` is missing or misconfigured (checked by `assertIdempotencyIndexReady` using exact `matchesIndex`).
  - Transfer initiation returns `503 TRANSFER_STORAGE_UNAVAILABLE` if `uniq_transfer_source_idempotency` or `uniq_pending_property_transfer` is missing or misconfigured (checked by `assertTransferIndexesReady` using exact `matchesIndex`).
  - Refund writes fail closed on standalone MongoDB (`503 PAYMENT_STORAGE_UNAVAILABLE`).
- [ ] Application regression suite, frontend lint, and production build all passed.
- [ ] Confirm in staging that:
  - Agency Members receive `403` on financial routes and zero financial keys in dashboard metrics.
  - Personal Owners and Agency Owners/Admins see their approved plan-scoped projections.
  - Archived properties are excluded from public listings and active counts while historical transactions remain intact.
  - Two-owner transfer leaves historical `PropertyTransaction.accountId` unchanged.

---

## 9. Recovery and Rollback Procedures

If any check fails, a spike in `503 PAYMENT_STORAGE_UNAVAILABLE` / `503 TRANSFER_STORAGE_UNAVAILABLE` occurs, or unexpected errors appear after enabling writes:

1. **Disable Phase 3 write routes immediately** at the API gateway/reverse proxy (keep read routes only if consistent, or gate the entire Phase 3 UI/router).
2. **Roll back application code** to the previous compatible release if needed.
3. **Never drop required unique indexes** (`uniq_account_idempotency`, `uniq_transfer_source_idempotency`, `uniq_pending_property_transfer`) as a routine rollback step.
4. **Never delete, edit, or rewrite immutable `propertytransactions` or `propertytransfers` audit records** during rollback.
5. **Never hard-delete archived transaction-backed properties.**
6. If a data anomaly or accidental write requires investigation:
   - Export affected records read-only outside Git for auditing.
   - Restore to an **isolated** database first to inspect impact.
   - Any corrective financial record after recovery must be recorded as a new immutable adjustment or refund (never by mutating existing payments).
7. Re-run Steps 3–8 in non-production before re-enabling writes.
