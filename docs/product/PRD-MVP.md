# Fables Flow — Product Requirements (MVP)

**Version:** 0.1 · **Date:** 13 December 2026 · **Owner:** The Fables Lab

## Product statement

Fables Flow helps independent Indian distributors run the daily order-to-cash workflow without depending on scattered WhatsApp chats, paper registers and disconnected spreadsheets. It is an operational layer for retailers, orders, stock, invoices, collections and business visibility. It is not initially a full accounting ERP.

## Problem hypothesis

A distributor's operating information is fragmented across phone chats, spreadsheets, billing software, paper notes and staff memory. This creates missed/duplicated orders, unreliable stock promises, slow billing, unallocated receipts, poor overdue follow-up and owner blind spots.

This is a hypothesis to validate in one chosen vertical. The team must observe actual workflows and quantify current costs before treating it as established market truth.

## Users and permissions

- **Owner/Admin:** Full workspace configuration, financial visibility, users, exports and audit history.
- **Sales/Order desk:** Retailer lookup, order creation/edit before confirmation, price lists and order status.
- **Billing:** Invoice creation from confirmed orders, tax review, credit notes and print/export.
- **Warehouse:** Stock receipts, picking, dispatch, returns and stock adjustments within permission.
- **Collections:** Record receipts, allocate to invoices, capture payment references and follow-up notes.
- **Read-only/Accountant:** Reports and ledgers without mutation rights.

All records are organization-scoped. Roles are configurable from a controlled permission catalogue. Users must not gain access to another organization by changing IDs in URLs, request bodies, exports or background jobs.

## Core workflows

### 1. First-run onboarding

Create organization → capture business identity and GST details → create first warehouse → import retailers/products → invite staff → enter opening stock and receivables → create first order. Provide downloadable CSV templates and preview errors before committing imports.

### 2. Retailer management

Create/edit/archive retailer; store legal/trading name, GSTIN (optional where not applicable), phone, billing/shipping addresses, state, price tier, credit limit, credit days, opening balance and notes. Warn on duplicate GSTIN/phone. Archive rather than hard-delete any retailer referenced by transactions.

### 3. Product and inventory

Store SKU, name, unit, HSN, GST rate, sale price, cost, reorder threshold and active status. Maintain stock as immutable ledger movements; do not let users directly overwrite calculated on-hand quantity. Support multiple warehouses in the data model even if the initial UI exposes one primary warehouse. Prevent negative stock by default, with explicit owner override and audit reason if enabled.

### 4. Order management

Create an order for a retailer, add SKU/quantity/discount, calculate tax, show availability and credit warning. Order states: DRAFT, CONFIRMED, PARTIALLY_FULFILLED, FULFILLED, CANCELLED. Confirming an order must be transactional and idempotent. A confirmed order records price/tax snapshots so later master-data edits do not rewrite history.

### 5. Invoicing

Create invoice from confirmed/fulfilled order. Persist line-level description, HSN, quantity, taxable value, discount, tax rate, CGST/SGST or IGST split, round-off and totals. Support invoice numbering per organization/financial year, PDF/print, credit notes and void reason. Financial documents are immutable after issue; corrections use credit/debit note workflows. E-invoice generation is conditional on taxpayer applicability and must use a compliant IRP integration.

### 6. Payments and collections

Record receipt amount, date, mode, reference and payer. Allocate fully or partially to one or more invoices. Preserve unallocated balance. Reversals require reason and audit log; never silently delete receipts. Show current outstanding and ageing buckets based on due date.

### 7. Owner dashboard and reports

All metrics must be derived from persisted records and clearly define their time window. MVP metrics: today's orders, invoiced sales, collections, outstanding receivables, overdue amount, stock below reorder threshold, top retailers and top SKUs. Include data freshness and empty states. Do not use seeded sample numbers outside an explicitly labelled demo workspace.

## Functional requirements

- Every API request that reads or mutates business records must resolve organization from verified identity, never trust client-supplied organizationId.
- Every list endpoint supports server-side pagination, stable sorting and validated filters.
- All writes validate using shared schemas and return consistent error envelopes.
- Financial mutations use database transactions and idempotency keys.
- Imports support dry-run preview, row-level validation and downloadable error CSV.
- Exports are permission-gated, tenant-scoped and audited.
- Search supports retailer name, phone, GSTIN, invoice number and SKU.
- Date/time display defaults to Asia/Kolkata; store timestamps in UTC.
- Currency defaults to INR; monetary values use decimal precision, never binary floating point.
- UI supports mobile-width order entry and tablet/desktop back office.

## Non-functional requirements

- Security: strong configured JWT secret, short-lived access tokens, rotating refresh tokens, password hashing, rate limits, secure session revocation, CSRF-safe cookie strategy if tokens move to cookies, Helmet, strict CORS and secret redaction.
- Isolation: tenant-aware constraints, query tests, export tests and background-job tenant context tests.
- Reliability: financial writes are atomic; retries are safe; queue jobs are idempotent; database backups are tested with restore drills.
- Performance target for pilot: p95 under 500 ms for common list/detail reads at expected pilot load, excluding external integrations and file generation.
- Accessibility: keyboard-operable forms, visible focus, semantic labels and sufficient contrast.
- Observability: structured logs with request ID, tenant ID (non-secret), actor ID, error category and latency; metrics for API, DB and queue health.

## Acceptance criteria for pilot

- A new distributor can import 100 retailers and 500 products with a row-level error report.
- An operator can create and confirm a retailer order in under 2 minutes after training.
- Confirming an order cannot decrement stock twice under duplicate requests.
- An invoice retains its original tax/price snapshots after product master edits.
- A ₹10,000 receipt can be allocated as ₹6,000 + ₹4,000 across two invoices and outstanding balances reconcile exactly.
- A user from Organization A cannot read, mutate, infer or export Organization B data, including via guessed IDs and background jobs.
- Dashboard values reconcile to source transactions and show the selected date range.
- Backup restoration is demonstrated before any paid production pilot.

## Product analytics

Track activation (first retailer, first product, first order, first invoice, first receipt), weekly active operators, orders per active workspace, percentage of orders invoiced, payment allocation rate, overdue amount with follow-up logged, import completion, time-to-first-value, support tickets and 4-week workspace retention. Avoid vanity metrics such as total records created without workflow completion.

## Open validation questions

- Which first vertical has the highest founder access and repeatable workflow?
- Is WhatsApp ingestion a must-have on day one, or is manual-assisted capture acceptable initially?
- Which incumbent billing/accounting package must coexist with Fables Flow?
- Who owns product master and stock accuracy today?
- How are partial deliveries, returns, schemes, expiry/batch and credit notes handled in the chosen vertical?
- What monthly value can be proven in time saved, errors avoided or overdue collections recovered?
