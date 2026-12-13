# Fables Flow — Repository Audit

**Repository:** `notbeingsuraj/fables-flow`  
**Audited branch:** `main`  
**Audit date:** 13 December 2026  
**Scope:** Repository-level static review of the default branch. No local install, build, database, integration, or runtime tests were executed during this review.

## Executive assessment

Fables Flow is currently an early technical scaffold, not a production-ready distributor operating system. The repository has a credible monorepo foundation (Next.js, NestJS, Prisma/PostgreSQL, Redis/BullMQ), a small identity/tenant schema, and a polished component direction. However, the domain workflows that justify the product are not represented in the inspected Prisma schema or API module registration. The dashboard renders hard-coded sample metrics and orders, not live business data.

**Recommendation:** Narrow the first release to independent regional distributors and wholesalers with 2–20 staff, one or a few warehouses, recurring retailer orders, credit sales, and collections. Ship a dependable order-to-cash workflow before adding AI, field-force management, complex ERP, or a broad accounting suite.

## Findings

| Severity | Finding | Evidence / impact | Required action |
|---|---|---|---|
| Critical | Predictable JWT secret fallback | Auth module, JWT strategy and tenant middleware previously accepted the same hard-coded fallback key. Any installation missing `JWT_SECRET` could mint/verify attacker-known tokens. | Removed fallback; API now requires an explicit secret of at least 32 characters. Add deployment secret and rotate any key used by a deployed environment. |
| Critical | No distributor domain model in inspected schema | Prisma schema contains Organization, User, Role, RolePermission, Session, AuditLog and FeatureFlag only. No Retailer, Product, Warehouse, Stock, Order, Invoice, Payment, Collection or Ledger entities. | Design tenant-safe domain schema and migrations before exposing workflows. |
| Critical | No commercial workflow API registered | `AppModule` registers auth, roles, users, organizations and audit logs only. No orders, inventory, invoices, payments, retailer or product modules are registered. | Build bounded-context modules in dependency order; each endpoint must have tenant, permission, validation and audit coverage. |
| High | Dashboard metrics are fabricated | `apps/web/src/app/page.tsx` hard-codes revenue, orders, inventory counts, retailer names and statuses. No API query is used. | Replace sample values with API-backed loading, empty, error and populated states. Label any seed/demo dataset clearly. |
| High | Tenant isolation is fragile | Prisma middleware applies `organizationId` filters to `RolePermission`, whose schema has no such scalar field; role/user relationships also do not enforce same-tenant role ownership at the database level. | Replace broad query rewriting with explicit tenant-scoped repositories/services and composite tenant-aware foreign keys/unique constraints. Add cross-tenant adversarial tests. |
| High | Login identity is ambiguous across tenants | User email is unique only within an organization, while login searches globally by email with `findFirst`. Duplicate emails across organizations can authenticate unpredictably. | Require organization slug/code at login or enforce globally unique normalized email. Prefer explicit tenant selection. |
| High | Refresh-token rotation is incomplete | Refresh endpoint returns a new access token only; the existing refresh token remains valid until expiry and is not rotated/revoked on use. | Implement single-use refresh rotation, session-family reuse detection, revoke-all-on-reuse, and hashed token storage. |
| High | No visible rate limiting / abuse controls | Auth controller exposes login and refresh without visible throttling in the inspected module. Five failed attempts permanently set `lockedAt` with no unlock flow shown. | Add IP + account rate limits, progressive delay, admin recovery and secure audit events. Avoid permanent lockout as the only control. |
| High | Product setup is not onboarding-ready | README requires manual Docker, database push and environment setup. No seed/demo onboarding or first-run checklist was found in inspected files. | Provide guided setup, safe seed data, import templates and a first-value activation path. |
| Medium | Runtime configuration contract is incomplete | Env schema validates database and Redis URLs but not JWT secret; example env does not document a JWT secret. | Add deployment validation and documented secrets. Never log secrets. |
| Medium | Test coverage cannot be established from static inspection | API package declares Vitest, but the inspected auth spec paths were absent. No test command was executed. | Add unit, integration and tenant-isolation suites; require CI gates for build, lint, typecheck and tests. |
| Medium | No pricing, billing or entitlement enforcement visible | PlanTier exists, but subscription lifecycle, limits and usage metering were not present in inspected modules. | Add a simple workspace subscription model only after activation and retention are proven. |

## Market and positioning

The market is not empty. Marg ERP, BUSY, TallyPrime, Vyapar and GoFrugal address billing, inventory and accounting. Bizom, FieldAssist and BeatRoute focus more on brand-side sales/distribution execution and enterprise deployments. Lighter products and distributor apps compete on retailer ordering and field sales. Fables Flow should not position itself as another all-in-one ERP or enterprise DMS.

The wedge is the independent distributor's daily operating loop:

1. Capture retailer orders from a simple web/PWA order form, CSV import, or WhatsApp-assisted entry.
2. Convert orders into confirmed, price-checked sales orders.
3. Reserve stock and create dispatch/picking work.
4. Issue GST-ready invoices and record returns/credit notes.
5. Track invoice-wise outstanding, partial payments, promises-to-pay and collections.
6. Give the owner a trustworthy view of sales, stock risk and receivables.

Market evidence and caveats:

- A LocalCircles survey of 16,000+ MSMEs reported persistent pain around supplier management, invoice compliance, payment/credit constraints and price volatility. This is adjacent evidence, not a direct willingness-to-pay study for distributor software: [Economic Times summary](https://economictimes.indiatimes.com/small-biz/sme-sector/world-msme-day-2026-supplier-gaps-invoice-compliance-credit-access-continue-to-hit-5-in-10-msmes/articleshow/132013668.cms).
- IndiaSMEForum's 2026 digital procurement report highlights GST-compliant invoices, order workflow/approval and accounting integration among valued features. Treat survey percentages as directional until independently validated with target distributors: [report](https://indiasmeforum.org/digital-procurement-report-2026/uploads/India-MSME-Digital-Procurement-Report-2026.pdf).
- Competitor coverage shows a split between distributor-side billing/ERP and brand-side DMS/SFA. This distinction matters: independent distributors are a better initial buyer than large FMCG brands: [India DMS comparison](https://xmatix.com/guides/best-distributor-management-system-software-india/).
- Published pricing for SMB tools is low relative to enterprise DMS contracts; the product must prove measurable working-capital or time savings before charging a premium: [pricing comparison](https://mulberrystore.in/guides/distribution-software-price-india/).
- E-invoicing currently applies to eligible taxpayers with aggregate annual turnover of ₹5 crore or more in a preceding financial year, subject to statutory exemptions and applicability details. Do not imply every customer requires e-invoicing: [IRP mandate](https://einvoice6.gst.gov.in/content/einvoice-mandate/).

## Target customer and ICP

**Beachhead:** Owner-led regional distributors/stockists in one category and geography, initially North India, with 2–20 staff, 100–2,000 active retailers, 200–5,000 SKUs, credit sales, and recurring orders captured through calls/WhatsApp.

Select one vertical for the first pilot (e.g. electricals, building materials, packaged foods, or general trade) based on founder access and willingness to share real workflows. Do not build category-specific tax, batch or scheme logic before interviews.

**Buyer:** Owner/proprietor or finance/operations head.  
**Daily users:** Order desk, billing operator, warehouse/dispatch staff, field salesperson, collections staff.  
**Buying trigger:** Missed orders, inaccurate stock promises, slow invoice preparation, overdue receivables, owner lacks visibility, or staff dependency on a single spreadsheet/operator.

## MVP requirements (P0)

- Organization setup, user invitations, roles and audit trail.
- Retailer master: GSTIN, billing/shipping addresses, credit limit, credit days, contact and opening balance.
- Product master: SKU, HSN, unit, tax rate, selling price, purchase cost and active status.
- Warehouse stock ledger: opening stock, receipts, adjustments, reservations, dispatches and returns.
- Sales order lifecycle: draft → confirmed → partially fulfilled → fulfilled/cancelled; immutable order history.
- Invoice lifecycle: draft → issued → partially paid → paid/overdue/void; GST calculation and PDF/print export. E-invoice/e-way bill only through compliant integrations where applicable.
- Payments and collections: cash/bank/UPI/cheque, partial allocation, invoice-wise settlement, receipt export and outstanding ageing.
- Import/export: CSV templates, validation preview, duplicate detection and error report.
- Owner dashboard: sales, orders, gross margin estimate, stock-outs, slow movers and receivables ageing, all sourced from persisted records.
- Search, filters, pagination, mobile-friendly order capture and resilient empty/error states.
- Tenant isolation, permission checks, idempotency on financial writes, audit events and backups.

## Explicit non-goals for first paid release

- Full double-entry accounting / replacement for Tally or BUSY.
- Payroll, HR, route optimization, field-force attendance and merchandising.
- Multi-country tax support.
- Autonomous AI order confirmation, pricing or credit decisions.
- Complex trade promotion, schemes and claims engine.
- Native mobile apps before a responsive PWA has retention.

## Delivery gates

**Gate 0 — Discovery:** 15–20 interviews in one vertical; shadow 3–5 real order-to-collection workflows; collect anonymized sample invoices, retailer ledgers and stock sheets. Secure 5 design partners and 3 pilot commitments.

**Gate 1 — Trust foundation:** Tenant model, auth, roles, audit, import/export, backups, observability and tenant-isolation tests. No financial workflow before this gate.

**Gate 2 — Daily value:** Retailers, products, stock ledger, orders, invoices, payments and ageing. Run against real distributor data in parallel with existing process.

**Gate 3 — Paid pilot:** 5–10 distributors; measure weekly active operators, orders recorded, invoices created, payment allocations, overdue visibility and time-to-first-value. Charge for the pilot rather than interpreting compliments as demand.

**Gate 4 — Scale:** Integrations, WhatsApp ingestion, advanced reports, automation and category-specific workflows only when pilot evidence supports them.

## Immediate engineering priorities

1. Rotate and configure `JWT_SECRET` in every deployed environment; the fallback has been removed in this branch.
2. Fix tenant isolation design before adding financial data. Do not trust middleware query rewriting as the security boundary.
3. Add an explicit organization identifier to login and handle duplicate emails deterministically.
4. Implement refresh rotation and auth throttling.
5. Design tenant-safe Prisma models and migrations for retailer/product/warehouse/stock/order/invoice/payment/collection.
6. Replace hard-coded dashboard metrics with real API data; do not display fabricated business metrics as live data.
7. Establish CI and test gates before deploying financial workflows.

## Audit limitations

This is a static repository review based on selected source files on `main`. No dependency installation, compilation, test run, database migration, browser QA, penetration test, production configuration inspection, or customer interviews were performed. Findings about missing functionality refer to the inspected code and module registration, not to uninspected external systems.
