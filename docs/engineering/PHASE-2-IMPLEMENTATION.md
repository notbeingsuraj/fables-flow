# Phase 2 implementation status — Distributor data foundation

**Branch:** `audit/market-fit-security-foundation`  
**Status:** Backend foundation implemented; CI passed on commit `ca5f8b2`. Phase 3 schema foundation is now being added.

## Implemented in this phase

### Database
- Tenant-scoped Retailer and Product master records.
- Warehouse records with organization-scoped warehouse codes.
- Immutable StockMovement ledger with decimal quantity/cost values.
- Initial SalesOrder, SalesOrderLine, and StockReservation schema for the order-to-cash phase.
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

## Important limitations / next work

1. **No migration history exists in the inspected Prisma directory.** Do not run `prisma migrate deploy` against production yet. The current schema changes require a reviewed baseline/migration strategy. `db push` is suitable only for disposable development databases until migrations are established.
2. **Frontend pages for Retailers and Products are still placeholders.** No authenticated API client/login flow has been wired to these endpoints yet.
3. **Login clients must now submit `organizationSlug`** alongside email and password; update any external client using the old login contract.
4. **Permissions must be assigned to the appropriate organization roles:** `retailers.manage`, `products.manage`, `inventory.read`, `inventory.manage`.
5. **Sales order and stock reservation tables are schema-only at this stage.** No order endpoints, reservation transactions, fulfilment, invoices, payments or receivables have been implemented yet. See `PHASE-3-ORDER-TO-CASH-PLAN.md` for requirements and release gates.
6. **Stock movement and order-command idempotency are not yet implemented.** Clients must not blindly retry a stock movement POST after a timeout until idempotency keys are added.
7. **Transfers are represented in the enum but no transfer workflow is exposed.** Do not create transfer movements independently; implement paired, atomic warehouse transfers first.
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
