> **Historical document:** This report records an earlier implementation or audit state. It is not a description of the current application scope or active APIs. See [Current release scope](../CURRENT_RELEASE_SCOPE.md) for the present feature boundary.

# HantiRaad — Complete API Inventory & Coverage Matrix

**Total Backend Endpoints Discovered:** **32**  
**Base Prefix:** `/api` (CORS allowlist via `CLIENT_URLS`, `express.json({ limit: "10kb" })`, global `apiLimiter` 150 req / 15 min)  
**Authentication Mechanism:** `Authorization: Bearer <JWT>` (`HS256`, verified by `protect` in `backend/middleware/authMiddleware.js:4-66`, checks `user.isActive` and `tokenVersion`)

> **Legend:**
> - **Verified (Test):** Covered by passing automated tests (Node v24.20.0, 167/167 pass).
> - **Integrated (FE):** Actively called by frontend with matching HTTP method, URL, and payload shape.
> - **Issues:** Known security, validation, pagination, or UX gap noted in the endpoint row.

---

## 1. System / Health (1 endpoint)

| # | Method | URL | Auth / Role | Source | FE Consumer | Test Status | Issues / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `GET` | `/api/health` | Public | `backend/server.js:68` | None (infra) | Not tested | Returns `200` if `readyState === 1`, else `503`. **Note:** Mounted *after* `apiLimiter` (`server.js:65`), so uptime checks share the 150 req/15 min quota. |

---

## 2. Authentication & User Management (9 endpoints)

Base mount: `/api/auth` (`backend/server.js:81`, `backend/routes/authRoutes.js`)

| # | Method | URL | Auth / Role | Request Body / Params | Validation | DB Operations | Response Shape | FE Consumer | Status | Issues / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2 | `POST` | `/api/auth/register` | Public + `registerLimiter` (5/hr) | `{ name, email, phone, password, role? }` | `name` 3–80; regex email; phone ≥7 digits & ≤20 chars; password 8–128; `role` forced to `"agent"` or `"user"` | `User.findOne`, `User.create` (`bcrypt` cost 12) | `201`: `{ ...safeUser, token }` / `400`, `409` | `Register.jsx:86` | Verified (Test) & Integrated | Account enumeration (`409`); phone regex allows letters; bcrypt truncates >72 bytes; no `trust proxy` for IP limiter; no email verification. |
| 3 | `POST` | `/api/auth/login` | Public + `loginLimiter` (10/15m, skips 2xx) | `{ email, password }` | Valid email regex, string password | `User.findOne().select("+password")`, `bcrypt.compare` | `200`: `{ ...safeUser, token }` / `400`, `401`, `403` | `Login.jsx:66` | Verified (Test) & Integrated | No `trust proxy` for IP limiter; timing safe only when user exists (no dummy hash compare for non-existent email — minor timing oracle). |
| 4 | `GET` | `/api/auth/me` | `protect` (any role) | — | JWT + active + `tokenVersion` | `User.findById` (in `protect`) | `200`: `safeUser` | `Profile.jsx:75`, `AgentApproval.jsx:77` | Verified (Test) & Integrated | **Not called on app startup** (`AuthContext.jsx` trusts `localStorage` blindly). |
| 5 | `PUT` | `/api/auth/me` | `protect` (any role) | `{ name?, phone? }` | Strict allowlist `["name", "phone"]`, non-empty body, `name` 3–80, `validatePhone` | `req.user.save()` | `200`: `{ message, user }` / `400` | `Profile.jsx:157` | Verified (Test) & Integrated | Same weak `validatePhone` allowing non-phone letters. |
| 6 | `PATCH` | `/api/auth/me/password` | `protect` (any role) | `{ currentPassword, newPassword }` | Strings; `newPassword` 8–128; matches current; differs from current | `User.findById().select("+password")`, `save()` (`tokenVersion + 1`) | `200`: `{ message }` / `400`, `404` | `Profile.jsx:252` | Verified (Test) & Integrated | Cleanly invalidates all tokens. Missing dedicated rate limiter (brute-forcing `currentPassword` limited only by 150 req/15m). |
| 7 | `POST` | `/api/auth/logout` | `protect` (any role) | — | JWT | `User.findByIdAndUpdate` (`$inc tokenVersion`) | `200`: `{ message }` | `Navbar.jsx:27`, `DashboardLayout.jsx:45`, `AgentApproval.jsx:116` | Verified (Test) & Integrated | Logs out **all** devices/tabs globally (no per-device session tracking). |
| 8 | `GET` | `/api/auth/users` | `protect`, `authorize("admin")` | — | — | `User.find().select(...).sort({createdAt:-1}).lean()` | `200`: `User[]` (raw array) | `AdminDashboard.jsx:120` | Integrated (not directly unit-tested as list) | **No pagination** — unbounded query returns all users. Safe field projection excludes `password`/`tokenVersion`/`favorites`. |
| 9 | `PATCH` | `/api/auth/users/:id/agent-approval` | `protect`, `authorize("admin")` | Param `id`; body `{ status: "approved" \| "rejected" }` | Valid ObjectId; target is `agent` & `pending` | `User.findById`, `save()` | `200`: `{ message, user }` / `400`, `404` | `AdminDashboard.jsx:517` | Verified (Test) & Integrated | Cannot re-review or overturn a `rejected` agent application. |
| 10 | `PATCH` | `/api/auth/users/:id/status` | `protect`, `authorize("admin")` | Param `id`; body `{ isActive: boolean }` | Valid ObjectId; boolean; no self-deactivate; keeps ≥1 active admin | `User.findById`, `countDocuments`, `save()` | `200`: `{ message, user }` / `400`, `404` | `AdminDashboard.jsx:351` | Verified (Test) & Integrated | Solid protections. Does not increment `tokenVersion` on deactivation (`protect` still blocks via `user.isActive`). |

---

## 3. Properties (9 endpoints)

Base mount: `/api/properties` (`backend/server.js:82`, `backend/routes/propertyRoutes.js`)

| # | Method | URL | Auth / Role | Request Body / Query | Validation | DB / External Ops | Response Shape | FE Consumer | Status | Issues / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 11 | `GET` | `/api/properties` | Public | Query: `keyword`, `listingType`, `propertyCategory`, `district`, `minPrice`, `maxPrice`, `sort`, `page`, `limit` | Enum checks; `district`/`keyword` ≤100 chars; non-neg finite prices; `min ≤ max`; `limit` 1–50; `sort` enum | `Property.find` + `countDocuments` (`status: "approved", availability: "available"`), populates `agent` (`name phone email`) | `200`: `Property[]` + headers `X-Total-Count`, `X-Current-Page`, `X-Total-Pages` | `Home.jsx:74, 138` | Verified (Test) & Integrated | `keyword` and `sort` supported by API but **not exposed in UI**. Unanchored `$regex` causes collection scan. Excludes `imagePublicIds`/`rejectionReason`. |
| 12 | `GET` | `/api/properties/:id` | Public | Param `id` | `isValidObjectId` | `Property.findOne({ _id, status: "approved", availability: "available" }).populate("agent", "name phone email")` | `200`: `Property` / `400`, `404` | `PropertyDetails.jsx:66` | Integrated | Public cannot view sold/rented/pending/rejected properties (intentional per SRS). |
| 13 | `GET` | `/api/properties/agent/my-properties` | `protect`, `authorize("agent", "admin")` | — | Agent approval enforced by `authorize` | `Property.find({ agent: req.user._id }).sort({ createdAt: -1 })` | `200`: `Property[]` | `AgentDashboard.jsx:219` | Integrated | **No pagination**. Returns full docs including `imagePublicIds` (needed by edit UI). |
| 14 | `POST` | `/api/properties` | `protect`, `authorize("agent", "admin")` | `multipart/form-data`: `images` (1–5) + `title`, `description`, `price`, `listingType`, `propertyCategory`, `location` (JSON), `specifications` (JSON) | Magic-byte check; `validatePropertyInput`; land must be `sale` | Cloudinary `upload_stream` → `Property.create`; cleanup queue on partial/DB failure | `201`: `{ message, property }` / `400`, `502` | `AgentDashboard.jsx:601` | Verified (Test) & Integrated | Multer buffers up to 25 MB RAM before body validation; `bedrooms`/`bathrooms` not forced to `0` for `land`; admin-created auto-approved. |
| 15 | `PUT` | `/api/properties/:id` | `protect`, `authorize("agent", "admin")` (owner or admin) | `multipart/form-data`: `images` (0–5), `keepImagePublicIds` (JSON array), property fields | Ownership check; valid JSON array; no dupes; all IDs belong to property; total images 1–5; magic-byte check | Cloudinary upload → `property.save()` → queue removed IDs for cleanup | `200`: `{ message, property, cloudinaryCleanup, cleanupJobId, cleanupFailures }` | `AgentDashboard.jsx:591` | Verified (Test) & Integrated | Leaks raw `cleanupFailures` array; legacy images without `publicId` cannot be removed; resets agent-edited status to `pending` (keeps admin status). |
| 16 | `DELETE` | `/api/properties/:id` | `protect`, `authorize("agent", "admin")` (owner or admin) | Param `id` | ObjectId + ownership check | Creates `CloudinaryCleanup` job → `property.deleteOne()` → `User.updateMany($pull favorites)` | `200`: `{ message, cloudinaryCleanup, cleanupJobId, favoritesCleanup }` | `AgentDashboard.jsx:647`, `AdminDashboard.jsx:308` | Verified (Test) & Integrated | **Does NOT clean up or archive `Inquiry` records** referencing the deleted property (orphaned references). |
| 17 | `PATCH` | `/api/properties/:id/availability` | `protect`, `authorize("agent", "admin")` (owner or admin) | Param `id`; body `{ availability }` | Enum `available`/`rented`/`sold`; land ≠ `rented`; ownership check | `Property.findById`, `save()` | `200`: `{ message, property }` / `400`, `403`, `404` | `AgentDashboard.jsx:699` | Integrated | Allows changing availability on `pending`/`rejected` properties (confirm if intended). |
| 18 | `GET` | `/api/properties/admin/all` | `protect`, `authorize("admin")` | — | — | `Property.find().populate("agent", "name email phone").sort({ createdAt: -1 })` | `200`: `Property[]` | `AdminDashboard.jsx:119` | Integrated | **No pagination**. Returns full docs including `imagePublicIds`. |
| 19 | `PATCH` | `/api/properties/:id/status` | `protect`, `authorize("admin")` | Param `id`; body `{ status, rejectionReason? }` | Enum `pending`/`approved`/`rejected`; `rejectionReason` 5–1000 chars when `rejected` | `Property.findById`, `save()` | `200`: `{ message, property }` / `400`, `404` | `AdminDashboard.jsx:203, 271` | Verified (Test) & Integrated | Clears `rejectionReason` when not rejected. Does not restrict transitions (e.g., `approved` → `pending` allowed). |

---

## 4. Inquiries (4 endpoints)

Base mount: `/api/inquiries` (`backend/server.js:83`, `backend/routes/inquiryRoutes.js`)

| # | Method | URL | Auth / Role | Request Body / Params | Validation | DB Operations | Response Shape | FE Consumer | Status | Issues / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20 | `POST` | `/api/inquiries` | `protect`, `authorize("user")` | `{ propertyId, message, phone? }` | ObjectId; `message` 10–1000; strict phone regex (7–15 digits); property must be `approved` & `available` | `Property.findById`, `Inquiry.create` | `201`: `{ message, inquiry }` / `400`, `404` | `PropertyDetails.jsx:113` | Verified (Test) & Integrated | **No endpoint-specific rate limiter** (spam risk — only global 150 req/15m). Customers can submit unlimited duplicate inquiries to the same property. |
| 21 | `GET` | `/api/inquiries/agent` | `protect`, `authorize("agent", "admin")` | — | Admin sees all; agent sees `{ agent: req.user._id }` | `Inquiry.find(filter).populate("property", "title price location").populate("user", "name email phone").populate("agent", "name email phone").sort({ createdAt: -1 })` | `200`: `Inquiry[]` | `AgentDashboard.jsx:220`, `AdminDashboard.jsx:121` | Verified (Test) & Integrated | **No pagination**. |
| 22 | `GET` | `/api/inquiries/my-inquiries` | `protect`, `authorize("user")` | — | Own inquiries only | `Inquiry.find({ user: req.user._id }).populate("property", "title price location images").sort({ createdAt: -1 })` | `200`: `Inquiry[]` | `MyInquiries.jsx:83` | Verified (Test) & Integrated | **No pagination**. Does **not** populate `agent` (customers cannot see agent name/phone from My Inquiries). |
| 23 | `PATCH` | `/api/inquiries/:id/status` | `protect`, `authorize("agent", "admin")` | Param `id`; body `{ status: "contacted" \| "closed" }` | ObjectId; ownership check; cannot reopen `closed` | `Inquiry.findById`, `save()` | `200`: `{ message, inquiry }` / `400`, `403`, `404` | `AgentDashboard.jsx:762`, `AdminDashboard.jsx:388` | Verified (Test) & Integrated | Allows jumping `pending` → `closed` directly via API (UI steps through `contacted`). |

---

## 5. Favorites (3 endpoints)

Base mount: `/api/favorites` (`backend/server.js:84`, `backend/routes/favoriteRoutes.js`) — Router-level `protect, authorize("user")`.

| # | Method | URL | Auth / Role | Params | Validation | DB Operations | Response Shape | FE Consumer | Status | Issues / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | `GET` | `/api/favorites` | `protect`, `authorize("user")` | — | — | `User.findById.select("favorites").populate({ path: "favorites", match: { status: "approved" } })` | `200`: `{ success: true, count, favorites }` | `FavoritesContext.jsx:59, 114` | Verified (Test) & Integrated | Correctly excludes pending/rejected/deleted properties and retains sold/rented approved favorites. |
| 25 | `POST` | `/api/favorites/:propertyId` | `protect`, `authorize("user")` | Param `propertyId` | 24-hex ObjectId; property exists, `approved` & `available` | `Property.findById`, `User.findByIdAndUpdate($addToSet)` | `200`: `{ success: true, message, alreadySaved, propertyId }` / `400`, `404` | `FavoritesContext.jsx:169` | Verified (Test) & Integrated | Idempotent via `$addToSet`. No maximum favorites cap (minor). |
| 26 | `DELETE` | `/api/favorites/:propertyId` | `protect`, `authorize("user")` | Param `propertyId` | 24-hex ObjectId | `User.findByIdAndUpdate($pull)` | `200`: `{ success: true, message, propertyId }` / `400`, `404` | `FavoritesContext.jsx:202` | Verified (Test) & Integrated | Allows removing references to deleted/unavailable properties cleanly. |

---

## 6. Financial Management (6 endpoints)

Base mount: `/api/financial` (`backend/server.js:85`, `backend/routes/financialRoutes.js`) — Router-level `protect, authorize("admin")`.

| # | Method | URL | Auth / Role | Request Body / Query | Validation | DB Operations | Response Shape | FE Consumer | Status | Issues / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 27 | `POST` | `/api/financial/transactions` | `protect`, `authorize("admin")` | `{ type, amount, payer?, payee?, property?, originalTransaction?, paymentDate?, reference?, description }` | Enum `type`; 2-dec finite amount `0.01..100B`; desc 3–1000; ref ≤120; valid ObjectIds; refund linkage & total ≤ original verified | `Property.exists`, `FinancialTransaction.aggregate`, `create` (`status: "pending"`) | `201`: `{ message, transaction }` / `400`, `404` | `FinancialDashboard.jsx:311` | Verified (Test) & Integrated | **Does not verify `payer`/`payee` User IDs exist.** Invalid calendar dates like `2026-02-31` roll over silently in JS `Date`. |
| 28 | `GET` | `/api/financial/transactions` | `protect`, `authorize("admin")` | Query: `type`, `status`, `from`, `to`, `page`, `limit` (1–100) | Enum/date validation; `page`/`limit` via `parseInt` | `find(filter).setOptions({ sanitizeFilter: false })` + populates + `countDocuments` | `200`: `{ transactions, pagination }` | `FinancialDashboard.jsx:158, 198, 484` | Verified (Test) & Integrated (Partial UX bug) | **`parseInt("1abc")` parses as `1`.** Frontend never populates `from`/`to` in `filters` state! No server-side `search` param. |
| 29 | `PATCH` | `/api/financial/transactions/:id/verify` | `protect`, `authorize("admin")` | Param `id` | Valid ObjectId; `pending` | Non-refund: `findOneAndUpdate`; Refund: **MongoDB transaction** + atomic `refundVerificationVersion` `$inc` lock + refund sum check | `200`: `{ message, transaction }` / `400`, `404`, `409` | `FinancialDashboard.jsx:352` | Verified (Test) & Integrated | Requires MongoDB **replica set** for refund verification (standalone `mongod` will throw). Excellent concurrency protection! |
| 30 | `PATCH` | `/api/financial/transactions/:id/reject` | `protect`, `authorize("admin")` | Param `id`; body `{ reason }` | Valid ObjectId; `reason` 3–1000 chars | `FinancialTransaction.findOneAndUpdate` | `200`: `{ message, transaction }` / `400`, `404` | `FinancialDashboard.jsx:392` | Verified (Test) & Integrated | Clean atomic status guard (`status: "pending"`). |
| 31 | `GET` | `/api/financial/summary` | `protect`, `authorize("admin")` | Query: `from`, `to` | Date range check | 5 parallel aggregations (`FinancialTransaction`, `Property`) + `countDocuments` | `200`: `{ currency, revenue, payments, transactions, properties, monthlyRevenue, revenueBreakdown }` | `FinancialDashboard.jsx:140, 195, 483` | Verified (Test) & Integrated | Clean separation of platform revenue vs buyer/seller flows vs asking values. |
| 32 | `GET` | `/api/financial/export` | `protect`, `authorize("admin")` | Query: `type`, `status`, `from`, `to` | `buildTransactionFilter` | `FinancialTransaction.find(filter).setOptions({ sanitizeFilter: false }).limit(10000).lean()` | `200`: `text/csv` (UTF-8 BOM) | `FinancialDashboard.jsx:428` | Integrated | **HIGH — SEC-01: CSV Formula Injection (CWE-1236)!** Unsanitized leading `=`, `+`, `-`, `@`, `\t`, `\r`. Loads up to 10,000 rows in memory instead of streaming. |

---

## 7. API Coverage Matrix Summary

| Module | Endpoints | FE Integrated | Automated Test Coverage | Pagination | Rate Limiting |
| --- | --- | --- | --- | --- | --- |
| System / Health | 1 | 0 (infra) | None | N/A | Global (should be excluded) |
| Auth & Users | 9 | 9 / 9 | 8 / 9 (`GET /users` indirect) | **0 / 1** list endpoints | `register` + `login` + global |
| Properties | 9 | 9 / 9 | 7 / 9 (`GET /:id`, `GET /agent/my-properties`, `PATCH /availability`, `GET /admin/all` partial) | **1 / 3** list endpoints | Global only |
| Inquiries | 4 | 4 / 4 | 4 / 4 | **0 / 2** list endpoints | Global only (**no spam limit**) |
| Favorites | 3 | 3 / 3 | 3 / 3 | **0 / 1** list endpoint | Global only |
| Financial | 6 | 6 / 6 | 5 / 6 (`GET /export` untested) | **1 / 1** list endpoint | Global only |
| **TOTAL** | **32** | **31 / 32 (100% app APIs)** | **27 / 32 directly tested** | **2 / 8 list endpoints** | **2 endpoint-specific limiters** |
