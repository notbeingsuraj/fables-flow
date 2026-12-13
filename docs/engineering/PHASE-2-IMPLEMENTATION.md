# Phase 2 implementation status — Distributor data foundation

**Branch:** `audit/market-fit-security-foundation`  
**Status:** Phase 2 baseline passed CI on commit `ca5f8b2`. Phase 3 now includes sales-order draft, reservation, fulfilment and cancellation API foundations; latest CI verification is pending.

## Implemented in this phase

### Database
- Tenant-scoped Retailer and Product master records.
- Warehouse records with organization-scoped warehouse codes.
- Immutable StockMovement ledger with decimal quantity/cost values.
- SalesOrder, SalesOrderLine, StockReservation and IdempotencyRecord schema for order-to-cash workflows.
- Composite organization-aware foreign keys from stock movements to products and warehouses.
- Composite organization-aware User → Role relation to prevent cross-tenant role assignment.
- Stock movement categories for opening, receipts, dispatches, returns, adjustments and future transfers.

### API
All routes are under `/api/v1`.

| Method | Route | Permission | Purpose |
|---|---|---|---|
| GET | `/retailers` | `retailers.manage` | Paginated retailer search |
| GET | `/retailers/:id` | `retailers.manage` | Read retailer |
| POST | `/retailers` | `retailers.manage` | Create retailer |
| PATCH | `/retailers/:id` | `retailers.manage` | Update retailer |
| DELETE | `/retailers/:id` | `retailers.manage` | Soft archive retailer |
| GET | `/products` | `products.manage` | Paginated product search |
| GET | `/products/:id` | `products.manage` | Read product |
| POST | `/products` | `products.manage` | Create product |
| PATCH | `/products/:id` | `products.manage` | Update product |
| DELETE | `/products/:id` | `products.manage` | Soft archive product |
| GET | `/warehouses` | `inventory.read` | List active warehouses |
| POST | `/warehouses` | `inventory.manage` | Create warehouse |
| PATCH | `/warehouses/:id` | `inventory.manage` | Update warehouse |
| GET | `/inventory/on-hand` | `inventory.read` | Calculate stock from ledger |
| GET | `/inventory/movements` | `inventory.read` | Read latest ledger movements |
| POST | `/inventory/movements` | `inventory.manage` | Record opening/receipt/return/adjustment |
| GET | `/sales-orders` | `sales-orders.read` | Paginated order list |
| GET | `/sales-orders/:id` | `sales-orders.read` | Order details and reservations |
| POST | `/sales-orders` | `sales-orders.manage` | Idempotent draft creation |
| PATCH | `/sales-orders/:id` | `sales-orders.manage` | Replace lines and recalculate a draft order |
| POST | `/sales-orders/:id/confirm` | `sales-orders.manage` | Atomically reserve stock and confirm |
| POST | `/sales-orders/:id/fulfil` | `sales-orders.manage` | Partial or complete stock dispatch |
| POST | `/sales-orders/:id/cancel` | `sales-orders.manage` | Cancel and release unfulfilled reservation |
| POST | `/invoices/from-sales-order/:salesOrderId` | `invoices.issue` | Issue immutable invoice for fulfilled, uninvoiced quantities |
| GET | `/invoices/:id` | `invoices.read` | Read invoice, immutable tax snapshots and credit note history |
| POST | `/invoices/:id/credit-notes` | `invoices.credit` | Issue partial/full line-level credit notes with GST allocation |
| POST | `/payments/receipts` | `payments.record` | Record a retailer receipt and allocate amounts across invoices |
| GET | `/payments/outstanding` | `payments.read` | List unpaid/partially paid invoices with outstanding balances |
| GET | `/payments/receipts/:id` | `payments.read` | Read receipt details and invoice allocations |
| POST | `/payments/receipts/:id/reverse` | `payments.reverse` | Reverse a receipt and unwind its allocations atomically |
| PATCH | `/organizations/me/tax-profile` | `settings.edit` | Configure seller legal name, GSTIN, state code and registered address |

### Security and correctness
- Tenant IDs are sourced from the verified JWT payload, not request bodies.
- Retailer/product queries explicitly scope by organization.
- Prisma tenant middleware no longer rewrites single-record update/delete operations into bulk operations. It preserves the operation and adds the tenant predicate.
- Tenant middleware overrides, rather than trusts, any caller-supplied organizationId for tenant-scoped reads/writes/creates/upserts.
- The permission join table is not filtered by a nonexistent organizationId; the guard first verifies that the role belongs to the authenticated organization.
- Tenant context is established only from access tokens, and JWT validation rejects users in suspended organizations.
- Login requires an organization slug, removing ambiguous global email lookup where the same email exists in multiple tenants.
- Refresh tokens rotate using a compare-and-swap update. Reuse of an old, correctly signed token revokes active sessions.
- Login now requires an organization slug, eliminating ambiguous global email lookup where the same email exists in multiple tenants.
- Monetary and quantity inputs are represented as decimal strings at the API boundary.
- Stock adjustment/return writes lock the product row and run at serializable isolation; outbound manual movements are rejected if they would create negative stock.
- Stock ledger writes and their audit log entries share one database transaction.
- Manual stock movement writes now require an `Idempotency-Key`; the stock movement, audit event and stored response commit atomically. Replays with the same key and payload return the original response; key reuse with a different payload is rejected.

## Important limitations / next work

1. **No migration history exists in the inspected Prisma directory.** Do not run `prisma migrate deploy` against production yet. The current schema changes require a reviewed baseline/migration strategy. `db push` is suitable only for disposable development databases until migrations are established.
2. **Frontend pages for Retailers and Products are still placeholders.** No authenticated API client/login flow has been wired to these endpoints yet.
3. **Login clients must now submit `organizationSlug`** alongside email and password; update any external client using the old login contract.
4. **Permissions must be assigned to the appropriate organization roles:** `retailers.manage`, `products.manage`, `inventory.read`, `inventory.manage`, `sales-orders.read`, `sales-orders.manage`, `invoices.issue`, `invoices.read`, `payments.record`, `payments.read`.
5. **Sales order workflows are partial.** Draft creation and editing, stock reservation on confirmation, partial fulfilment, cancellation and command idempotency are implemented on the PR branch. Draft edits lock the order row, reject non-draft states, validate active tenant-scoped retailers/warehouses/products, replace all lines atomically, recalculate decimal-safe totals and tax snapshots from current product data, and write an audit event. The endpoint requires an idempotency key. Invoice issuance foundation is now implemented for fulfilled, uninvoiced quantities, with financial-year sequencing and immutable seller/buyer/line snapshots. Seller GST profile is configured through `/organizations/me/tax-profile`; retailer place-of-supply state is captured on the sales order (with retailer master fallback). Bank reconciliation and receivables ageing are not implemented yet. Active receipts can be reversed with a reason; invoice paid balances and payment status are recalculated atomically, and duplicate reversals are rejected. This reverses the accounting receipt only; it does not initiate a cash/bank refund or alter bank statements. Credit notes now support partial/full invoice-line quantity credits, proportional discount/GST reversal, financial-year numbering, cumulative per-line credited caps, invoice balance adjustments and immutable audit snapshots. Credit notes do not automatically create stock returns or refund cash; those require separate inventory-return and payment-refund workflows. Payment receipt recording, invoice allocations and outstanding balance calculations are implemented on this branch. Receipt allocation locks invoices in a deterministic order, rejects over-allocation, updates invoice payment status and records an audit event in the same idempotent serializable transaction. Unallocated receipt value is retained as unapplied cash on the receipt and is not silently assigned to an invoice. GST configuration must be completed and validated before issuance; this implementation does not implement all place-of-supply edge cases, reverse charge, exports/SEZ, composition/exempt supplies, IRP/IRN or e-way bills. Have a GST practitioner validate the rules and invoice output before production use. GST tax mode is currently supplied by the caller and is not independently validated against seller/buyer state; these order totals are not tax-invoice authority. See `PHASE-3-ORDER-TO-CASH-PLAN.md` for requirements and release gates.
6. **Idempotency is required for all stock/order write commands in this phase.** Inventory movement and sales order create/confirm/fulfil/cancel endpoints require an `Idempotency-Key` header. Clients must reuse the same key for retries of the same logical request and must generate a new key for a new request.
7. **Sales order fulfilment is only a stock dispatch workflow.** There is no pick/pack, delivery tracking, proof of delivery or return workflow yet. Transfers are represented in the enum but no transfer workflow is exposed. Do not create transfer movements independently; implement paired, atomic warehouse transfers first.
8. **Build, lint, typecheck, Prisma validation/generation and tests must pass before merge.** GitHub Actions is configured to run these checks on this PR; a queued or running check is not a passing check.

## Local verification

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm --filter @fables-flow/database exec prisma validate --schema prisma/schema.prisma
pnpm db:generate
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

For a disposable local database only:

```bash
pnpm db:push
```

Never run schema push against production as a substitute for reviewed migrations and a backup/restore plan.
